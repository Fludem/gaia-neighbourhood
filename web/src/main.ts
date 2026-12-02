import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadStars, type Stars } from './data';
import { createSolarSystem, type PlanetarySystem, type SolarBody } from './solar';
import { createExoSystem, type ExoHost } from './exosystem';

const PC_TO_LY = 3.26156;
const FOV = 55;
const MIN_POINT_PX = 3; // smallest drawn star diameter, CSS px
const MAX_POINT_PX = 90;
const RING_RADII = [10, 25, 50, 100];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- scene

const canvas = $<HTMLCanvasElement>('scene');
// The log depth buffer is for the Solar System view, which spans planet surfaces to Pluto's orbit.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.autoClear = false;
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x02030a);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.005, 5000);
camera.position.set(60, 70, 170);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 0.03;
controls.zoomSpeed = 4; // the zoom runs from 100 pc down to a planet's surface
controls.maxDistance = 1500;

/** CSS pixels covered by one parsec at a distance of one parsec. */
let pxPerUnit = 1;

// Sprites that keep a fixed on-screen size (labels, markers).
const screenSprites: { sprite: THREE.Sprite; w: number; h: number }[] = [];

function canvasSprite(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, additive = false) {
  const c = document.createElement('canvas');
  c.width = w * 2;
  c.height = h * 2;
  const ctx = c.getContext('2d')!;
  ctx.scale(2, 2);
  draw(ctx);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      sizeAttenuation: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }),
  );
  screenSprites.push({ sprite, w, h });
  return sprite;
}

function textSprite(text: string, color: string) {
  const w = text.length * 7.2 + 8;
  const sprite = canvasSprite(w, 18, (ctx) => {
    ctx.font = '12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, 4, 9);
  });
  sprite.center.set(-0.12, 0.5); // sit just to the right of the anchor point
  return sprite;
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  pxPerUnit = h / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  for (const { sprite, w: sw, h: sh } of screenSprites) {
    sprite.scale.set(sw / pxPerUnit, sh / pxPerUnit, 1);
  }
  if (starMaterial) {
    const dpr = renderer.getPixelRatio();
    starMaterial.uniforms.uPxPerUnit.value = pxPerUnit * dpr;
    starMaterial.uniforms.uMinPx.value = MIN_POINT_PX * dpr;
    starMaterial.uniforms.uMaxPx.value = MAX_POINT_PX * dpr;
  }
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- Sun

const sun = canvasSprite(
  36,
  36,
  (ctx) => {
    const g = ctx.createRadialGradient(18, 18, 0, 18, 18, 18);
    g.addColorStop(0, 'rgba(255,250,225,1)');
    g.addColorStop(0.18, 'rgba(255,225,130,0.9)');
    g.addColorStop(0.5, 'rgba(255,190,70,0.22)');
    g.addColorStop(1, 'rgba(255,190,70,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 36, 36);
  },
  true,
);
const sunLabel = textSprite('Sun', '#ffe9a8');
scene.add(sun, sunLabel);

// ---------------------------------------------------------------- grid

const grid = new THREE.Group();
{
  const lineMat = new THREE.LineBasicMaterial({ color: 0x6f9be8, transparent: true, opacity: 0.75, depthTest: false });
  const faintMat = new THREE.LineBasicMaterial({ color: 0x6f9be8, transparent: true, opacity: 0.2, depthTest: false });

  for (const r of RING_RADII) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }
    grid.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
    const label = textSprite(`${r} pc`, '#7f9fd6');
    label.position.set(0, 0, r);
    grid.add(label);
  }

  // Square grid every 10 pc, clipped to the 100 pc circle.
  const seg: THREE.Vector3[] = [];
  for (let v = -100; v <= 100; v += 10) {
    const half = Math.sqrt(100 * 100 - v * v);
    seg.push(new THREE.Vector3(v, 0, -half), new THREE.Vector3(v, 0, half));
    seg.push(new THREE.Vector3(-half, 0, v), new THREE.Vector3(half, 0, v));
  }
  grid.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(seg), faintMat));

  // +x is the direction of the galactic centre.
  const gc = textSprite('to galactic centre →', '#7f9fd6');
  gc.position.set(104, 0, 0);
  grid.add(gc);
}
grid.renderOrder = 1; // draw over the stars so the rings stay readable
grid.traverse((o) => (o.renderOrder = 1));
scene.add(grid);

type Fading = THREE.Material & { opacity: number };
const gridMaterials = new Map<Fading, number>(); // material -> full opacity
grid.traverse((o) => {
  const m = (o as THREE.Line).material as Fading | undefined;
  if (m) gridMaterials.set(m, m.opacity);
});

// ---------------------------------------------------------------- Oort cloud

