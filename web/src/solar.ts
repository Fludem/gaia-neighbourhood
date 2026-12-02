// The Solar System, as its own small scene in astronomical units.
//
// Axes match the star map's scene frame (x to the galactic centre, y to the
// north galactic pole), so the star field drawn behind it is the real sky.
// Positions come from JPL's approximate Keplerian elements (valid 1800-2050),
// good to a small fraction of a degree. The planets and the Moon use image maps
// from public/textures (Solar System Scope, CC BY 4.0); the other moons and
// Pluto have procedural surfaces, which are also the fallback if a map is missing.
//
// Moons are at their real positions. Earth's Moon uses a short lunar series
// (good to about 0.3 degrees). The others use orbits fetched from JPL Horizons
// by data/moons.py (moons.json): accurate at that file's epoch and within a
// few degrees for years either side. Planet poles are the real IAU directions,
// and Earth turns with real sidereal time, so day and night fall where they should.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import moonData from './moons.json';
import smallData from './small_bodies.json';

const DEG = Math.PI / 180;
const AU_KM = 149_597_870.7;
const DAY_MS = 86_400_000;
const J2000_MS = Date.UTC(2000, 0, 1, 12);

type Surface = 'sun' | 'rocky' | 'earth' | 'mars' | 'bands';

export interface BodyDef {
  name: string;
  kind: string;
  radiusKm: number;
  massEarths?: number;
  rotationHours: number;
  tiltDeg: number;
  moons?: number;
  year?: string;
  temperature?: string;
  fact: string;
  /** Moons only: circular orbit around a parent. Negative period = retrograde. */
  orbit?: { parent: string; aKm: number; periodDays: number };
  surface: Surface;
  colors: string[]; // first is the marker colour
  // a (AU), e, I, L, long. of perihelion, long. of node (deg), then their rates per century.
  elements?: number[];
  /** Comets, asteroids and spacecraft, positioned from small_bodies.json. */
  small?: 'comet' | 'asteroid' | 'spacecraft';
  /** Camera distance (AU) when focused, for things too small to be worth a close-up. */
  viewAU?: number;
  since?: string;
}

// prettier-ignore
const BODIES: BodyDef[] = [
  { name: 'Sun', kind: 'G-type star', radiusKm: 695700, massEarths: 333000, rotationHours: 609.1, tiltDeg: 7.25,
    temperature: '5,500 °C at the surface', surface: 'sun', colors: ['#ffd98a', '#fff3c4', '#ffb347'],
    fact: 'Holds 99.86% of the mass of the Solar System.' },
  { name: 'Mercury', kind: 'Rocky planet', radiusKm: 2439.7, massEarths: 0.0553, rotationHours: 1407.6, tiltDeg: 0.03, moons: 0,
    year: '88 days', temperature: '−180 to 430 °C', surface: 'rocky', colors: ['#a59c93', '#8a8179', '#c2b9ae', '#6f6862'],
    fact: 'Its day lasts longer than half its year.',
    elements: [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081] },
  { name: 'Venus', kind: 'Rocky planet', radiusKm: 6051.8, massEarths: 0.815, rotationHours: 5832.5, tiltDeg: 177.4, moons: 0,
    year: '225 days', temperature: 'about 465 °C', surface: 'bands', colors: ['#e6cf9c', '#f1e2b8', '#d9bd85', '#ecd8a8'],
    fact: 'Spins backwards, and more slowly than it orbits.',
    elements: [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255, 0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418] },
  { name: 'Earth', kind: 'Rocky planet', radiusKm: 6371, massEarths: 1, rotationHours: 23.93, tiltDeg: 23.44, moons: 1,
    year: '365.25 days', temperature: 'about 15 °C on average', surface: 'earth', colors: ['#4f8fd8', '#2f6fb5', '#4d8f55', '#8a7a52'],
    fact: 'The only place known to have life.',
    elements: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0] },
  { name: 'Mars', kind: 'Rocky planet', radiusKm: 3389.5, massEarths: 0.107, rotationHours: 24.62, tiltDeg: 25.19, moons: 2,
    year: '687 days', temperature: 'about −65 °C on average', surface: 'mars', colors: ['#c8693f', '#b5552f', '#8c4426', '#d98a5c'],
    fact: 'Home to Olympus Mons, the tallest known volcano.',
    elements: [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343] },
  { name: 'Jupiter', kind: 'Gas giant', radiusKm: 69911, massEarths: 317.8, rotationHours: 9.93, tiltDeg: 3.13, moons: 95,
    year: '11.9 years', temperature: 'about −110 °C at the cloud tops', surface: 'bands', colors: ['#d8b48a', '#efe0c6', '#b98556', '#e6cfa8', '#a8714a'],
    fact: 'More than twice as massive as all the other planets combined.',
    elements: [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106] },
  { name: 'Saturn', kind: 'Gas giant', radiusKm: 58232, massEarths: 95.2, rotationHours: 10.66, tiltDeg: 26.73, moons: 274,
    year: '29.4 years', temperature: 'about −140 °C at the cloud tops', surface: 'bands', colors: ['#e3cf9d', '#f0e2bb', '#cdb37c', '#e8d6a6'],
    fact: 'Less dense than water; its rings are mostly water ice.',
    elements: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794] },
  { name: 'Uranus', kind: 'Ice giant', radiusKm: 25362, massEarths: 14.5, rotationHours: 17.24, tiltDeg: 97.77, moons: 28,
    year: '84 years', temperature: 'about −195 °C at the cloud tops', surface: 'bands', colors: ['#a6dbe0', '#b4e4e8', '#98d0d6'],
    fact: 'Tipped on its side, so it rolls around its orbit.',
    elements: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503, -0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589] },
  { name: 'Neptune', kind: 'Ice giant', radiusKm: 24622, massEarths: 17.1, rotationHours: 16.11, tiltDeg: 28.32, moons: 16,
    year: '165 years', temperature: 'about −200 °C at the cloud tops', surface: 'bands', colors: ['#4a6fd6', '#5a80e2', '#3b5cbd', '#6a90ea'],
    fact: 'Has the fastest winds measured on any planet.',
    elements: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574, 0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664] },
  { name: 'Pluto', kind: 'Dwarf planet', radiusKm: 1188.3, massEarths: 0.0022, rotationHours: 153.3, tiltDeg: 122.5, moons: 5,
    year: '248 years', temperature: 'about −230 °C', surface: 'rocky', colors: ['#c9b199', '#b39a82', '#dcc9b4', '#8f7a66'],
    fact: 'Its largest moon, Charon, is half its own diameter.',
    elements: [39.48211675, 0.2488273, 17.14001206, 238.92903833, 224.06891629, 110.30393684, -0.00031596, 0.0000517, 0.00004818, 145.20780515, -0.04062942, -0.01183482] },
];

