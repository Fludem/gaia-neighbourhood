# Gaia stellar neighbourhood

A 3D map of well-measured stars within ~100 pc of the Sun, from Gaia.

- `data/` — Python script that queries the Gaia archive and writes the star file
- `web/` — Vite + TypeScript + three.js frontend (static site, no backend)

## Fetching the data

```sh
cd data
uv venv .venv && uv pip install -p .venv -r requirements.txt   # first time only
.venv/bin/python fetch.py            # uses the cached query result if present
.venv/bin/python fetch.py --refresh  # re-query the archive
.venv/bin/python moons.py            # refresh moon orbits from JPL Horizons (optional)
.venv/bin/python small_bodies.py     # refresh comets, asteroids and spacecraft from JPL Horizons (optional)
.venv/bin/python exoplanets.py       # known planets within 100 pc; re-run after refreshing the stars
```

The script queries `gaia_source` for stars with `parallax > 10`,
`parallax_over_error > 10` and `parallax_error < 0.3`, caches the raw result in
`data/cache/`, and writes `web/public/stars.bin` plus `web/public/stars.json`
(metadata and star names). The `parallax_error` cut removes spurious solutions
that otherwise appear as streaks of fake stars towards the galactic centre.

Common names come from `data/named_stars.txt` (`Display name | SIMBAD
identifier`, one per line). The script resolves each through SIMBAD to find its
Gaia source_id. Named stars that the Gaia query does not contain, mostly the
very brightest, are added from SIMBAD's astrometry, with G and BP−RP estimated
from B and V. To add a name, add a line and re-run the script.

It tries these in order and uses the first that works (see `ATTEMPTS` in
`fetch.py`):

1. `gaiadr4.gaia_source` at the ESA Gaia Archive
2. `gaiadr3.gaia_source` at the ESA Gaia Archive
3. `gaiadr3.gaia_source` at the AIP mirror (`gaia.aip.de`), for when the ESA archive is down

The summary it prints says which one was used. To move to DR4 once it is
queryable, run with `--refresh`.

## Running the app

```sh
cd web
npm install     # first time only
npm run dev     # then open the URL it prints
npm run build   # static site in web/dist
```

The live copy is at https://fludem.github.io/gaia-neighbourhood/. To update it,
run `./deploy.sh` from the repo root: it builds the site and pushes it to the
`gh-pages` branch, which GitHub Pages serves.

Controls: drag to orbit, right-drag to pan, scroll to zoom, WASD / arrow keys
to fly (Q/E down/up, Shift for speed). Hover or click a star for its details,
search by name or `source_id` to jump to one, and drag the time slider to move
the stars up to ±100,000 years. "View sky from here" on a selected star (or
"Sky from the Sun") puts you on that star: drag to look around, scroll to zoom,
Esc to leave.

### Solar System view

The star map and the Solar System are one continuous zoom. Keep scrolling in on
the Sun and the planets appear; scroll back out past the Kuiper belt, the
heliopause and the Oort cloud and you are back among the stars. The "Solar
System" and "Back to the stars" buttons do the same zoom for you, and the
readout at the bottom of the screen says how much space the view spans. Under
the hood there are two scenes, stars in parsecs and planets in AU, that hand
over to each other at about 10,000 AU with the camera in the same place.

The Solar System scene has the Sun, the eight planets, Pluto and 21 major
moons, plus Ceres, Vesta, four comets and seven spacecraft in the "Spacecraft
and comets" menu. Pick a body from the bar at the top (or click it) for a close-up and its facts;
drag to orbit it and scroll to zoom. A planet's moons appear as a second row of
buttons, and in the scene once you are close enough to tell them apart. The
speed menu runs the orbits forwards, "Today" returns to the current date, and
Esc or "Back to the stars" leaves.

- Planet positions use JPL's approximate orbital elements (valid 1800-2050),
  which agree with astropy's ephemeris to better than 0.1 degrees.
