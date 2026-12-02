"""Fetch nearby Gaia stars and write a compact file for the web app.

    python fetch.py            # use the cached raw result if present
    python fetch.py --refresh  # re-query the archive

Raw query result is cached in data/cache/. Output goes to web/public/:
stars.json (metadata and star names) and stars.bin (the columns; layout in
write_output).

Common names come from named_stars.txt, resolved to Gaia source_ids through
SIMBAD. Named stars that Gaia did not measure well (mostly the very brightest)
are added from SIMBAD's astrometry instead.
"""

import argparse
import json
import contextlib
import io
import sys
import warnings
from pathlib import Path

import astropy.units as u
import numpy as np
import pandas as pd
from astropy.coordinates import SkyCoord

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "gaia_source_raw.parquet"
CACHE_META = CACHE.with_suffix(".json")
NAMES_FILE = HERE / "named_stars.txt"
NAMES_CACHE = HERE / "cache" / "named_stars.parquet"
OUT_DIR = HERE.parent / "web" / "public"

COLUMNS = [
    "source_id", "ra", "dec", "parallax", "pmra", "pmdec",
    "radial_velocity", "phot_g_mean_mag", "bp_rp",
]
MIN_PARALLAX_MAS = 10  # within 100 pc
MIN_PARALLAX_SNR = 10
# Drops spurious solutions, which otherwise show up as streaks of fake nearby
# stars towards the crowded galactic centre.
MAX_PARALLAX_ERROR_MAS = 0.3

# Tried in order; the first that returns rows wins. Every entry exposes the
# same gaia_source schema, so swapping releases is just a matter of this list.
ESA = "ESA Gaia Archive"
AIP = "https://gaia.aip.de/tap"  # mirror, used if ESA is down
ATTEMPTS = [
    (ESA, "gaiadr4.gaia_source"),
    (ESA, "gaiadr3.gaia_source"),
    (AIP, "gaiadr3.gaia_source"),
]


def build_query(table: str) -> str:
    return (
        f"SELECT {', '.join(COLUMNS)} FROM {table} "
        f"WHERE parallax > {MIN_PARALLAX_MAS} "
        f"AND parallax_over_error > {MIN_PARALLAX_SNR} "
        f"AND parallax_error < {MAX_PARALLAX_ERROR_MAS}"
    )


def run_query(service: str, table: str) -> pd.DataFrame:
    query = build_query(table)
    # astroquery prints a lot of noise when the archive is down; keep it quiet.
    with warnings.catch_warnings(), contextlib.redirect_stdout(io.StringIO()):
        warnings.simplefilter("ignore")
        if service == ESA:
            from astroquery.gaia import Gaia

            Gaia.ROW_LIMIT = -1
            result = Gaia.launch_job_async(query).get_results()
        else:
            import pyvo

            result = pyvo.dal.TAPService(service).run_async(query, maxrec=5_000_000).to_table()
    df = result.to_pandas()
    df.columns = [c.lower() for c in df.columns]
    return df[COLUMNS]


def fetch_raw(refresh: bool) -> tuple[pd.DataFrame, dict]:
    if CACHE.exists() and not refresh:
        meta = json.loads(CACHE_META.read_text())
        if meta["query"] == build_query(meta["table"]):  # else the query changed
            return pd.read_parquet(CACHE), meta

    for service, table in ATTEMPTS:
        print(f"Querying {table} at {service} ...", flush=True)
        try:
            df = run_query(service, table)
        except Exception as exc:  # archive down, table missing, etc.
            detail = str(exc).strip().splitlines()[0][:200] if str(exc).strip() else ""
            if service == ESA and detail in ("", "OK"):
                detail = "archive unavailable (maintenance page?)"
            print(f"  failed: {type(exc).__name__}: {detail}")
            continue
        if len(df) == 0:
            print("  returned 0 rows")
            continue
        meta = {"service": service, "table": table, "query": build_query(table)}
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        df.to_parquet(CACHE, index=False)
        CACHE_META.write_text(json.dumps(meta, indent=2))
        return df, meta

    sys.exit("No archive returned data.")