// An illustrative shell of comets from about 2,000 to 100,000 AU. Nobody has seen it directly.
const AU_PER_PC = 206264.806;
const oort = (() => {
  const pts: number[] = [];
  for (let i = 0; i < 6000; i++) {
    const r = (2000 * Math.pow(50, Math.pow(Math.random(), 1.3))) / AU_PER_PC;
    const z = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const k = Math.sqrt(1 - z * z);
    pts.push(r * k * Math.cos(a), r * z, r * k * Math.sin(a));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const points = new THREE.Points(
    geo,
    new THREE.PointsMaterial({ color: 0x8fb0c8, size: 2.5, sizeAttenuation: false, transparent: true, opacity: 0, depthTest: false, depthWrite: false }),
  );
  points.frustumCulled = false;
  return points;
})();
const oortLabel = textSprite('Oort cloud (illustrative)', '#8fb0c8');
oortLabel.position.set(0, 0.22, 0);
scene.add(oort, oortLabel);

// ---------------------------------------------------------------- stars

let stars: Stars | null = null;
let starMaterial: THREE.ShaderMaterial | null = null;
let glowRadius: Float32Array = new Float32Array(0); // per-star glow radius, pc
let radiusAttribute: THREE.BufferAttribute | null = null;
let years = 0;
let glowScale = 1; // shrinks the glows in sky view, where nearby stars would otherwise be huge

const vertexShader = /* glsl */ `
  attribute vec3 velocity;
  attribute vec3 color;
  attribute float radius;
  uniform float uYears;
  uniform float uPxPerUnit;
  uniform float uGlow;
  uniform float uMinPx;
  uniform float uMaxPx;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position + velocity * uYears, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = 2.0 * radius * uGlow * uPxPerUnit / max(-mv.z, 1e-4);
    gl_PointSize = clamp(px, uMinPx, uMaxPx);
    // Stars too small to resolve stay at the minimum size and dim instead.
    vAlpha = mix(0.16, 1.0, sqrt(clamp(px / uMinPx, 0.0, 1.0)));
    vColor = color;
    // Radius 0 hides a star: the one whose planetary system is being drawn in its place.
    if (radius <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 14.0);
    float halo = exp(-d * d * 3.5) * 0.35;
    float edge = 1.0 - smoothstep(0.75, 1.0, d);
    gl_FragColor = vec4(vColor, (core + halo) * edge * vAlpha);
  }
`;

function buildStars(s: Stars) {
  // Glow radius grows slowly with luminosity so giants stand out without
  // swamping the red dwarfs that make up most of the sample.
  glowRadius = new Float32Array(s.count);
  for (let i = 0; i < s.count; i++) {
    const lum = Math.pow(10, -0.4 * (s.absMag[i] - 4.83)); // solar units
    glowRadius[i] = 0.05 * Math.pow(lum, 0.22);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(s.position, 3));
  geo.setAttribute('velocity', new THREE.BufferAttribute(s.velocity, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(s.rgb, 3, true));
  radiusAttribute = new THREE.BufferAttribute(glowRadius, 1);
  geo.setAttribute('radius', radiusAttribute);

  starMaterial = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uYears: { value: 0 },
      uPxPerUnit: { value: 1 },
      uGlow: { value: 1 },
      uMinPx: { value: 1 },
      uMaxPx: { value: 1 },
    },
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });

  const points = new THREE.Points(geo, starMaterial);
  points.frustumCulled = false; // stars move with the time slider
  scene.add(points);
  resize();
}

function starPosition(i: number, out: THREE.Vector3) {
  const s = stars!;
  return out.set(
    s.position[3 * i] + s.velocity[3 * i] * years,
    s.position[3 * i + 1] + s.velocity[3 * i + 1] * years,
    s.position[3 * i + 2] + s.velocity[3 * i + 2] * years,
  );
}

// ---------------------------------------------------------------- picking

const mvp = new THREE.Matrix4();

/** Index of the star drawn under a screen point (CSS px), or -1. */
function pick(mx: number, my: number): number {
  if (!stars) return -1;
  const { position: p, velocity: v, count } = stars;
  const w2 = window.innerWidth / 2;
  const h2 = window.innerHeight / 2;
  camera.updateMatrixWorld();
  mvp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const e = mvp.elements;
  const reach = 6; // px of slack around a star's drawn disc
  const maxR = MAX_POINT_PX / 2 + reach;

  let best = -1;
  let bestGap = Infinity;
  let bestW = Infinity;
  for (let i = 0, j = 0; i < count; i++, j += 3) {
    const x = p[j] + v[j] * years;
    const y = p[j + 1] + v[j + 1] * years;
    const z = p[j + 2] + v[j + 2] * years;
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (w <= 0.005) continue;
    const dx = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w) * w2 + w2 - mx;
    if (dx > maxR || dx < -maxR) continue;
    const dy = h2 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / w) * h2 - my;
    if (dy > maxR || dy < -maxR) continue;
    const drawn = Math.min(Math.max((2 * glowRadius[i] * glowScale * pxPerUnit) / w, MIN_POINT_PX), MAX_POINT_PX) / 2;
    const gap = Math.max(0, Math.sqrt(dx * dx + dy * dy) - drawn * 0.6);
    if (gap > reach) continue;
    // Nearest to the cursor wins; among overlapping discs, the closer star.
    if (gap < bestGap || (gap === bestGap && w < bestW)) {
      best = i;
      bestGap = gap;
      bestW = w;
    }
  }
  return best;
}

// ---------------------------------------------------------------- selection + info

const info = $('info');
const tooltip = $('tooltip');
let selected = -1;
let hovered = -1;