- Moons are at their real positions. Earth's Moon uses a short lunar series,
  good to about 0.3 degrees. The other 20 use orbits from JPL Horizons, stored
  in `web/src/moons.json`: they match Horizons to about 0.2 degrees at the
  file's epoch (2 Dec 2026) and stay within about 3 degrees for a year either
  side, drifting further beyond that (Miranda is 8.5 degrees out after five
  years). Re-run `data/moons.py` to refresh them; it prints the measured error.
- Sizes, orbits, axial tilts, pole directions and Saturn's ring extent are
  real. Earth turns with real sidereal time (at speeds up to 1 day per second),
  so day and night fall in the right places, and moons keep one face to their
  planet. The other planets spin at the right rate from an arbitrary start.
- The planets and the Moon use image maps in `web/public/textures/`. Pluto and
  the other moons have surfaces generated in code, so those are impressions.
- Comets and asteroids are fixed orbits from JPL Horizons at 2 Dec 2026.
  Spacecraft are positions sampled from Horizons and interpolated, from launch
  to the end of each published trajectory (2029 for Parker Solar Probe, 2031
  for JWST, 2049 or 2099 for the deep-space probes); outside those dates a
  spacecraft is hidden. Both are in `web/src/small_bodies.json`, written by
  `data/small_bodies.py`.
- Spacecraft are simplified models at true size, so a close-up view is only
  tens of metres across. Comet nuclei are lumpy stand-in shapes, and a comet
  always gets a short tail and glow so it reads as one; far from the Sun a real
  comet has neither.
- The Kuiper belt, heliopause ring and Oort cloud are illustrative markers of
  where those regions are, not catalogued objects.
- The code and the facts shown for each body are in `web/src/solar.ts`.

### Planets around other stars

Stars with known planets are ringed in green (1,075 of them at the time of
writing). Select one and choose "View planetary system", or jump to it and keep
zooming in, to see its planets in the same kind of view as the Solar System,
with the habitable zone shaded. "Next star with planets" steps through them,
nearest first.

- Data is the NASA Exoplanet Archive's `pscomppars` table, fetched by
  `data/exoplanets.py` into `web/public/exoplanets.json` and matched to our
  stars by Gaia id, or by position where that fails. The script prints the
  hosts it could not match.
- Real: the star's size and colour, and each planet's orbit size, year, and
  radius and mass where measured (the archive fills some gaps with estimates,
  and the app marks the ones it has to estimate itself).
- Not real: the orbits are drawn in one plane with made-up starting positions,
  because their true orientation is mostly unmeasured, and planet surfaces are
  illustrations chosen by size and temperature.
- The code is in `web/src/exosystem.ts`.

Texture maps are from [Solar System Scope](https://www.solarsystemscope.com/textures/)
(2K set, based on NASA imagery), used under CC BY 4.0.

## Output format

`stars.json` holds the row count, which table and service the data came from,
and `names`: a list of `{name, index, simbad}` where `index` is the row and
`simbad` marks rows added from SIMBAD. `stars.bin` is the columns back to back, little-endian, 51 bytes per star:

| Column | Type | Meaning |
| --- | --- | --- |
| `source_id` | int64 × n | Gaia source id; negative for SIMBAD rows with no Gaia entry |
| `xyz` | float32 × 3n | Heliocentric galactic Cartesian position in parsecs: +x to the galactic centre, +y along rotation, +z to the north galactic pole |
| `vel` | float32 × 3n | Velocity in the same frame, km/s, from proper motion and radial velocity (radial velocity taken as 0 where not measured) |
| `abs_mag` | float32 × n | Absolute G magnitude |
| `g_mag` | float32 × n | Apparent G magnitude |
| `bp_rp` | float32 × n | BP−RP colour index, NaN if missing |
| `rv` | float32 × n | Radial velocity in km/s, NaN if not measured |
| `rgb` | uint8 × 3n | Display colour from BP−RP via an approximate temperature |

The writer is `write_output` in `data/fetch.py`; the reader is `web/src/data.ts`.

## Notes

- Star motion is a straight line at constant velocity, which is a fair
  approximation over ±100,000 years.
- The `parallax_error < 0.3` cut also drops some real stars, mainly very faint
  ones whose parallaxes are less certain.