def resolve_names(refresh: bool) -> pd.DataFrame:
    """Look up every star in named_stars.txt in SIMBAD (cached)."""
    if NAMES_CACHE.exists() and not refresh and NAMES_CACHE.stat().st_mtime > NAMES_FILE.stat().st_mtime:
        return pd.read_parquet(NAMES_CACHE)

    from astroquery.simbad import Simbad

    pairs = [
        [part.strip() for part in line.split("|")]
        for line in NAMES_FILE.read_text().splitlines()
        if line.strip() and not line.startswith("#")
    ]
    result = None
    for server in ("simbad.cds.unistra.fr", "simbad.harvard.edu"):
        print(f"Resolving {len(pairs)} star names at {server} ...", flush=True)
        try:
            simbad = Simbad()
            simbad.server = server
            simbad.add_votable_fields("parallax", "propermotions", "velocity", "V", "B", "ids")
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                result = simbad.query_objects([sid for _, sid in pairs]).to_pandas()
            break
        except Exception as exc:
            print(f"  failed: {type(exc).__name__}")
    if result is None:
        print("  no SIMBAD server available; continuing without star names")
        return pd.DataFrame()

    by_id = {str(row["user_specified_id"]).strip(): row for _, row in result.iterrows()}
    rows = []
    for name, sid in pairs:
        row = by_id.get(sid)
        if row is None or pd.isna(row["ra"]):
            print(f"  not found in SIMBAD: {name} ({sid})")
            continue
        gaia = [i for i in str(row["ids"]).split("|") if i.startswith("Gaia DR3 ")]
        rows.append({
            "name": name,
            # Kept as a string: int64 ids do not survive a nullable float column.
            "gaia_id": gaia[0].removeprefix("Gaia DR3 ") if gaia else "",
            "ra": row["ra"], "dec": row["dec"], "parallax": row["plx_value"],
            "pmra": row["pmra"], "pmdec": row["pmdec"],
            "radial_velocity": row["rvz_radvel"], "v_mag": row["V"], "b_mag": row["B"],
        })
    names = pd.DataFrame(rows)
    NAMES_CACHE.parent.mkdir(parents=True, exist_ok=True)
    names.to_parquet(NAMES_CACHE, index=False)
    return names


def add_named_stars(df: pd.DataFrame, names: pd.DataFrame) -> tuple[pd.DataFrame, list[dict]]:
    """Attach names to Gaia rows, appending SIMBAD rows for named stars the
    Gaia query does not contain. Returns the star table and the name list."""
    index_of = {sid: i for i, sid in enumerate(df["source_id"].astype("int64").tolist())}
    labels, extra = [], []
    for _, star in names.iterrows():
        gaia_id = int(star["gaia_id"]) if star["gaia_id"] else None
        if gaia_id in index_of:
            labels.append({"name": star["name"], "index": index_of[gaia_id]})
            continue
        v, b = star["v_mag"], star["b_mag"]
        if pd.isna(star["parallax"]) or star["parallax"] < MIN_PARALLAX_MAS or (pd.isna(v) and pd.isna(b)):
            print(f"  skipping {star['name']}: no usable parallax or magnitude in SIMBAD")
            continue
        # Rough Johnson -> Gaia conversions (Gaia DR3 documentation, table 5.9).
        bv = b - v if not (pd.isna(v) or pd.isna(b)) else np.nan
        x = 0.65 if pd.isna(bv) else bv
        v = b - x if pd.isna(v) else v
        labels.append({"name": star["name"], "index": len(df) + len(extra), "simbad": True})
        extra.append({
            # Negative ids mark stars with no Gaia DR3 entry at all.
            "source_id": gaia_id if gaia_id is not None else -(len(extra) + 1),
            "ra": star["ra"], "dec": star["dec"], "parallax": star["parallax"],
            "pmra": star["pmra"], "pmdec": star["pmdec"],
            "radial_velocity": star["radial_velocity"],
            "phot_g_mean_mag": v - 0.02704 + 0.01424 * x - 0.2156 * x**2 + 0.01426 * x**3,
            "bp_rp": np.nan if pd.isna(bv) else 0.0981 + 1.4290 * bv - 0.0269 * bv**2 + 0.0061 * bv**3,
        })
    if extra:
        df = pd.concat([df.astype({"source_id": "int64"}), pd.DataFrame(extra)[COLUMNS]], ignore_index=True)
    return df, labels


def bp_rp_to_teff(bp_rp: np.ndarray) -> np.ndarray:
    """Approximate effective temperature from BP-RP (dwarf relation,
    Mucciarelli & Bellazzini 2020), ignoring extinction and metallicity."""
    theta = 0.4929 + 0.5092 * bp_rp - 0.0353 * bp_rp**2
    return np.clip(5040.0 / theta, 2000.0, 30000.0)


def teff_to_rgb(teff: np.ndarray) -> np.ndarray:
    """Approximate blackbody colour (Tanner Helland's fit), 0-255 per channel."""
    t = teff / 100.0
    with np.errstate(invalid="ignore", divide="ignore"):
        r = np.where(t <= 66, 255.0, 329.698727446 * (t - 60) ** -0.1332047592)
        g = np.where(
            t <= 66,
            99.4708025861 * np.log(t) - 161.1195681661,
            288.1221695283 * (t - 60) ** -0.0755148492,
        )
        b = np.where(
            t >= 66, 255.0,
            np.where(t <= 19, 0.0, 138.5177312231 * np.log(t - 10) - 305.0447927307),
        )
    return np.clip(np.stack([r, g, b], axis=1), 0, 255).round().astype(np.uint8)