// name, parent, orbit radius (km), period (days, negative = retrograde), radius (km), colours, fact
// prettier-ignore
const MOONS: [string, string, number, number, number, string[], string][] = [
  ['Moon', 'Earth', 384400, 27.3217, 1737.4, ['#c9c9c9', '#9d9d9d', '#7c7c7c', '#b9b9b9'], 'The only world beyond Earth that people have walked on.'],
  ['Phobos', 'Mars', 9376, 0.31891, 11.3, ['#8a7f76', '#7a7068', '#5f5750', '#958a80'], 'Orbits faster than Mars spins, and is slowly spiralling inwards. Really a 27 km potato, drawn here as a sphere.'],
  ['Deimos', 'Mars', 23463, 1.26244, 6.2, ['#a3978b', '#93887c', '#756b61', '#b0a59a'], 'Only about 12 km across. Drawn here as a sphere.'],
  ['Io', 'Jupiter', 421700, 1.769138, 1821.6, ['#e8d36a', '#e3cf5e', '#c98f3a', '#f1e6a0'], 'The most volcanically active body in the Solar System.'],
  ['Europa', 'Jupiter', 671034, 3.551181, 1560.8, ['#d9cdb8', '#e2d8c6', '#b08a66', '#efe8da'], 'An ice shell over a salt-water ocean with more water than Earth has.'],
  ['Ganymede', 'Jupiter', 1070412, 7.154553, 2634.1, ['#a59a8c', '#948a7d', '#6f675d', '#c2b8aa'], 'The largest moon in the Solar System, bigger than Mercury.'],
  ['Callisto', 'Jupiter', 1882709, 16.689018, 2410.3, ['#7a6f63', '#665c52', '#4c443c', '#978b7d'], 'One of the most heavily cratered surfaces known.'],
  ['Mimas', 'Saturn', 185539, 0.942422, 198.2, ['#cfcfcf', '#bdbdbd', '#9a9a9a', '#dedede'], 'One giant crater makes it look like the Death Star.'],
  ['Enceladus', 'Saturn', 237948, 1.370218, 252.1, ['#f2f5f8', '#eef2f6', '#d5dde6', '#ffffff'], 'Sprays water from an underground ocean out into space.'],
  ['Tethys', 'Saturn', 294619, 1.887802, 531.1, ['#d6d6d2', '#c6c6c2', '#a5a5a1', '#e4e4e0'], 'Almost entirely water ice.'],
  ['Dione', 'Saturn', 377396, 2.736915, 561.4, ['#c9c9c6', '#b9b9b6', '#96968f', '#dadad6'], 'Bright ice cliffs streak one hemisphere.'],
  ['Rhea', 'Saturn', 527108, 4.518212, 763.8, ['#c2c0bb', '#b2b0ab', '#908e89', '#d3d1cc'], "Saturn's second-largest moon."],
  ['Titan', 'Saturn', 1221870, 15.945421, 2574.7, ['#d9a441', '#dba945', '#c98f35', '#e3b85a'], 'The only moon with a thick atmosphere, and lakes of liquid methane.'],
  ['Iapetus', 'Saturn', 3560820, 79.3215, 734.5, ['#b8a88f', '#cfc4b0', '#4a3d30', '#e6dfd2'], 'One hemisphere is bright as snow, the other dark as coal.'],
  ['Miranda', 'Uranus', 129390, 1.413479, 235.8, ['#b9b9b9', '#a9a9a9', '#868686', '#cacaca'], 'Has cliffs about 20 km high.'],
  ['Ariel', 'Uranus', 191020, 2.520379, 578.9, ['#c6c2bd', '#b6b2ad', '#93908b', '#d6d2cd'], "The brightest of Uranus's moons."],
  ['Umbriel', 'Uranus', 266300, 4.144177, 584.7, ['#7d7b79', '#6d6b69', '#4f4d4c', '#8f8d8b'], "The darkest of Uranus's large moons."],
  ['Titania', 'Uranus', 435910, 8.705872, 788.4, ['#b3aca5', '#a39c95', '#807a74', '#c4bdb6'], "Uranus's largest moon."],
  ['Oberon', 'Uranus', 583520, 13.463239, 761.4, ['#a39a92', '#938a82', '#706861', '#b5aca4'], 'The outermost of the large Uranian moons.'],
  ['Triton', 'Neptune', 354759, -5.876854, 1353.4, ['#d8c2b8', '#d6c0b6', '#b99a8e', '#eadbd3'], 'Orbits backwards, so it was probably captured from the Kuiper belt.'],
  ['Charon', 'Pluto', 19591, 6.38723, 606.0, ['#a39a94', '#958c86', '#6e5a55', '#b9b0aa'], 'So large that Pluto and Charon orbit a point between them; drawn here orbiting Pluto.'],
];

for (const [name, parent, aKm, periodDays, radiusKm, colors, fact] of MOONS) {
  BODIES.push({
    name, radiusKm, colors, fact,
    kind: `Moon of ${parent}`,
    rotationHours: periodDays * 24, // tidally locked
    tiltDeg: name === 'Moon' ? 6.68 : 0,
    surface: name === 'Titan' ? 'bands' : 'rocky',
    orbit: { parent, aKm, periodDays },
  });
}

// name, type, label, radius (km), rotation (hours), colours, view distance (AU, 0 = close-up), origin, fact
// prettier-ignore
const SMALL: [string, 'comet' | 'asteroid' | 'spacecraft', string, number, number, string[], number, string, string][] = [
  ['Ceres', 'asteroid', 'Dwarf planet', 469.7, 9.07, ['#a8a39c', '#98938c', '#75716b', '#b8b3ac'], 0, 'Discovered 1801', 'The largest object in the asteroid belt, visited by the Dawn spacecraft.'],
  ['Vesta', 'asteroid', 'Asteroid', 262.7, 5.34, ['#b5aca0', '#a59c90', '#827a70', '#c5bcb0'], 0, 'Discovered 1807', 'The brightest asteroid, sometimes just visible to the naked eye. Drawn here as a sphere.'],
  ['Halley', 'comet', 'Comet', 5.5, 52.8, ['#9fd8e8', '#4a4642', '#35322f', '#5a5651'], 0, 'Recorded since 240 BC', 'Returns every 75 to 76 years. It is next closest to the Sun in July 2061.'],
  ['Encke', 'comet', 'Comet', 2.4, 11, ['#9fd8e8', '#4a4642', '#35322f', '#5a5651'], 0, 'Discovered 1786', 'Has the shortest period of any bright comet, 3.3 years.'],
  ['Churyumov-Gerasimenko', 'comet', 'Comet', 2.0, 12.4, ['#9fd8e8', '#4a4642', '#35322f', '#5a5651'], 0, 'Discovered 1969', 'The Rosetta spacecraft orbited it and set down the Philae lander in 2014.'],
  ['Hale-Bopp', 'comet', 'Comet', 30, 11.3, ['#9fd8e8', '#4a4642', '#35322f', '#5a5651'], 0, 'Discovered 1995', 'The great comet of 1997, visible to the naked eye for 18 months.'],
  ['Voyager 1', 'spacecraft', 'Spacecraft', 0.002, 0, ['#ff9d5c'], 0, 'Launched 1977', "The most distant human-made object. It left the Sun's bubble of solar wind in 2012."],
  ['Voyager 2', 'spacecraft', 'Spacecraft', 0.002, 0, ['#ff9d5c'], 0, 'Launched 1977', 'The only spacecraft to have visited Uranus and Neptune.'],
  ['Pioneer 10', 'spacecraft', 'Spacecraft', 0.002, 0, ['#ff9d5c'], 0, 'Launched 1972', 'The first spacecraft through the asteroid belt and past Jupiter. Contact was lost in 2003, so this is its predicted position.'],
  ['Pioneer 11', 'spacecraft', 'Spacecraft', 0.002, 0, ['#ff9d5c'], 0, 'Launched 1973', 'The first spacecraft to fly past Saturn. Contact was lost in 1995, so this is its predicted position.'],
  ['New Horizons', 'spacecraft', 'Spacecraft', 0.002, 0, ['#ff9d5c'], 0, 'Launched 2006', 'Flew past Pluto in 2015 and the Kuiper belt object Arrokoth in 2019.'],
  ['Parker Solar Probe', 'spacecraft', 'Spacecraft', 0.002, 0, ['#ff9d5c'], 0, 'Launched 2018', "The fastest object ever built. It dives to within 6.2 million km of the Sun's surface."],
  ['JWST', 'spacecraft', 'Space telescope', 0.0105, 0, ['#ff9d5c'], 0, 'Launched 2021', 'The James Webb Space Telescope circles a point 1.5 million km from Earth, on the side away from the Sun, to keep its mirror cold.'],
];