const ring = canvasSprite(30, 30, (ctx) => {
  ctx.strokeStyle = 'rgba(140,200,255,0.95)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(15, 15, 12, 0, Math.PI * 2);
  ctx.stroke();
});
ring.visible = false;
scene.add(ring);

const nameOf = new Map<number, string>();
const fromSimbad = new Set<number>();

const fmt = (v: number, digits: number) => (Number.isNaN(v) ? '—' : v.toFixed(digits));

function describe(i: number, full: boolean): string {
  const s = stars!;
  const d = Math.hypot(s.position[3 * i], s.position[3 * i + 1], s.position[3 * i + 2]);
  const [r, g, b] = [s.rgb[3 * i], s.rgb[3 * i + 1], s.rgb[3 * i + 2]];
  const rows = [
    ['Distance', `${d.toFixed(2)} pc · ${(d * PC_TO_LY).toFixed(1)} ly`],
    ['Abs. mag (G)', fmt(s.absMag[i], 2)],
    ['Colour (BP−RP)', `<span class="swatch" style="background:rgb(${r},${g},${b})"></span>${fmt(s.bpRp[i], 3)}`],
  ];
  if (full) {
    rows.splice(1, 0, ['Apparent mag (G)', fmt(s.gMag[i], 2)]);
    rows.push(['Radial velocity', Number.isNaN(s.rv[i]) ? 'not measured' : `${s.rv[i].toFixed(1)} km/s`]);
  }
  const host = hostOf.get(i);
  if (host) rows.push(['Known planets', String(host.planets.length)]);
  const release = s.meta.table.includes('dr4') ? 'DR4' : 'DR3';
  const name = nameOf.get(i);
  const inGaia = s.sourceId[i] > 0n;
  const gaiaId = inGaia ? `Gaia ${release} ${s.sourceId[i]}` : `Not in Gaia ${release}`;
  const dl = `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  if (!full) return `<strong>${name ?? s.sourceId[i]}</strong>${dl}`;
  return (
    `<h2>${name ?? gaiaId}</h2>` +
    (name ? `<p class="note" style="margin:0 0 6px">${gaiaId}</p>` : '') +
    dl +
    (fromSimbad.has(i)
      ? '<p class="note">Too bright for a good Gaia measurement; position, motion and brightness are from SIMBAD.</p>'
      : '') +
    (sky?.index === i ? '' : '<button type="button" data-action="sky">View sky from here</button>') +
    (host ? ' <button type="button" data-action="system">View planetary system</button>' : '')
  );
}

function select(i: number) {
  selected = i;
  info.hidden = i < 0;
  if (i >= 0) info.innerHTML = describe(i, true);
}

// ---------------------------------------------------------------- pointer

let pointer: { x: number; y: number } | null = null;
let pointerDirty = false;
let downAt: { x: number; y: number } | null = null;

canvas.addEventListener('pointermove', (ev) => {
  if (sky && downAt && pointer && ev.buttons & 1) {
    // Grab-the-sky: the view follows the drag, scaled so the sky tracks the cursor.
    const k = THREE.MathUtils.degToRad(camera.fov) / window.innerHeight;
    sky.yaw += (ev.clientX - pointer.x) * k;
    sky.pitch = THREE.MathUtils.clamp(sky.pitch + (ev.clientY - pointer.y) * k, -1.55, 1.55);
  }
  pointer = { x: ev.clientX, y: ev.clientY };
  pointerDirty = true;
});
canvas.addEventListener(
  'wheel',
  (ev) => {
    if (!sky) return;
    ev.preventDefault();
    camera.fov = THREE.MathUtils.clamp(camera.fov * Math.exp(ev.deltaY * 0.0015), 4, 100);
    resize();
  },
  { passive: false },
);
canvas.addEventListener('pointerleave', () => {
  pointer = null;
  hovered = -1;
  tooltip.hidden = true;
});
canvas.addEventListener('pointerdown', (ev) => {
  downAt = { x: ev.clientX, y: ev.clientY };
});
canvas.addEventListener('pointerup', (ev) => {
  // Only a click (not the end of a drag) selects.
  if (downAt && Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) < 4 && ev.button === 0) {
    if (solarOn) {
      const body = system.pick(ev.clientX, ev.clientY, pxPerUnit);
      if (body) focusBody(body);
    } else {
      select(pick(ev.clientX, ev.clientY));
    }
  }
  downAt = null;
});

function updateHover() {
  if (!pointerDirty || !pointer) return;
  pointerDirty = false;
  const dragging = downAt !== null;
  if (solarOn) {
    hovered = -1;
    tooltip.hidden = true;
    canvas.style.cursor = !dragging && system.pick(pointer.x, pointer.y, pxPerUnit) ? 'pointer' : '';
    return;
  }
  hovered = dragging ? -1 : pick(pointer.x, pointer.y);
  canvas.style.cursor = hovered >= 0 ? 'pointer' : '';
  tooltip.hidden = hovered < 0;
  if (hovered >= 0) {
    tooltip.innerHTML = describe(hovered, false);
    const flip = pointer.x > window.innerWidth - 260;
    tooltip.style.left = flip ? '' : `${pointer.x + 16}px`;
    tooltip.style.right = flip ? `${window.innerWidth - pointer.x + 16}px` : '';
    tooltip.style.top = `${Math.min(pointer.y + 14, window.innerHeight - 90)}px`;
  }
}

// ---------------------------------------------------------------- fly keys + jump

const keys = new Set<string>();
const typing = () => document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'text';
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (solarOn) leaveSolar();
    else if (sky) exitSky();
    else select(-1);
    (document.activeElement as HTMLElement | null)?.blur();
    return;
  }
  if (!typing() && !ev.metaKey && !ev.ctrlKey) keys.add(ev.code);
});
window.addEventListener('keyup', (ev) => keys.delete(ev.code));
window.addEventListener('blur', () => keys.clear());

const fwd = new THREE.Vector3();
const right = new THREE.Vector3();
const move = new THREE.Vector3();

function fly(dt: number) {
  const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  const u = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
  if (sky || solarOn || (!f && !r && !u)) return;
  jump = null;
  camera.getWorldDirection(fwd);
  right.crossVectors(fwd, camera.up).normalize();
  const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 4 : 1;
  const speed = Math.max(camera.position.distanceTo(controls.target), 1.5) * 0.7 * boost * dt;
  move.set(0, 0, 0).addScaledVector(fwd, f).addScaledVector(right, r).addScaledVector(camera.up, u);
  move.normalize().multiplyScalar(speed);
  camera.position.add(move);
  controls.target.add(move);
}

/** The star the camera was last sent to. Zooming right in on it opens its planetary system, if it has one. */
let jumpStar = -1;
let jump: { t: number; back: THREE.Vector3; d0: number; d1: number; tgt0: THREE.Vector3; tgt1: THREE.Vector3 } | null = null;

/** Glide the camera to look at a point from the given distance, keeping the current view direction. */
function jumpToPoint(tgt1: THREE.Vector3, distance: number) {
  if (solarOn) handToStars();
  if (sky) exitSky();
  jumpStar = -1;
  jump = {
    t: 0,
    back: camera.position.clone().sub(controls.target).normalize(),
    d0: Math.max(camera.position.distanceTo(controls.target), 1e-6),
    d1: distance,
    tgt0: controls.target.clone(),
    tgt1,
  };
}

function jumpTo(i: number, distance = 4) {
  jumpToPoint(starPosition(i, new THREE.Vector3()), distance);
  jumpStar = i;
}

function stepJump(dt: number) {
  if (!jump) return;
  jump.t = Math.min(1, jump.t + dt / 1.2);
  const k = jump.t * jump.t * (3 - 2 * jump.t);
  // The distance changes by a constant factor per frame, so long zooms feel even.
  controls.target.lerpVectors(jump.tgt0, jump.tgt1, k);
  camera.position.copy(controls.target).addScaledVector(jump.back, jump.d0 * Math.pow(jump.d1 / jump.d0, k));
  if (jump.t >= 1) jump = null;
}

// ---------------------------------------------------------------- UI

const searchMsg = $('search-msg');
let idIndex: Map<bigint, number> | null = null;
function getIdIndex() {
  if (!idIndex) {
    idIndex = new Map();
    for (let k = 0; k < stars!.count; k++) idIndex.set(stars!.sourceId[k], k);
  }
  return idIndex;
}

$<HTMLFormElement>('search').addEventListener('submit', (ev) => {
  ev.preventDefault();
  if (!stars) return;
  const raw = $<HTMLInputElement>('search-input').value.trim();
  if (!raw) return;
  const digits = raw.replace(/[\s,]/g, '');
  let i: number | undefined;
  if (/^\d{1,19}$/.test(digits)) {
    i = getIdIndex().get(BigInt(digits));
  } else {
    // Names: exact match, then starts-with, then contains.
    const q = raw.toLowerCase();
    const names = stars.meta.names;
    const hit =
      names.find((n) => n.name.toLowerCase() === q) ??
      names.find((n) => n.name.toLowerCase().startsWith(q)) ??
      names.find((n) => n.name.toLowerCase().includes(q));
    i = hit?.index;
  }
  if (i === undefined) {
    searchMsg.textContent = 'No star with that name or source_id in this dataset.';
    return;
  }
  searchMsg.textContent = '';
  select(i);
  jumpTo(i);
});

$('jump-sun').addEventListener('click', () => {
  searchMsg.textContent = '';
  select(-1);
  jumpToPoint(new THREE.Vector3(), 12);
});

// Sun-like: close to the Sun's absolute G magnitude (4.67) and BP-RP colour (0.82).
let sunLike: number[] | null = null;
let sunLikeNext = 0;

$('jump-sunlike').addEventListener('click', () => {
  if (!stars) return;
  const s = stars;
  if (!sunLike) {
    const dist2 = (i: number) => s.position[3 * i] ** 2 + s.position[3 * i + 1] ** 2 + s.position[3 * i + 2] ** 2;
    sunLike = [];
    for (let i = 0; i < s.count; i++) {
      if (Math.abs(s.absMag[i] - 4.67) < 0.3 && Math.abs(s.bpRp[i] - 0.82) < 0.04) sunLike.push(i);
    }
    sunLike.sort((a, b) => dist2(a) - dist2(b)); // nearest first
  }
  if (sunLike.length === 0) {
    searchMsg.textContent = 'No Sun-like stars in this dataset.';
    return;
  }
  const i = sunLike[sunLikeNext % sunLike.length];
  searchMsg.textContent = `Sun-like star ${(sunLikeNext % sunLike.length) + 1} of ${sunLike.length.toLocaleString()}, nearest first.`;
  sunLikeNext++;
  select(i);
  jumpTo(i);
});

let gridOn = true;
$<HTMLInputElement>('grid-toggle').addEventListener('change', (ev) => {
  gridOn = (ev.target as HTMLInputElement).checked;
});

// ---------------------------------------------------------------- star names

const nameLabels: { sprite: THREE.Sprite; index: number }[] = [];
const NAME_LABEL_RANGE = 70; // pc; beyond this the labels would just pile up
let namesOn = true;

function buildNames(s: Stars) {
  const list = $('star-names');
  for (const { name, index, simbad } of s.meta.names) {
    nameOf.set(index, name);
    if (simbad) fromSimbad.add(index);
    const sprite = textSprite(name, '#b9c7e0');
    scene.add(sprite);
    nameLabels.push({ sprite, index });
    list.appendChild(new Option(name));
  }
  resize();
}

function updateNames() {
  for (const { sprite, index } of nameLabels) {
    starPosition(index, sprite.position);
    sprite.visible =
      namesOn &&
      index !== sky?.index &&
      !(solarOn && index === systemStar) &&
      (sky !== null || sprite.position.distanceTo(camera.position) < NAME_LABEL_RANGE);
  }
}

$<HTMLInputElement>('names-toggle').addEventListener('change', (ev) => {
  namesOn = (ev.target as HTMLInputElement).checked;
});

// ---------------------------------------------------------------- stars with planets

let hostMarkers: THREE.Points | null = null;
let hostsOn = true;
let hostOrder: number[] = []; // host star indices, nearest first
let hostNext = 0;

async function loadHosts(s: Stars) {
  const res = await fetch('exoplanets.json');
  if (!res.ok) return; // optional: data/exoplanets.py has not been run
  const data = (await res.json()) as { hosts: ExoHost[] };
  const byId = getIdIndex();
  for (const host of data.hosts) {
    const i = byId.get(BigInt(host.id));
    if (i !== undefined) hostOf.set(i, host);
  }
  const dist2 = (i: number) => s.position[3 * i] ** 2 + s.position[3 * i + 1] ** 2 + s.position[3 * i + 2] ** 2;
  hostOrder = [...hostOf.keys()].sort((a, b) => dist2(a) - dist2(b));

  // A small green ring around each host star.
  const pos = new Float32Array(hostOrder.length * 3);
  const vel = new Float32Array(hostOrder.length * 3);
  hostOrder.forEach((i, k) => {
    pos.set(s.position.subarray(3 * i, 3 * i + 3), 3 * k);
    vel.set(s.velocity.subarray(3 * i, 3 * i + 3), 3 * k);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('velocity', new THREE.BufferAttribute(vel, 3));
  hostMarkers = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      uniforms: { uYears: { value: years }, uSize: { value: 15 * renderer.getPixelRatio() } },
      vertexShader: /* glsl */ `
        attribute vec3 velocity;
        uniform float uYears;
        uniform float uSize;
        varying float vNear;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position + velocity * uYears, 1.0);
          gl_Position = projectionMatrix * mv;
          // Full-size rings nearby; small faint ones far off, so the whole map is not painted green.
          vNear = 1.0 - smoothstep(15.0, 60.0, -mv.z);
          gl_PointSize = uSize * mix(0.5, 1.0, vNear);
        }`,
      fragmentShader: /* glsl */ `
        varying float vNear;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float ring = smoothstep(0.6, 0.72, d) * (1.0 - smoothstep(0.86, 1.0, d));
          if (ring < 0.02) discard;
          gl_FragColor = vec4(0.42, 0.9, 0.58, ring * mix(0.16, 0.65, vNear));
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  hostMarkers.frustumCulled = false;
  scene.add(hostMarkers);
  $('status').textContent += ` · ${hostOf.size.toLocaleString()} with known planets`;
}