def write_output(df: pd.DataFrame, meta: dict, columns: dict[str, np.ndarray], labels: list[dict]) -> None:
    """stars.bin is the columns back to back, little-endian, in this order:

        source_id  int64   x n
        xyz        float32 x 3n   galactic cartesian, pc
        vel        float32 x 3n   galactic cartesian, km/s
        abs_mag    float32 x n
        g_mag      float32 x n
        bp_rp      float32 x n    NaN if missing
        rv         float32 x n    NaN if missing
        rgb        uint8   x 3n

    Galactic axes: +x to the galactic centre, +y along rotation, +z to the
    north galactic pole. web/src/data.ts reads this layout.
    """
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(OUT_DIR / "stars.bin", "wb") as f:
        f.write(df["source_id"].to_numpy("<i8").tobytes())
        for name in ("xyz", "vel", "abs_mag", "g_mag", "bp_rp", "rv"):
            f.write(np.ascontiguousarray(columns[name], dtype="<f4").tobytes())
        f.write(np.ascontiguousarray(columns["rgb"], dtype=np.uint8).tobytes())
    # names: [{name, index into the columns, simbad: true if not from Gaia}]
    (OUT_DIR / "stars.json").write_text(json.dumps({**meta, "count": len(df), "names": labels}))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--refresh", action="store_true", help="ignore the cache and re-query")
    args = parser.parse_args()

    df, meta = fetch_raw(args.refresh)
    n_gaia = len(df)
    names = resolve_names(args.refresh)
    df, labels = add_named_stars(df, names) if len(names) else (df, [])

    def col(name: str) -> np.ndarray:
        return df[name].to_numpy(dtype=float, na_value=np.nan)

    dist_pc = 1000.0 / col("parallax")
    rv = col("radial_velocity")
    # Stars with no measured radial velocity get 0, i.e. tangential motion only.
    gal = SkyCoord(
        ra=col("ra") * u.deg,
        dec=col("dec") * u.deg,
        distance=dist_pc * u.pc,
        pm_ra_cosdec=np.nan_to_num(col("pmra")) * u.mas / u.yr,
        pm_dec=np.nan_to_num(col("pmdec")) * u.mas / u.yr,
        radial_velocity=np.nan_to_num(rv) * u.km / u.s,
        frame="icrs",
    ).galactic
    xyz = gal.cartesian.xyz.to_value(u.pc).T
    vel = gal.velocity.d_xyz.to_value(u.km / u.s).T

    g_mag = col("phot_g_mean_mag")
    abs_mag = g_mag - 5 * np.log10(dist_pc) + 5

    bp_rp = col("bp_rp")
    # Stars with no colour get a neutral solar-ish tint; bp_rp stays NaN.
    teff = bp_rp_to_teff(np.where(np.isnan(bp_rp), 0.82, bp_rp))
    rgb = teff_to_rgb(teff)

    # A handful of sources have no G magnitude; give them a faint default size.
    abs_mag_out = np.where(np.isnan(abs_mag), 15.0, abs_mag)
    write_output(df, meta, {
        "xyz": xyz, "vel": vel, "abs_mag": abs_mag_out, "g_mag": g_mag,
        "bp_rp": bp_rp, "rv": rv, "rgb": rgb,
    }, labels)
    out_bin = OUT_DIR / "stars.bin"
    speed = np.linalg.norm(vel, axis=1)

    def span(a):
        return f"{np.nanmin(a):.2f} to {np.nanmax(a):.2f}"

    print()
    print(f"Source:       {meta['table']} @ {meta['service']}")
    print(f"Rows:         {len(df):,} ({n_gaia:,} from Gaia, {len(df) - n_gaia} added from SIMBAD)")
    print(f"Named stars:  {len(labels)}")
    print(f"Raw cache:    {CACHE.relative_to(HERE.parent)} ({CACHE.stat().st_size / 1e6:.1f} MB)")
    print(f"Output:       {out_bin.relative_to(HERE.parent)} ({out_bin.stat().st_size / 1e6:.1f} MB) + stars.json")
    print(f"Distance:     {span(dist_pc)} pc (median {np.median(dist_pc):.1f})")
    print(f"x / y / z:    {span(xyz[:, 0])} / {span(xyz[:, 1])} / {span(xyz[:, 2])} pc")
    print(f"G mag:        {span(g_mag)}   missing: {int(np.isnan(g_mag).sum()):,}")
    print(f"Abs mag (G):  {span(abs_mag)}")
    print(f"BP-RP:        {span(bp_rp)}   missing: {int(np.isnan(bp_rp).sum()):,}")
    print(f"Teff (approx): {span(teff)} K")
    print(f"With radial velocity: {int((~np.isnan(rv)).sum()):,}")
    print(f"Space velocity: median {np.median(speed):.1f} km/s, max {speed.max():.0f} km/s")


if __name__ == "__main__":
    main()