for (const [name, small, kind, radiusKm, rotationHours, colors, viewAU, since, fact] of SMALL) {
  BODIES.push({
    name, kind, radiusKm, colors, fact, small, since,
    rotationHours: rotationHours || 1e9,
    tiltDeg: 0,
    surface: 'rocky',
    viewAU: viewAU || undefined,
  });
}

// Spin poles (right-hand rule), as J2000 right ascension and declination in degrees.
// prettier-ignore
const POLES: Record<string, [number, number]> = {
  Sun: [286.13, 63.87], Mercury: [281.01, 61.41], Venus: [92.76, -67.16], Earth: [0, 90], Mars: [317.681, 52.887],
  Jupiter: [268.057, 64.495], Saturn: [40.589, 83.537], Uranus: [77.311, 15.175], Neptune: [299.36, 43.46],
  Pluto: [132.993, -6.163],
};

type MoonElements = { a: number; e: number; incl: number; node: number; peri: number; L: number; rate: number };
const MOON_ELEMENTS = moonData.moons as Record<string, MoonElements>;
const MOON_EPOCH_DAYS = moonData.epochJD - 2451545.0; // days from J2000

/** Evenly spaced position samples, ecliptic J2000, AU. */
type Track = { t0: number; step: number; geocentric: boolean; xyz: number[] };
const SMALL_ORBITS = smallData.orbits as Record<string, MoonElements>;
const SMALL_EPOCH_DAYS = smallData.epochJD - 2451545.0;
const TRACKS = smallData.tracks as unknown as Record<string, Track>;
const GM_SUN = 0.0002959122; // AU^3 / day^2

// Image maps in public/textures, by body name.
const TEXTURES: Record<string, string> = {
  Sun: 'sun', Mercury: 'mercury', Venus: 'venus_atmosphere', Earth: 'earth_daymap', Mars: 'mars',
  Jupiter: 'jupiter', Saturn: 'saturn', Uranus: 'uranus', Neptune: 'neptune', Moon: 'moon',
};

// ---------------------------------------------------------------- frames

// Equatorial (J2000) -> galactic -> scene (x, z, -y).
const EQ_TO_SCENE = (() => {
  // prettier-ignore
  const eqToGal = new THREE.Matrix3().set(
    -0.0548755604, -0.8734370902, -0.4838350155,
     0.4941094279, -0.44482963,    0.7469822445,
    -0.867666149,  -0.1980763734,  0.4559837762,
  );
  return new THREE.Matrix3().set(1, 0, 0, 0, 0, 1, 0, -1, 0).multiply(eqToGal);
})();

// Ecliptic (J2000) -> scene.
const ECL_TO_SCENE = (() => {
  const eps = 23.43928 * DEG;
  const eclToEq = new THREE.Matrix3().set(1, 0, 0, 0, Math.cos(eps), -Math.sin(eps), 0, Math.sin(eps), Math.cos(eps));
  return EQ_TO_SCENE.clone().multiply(eclToEq);
})();

const ECLIPTIC_NORTH = new THREE.Vector3(0, 0, 1).applyMatrix3(ECL_TO_SCENE).normalize();

function elementsAt(el: number[], centuries: number) {
  const v = (i: number) => el[i] + el[i + 6] * centuries;
  return { a: v(0), e: v(1), inc: v(2) * DEG, L: v(3) * DEG, peri: v(4) * DEG, node: v(5) * DEG };
}

/** Heliocentric position in scene axes (AU) for an eccentric anomaly E. */
function orbitPoint(o: ReturnType<typeof elementsAt>, E: number, out: THREE.Vector3) {
  const w = o.peri - o.node;
  const xp = o.a * (Math.cos(E) - o.e);
  const yp = o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(E);
  const [cw, sw, cn, sn, ci, si] = [Math.cos(w), Math.sin(w), Math.cos(o.node), Math.sin(o.node), Math.cos(o.inc), Math.sin(o.inc)];
  return out
    .set(
      (cw * cn - sw * sn * ci) * xp + (-sw * cn - cw * sn * ci) * yp,
      (cw * sn + sw * cn * ci) * xp + (-sw * sn + cw * cn * ci) * yp,
      sw * si * xp + cw * si * yp,
    )
    .applyMatrix3(ECL_TO_SCENE);
}

/** Geocentric position of the Moon in scene axes (AU): the main terms of the lunar theory. */
function moonPosition(days: number, out: THREE.Vector3) {
  const Mp = (134.963 + 13.064993 * days) * DEG; // Moon's mean anomaly
  const F = (93.272 + 13.22935 * days) * DEG; // argument of latitude
  const D = (297.85 + 12.190749 * days) * DEG; // elongation from the Sun
  const M = (357.529 + 0.98560028 * days) * DEG; // Sun's mean anomaly
  const lonOfDate =
    218.316 + 13.176396 * days + 6.289 * Math.sin(Mp) + 1.274 * Math.sin(2 * D - Mp) + 0.658 * Math.sin(2 * D) -
    0.186 * Math.sin(M) + 0.214 * Math.sin(2 * Mp) - 0.114 * Math.sin(2 * F);
  const lon = (lonOfDate - (1.3972 * days) / 36525) * DEG; // precess back to J2000
  const lat = (5.128 * Math.sin(F) + 0.281 * Math.sin(Mp + F) + 0.278 * Math.sin(Mp - F)) * DEG;
  const r = (385001 - 20905 * Math.cos(Mp) - 3699 * Math.cos(2 * D - Mp) - 2956 * Math.cos(2 * D)) / AU_KM;
  return out
    .set(r * Math.cos(lat) * Math.cos(lon), r * Math.cos(lat) * Math.sin(lon), r * Math.sin(lat))
    .applyMatrix3(ECL_TO_SCENE);
}

function moonOrbit(el: MoonElements, days: number, epochDays = MOON_EPOCH_DAYS) {
  return { a: el.a, e: el.e, inc: el.incl * DEG, L: (el.L + el.rate * (days - epochDays)) * DEG, peri: el.peri * DEG, node: el.node * DEG };
}

/** Position on a sampled track at a Julian date (smooth curve through the samples). False if outside it. */
function samplePosition(track: Track, jd: number, out: THREE.Vector3): boolean {
  const n = track.xyz.length / 3;
  const u = (jd - track.t0) / track.step;
  if (u < 0 || u > n - 1) return false;
  const i = Math.min(Math.floor(u), n - 2);
  const t = u - i;
  const p = track.xyz;
  const [a, b, c, d] = [Math.max(i - 1, 0) * 3, i * 3, (i + 1) * 3, Math.min(i + 2, n - 1) * 3];
  // Catmull-Rom weights.
  const w0 = (-t + 2 * t * t - t * t * t) / 2;
  const w1 = (2 - 5 * t * t + 3 * t * t * t) / 2;
  const w2 = (t + 4 * t * t - 3 * t * t * t) / 2;
  const w3 = (-t * t + t * t * t) / 2;
  out.set(
    w0 * p[a] + w1 * p[b] + w2 * p[c] + w3 * p[d],
    w0 * p[a + 1] + w1 * p[b + 1] + w2 * p[c + 1] + w3 * p[d + 1],
    w0 * p[a + 2] + w1 * p[b + 2] + w2 * p[c + 2] + w3 * p[d + 2],
  ).applyMatrix3(ECL_TO_SCENE);
  return true;
}

function positionAt(el: number[], ms: number, out: THREE.Vector3) {
  return keplerPosition(elementsAt(el, (ms - J2000_MS) / DAY_MS / 36525), out);
}