$<HTMLInputElement>('hosts-toggle').addEventListener('change', (ev) => {
  hostsOn = (ev.target as HTMLInputElement).checked;
});

$('jump-host').addEventListener('click', () => {
  if (hostOrder.length === 0) {
    searchMsg.textContent = 'No planet data loaded. Run data/exoplanets.py.';
    return;
  }
  const i = hostOrder[hostNext % hostOrder.length];
  const host = hostOf.get(i)!;
  searchMsg.textContent = `${host.name}: ${host.planets.length} known planet${host.planets.length === 1 ? '' : 's'}. Star ${(hostNext % hostOrder.length) + 1} of ${hostOrder.length.toLocaleString()}, nearest first.`;
  hostNext++;
  select(i);
  jumpTo(i);
});

// ---------------------------------------------------------------- sky view

// Standing on a star (index >= 0) or the Sun (index -1), looking around.
let sky: { index: number; yaw: number; pitch: number } | null = null;
const skyBanner = $('sky-banner');
const lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');

function skyAnchor(out: THREE.Vector3) {
  return sky && sky.index >= 0 ? starPosition(sky.index, out) : out.set(0, 0, 0);
}

function enterSky(index: number) {
  if (solarOn) handToStars();
  jump = null;
  // From a star, start out facing the Sun; from the Sun, face the galactic centre.
  const dir = index >= 0 ? starPosition(index, new THREE.Vector3()).negate().normalize() : new THREE.Vector3(1, 0, 0);
  sky = { index, yaw: Math.atan2(-dir.x, -dir.z), pitch: Math.asin(dir.y) };
  controls.enabled = false;
  glowScale = 0.8;
  if (starMaterial) starMaterial.uniforms.uGlow.value = glowScale;
  sun.visible = sunLabel.visible = index >= 0;
  $('sky-title').textContent = `Sky from ${index < 0 ? 'the Sun' : (nameOf.get(index) ?? `Gaia ${stars!.sourceId[index]}`)}`;
  skyBanner.hidden = false;
  if (selected >= 0) select(selected); // refresh the panel's button
}

