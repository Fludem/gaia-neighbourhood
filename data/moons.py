"""Fetch real orbits for the major moons from JPL Horizons.

    python moons.py

Writes web/src/moons.json: for each moon, Keplerian elements about its planet
(ecliptic J2000) at a reference epoch, plus a mean-longitude rate fitted over a
year so the moon stays in step. The web app propagates these as a fixed
ellipse, which is accurate near the reference epoch and drifts slowly away from
it (the script prints the measured error at several offsets).

Earth's Moon is not here: its orbit precesses too fast for fixed elements, so
the web app uses a lunar series instead (web/src/solar.ts).
"""

import json
import warnings
from pathlib import Path

import numpy as np
from astropy.time import Time
from astroquery.jplhorizons import Horizons

OUT = Path(__file__).parent.parent / "web" / "src" / "moons.json"
EPOCH = Time("2026-12-02T00:00:00", scale="tdb")
FIT_SPAN_DAYS = 365.0

# name: (Horizons id, planet-centre id, approximate sidereal period in days; negative = retrograde)
MOONS = {
    "Phobos": (401, 499, 0.31891), "Deimos": (402, 499, 1.26244),
    "Io": (501, 599, 1.769138), "Europa": (502, 599, 3.551181),
    "Ganymede": (503, 599, 7.154553), "Callisto": (504, 599, 16.689018),
    "Mimas": (601, 699, 0.942422), "Enceladus": (602, 699, 1.370218),
    "Tethys": (603, 699, 1.887802), "Dione": (604, 699, 2.736915),
    "Rhea": (605, 699, 4.518212), "Titan": (606, 699, 15.945421),
    "Iapetus": (608, 699, 79.3215),
    "Miranda": (705, 799, 1.413479), "Ariel": (701, 799, 2.520379),
    "Umbriel": (702, 799, 4.144177), "Titania": (703, 799, 8.705872),
    "Oberon": (704, 799, 13.463239),
    "Triton": (801, 899, -5.876854), "Charon": (901, 999, 6.38723),
}
CHECK_OFFSETS = [0, 10, 100, 365, -365, 1825]  # days from the epoch


def elements(body: int, centre: int, jd: float) -> dict:
    row = Horizons(id=str(body), location=f"500@{centre}", epochs=jd).elements(refplane="ecliptic")[0]
    return {k: float(row[k]) for k in ("a", "e", "incl", "Omega", "w", "M")}


def position(el: dict, mean_longitude_deg: float) -> np.ndarray:
    """Planet-centred ecliptic position (AU) for fixed elements and a mean longitude."""
    inc, node, w = np.radians([el["incl"], el["Omega"], el["w"]])
    M = np.radians(mean_longitude_deg - el["Omega"] - el["w"])
    E = M
    for _ in range(30):
        E = E - (E - el["e"] * np.sin(E) - M) / (1 - el["e"] * np.cos(E))
    xp = el["a"] * (np.cos(E) - el["e"])
    yp = el["a"] * np.sqrt(1 - el["e"] ** 2) * np.sin(E)
    cw, sw, cn, sn, ci, si = np.cos(w), np.sin(w), np.cos(node), np.sin(node), np.cos(inc), np.sin(inc)
    return np.array([
        (cw * cn - sw * sn * ci) * xp + (-sw * cn - cw * sn * ci) * yp,
        (cw * sn + sw * cn * ci) * xp + (-sw * sn + cw * cn * ci) * yp,
        sw * si * xp + cw * si * yp,
    ])


def main() -> None:
    warnings.simplefilter("ignore")
    out = {}
    print(f"{'moon':10s} {'e':>7s} {'incl':>7s}  error in degrees (seen from the planet) at day offsets {CHECK_OFFSETS}")
    for name, (body, centre, period) in MOONS.items():
        el0 = elements(body, centre, EPOCH.jd)
        el1 = elements(body, centre, EPOCH.jd + FIT_SPAN_DAYS)
        L0 = el0["Omega"] + el0["w"] + el0["M"]
        L1 = el1["Omega"] + el1["w"] + el1["M"]
        # Horizons' elements treat every orbit as prograde (retrograde ones get incl > 90).
        guess = 360.0 / abs(period)
        turns = round((guess * FIT_SPAN_DAYS - (L1 - L0)) / 360.0)
        rate = (L1 - L0 + 360.0 * turns) / FIT_SPAN_DAYS  # deg/day

        errors = []
        for off in CHECK_OFFSETS:
            vec = Horizons(id=str(body), location=f"500@{centre}", epochs=EPOCH.jd + off).vectors(refplane="ecliptic")[0]
            true = np.array([vec["x"], vec["y"], vec["z"]], dtype=float)
            ours = position(el0, L0 + rate * off)
            cos = np.dot(true, ours) / np.linalg.norm(true) / np.linalg.norm(ours)
            errors.append(np.degrees(np.arccos(np.clip(cos, -1, 1))))

        out[name] = {
            "a": el0["a"], "e": el0["e"], "incl": el0["incl"], "node": el0["Omega"],
            "peri": el0["Omega"] + el0["w"], "L": L0 % 360.0, "rate": rate,
        }
        print(f"{name:10s} {el0['e']:7.4f} {el0['incl']:7.2f}  " + "  ".join(f"{e:6.2f}" for e in errors), flush=True)

    OUT.write_text(json.dumps({
        "source": "JPL Horizons osculating elements, ecliptic J2000, planet-centred",
        "epoch": EPOCH.isot, "epochJD": EPOCH.jd,
        "units": "a in AU; angles in degrees; rate in degrees per day",
        "moons": out,
    }, indent=1))
    print(f"\nWrote {OUT}")


if __name__ == "__main__":
    main()