function keplerPosition(o: ReturnType<typeof elementsAt>, out: THREE.Vector3) {
  let M = (o.L - o.peri) % (2 * Math.PI);
  if (M > Math.PI) M -= 2 * Math.PI;
  if (M < -Math.PI) M += 2 * Math.PI;
  // Very stretched orbits (comets) need the safe starting point and more steps.
  let E = o.e > 0.8 ? Math.sign(M || 1) * Math.PI : M + o.e * Math.sin(M);
  for (let i = 0; i < (o.e > 0.8 ? 40 : 8); i++) E -= (E - o.e * Math.sin(E) - M) / (1 - o.e * Math.cos(E));
  return orbitPoint(o, E, out);
}

// ---------------------------------------------------------------- procedural surfaces

export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function surfaceTexture(def: BodyDef, seed: number): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const rand = rng(seed);
  const [, ...palette] = def.colors;
  ctx.fillStyle = palette[0];
  ctx.fillRect(0, 0, W, H);

  // Soft blotch, drawn three times so it wraps across the left/right seam.
  const blotch = (x: number, y: number, rx: number, ry: number, color: string, alpha: number) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    for (const dx of [-W, 0, W]) {
      ctx.beginPath();
      ctx.ellipse(x + dx, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  if (def.surface === 'bands') {
    // Latitude bands with a little streaky turbulence.
    let y = 0;
    while (y < H) {
      const h = 6 + rand() * 38;
      ctx.globalAlpha = 0.35 + rand() * 0.5;
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
      ctx.fillRect(0, y, W, h);
      y += h;
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < 500; i++) {
      blotch(rand() * W, rand() * H, 20 + rand() * 90, 1 + rand() * 3, palette[Math.floor(rand() * palette.length)], 0.18);
    }
    if (def.name === 'Jupiter') blotch(W * 0.3, H * 0.62, 46, 24, '#b5533a', 0.85);
  } else if (def.surface === 'sun') {
    for (let i = 0; i < 2500; i++) {
      blotch(rand() * W, rand() * H, 3 + rand() * 9, 3 + rand() * 9, palette[1 + Math.floor(rand() * 2)], 0.12);
    }
  } else {
    const land = palette.slice(1);
    const patches = def.surface === 'earth' ? 13 : 90;
    for (let i = 0; i < patches; i++) {
      // Each patch is a cluster of blotches, which reads as an irregular landmass or marking.
      const [cx, cy] = [rand() * W, H * (0.12 + rand() * 0.76)];
      const color = land[Math.floor(rand() * land.length)];
      const size = def.surface === 'earth' ? 30 + rand() * 60 : 8 + rand() * 40;
      for (let k = 0; k < 14; k++) {
        blotch(cx + (rand() - 0.5) * size * 2.4, cy + (rand() - 0.5) * size * 1.5, size * (0.3 + rand() * 0.6), size * (0.25 + rand() * 0.5), color, def.surface === 'earth' ? 0.75 : 0.3);
      }
    }
    if (def.surface === 'rocky') {
      for (let i = 0; i < 260; i++) blotch(rand() * W, rand() * H, 1.5 + rand() * 6, 1.5 + rand() * 6, palette[2], 0.35); // craters
    }
    if (def.surface === 'earth' || def.surface === 'mars') {
      const cap = def.surface === 'earth' ? 34 : 20;
      ctx.fillStyle = '#f4f7fb';
      ctx.fillRect(0, 0, W, cap);
      ctx.fillRect(0, H - cap, W, cap);
      for (let i = 0; i < 80; i++) blotch(rand() * W, rand() < 0.5 ? cap : H - cap, 20 + rand() * 30, 6 + rand() * 8, '#f4f7fb', 0.8);
    }
    if (def.surface === 'earth') {
      for (let i = 0; i < 220; i++) blotch(rand() * W, rand() * H, 20 + rand() * 70, 3 + rand() * 9, '#ffffff', 0.22); // clouds
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function ringMesh(loader: THREE.TextureLoader): THREE.Mesh {
  // Saturn's rings, in planet radii. Texture runs along the radius.
  const [inner, outer] = [1.11, 2.33];
  const geo = new THREE.RingGeometry(inner, outer, 160, 1);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (Math.hypot(pos.getX(i), pos.getY(i)) - inner) / (outer - inner), 0.5);
  }
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 4;
  const ctx = c.getContext('2d')!;
  const rand = rng(7);
  for (let x = 0; x < 512; x++) {
    const t = x / 512;
    let a = 0.35 + rand() * 0.45;
    if (t < 0.12) a *= 0.35; // faint C ring
    if (t > 0.71 && t < 0.76) a = 0.04; // Cassini division
    ctx.fillStyle = `rgba(${214 + rand() * 20}, ${196 + rand() * 20}, ${160 + rand() * 20}, ${a})`;
    ctx.fillRect(x, 0, 1, 4);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  loader.load('textures/saturn_ring_alpha.png', (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    material.map = tex;
    material.needsUpdate = true;
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = -Math.PI / 2; // into the planet's equatorial plane
  return mesh;
}

export function sprite(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, additive = false) {
  const c = document.createElement('canvas');
  c.width = w * 2;
  c.height = h * 2;
  const ctx = c.getContext('2d')!;
  ctx.scale(2, 2);
  draw(ctx);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }),
  );
  s.userData.px = [w, h];
  return s;
}

/** A lumpy, stretched comet nucleus (unit size), in place of a sphere. */
function nucleusGeometry(seed: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 64, 40);
  const rand = rng(seed);
  const waves = [[2.2, 0.2], [4, 0.11], [7, 0.05], [12, 0.025]].map(([freq, amp]) => ({
    freq, amp, phase: rand() * 6.28,
    dir: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
  }));
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let r = 1;
    for (const w of waves) r += w.amp * Math.sin(w.freq * v.dot(w.dir) + w.phase);
    r *= 1 - 0.22 * Math.exp(-v.x * v.x * 9); // a waist, so it reads as two lobes
    pos.setXYZ(i, v.x * r * 1.45, v.y * r * 0.85, v.z * r * 0.8);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * A simplified spacecraft model, about 1 unit in radius. Local -y faces the Sun
 * (the sunshield, heat shield or dish side).
 */
function spacecraftModel(name: string): THREE.Group {
  const g = new THREE.Group();
  const mat = (color: number, metalness = 0.3, emissive = 0.12) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness, emissive: color, emissiveIntensity: emissive, side: THREE.DoubleSide });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, 0, rz);
    g.add(mesh);
    return mesh;
  };
  const gold = mat(0xd9a520, 0.7, 0.25);
  const white = mat(0xe8e8e8);
  const dark = mat(0x3a3a40);
  const foil = mat(0xb9a7c9, 0.6);
  if (name === 'JWST') {
    // Five-layer kite-shaped sunshield, with the gold mirror standing on its cold side.
    const kite = new THREE.Shape([new THREE.Vector2(-1, 0), new THREE.Vector2(-0.25, 0.66), new THREE.Vector2(1, 0), new THREE.Vector2(-0.25, -0.66)]);
    for (let k = 0; k < 5; k++) add(new THREE.ShapeGeometry(kite), foil, 0, -0.04 * k, 0, Math.PI / 2).scale.setScalar(1 - 0.03 * k);
    add(new THREE.BoxGeometry(0.22, 0.14, 0.22), dark, 0, -0.27, 0);
    add(new THREE.BoxGeometry(0.5, 0.02, 0.2), mat(0x24345c), -0.45, -0.3, 0);
    // 18 hexagonal segments around a missing centre one.
    const hex = new THREE.CylinderGeometry(0.066, 0.066, 0.012, 6);
    const step = 0.066 * Math.sqrt(3) * 1.03;
    for (let q = -2; q <= 2; q++) for (let r = -2; r <= 2; r++) {
      if (Math.abs(q + r) > 2 || (q === 0 && r === 0)) continue;
      add(hex, gold, 0.1, 0.36 + step * (r + q / 2), step * q * 0.866, 0, Math.PI / 2);
    }
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.01, 12), gold, 0.62, 0.36, 0, 0, Math.PI / 2);
    for (const a of [Math.PI / 2, (Math.PI * 7) / 6, (Math.PI * 11) / 6]) {
      const from = new THREE.Vector3(0.1, 0.36 + 0.3 * Math.sin(a), 0.3 * Math.cos(a));
      const to = new THREE.Vector3(0.62, 0.36, 0);
      const strut = add(new THREE.CylinderGeometry(0.006, 0.006, from.distanceTo(to), 6), dark);
      strut.position.copy(from).add(to).multiplyScalar(0.5);
      strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
    }
  } else if (name === 'Parker Solar Probe') {
    add(new THREE.CylinderGeometry(0.75, 0.75, 0.08, 40), white, 0, -0.75, 0);
    add(new THREE.CylinderGeometry(0.2, 0.42, 0.45, 6), dark, 0, -0.45, 0);
    add(new THREE.CylinderGeometry(0.32, 0.32, 0.7, 6), mat(0x8a8a90), 0, 0.1, 0);
    for (const side of [-1, 1]) add(new THREE.BoxGeometry(0.6, 0.03, 0.3), mat(0x24345c), side * 0.6, 0.05, 0, 0, side * 0.5);
    add(new THREE.CylinderGeometry(0.012, 0.012, 1.1, 6), dark, 0, 0.95, 0);
  } else {
    // Voyager, Pioneer, New Horizons: a big dish on a small bus, with booms for the power source and instruments.
    add(new THREE.SphereGeometry(1.3, 40, 12, 0, Math.PI * 2, 0, 0.76), white, 0, 0.95, 0, Math.PI);
    add(new THREE.CylinderGeometry(0.02, 0.02, 0.45, 6), dark, 0, -0.5, 0);
    add(new THREE.CylinderGeometry(0.42, 0.42, 0.22, 10), gold, 0, 0.1, 0);
    add(new THREE.CylinderGeometry(0.015, 0.015, 1.5, 6), dark, 1.05, 0.15, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.09, 0.09, 0.6, 10), dark, 1.6, 0.15, 0, 0, Math.PI / 2);
    if (name !== 'New Horizons') {
      add(new THREE.CylinderGeometry(0.012, 0.012, 2.6, 6), mat(0x9a9aa0), -1.6, 0.15, 0.3, 0, Math.PI / 2);
      add(new THREE.BoxGeometry(0.3, 0.25, 0.25), dark, -0.2, 0.2, -0.7);
      add(new THREE.CylinderGeometry(0.015, 0.015, 0.7, 6), dark, -0.1, 0.15, -0.4, Math.PI / 2);
    }
  }
  return g;
}