function exitSky() {
  if (!sky) return;
  // Step back from the star so it is in view, and hand control back to orbiting.
  const anchor = skyAnchor(new THREE.Vector3());
  const back = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-(sky.index >= 0 ? 4 : 12));
  sky = null;
  camera.fov = FOV;
  glowScale = 1;
  if (starMaterial) starMaterial.uniforms.uGlow.value = 1;
  resize();
  camera.position.copy(anchor).add(back);
  controls.target.copy(anchor);
  controls.enabled = true;
  sun.visible = sunLabel.visible = true;
  skyBanner.hidden = true;
  if (selected >= 0) select(selected);
}

function updateSky() {
  if (!sky) return;
  skyAnchor(camera.position);
  camera.quaternion.setFromEuler(lookEuler.set(sky.pitch, sky.yaw, 0));
}

$('sky-exit').addEventListener('click', exitSky);
$('sky-sun').addEventListener('click', () => enterSky(-1));
info.addEventListener('click', (ev) => {
  const action = (ev.target as HTMLElement).dataset.action;
  if (action === 'sky' && selected >= 0) enterSky(selected);
  if (action === 'system' && selected >= 0) enterSystem(selected);
});

// ---------------------------------------------------------------- planetary systems

// Each system is a separate scene in AU, drawn over the star field. Ours always exists;
// one around another star is built when the camera closes in on it.
const solar = createSolarSystem(canvas);
let system: PlanetarySystem = solar; // the one in view
let systemStar = -1; // index of its star; -1 is the Sun
const anchor = new THREE.Vector3(); // where it sits in the star map, pc
let solarOn = false; // a system scene has the controls
const hostOf = new Map<number, ExoHost>(); // star index -> its known planets
const solarBar = $('solar-bar');
const solarDate = $('solar-date');
const speedSelect = $<HTMLSelectElement>('solar-speed');

