"""Fetch comets, dwarf planets and spacecraft from JPL Horizons.

    python small_bodies.py

Writes web/src/small_bodies.json:

- orbits: comets and asteroids as heliocentric Keplerian elements (ecliptic
  J2000) at a reference epoch. The web app propagates these as fixed ellipses,
  which is good for years either side of the epoch.
- tracks: spacecraft as evenly spaced position samples (ecliptic J2000, AU),
  because their paths are not ellipses. Heliocentric, except JWST which is
  relative to Earth. The web app interpolates between samples.
"""

import json
import re
from pathlib import Path

import numpy as np
import requests
from astropy.time import Time

API = "https://ssd.jpl.nasa.gov/api/horizons.api"
OUT = Path(__file__).parent.parent / "web" / "src" / "small_bodies.json"
EPOCH = Time("2026-12-02T00:00:00", scale="tdb")

# name: Horizons command
ORBITS = {
    "Ceres": "1;", "Vesta": "4;",
    "Halley": "DES=1P; CAP;", "Encke": "DES=2P; CAP;",
    "Churyumov-Gerasimenko": "DES=67P; CAP;", "Hale-Bopp": "DES=C/1995 O1;",
}

# name: (Horizons id, centre, first date, last date, step in days, decimals kept)
# Dates are clipped to whatever trajectory Horizons actually has.
TRACKS = {
    "Voyager 1": ("-31", "500@10", "1977-09-08", "2099-12-01", 20, 4),
    "Voyager 2": ("-32", "500@10", "1977-08-23", "2099-12-01", 20, 4),
    "Pioneer 10": ("-23", "500@10", "1972-03-05", "2099-12-01", 20, 4),
    "Pioneer 11": ("-24", "500@10", "1973-04-08", "2099-12-01", 20, 4),
    "New Horizons": ("-98", "500@10", "2006-01-21", "2049-12-01", 10, 4),
    "Parker Solar Probe": ("-96", "500@10", "2018-08-14", "2035-01-01", 0.25, 4),
    "JWST": ("-170", "500@399", "2021-12-27", "2031-11-01", 1, 7),
}


def horizons(**params) -> str:
    params = {"format": "text", "OBJ_DATA": "NO", "MAKE_EPHEM": "YES", "REF_PLANE": "ECLIPTIC",
              "OUT_UNITS": "AU-D", "CSV_FORMAT": "YES", **params}
    for attempt in range(3):
        try:
            r = requests.get(API, params=params, timeout=180)
            r.raise_for_status()
            return r.text
        except requests.RequestException:
            if attempt == 2:
                raise
    raise AssertionError


def table(text: str) -> list[list[str]]:
    body = re.search(r"\$\$SOE(.*?)\$\$EOE", text, re.S)
    if not body:
        raise RuntimeError(text[-600:])
    return [[c.strip() for c in line.split(",")] for line in body.group(1).strip().splitlines()]


def fetch_orbit(command: str) -> dict:
    text = horizons(COMMAND=f"'{command}'", EPHEM_TYPE="ELEMENTS", CENTER="'500@10'", TLIST=f"'{EPOCH.jd}'")
    head = [h.strip() for h in re.search(r"\n\s*(JDTDB,.*?)\n", text).group(1).split(",")]
    row = dict(zip(head, table(text)[0]))
    v = {k: float(row[k]) for k in ("EC", "IN", "OM", "W", "MA", "N", "A")}
    return {"a": v["A"], "e": v["EC"], "incl": v["IN"], "node": v["OM"], "peri": v["OM"] + v["W"],
            "L": (v["OM"] + v["W"] + v["MA"]) % 360.0, "rate": v["N"]}


def fetch_vectors(body: str, centre: str, start: float, stop: float, step_days: float) -> np.ndarray:
    """Positions at start, start+step, ... (JD TDB)."""
    hours = round(step_days * 24)
    text = horizons(COMMAND=f"'{body}'", EPHEM_TYPE="VECTORS", CENTER=f"'{centre}'", VEC_TABLE="1",
                    START_TIME=f"'JD{start:.4f}'", STOP_TIME=f"'JD{stop:.4f}'", STEP_SIZE=f"'{hours} h'")
    return np.array([[float(r[2]), float(r[3]), float(r[4])] for r in table(text)])


def available(body: str, centre: str, start: float, stop: float) -> tuple[float, float]:
    """Clip a date range to the span Horizons has for a spacecraft."""
    def ok(jd: float) -> bool:
        text = horizons(COMMAND=f"'{body}'", EPHEM_TYPE="VECTORS", CENTER=f"'{centre}'", VEC_TABLE="1", TLIST=f"'{jd:.4f}'")
        return "$$SOE" in text

    def edge(good: float, bad: float) -> float:
        while abs(bad - good) > 1:
            mid = (good + bad) / 2
            good, bad = (mid, bad) if ok(mid) else (good, mid)
        return good

    mid = Time("2024-01-01").jd
    if not ok(mid):
        raise RuntimeError(f"no trajectory for {body} in 2024")
    lo = start if ok(start) else edge(mid, start) + 1
    hi = stop if ok(stop) else edge(mid, stop) - 1
    return lo, hi


def main() -> None:
    orbits = {}
    for name, command in ORBITS.items():
        orbits[name] = el = fetch_orbit(command)
        print(f"{name:22s} a={el['a']:8.3f} AU  e={el['e']:.4f}  incl={el['incl']:6.2f}  period={360 / el['rate'] / 365.25:8.2f} yr", flush=True)

    tracks = {}
    for name, (body, centre, first, last, step, decimals) in TRACKS.items():
        lo, hi = available(body, centre, Time(first, scale="tdb").jd, Time(last, scale="tdb").jd)
        xyz = fetch_vectors(body, centre, lo, hi, step)
        now = xyz[min(len(xyz) - 1, max(0, round((EPOCH.jd - lo) / step)))]
        tracks[name] = {"t0": lo, "step": step, "geocentric": centre == "500@399",
                        "xyz": np.round(xyz, decimals).ravel().tolist()}
        print(f"{name:22s} {Time(lo, format='jd').iso[:10]} to {Time(lo + step * (len(xyz) - 1), format='jd').iso[:10]}  "
              f"{len(xyz):6d} samples  distance at epoch {np.linalg.norm(now):.4f} AU", flush=True)

    OUT.write_text(json.dumps({
        "source": "JPL Horizons, ecliptic J2000",
        "epoch": EPOCH.isot, "epochJD": EPOCH.jd,
        "units": "a and xyz in AU; angles in degrees; rate in degrees per day; t0 is a Julian date (TDB), step in days",
        "orbits": orbits, "tracks": tracks,
    }, separators=(",", ":")))
    print(f"\nWrote {OUT} ({OUT.stat().st_size / 1024:.0f} kB)")


if __name__ == "__main__":
    main()
