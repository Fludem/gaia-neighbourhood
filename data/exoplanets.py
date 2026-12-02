"""Fetch known exoplanets within 100 pc and match their host stars to our star file.

    python exoplanets.py

Reads web/public/stars.bin + stars.json (so run fetch.py first, and rerun this
after refreshing the stars). Writes web/public/exoplanets.json: one entry per
host star, keyed by the star's source_id in our file.

Planets come from the NASA Exoplanet Archive "pscomppars" table, which has one
row per planet with the best available value for each quantity. Hosts are
matched by Gaia DR3 id, then DR2 id, then by position on the sky and distance.
"""

import io
import json
from datetime import date
from pathlib import Path

import astropy.units as u
import numpy as np
import pandas as pd
import requests
from astropy.coordinates import SkyCoord

TAP = "https://exoplanetarchive.ipac.caltech.edu/TAP/sync"
PUBLIC = Path(__file__).parent.parent / "web" / "public"
OUT = PUBLIC / "exoplanets.json"

COLUMNS = ("pl_name, hostname, gaia_dr3_id, gaia_dr2_id, ra, dec, sy_dist, sy_snum, pl_orbper, pl_orbsmax, pl_orbeccen, "
           "pl_rade, pl_bmasse, pl_bmassprov, pl_eqt, disc_year, discoverymethod, st_teff, st_rad, st_mass, st_lum")
QUERY = f"select {COLUMNS} from pscomppars where sy_dist < 100"

MAX_SEPARATION_DEG = 0.06  # allows for fast-moving stars between the two catalogues' epochs
MAX_DISTANCE_MISMATCH = 0.1  # fraction


def load_stars():
    count = json.loads((PUBLIC / "stars.json").read_text())["count"]
    raw = (PUBLIC / "stars.bin").read_bytes()
    ids = np.frombuffer(raw, dtype="<i8", count=count)
    xyz = np.frombuffer(raw, dtype="<f4", count=3 * count, offset=8 * count).reshape(count, 3).astype(float)
    g_mag = np.frombuffer(raw, dtype="<f4", count=count, offset=8 * count + 4 * 7 * count)
    return ids, xyz, g_mag


def num(v, digits):
    return None if pd.isna(v) else round(float(v), digits)


def main() -> None:
    r = requests.get(TAP, params={"query": QUERY, "format": "csv"}, timeout=300)
    r.raise_for_status()
    planets = pd.read_csv(io.StringIO(r.text), dtype={"gaia_dr3_id": str, "gaia_dr2_id": str})
    print(f"{len(planets)} planets around {planets.hostname.nunique()} hosts within 100 pc")

    ids, xyz, g_mag = load_stars()
    index_of = {int(s): i for i, s in enumerate(ids)}
    dist = np.linalg.norm(xyz, axis=1)
    unit = xyz / dist[:, None]

    hosts = {}
    how = {"Gaia DR3 id": 0, "Gaia DR2 id": 0, "position": 0}
    unmatched = []
    for hostname, rows in planets.groupby("hostname", sort=False):
        first = rows.iloc[0]
        star = None
        for column, label in (("gaia_dr3_id", "Gaia DR3 id"), ("gaia_dr2_id", "Gaia DR2 id")):
            value = first[column]
            if isinstance(value, str) and value.split()[-1].isdigit() and int(value.split()[-1]) in index_of:
                star, method = index_of[int(value.split()[-1])], label
                break
        if star is None:
            c = SkyCoord(ra=first.ra * u.deg, dec=first.dec * u.deg, distance=first.sy_dist * u.pc).galactic.cartesian
            v = np.array([c.x.value, c.y.value, c.z.value])
            sep = np.degrees(np.arccos(np.clip(unit @ (v / first.sy_dist), -1, 1)))
            near = np.where((sep < MAX_SEPARATION_DEG) & (np.abs(dist - first.sy_dist) < MAX_DISTANCE_MISMATCH * first.sy_dist))[0]
            if len(near):
                star, method = near[np.argmin(g_mag[near])], "position"  # the brightest candidate
        if star is None:
            unmatched.append(f"{hostname} ({first.sy_dist:.1f} pc)")
            continue
        how[method] += 1
        entry = hosts.setdefault(int(ids[star]), {
            "id": str(ids[star]), "name": hostname,
            "teff": num(first.st_teff, 0), "radius": num(first.st_rad, 3), "mass": num(first.st_mass, 3),
            "logLum": num(first.st_lum, 3), "planets": [],
        })
        for p in rows.itertuples():
            entry["planets"].append({
                "name": p.pl_name, "period": num(p.pl_orbper, 5), "a": num(p.pl_orbsmax, 5), "e": num(p.pl_orbeccen, 3),
                "radius": num(p.pl_rade, 3), "mass": num(p.pl_bmasse, 3),
                "minMass": isinstance(p.pl_bmassprov, str) and "sin" in p.pl_bmassprov.lower(),
                "eqT": num(p.pl_eqt, 0), "year": num(p.disc_year, 0), "method": p.discoverymethod,
            })

    for entry in hosts.values():
        entry["planets"].sort(key=lambda p: (p["a"] is None and p["period"] is None, p["a"] or 0, p["period"] or 0))

    n_planets = sum(len(h["planets"]) for h in hosts.values())
    print(f"Matched {len(hosts)} host stars ({n_planets} planets): " + ", ".join(f"{v} by {k}" for k, v in how.items()))
    print(f"{len(unmatched)} hosts not in our star file" + (": " + ", ".join(unmatched[:40]) + (" ..." if len(unmatched) > 40 else "") if unmatched else ""))

    OUT.write_text(json.dumps({
        "source": "NASA Exoplanet Archive, pscomppars", "fetched": date.today().isoformat(),
        "units": "period days, a AU, radius/mass in Earths (planets) or Suns (star), eqT and teff K, logLum log10 solar",
        "hosts": list(hosts.values()),
    }, separators=(",", ":")))
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1024:.0f} kB)")


if __name__ == "__main__":
    main()