// Comets, asteroids and spacecraft go in a dropdown; there are too many for buttons.
const smallSelect = $<HTMLSelectElement>('solar-small');
for (const [label, kinds] of [['Spacecraft', ['spacecraft']], ['Comets and asteroids', ['comet', 'asteroid']]] as const) {
  const group = document.createElement('optgroup');
  group.label = label;
  for (const b of solar.smallBodies) if ((kinds as readonly string[]).includes(b.def.small!)) group.appendChild(new Option(b.def.name));
  smallSelect.appendChild(group);
}
smallSelect.addEventListener('change', () => {
  const body = solar.smallBodies.find((b) => b.def.name === smallSelect.value);
  if (body) focusBody(body);
  smallSelect.blur();
});

let bodyButtons: HTMLButtonElement[] = [];
function buildSystemBar() {
  for (const b of bodyButtons) b.remove();
  bodyButtons = system.planets.map((body) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = body.def.name;
    b.addEventListener('click', () => focusBody(body));
    $('solar-bodies').appendChild(b);
    return b;
  });
  smallSelect.hidden = system !== solar;
  $('solar-now').hidden = system !== solar;
}

function showBody(body: SolarBody) {
  smallSelect.value = body.def.small ? body.def.name : '';
  info.hidden = false;
  info.innerHTML = system.describe(body);
  const planet = system.parentOf(body) ?? body;
  bodyButtons.forEach((b, i) => b.classList.toggle('active', system.planets[i] === planet));
  // Second row: the moons of whichever planet is in focus.
  $('solar-moons').replaceChildren(
    ...system.moonsOf(planet).map((moon) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = moon.def.name;
      b.classList.toggle('active', moon === body);
      b.addEventListener('click', () => focusBody(moon));
      return b;
    }),
  );
}

function focusBody(body: SolarBody) {
  system.focus(body);
  showBody(body);
}

function applySpeed() {
  system.setSpeed(speedSelect.value === 'auto' ? null : Number(speedSelect.value));
}

/** Hide or restore a star's point in the star map (its system scene draws the star instead). */
let hiddenStar: { index: number; radius: number } | null = null;
function hideStar(index: number) {
  if (hiddenStar) glowRadius[hiddenStar.index] = hiddenStar.radius;
  hiddenStar = index >= 0 ? { index, radius: glowRadius[index] } : null;
  if (index >= 0) glowRadius[index] = 0;
  if (radiusAttribute) radiusAttribute.needsUpdate = true;
}