/** A soft streak, bright at the left end, for comet tails. */
function tailTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(256, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 256; x++) {
    const u = x / 255;
    const v = (y - 31.5) / 31.5;
    const width = 0.12 + 0.88 * Math.sqrt(u); // fans out along its length
    const across = Math.exp(-((v / width) ** 2) * 3.5);
    const along = Math.pow(1 - u, 1.6) / (0.35 + width);
    const a = Math.min(1, across * along * 0.9);
    const i = (y * 256 + x) * 4;
    img.data[i] = 150 + 90 * (1 - u);
    img.data[i + 1] = 215 + 35 * (1 - u);
    img.data[i + 2] = 255;
    img.data[i + 3] = a * 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------- the system

export interface SolarBody {
  def: BodyDef;
  radiusAU: number;
  position: THREE.Vector3;
}

interface BodyState extends SolarBody {
  mesh: THREE.Mesh;
  pole: THREE.Vector3;
  base: THREE.Quaternion;
  spin: number;
  dot: THREE.Sprite;
  label: THREE.Sprite;
  pickable: boolean;
  /** Moons: orbit elements about the parent (none for Earth's Moon, which uses the lunar series). */
  orbit?: { parent: BodyState; aAU: number; el?: MoonElements; ring: THREE.LineLoop };
  /** Comets and asteroids: orbit about the Sun. */
  kepler?: MoonElements;
  /** Spacecraft: sampled path. */
  track?: Track;
  /** Orbit or flight path line for a small body. */
  path?: THREE.Line;
  /** Comets: tail and glow. */
  tail?: THREE.Mesh;
  coma?: THREE.Sprite;
  /** Outside the dates its track covers (before launch, or past the end of the prediction). */
  absent: boolean;
}

/** What the main view needs from a planetary system: ours, or one around another star. */
export interface PlanetarySystem {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  bodies: SolarBody[];
  /** The star and its planets, for the row of buttons. */
  planets: SolarBody[];
  smallBodies: SolarBody[];
  /** Camera distance (AU) for the arriving view, and for the whole-system view. */
  homeDistance: number;
  overviewDistance: number;
  moonsOf(body: SolarBody): SolarBody[];
  parentOf(body: SolarBody): SolarBody | undefined;
  focus(body: SolarBody, distance?: number): void;
  adopt(position: THREE.Vector3, quaternion: THREE.Quaternion): void;
  update(dt: number, pxPerUnit: number, aspect: number): void;
  pick(x: number, y: number, pxPerUnit: number): SolarBody | null;
  describe(body: SolarBody): string;
  readonly date: Date;
  readonly speed: number;
  setSpeed(daysPerSecond: number | null): void;
  setNow(): void;
  /** Free GPU memory and input listeners. Only systems made on demand have this. */
  dispose?(): void;
}

export function createSolarSystem(canvas: HTMLCanvasElement): PlanetarySystem {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 2e-11, 1e6);
  camera.up.copy(ECLIPTIC_NORTH); // orbit around the ecliptic pole, not the galactic one
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.zoomSpeed = 4;
  controls.maxDistance = 12500; // a little past where the star map takes over
  controls.enabled = false;

  scene.add(new THREE.AmbientLight(0xffffff, 0.04));
  const sunlight = new THREE.PointLight(0xffffff, 3.4, 0, 0); // no falloff, so Neptune is still lit
  scene.add(sunlight);

  let simMs = Date.now();
  let speedDays = 1; // simulated days per second
  // Auto: the clock runs faster the further out the camera is, so whatever is in view visibly moves:
  // about an hour a second beside a planet, a month a second across the inner system,
  // a year a second for the whole system.
  let autoSpeed = true;

  const sphere = new THREE.SphereGeometry(1, 64, 40);
  const sprites: THREE.Sprite[] = [];

  const loader = new THREE.TextureLoader();
  const byName = new Map<string, BodyState>();

  let tailMap: THREE.CanvasTexture | undefined;
  const hidden = new THREE.MeshBasicMaterial({ visible: false }); // spacecraft are a model hung on an unseen sphere
  const bodies: BodyState[] = BODIES.map((def, i) => {
    const radiusAU = def.radiusKm / AU_KM;
    const material =
      def.small === 'spacecraft'
        ? hidden
        : def.surface === 'sun'
        ? new THREE.MeshBasicMaterial({ map: surfaceTexture(def, 100 + i) })
        : new THREE.MeshStandardMaterial({ map: surfaceTexture(def, 100 + i), roughness: 1, metalness: 0 });
    if (TEXTURES[def.name]) {
      // Swap the procedural surface for the real map once it has loaded.
      loader.load(`textures/${TEXTURES[def.name]}.jpg`, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        material.map = tex;
        material.needsUpdate = true;
      });
    }
    const mesh = new THREE.Mesh(def.small === 'comet' ? nucleusGeometry(500 + i) : sphere, material);
    mesh.scale.setScalar(radiusAU);
    if (def.small === 'spacecraft') mesh.add(spacecraftModel(def.name));
    if (def.name === 'Saturn') mesh.add(ringMesh(loader));
    const parent = def.orbit && byName.get(def.orbit.parent);
    const el = MOON_ELEMENTS[def.name] as MoonElements | undefined;
    // Planets: the real spin pole. Moons: the normal of their orbit, since they are tidally locked.
    let pole: THREE.Vector3;
    if (POLES[def.name]) {
      const [ra, dec] = POLES[def.name].map((v) => v * DEG);
      pole = new THREE.Vector3(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)).applyMatrix3(EQ_TO_SCENE);
    } else if (el) {
      const [inc, node] = [el.incl * DEG, el.node * DEG];
      pole = new THREE.Vector3(Math.sin(inc) * Math.sin(node), -Math.sin(inc) * Math.cos(node), Math.cos(inc)).applyMatrix3(ECL_TO_SCENE);
    } else {
      pole = ECLIPTIC_NORTH.clone();
    }
    pole.normalize();
    // Local +x (the middle of the texture map) starts out pointing at the J2000 equinox for Earth,
    // so that turning by sidereal time puts Greenwich in the right place.
    const base = new THREE.Quaternion();
    if (def.name === 'Earth') {
      const [ex, ey, ez] = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)].map((v) => v.applyMatrix3(EQ_TO_SCENE));
      base.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ez, ey.negate()));
    } else {
      base.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pole);
    }
    scene.add(mesh);

    let orbit: BodyState['orbit'];
    if (parent && def.orbit) {
      const aAU = el ? el.a : def.orbit.aKm / AU_KM;
      // The drawn orbit: the real ellipse, or for our Moon a circle in the ecliptic at its mean distance.
      const shape = el ? moonOrbit(el, 0) : { a: aAU, e: 0, inc: 0, L: 0, peri: 0, node: 0 };
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < 180; k++) pts.push(orbitPoint(shape, (k / 180) * Math.PI * 2, new THREE.Vector3()));
      const ring = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x8fa3c4, transparent: true, opacity: 0.35, depthWrite: false }),
      );
      scene.add(ring);
      orbit = { parent, aAU, el, ring };
    }

    const dot = sprite(12, 12, (ctx) => {
      ctx.fillStyle = def.colors[0];
      ctx.beginPath();
      ctx.arc(6, 6, def.name === 'Sun' ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    });
    const label = sprite(def.name.length * 7.2 + 8, 18, (ctx) => {
      ctx.font = '12px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#dfe6f3';
      ctx.fillText(def.name, 4, 9);
    });
    label.center.set(-0.15, 0.5);
    scene.add(dot, label);
    sprites.push(dot, label);

    if (def.elements) {
      const o = elementsAt(def.elements, (simMs - J2000_MS) / DAY_MS / 36525);
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < 360; k++) pts.push(orbitPoint(o, (k / 360) * Math.PI * 2, new THREE.Vector3()));
      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: def.colors[0], transparent: true, opacity: 0.4, depthWrite: false }),
      );
      scene.add(line);
    }
    const state: BodyState = { def, radiusAU, position: new THREE.Vector3(), mesh, pole, base, spin: 0, dot, label, pickable: true, orbit, absent: false };
    if (def.small) {
      state.kepler = SMALL_ORBITS[def.name];
      state.track = TRACKS[def.name];
      const pts: THREE.Vector3[] = [];
      if (state.kepler) {
        const shape = moonOrbit(state.kepler, 0);
        for (let k = 0; k <= 720; k++) pts.push(orbitPoint(shape, (k / 720) * Math.PI * 2, new THREE.Vector3()));
      } else if (state.track) {
        const p = state.track.xyz;
        for (let k = 0; k < p.length; k += 3) pts.push(new THREE.Vector3(p[k], p[k + 1], p[k + 2]).applyMatrix3(ECL_TO_SCENE));
      }
      state.path = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: def.colors[0], transparent: true, opacity: 0.4, depthWrite: false }),
      );
      state.path.frustumCulled = false;
      scene.add(state.path);
      if (def.small === 'comet') {
        // A flat streak from the nucleus (local +x is along the tail), turned to face the camera each frame.
        const geo = new THREE.PlaneGeometry(1, 0.42).translate(0.5, 0, 0);
        state.tail = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: (tailMap ??= tailTexture()), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
        state.tail.frustumCulled = false;
        state.coma = sprite(64, 64, (ctx) => {
          const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
          g.addColorStop(0, 'rgba(225,250,255,0.95)');
          g.addColorStop(0.12, 'rgba(170,230,250,0.5)');
          g.addColorStop(0.45, 'rgba(120,200,240,0.12)');
          g.addColorStop(1, 'rgba(120,200,240,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 64, 64);
        }, true);
        scene.add(state.tail, state.coma);
        sprites.push(state.coma);
      }
    }
    byName.set(def.name, state);
    return state;
  });

  const sunGlow = sprite(
    64,
    64,
    (ctx) => {
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,246,214,1)');
      g.addColorStop(0.15, 'rgba(255,222,130,0.8)');
      g.addColorStop(0.5, 'rgba(255,190,70,0.16)');
      g.addColorStop(1, 'rgba(255,190,70,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    },
    true,
  );
  scene.add(sunGlow);
  sprites.push(sunGlow);

  // Landmarks for the long empty stretch beyond the planets. Illustrative, not catalogued objects.
  const kuiper = (() => {
    const rand = rng(31);
    const pts: number[] = [];
    const v = new THREE.Vector3();
    for (let i = 0; i < 3500; i++) {
      const a = 30 + 20 * Math.pow(rand(), 0.6); // 30 to 50 AU, denser towards the outer edge
      const inc = (rand() + rand() + rand() - 1.5) * 14 * DEG;
      orbitPoint({ a, e: rand() * 0.12, inc, L: 0, peri: rand() * 6.283, node: rand() * 6.283 }, rand() * 6.283, v);
      pts.push(v.x, v.y, v.z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x9fb2cc, size: 2.5, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false }));
    points.frustumCulled = false;
    scene.add(points);
    return points;
  })();
  const circle = { a: 1, e: 0, inc: 0, L: 0, peri: 0, node: 0 };
  const heliopause = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 240 }, (_, k) => orbitPoint({ ...circle, a: 120 }, (k / 240) * Math.PI * 2, new THREE.Vector3()))),
    new THREE.LineBasicMaterial({ color: 0x7fd0c0, transparent: true, opacity: 0.3, depthWrite: false }),
  );
  scene.add(heliopause);
  const landmarks = ([['Kuiper belt', 47, 0.9], ["Heliopause · edge of the Sun's wind (approximate)", 120, 2.2]] as const).map(([text, au, angle]) => {
    const label = sprite(text.length * 6.6 + 8, 18, (ctx) => {
      ctx.font = '12px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8fb0c8';
      ctx.fillText(text, 4, 9);
    });
    label.center.set(-0.05, 0.5);
    orbitPoint({ ...circle, a: au }, angle, label.position);
    scene.add(label);
    sprites.push(label);
    return { label, au };
  });

  let focused = bodies[0];
  let anim: { t: number; offset: THREE.Vector3; d0: number; d1: number } | null = null;
  const spinQ = new THREE.Quaternion();
  const Y = new THREE.Vector3(0, 1, 0);
  const X = new THREE.Vector3(1, 0, 0);
  const bx = new THREE.Vector3();
  const bz = new THREE.Vector3();
  const by = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const prevTarget = new THREE.Vector3();
  const dir = new THREE.Vector3();

  const earth = byName.get('Earth')!;

  function place() {
    // Days of Terrestrial Time since J2000; TT runs about 69 s ahead of UTC, which matters for the fastest moons.
    const days = (simMs - J2000_MS) / DAY_MS + 69.184 / 86400;
    for (const b of bodies) {
      // Parents come before their moons in the list.
      if (b.def.elements) positionAt(b.def.elements, simMs, b.position);
      else if (b.orbit) {
        if (b.orbit.el) keplerPosition(moonOrbit(b.orbit.el, days), b.position);
        else moonPosition(days, b.position);
        b.position.add(b.orbit.parent.position);
        b.orbit.ring.position.copy(b.orbit.parent.position);
      } else if (b.kepler) {
        keplerPosition(moonOrbit(b.kepler, days, SMALL_EPOCH_DAYS), b.position);
      } else if (b.track) {
        b.absent = !samplePosition(b.track, days + 2451545.0, b.position);
        if (b.track.geocentric) {
          b.position.add(earth.position);
          b.path!.position.copy(earth.position);
        }
      }
      b.mesh.position.copy(b.position);
    }
  }

  /** Fly to a body. With no distance given, go in for a close-up. */
  function focus(body: SolarBody, distance?: number) {
    const b = body as BodyState;
    anim = {
      t: 0,
      offset: controls.target.clone().sub(b.position),
      d0: Math.max(camera.position.distanceTo(controls.target), 1e-6),
      d1: distance ?? b.def.viewAU ?? b.radiusAU * (b.def.small === 'comet' ? 9 : b.def.small === 'spacecraft' ? 6 : 4.5),
    };
    focused = b;
  }

  /** Take over from the star map: same viewpoint (position in AU from the Sun), centred on the Sun. */
  function adopt(position: THREE.Vector3, quaternion: THREE.Quaternion) {
    place();
    focused = bodies[0];
    anim = null;
    controls.target.set(0, 0, 0);
    camera.position.copy(position);
    camera.quaternion.copy(quaternion);
  }

  function update(dt: number, pxPerUnit: number, aspect: number) {
    if (camera.aspect !== aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    if (autoSpeed) {
      const dist = camera.position.distanceTo(controls.target);
      // Steeper beyond the inner system: the outer planets take decades to go round.
      speedDays = Math.min(400, Math.max(0.03, 32 * Math.pow(dist / 10.8, dist > 10.8 ? 1.7 : 0.6)));
    }
    const stepDays = dt * speedDays;
    simMs += stepDays * DAY_MS;
    place();

    // Keep the camera riding along with whatever it is looking at.
    prevTarget.copy(controls.target);
    if (anim) {
      anim.t = Math.min(1, anim.t + dt / 1.6);
      const k = anim.t * anim.t * (3 - 2 * anim.t);
      dir.copy(camera.position).sub(prevTarget).normalize();
      const dist = Math.exp(Math.log(anim.d0) + (Math.log(anim.d1) - Math.log(anim.d0)) * k);
      controls.target.copy(focused.position).addScaledVector(anim.offset, 1 - k);
      camera.position.copy(controls.target).addScaledVector(dir, dist);
      if (anim.t >= 1) anim = null;
    } else {
      camera.position.add(dir.copy(focused.position).sub(prevTarget));
      controls.target.copy(focused.position);
    }
    // Far out, "up" swings from the ecliptic pole to the galactic pole, to match the star map.
    const far = THREE.MathUtils.smoothstep(Math.log(camera.position.distanceTo(controls.target)), Math.log(300), Math.log(6000));
    camera.up.copy(ECLIPTIC_NORTH).lerp(Y, far).normalize();
    const internals = controls as unknown as { _quat: THREE.Quaternion; _quatInverse: THREE.Quaternion };
    internals._quat.setFromUnitVectors(camera.up, Y);
    internals._quatInverse.copy(internals._quat).invert();
    controls.minDistance = focused.def.viewAU ? focused.def.viewAU * 0.02 : focused.radiusAU * (focused.def.small ? 2.2 : 1.25);
    controls.update();

    for (const b of bodies) {
      if (b.orbit) {
        // Tidally locked: the middle of the map (local +x) always faces the planet.
        bx.copy(b.orbit.parent.position).sub(b.position);
        bx.addScaledVector(b.pole, -bx.dot(b.pole)).normalize();
        b.mesh.quaternion.setFromRotationMatrix(basis.makeBasis(bx, b.pole, bz.crossVectors(bx, b.pole)));
      } else {
        if (b.def.name === 'Earth' && Math.abs(speedDays) <= 1) {
          // Greenwich mean sidereal time: the real rotation, so day and night are in the right place.
          b.spin = ((280.46061837 + 360.98564736629 * ((simMs - J2000_MS) / DAY_MS)) % 360) * DEG;
        } else {
          // Cap the spin so fast-forwarding does not turn the planets into a blur.
          b.spin += ((Math.min(Math.abs(stepDays), 0.01) * Math.sign(stepDays) * 24) / b.def.rotationHours) * Math.PI * 2;
        }
        b.mesh.quaternion.copy(b.base).multiply(spinQ.setFromAxisAngle(Y, b.spin));
        // Spacecraft keep their shield or dish towards the Sun.
        if (b.def.small === 'spacecraft') b.mesh.quaternion.setFromUnitVectors(Y, dir.copy(b.position).normalize());
      }
      const apparentPx = (b.radiusAU * pxPerUnit) / camera.position.distanceTo(b.position);
      b.dot.position.copy(b.position);
      b.label.position.copy(b.position);
      // Moons only appear once their orbit is big enough on screen to tell them from the planet.
      let shown = !b.absent;
      const sunPx = pxPerUnit / camera.position.length(); // pixels per AU at the Sun
      // Planets drop out once their orbit is too small on screen to tell them apart.
      if (b.def.elements) shown = b === focused || b.def.elements[0] * sunPx > 14;
      else if (b.orbit) shown = (b.orbit.aAU * pxPerUnit) / camera.position.distanceTo(b.orbit.parent.position) > 22;
      else if (b.track?.geocentric) shown &&= b === focused || (0.01 * pxPerUnit) / camera.position.distanceTo(earth.position) > 22;
      // Small bodies only appear once they are clear of the crowd around the Sun.
      else if (b.def.small) shown &&= b === focused || b.position.length() * sunPx > 45;
      if (b.orbit) b.orbit.ring.visible = shown;
      if (b.path) {
        // Deep-space flight paths and orbits are always drawn; the tangled ones only when in focus.
        const tangled = b.track && (b.track.geocentric || b.track.step < 5);
        b.path.visible = shown && (!tangled || b === focused);
        (b.path.material as THREE.LineBasicMaterial).opacity = b === focused ? 0.75 : 0.3;
      }
      if (b.tail && b.coma) {
        // The tail points away from the Sun. It is real-sized near the Sun, and never shorter than a
        // set length on screen, so a comet still looks like one far out (where a real one is bare rock).
        const r = b.position.length();
        const strength = Math.max(b === focused ? 0.65 : 0.35, Math.min(1, 1.5 / (r * r)));
        const camDist = camera.position.distanceTo(b.position);
        const px = camDist / pxPerUnit; // AU per pixel at the comet
        const length = THREE.MathUtils.clamp(0.9 * Math.min(1, 1.5 / (r * r)), (b === focused ? 330 : 30) * px, 520 * px);
        b.tail.visible = b.coma.visible = shown;
        b.tail.position.copy(b.position);
        bx.copy(b.position).normalize();
        bz.copy(camera.position).sub(b.position);
        bz.addScaledVector(bx, -bz.dot(bx)).normalize();
        b.tail.quaternion.setFromRotationMatrix(basis.makeBasis(bx, by.crossVectors(bz, bx), bz));
        b.tail.scale.setScalar(length);
        (b.tail.material as THREE.MeshBasicMaterial).opacity = strength;
        b.coma.position.copy(b.position);
        // In a close-up the glow wraps the nucleus without hiding it.
        const comaPx = Math.max(b === focused ? 64 : 30, apparentPx * 7);
        b.coma.userData.px = [comaPx, comaPx];
        b.coma.material.opacity = strength * (apparentPx > 8 ? 0.8 : 1);
      }
      b.dot.visible = shown && apparentPx < 3.5 && b.def.name !== 'Sun';
      b.label.visible = shown && apparentPx < 14;
      b.pickable = shown || apparentPx > 3;
      if (b.def.name === 'Sun') {
        sunGlow.visible = apparentPx < 20;
      }
    }
    const sunPx = pxPerUnit / camera.position.length();
    (kuiper.material as THREE.PointsMaterial).opacity =
      0.45 * THREE.MathUtils.smoothstep(camera.position.length(), 8, 40) * THREE.MathUtils.clamp((sunPx * 50) / 200, 0.15, 1);
    kuiper.visible = sunPx * 50 > 6;
    heliopause.visible = sunPx * 120 > 6;
    for (const { label, au } of landmarks) label.visible = au * sunPx > 70 && au * sunPx < 3000;
    // The Sun's glow shrinks to the size of the star map's Sun marker by the time that takes over.
    const glowPx = 64 - 28 * THREE.MathUtils.smoothstep(Math.log(camera.position.length()), Math.log(50), Math.log(8000));
    sunGlow.userData.px = [glowPx, glowPx];
    for (const s of sprites) {
      const [w, h] = s.userData.px as number[];
      s.scale.set(w / pxPerUnit, h / pxPerUnit, 1);
    }
  }

  const projected = new THREE.Vector3();
  /** The body drawn under a screen point (CSS px), if any. */
  function pick(x: number, y: number, pxPerUnit: number): SolarBody | null {
    let best: BodyState | null = null;
    let bestD = Infinity;
    for (const b of bodies) {
      if (!b.pickable) continue;
      projected.copy(b.position).project(camera);
      if (projected.z > 1) continue; // behind the camera
      const sx = (projected.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (1 - (projected.y * 0.5 + 0.5)) * window.innerHeight;
      const d = Math.hypot(sx - x, sy - y);
      const reach = Math.max(14, (b.radiusAU * pxPerUnit) / camera.position.distanceTo(b.position));
      if (d < reach && d < bestD) {
        best = b;
        bestD = d;
      }
    }
    return best;
  }

  function describe(body: SolarBody): string {
    const d = body.def;
    const au = body.position.length();
    const lightMin = (au * 499.005) / 60;
    const rows: [string, string][] = [];
    if (d.elements) {
      rows.push(['Distance from Sun', `${au.toFixed(au < 10 ? 3 : 2)} AU · ${((au * AU_KM) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 0 })} million km`]);
      rows.push(['Sunlight takes', lightMin < 90 ? `${lightMin.toFixed(1)} minutes` : `${(lightMin / 60).toFixed(1)} hours`]);
    }
    const st = body as BodyState;
    if (d.small) {
      const jd = (simMs - J2000_MS) / DAY_MS + 2451545.0;
      const fromEarth = body.position.distanceTo(earth.position);
      const dist = (v: number) => (v < 0.1 ? `${Math.round(v * AU_KM).toLocaleString()} km` : `${v.toFixed(v < 10 ? 3 : 1)} AU`);
      if (!st.track?.geocentric) rows.push(['Distance from Sun', dist(au)]);
      rows.push(['Distance from Earth', dist(fromEarth)]);
      let kms: number;
      if (st.kepler) kms = (Math.sqrt(GM_SUN * (2 / au - 1 / st.kepler.a)) * AU_KM) / 86400;
      else {
        const h = st.track!.step / 4;
        const [p0, p1] = [new THREE.Vector3(), new THREE.Vector3()];
        samplePosition(st.track!, jd - h, p0);
        samplePosition(st.track!, jd + h, p1);
        kms = (p0.distanceTo(p1) * AU_KM) / (2 * h * 86400);
      }
      if (Number.isFinite(kms)) rows.push([st.track?.geocentric ? 'Speed relative to Earth' : 'Speed', `${kms.toFixed(kms < 10 ? 2 : 1)} km/s`]);
      const lightMinEarth = (fromEarth * 499.005) / 60;
      if (d.small === 'spacecraft') {
        rows.push(['Radio signal takes', lightMinEarth < 1.5 ? `${(lightMinEarth * 60).toFixed(1)} seconds` : lightMinEarth < 90 ? `${lightMinEarth.toFixed(1)} minutes` : `${(lightMinEarth / 60).toFixed(1)} hours`]);
      }
      if (st.kepler) {
        const yr = 360 / st.kepler.rate / 365.25;
        rows.push(['Orbit takes', `${yr.toFixed(yr < 100 ? 1 : 0)} years`]);
      }
      if (d.since) rows.push([d.since.split(' ')[0], d.since.split(' ').slice(1).join(' ')]);
    }
    if (d.orbit) {
      const period = Math.abs(d.orbit.periodDays);
      const parent = (body as BodyState).orbit!.parent;
      const km = body.position.distanceTo(parent.position) * AU_KM;
      rows.push([`Distance from ${d.orbit.parent}`, `${Math.round(km).toLocaleString()} km`]);
      rows.push(['Orbit takes', (period < 2 ? `${(period * 24).toFixed(1)} hours` : `${period.toFixed(1)} days`) + (d.orbit.periodDays < 0 ? ' (backwards)' : '')]);
    }
    if (d.small !== 'spacecraft') rows.push(['Radius', `${d.radiusKm.toLocaleString()} km`]);
    if (d.massEarths !== undefined) rows.push(['Mass', `${d.massEarths.toLocaleString()} × Earth`]);
    if (!d.orbit && d.small !== 'spacecraft') {
      rows.push(['Rotation', d.rotationHours < 48 ? `${d.rotationHours} hours` : `${(d.rotationHours / 24).toFixed(1)} days`]);
      if (!d.small) rows.push(['Axial tilt', `${d.tiltDeg}°`]);
    }
    if (d.year) rows.push(['Year', d.year]);
    if (d.moons !== undefined) rows.push(['Known moons', String(d.moons)]);
    if (d.temperature) rows.push(['Temperature', d.temperature]);
    return (
      `<h2>${d.name}</h2><p class="note" style="margin:0 0 6px">${d.kind}</p>` +
      `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` +
      `<p class="note">${d.fact}</p>` +
      (st.absent ? '<p class="note">Not in flight on this date.</p>' : '') +
      (d.small === 'comet' && au > 4 ? '<p class="note">The tail is drawn for show. This far from the Sun a real comet is bare, dark rock.</p>' : '') +
      (d.small === 'spacecraft' ? '<p class="note">Simplified model, not to exact shape.</p>' : '')
    );
  }

  return {
    scene,
    camera,
    controls,
    bodies: bodies as SolarBody[],
    /** The Sun, planets and Pluto. */
    planets: bodies.filter((b) => !b.orbit && !b.def.small) as SolarBody[],
    /** Comets, asteroids and spacecraft. */
    smallBodies: bodies.filter((b) => b.def.small) as SolarBody[],
    homeDistance: 11,
    overviewDistance: 45,
    moonsOf(body: SolarBody): SolarBody[] {
      return bodies.filter((b) => b.orbit?.parent === body);
    },
    parentOf(body: SolarBody): SolarBody | undefined {
      return (body as BodyState).orbit?.parent;
    },
    focus,
    adopt,
    update,
    pick,
    describe,
    get date() {
      return new Date(simMs);
    },
    /** Simulated days per second right now. */
    get speed() {
      return speedDays;
    },
    /** Days per second, or null to match the speed to the zoom level. */
    setSpeed(daysPerSecond: number | null) {
      autoSpeed = daysPerSecond === null;
      if (daysPerSecond !== null) speedDays = daysPerSecond;
    },
    setNow() {
      simMs = Date.now();
    },
  };
}