function systemAnchor(index: number, out: THREE.Vector3) {
  return index >= 0 ? starPosition(index, out) : out.set(0, 0, 0);
}

// The star map and the planetary systems are one continuous zoom. Close in on the Sun, or on a
// star with known planets, and that system's scene takes over the controls at the same
// viewpoint; pull back out and the star map takes over again.
const SOLAR_IN_PC = 0.045;
const SOLAR_OUT_PC = 0.055; // further than IN, so it cannot flicker at the boundary
const ON_TARGET_PC = 0.002; // how close the orbit centre must be to the star
let solarGoal: 'in' | 'out' | null = null; // set by the buttons, to carry a zoom across the handover
const origin = new THREE.Vector3();
const scratch = new THREE.Vector3();

function handToSystem(index: number) {
  const s = stars;
  if (index >= 0 && s) {
    system = createExoSystem(canvas, hostOf.get(index)!, [s.rgb[3 * index], s.rgb[3 * index + 1], s.rgb[3 * index + 2]]);
    hideStar(index);
  } else {
    system = solar;
  }
  systemStar = index;
  systemAnchor(index, anchor);
  solarOn = true;
  jump = null;
  select(-1);
  controls.enabled = false;
  system.controls.enabled = true;
  system.adopt(camera.position.clone().sub(anchor).multiplyScalar(AU_PER_PC), camera.quaternion);
  applySpeed();
  system.update(0, pxPerUnit, camera.aspect); // lay the scene out for this first frame
  sun.visible = sunLabel.visible = index >= 0;
  solarBar.hidden = false;
  buildSystemBar();
  showBody(system.bodies[0]);
  if (solarGoal === 'in') system.focus(system.bodies[0], system.homeDistance);
  solarGoal = null;
}

function handToStars() {
  if (!solarOn) return;
  solarOn = false;
  system.controls.enabled = false;
  controls.enabled = true;
  camera.position.copy(system.camera.position).divideScalar(AU_PER_PC).add(anchor);
  controls.target.copy(system.controls.target).divideScalar(AU_PER_PC).add(anchor);
  sun.visible = sunLabel.visible = true;
  solarBar.hidden = true;
  info.hidden = true;
  const from = systemStar;
  if (system !== solar) {
    system.dispose?.();
    hideStar(-1);
    system = solar;
  }
  systemStar = -1;
  jumpStar = from; // zooming straight back in re-opens it
  const goal = solarGoal;
  solarGoal = null;
  if (goal === 'out') {
    if (from >= 0) {
      select(from);
      jumpTo(from);
    } else jumpToPoint(origin.clone(), 12);
  }
}

/** Zoom all the way in to our planets, from wherever the camera is. */
function enterSolar() {
  if (solarOn && system === solar) {
    solar.focus(solar.bodies[0], solar.homeDistance);
    showBody(solar.bodies[0]);
    return;
  }
  jumpToPoint(origin.clone(), SOLAR_IN_PC * 0.9);
  solarGoal = 'in';
}

/** Zoom all the way in to the planets of another star. */
function enterSystem(index: number) {
  if (!hostOf.has(index) || (solarOn && systemStar === index)) return;
  jumpTo(index, SOLAR_IN_PC * 0.9);
  solarGoal = 'in';
}

/** Zoom back out to the stars. */
function leaveSolar() {
  if (!solarOn) return;
  solarGoal = 'out';
  system.focus(system.bodies[0], SOLAR_OUT_PC * AU_PER_PC * 1.05);
}

function updateHandover() {
  if (sky) return;
  if (solarOn) {
    if (system.camera.position.distanceTo(system.controls.target) > SOLAR_OUT_PC * AU_PER_PC) handToStars();
    return;
  }
  if (camera.position.distanceTo(controls.target) >= SOLAR_IN_PC) return;
  if (controls.target.lengthSq() < ON_TARGET_PC ** 2) handToSystem(-1);
  else if (hostOf.has(jumpStar) && starPosition(jumpStar, scratch).distanceToSquared(controls.target) < ON_TARGET_PC ** 2) {
    handToSystem(jumpStar);
  }
}

// Things that change gradually with distance from the Sun, so nothing pops at the handover.
const scaleEl = $('scale');
let lastScale = '';
function updateAmbience() {
  const d = Math.max(camera.position.length(), 1e-12); // pc from the Sun
  const logD = Math.log10(d);
  // Distance from whichever system the camera is in or closing in on.
  let home = d;
  if (solarOn) home = camera.position.distanceTo(anchor);
  else if (hostOf.has(jumpStar)) home = Math.min(d, camera.position.distanceTo(starPosition(jumpStar, scratch)));
  const near = THREE.MathUtils.smoothstep(Math.log10(Math.max(home, 1e-12)), Math.log10(0.05), 0); // 0 inside 0.05 pc, 1 beyond 1 pc
  if (hostMarkers) hostMarkers.visible = hostsOn && !sky && !(solarOn && systemStar >= 0);
  if (!sky) {
    glowScale = 0.8 + 0.2 * near;
    if (starMaterial) starMaterial.uniforms.uGlow.value = glowScale;
  }
  grid.visible = gridOn && near > 0.01;
  for (const [m, full] of gridMaterials) m.opacity = full * near;
  // The Oort cloud shows from outside the planets until it shrinks to a dot.
  const cloud = THREE.MathUtils.smoothstep(logD, Math.log10(0.002), Math.log10(0.03)) * (1 - THREE.MathUtils.smoothstep(logD, -0.1, 0.6));
  (oort.material as THREE.PointsMaterial).opacity = 0.22 * cloud;
  oort.visible = cloud > 0.01 && !sky;
  oortLabel.visible = oort.visible && d > 0.25 && d < 2.5;

  // How much space the view spans at the thing being looked at.
  const span = solarOn
    ? system.camera.position.distanceTo(system.controls.target) / AU_PER_PC
    : camera.position.distanceTo(controls.target);
  const acrossAU = (span * AU_PER_PC * window.innerWidth) / pxPerUnit;
  const lightSec = acrossAU * 499.005;
  const light =
    lightSec < 90 ? `${lightSec.toFixed(1)} seconds` : lightSec < 5400 ? `${(lightSec / 60).toFixed(0)} minutes` :
    lightSec < 172800 ? `${(lightSec / 3600).toFixed(1)} hours` : `${(lightSec / 86400).toFixed(0)} days`;
  const ly = acrossAU / 63241.1;
  const num = (v: number) => (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString());
  const text = sky
    ? ''
    : acrossAU < 1e-7 ? `View is ${Math.round(acrossAU * 149597870700).toLocaleString()} m across`
    : acrossAU < 0.01 ? `View is ${Math.round(acrossAU * 149597870.7).toLocaleString()} km across · light takes ${light}`
    : ly < 0.05 ? `View is ${num(acrossAU)} AU across · light takes ${light}`
    : `View is ${num(ly)} light-years across · ${num(ly / PC_TO_LY)} pc`;
  if (text !== lastScale) scaleEl.textContent = lastScale = text;
  scaleEl.hidden = !text;
}

let lastDateText = '';
function updateSolar(dt: number) {
  system.update(dt, pxPerUnit, camera.aspect);
  // The stars are the backdrop: the same viewpoint, in parsecs.
  systemAnchor(systemStar, anchor);
  camera.position.copy(system.camera.position).divideScalar(AU_PER_PC).add(anchor);
  camera.quaternion.copy(system.camera.quaternion);
  const v = system.speed;
  const slow = Math.abs(v) < 1;
  let text = system.date.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    ...(slow ? { hour: '2-digit', minute: '2-digit' } : {}),
    // At real time nothing visibly moves, so a ticking clock shows it is running.
    ...(v !== 0 && Math.abs(v) < 1e-4 ? { second: '2-digit' } : {}),
  });
  if (v !== 0 && Math.abs(v) < 1e-4) text += ' · real time';
  else if (v !== 0) {
    const [n, unit] = Math.abs(v) < 1 ? [v * 24, 'hours'] : Math.abs(v) < 300 ? [v, 'days'] : [v / 365.25, 'years'];
    text += ` · ${n < 10 ? n.toFixed(1) : Math.round(n)} ${unit}/s`;
  }
  if (text !== lastDateText) solarDate.textContent = lastDateText = text;
}

$('solar-enter').addEventListener('click', enterSolar);
$('solar-exit').addEventListener('click', leaveSolar);
$('solar-now').addEventListener('click', () => system.setNow());
$('solar-overview').addEventListener('click', () => {
  system.focus(system.bodies[0], system.overviewDistance);
  showBody(system.bodies[0]);
});
speedSelect.addEventListener('change', applySpeed);

const timeSlider = $<HTMLInputElement>('time-slider');
const timeLabel = $('time-label');
function setYears(y: number) {
  years = y;
  if (starMaterial) starMaterial.uniforms.uYears.value = y;
  if (hostMarkers) (hostMarkers.material as THREE.ShaderMaterial).uniforms.uYears.value = y;
  timeLabel.textContent = y === 0 ? 'now' : `${y > 0 ? '+' : '−'}${Math.abs(y).toLocaleString()} yr`;
  pointerDirty = true;
}
timeSlider.addEventListener('input', () => setYears(Number(timeSlider.value)));
$('time-reset').addEventListener('click', () => {
  timeSlider.value = '0';
  setYears(0);
});

// ---------------------------------------------------------------- loop

const clock = new THREE.Clock();
const tmp = new THREE.Vector3();

function frame() {
  const dt = Math.min(clock.getDelta(), 0.1);
  fly(dt);
  stepJump(dt);
  if (solarOn) updateSolar(dt);
  else if (sky) updateSky();
  else controls.update();
  updateHandover();
  updateAmbience();
  updateNames();
  updateHover();
  ring.visible = selected >= 0 && selected !== sky?.index;
  if (selected >= 0) ring.position.copy(starPosition(selected, tmp));
  renderer.clear();
  renderer.render(scene, camera);
  if (solarOn) {
    renderer.clearDepth();
    renderer.render(system.scene, system.camera);
  }
  requestAnimationFrame(frame);
}

resize();
frame();

loadStars()
  .then((s) => {
    stars = s;
    buildStars(s);
    buildNames(s);
    $('status').textContent = `${s.count.toLocaleString()} stars · ${s.meta.table}`;
    return loadHosts(s);
  })
  .catch((err: Error) => {
    $('status').textContent = err.message;
  });
