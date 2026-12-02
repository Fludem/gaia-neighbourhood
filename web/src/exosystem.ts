// A planetary system around another star, as its own small scene in AU.
//
// Built on demand from the NASA Exoplanet Archive data in public/exoplanets.json
// (see data/exoplanets.py). What is real: the star's size and colour, and each
// planet's orbit size, period, and (where measured) radius and mass. What is not:
// the orbits are drawn in one plane with made-up starting positions, because
// their true orientation is mostly unmeasured, and the surfaces are illustrations.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { sprite, surfaceTexture, type BodyDef, type PlanetarySystem, type SolarBody } from './solar';

export interface ExoPlanet {
  name: string;
  period: number | null; // days
  a: number | null; // AU
  e: number | null;
  radius: number | null; // Earth radii
  mass: number | null; // Earth masses
  minMass: boolean;
  eqT: number | null; // K
  year: number | null;
  method: string;
}

export interface ExoHost {
  id: string;
  name: string;
  teff: number | null;
  radius: number | null; // solar
  mass: number | null; // solar
  logLum: number | null; // log10 solar
  planets: ExoPlanet[];
}

const AU_KM = 149_597_870.7;
const R_SUN_KM = 695_700;
const R_EARTH_KM = 6371;

interface Body extends SolarBody {
  mesh: THREE.Mesh;
  dot: THREE.Sprite;
  label: THREE.Sprite;
  pickable: boolean;
  planet?: ExoPlanet;
  a: number;
  e: number;
  periodDays: number;
  peri: number;
  phase: number;
  estimated: string[];
}

/** A repeatable number in [0, 1) from a name, for the made-up orbit phases. */
function hash(text: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

const hex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.round(THREE.MathUtils.clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');

/** Size class and an illustrative look for a planet. */
function appearance(radius: number, eqT: number | null): Pick<BodyDef, 'kind' | 'surface' | 'colors'> {
  if (radius < 1.6) {
    if (eqT !== null && eqT > 900) return { kind: 'Rocky planet, hot enough to melt rock', surface: 'rocky', colors: ['#e0603a', '#3a2a26', '#7a3020', '#c8502a', '#1f1716'] };
    if (eqT !== null && eqT < 180) return { kind: 'Rocky planet, frozen', surface: 'rocky', colors: ['#cfd9e6', '#b9c6d6', '#8ea0b6', '#e3eaf2', '#a3b3c7'] };
    return { kind: 'Rocky planet', surface: 'rocky', colors: ['#b59a7a', '#a08666', '#7d6850', '#c4ab8c', '#8f7860'] };
  }
  if (radius < 4) return { kind: 'Sub-Neptune', surface: 'bands', colors: ['#9fd0d8', '#a9d8df', '#8fc3cc', '#b9e2e7', '#7fb5bf'] };
  if (radius < 8) return { kind: 'Neptune-like planet', surface: 'bands', colors: ['#5f86e0', '#6a90ea', '#4a6fd6', '#7aa0f0', '#3b5cbd'] };
  if (eqT !== null && eqT > 1000) return { kind: 'Hot gas giant', surface: 'bands', colors: ['#c96a4a', '#a8503a', '#d98a5c', '#7a3a30', '#e0a070'] };
  return { kind: 'Gas giant', surface: 'bands', colors: ['#d8b48a', '#efe0c6', '#b98556', '#e6cfa8', '#a8714a'] };
}

/** Rough radius (Earth radii) from mass (Earth masses), for planets with no measured size. */
function radiusFromMass(m: number): number {
  if (m < 2) return Math.pow(m, 0.28);
  if (m < 130) return 0.81 * Math.pow(m, 0.59);
  return 12;
}

export function createExoSystem(canvas: HTMLCanvasElement, host: ExoHost, rgb: [number, number, number]): PlanetarySystem {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 1e-9, 1e6);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.zoomSpeed = 4;
  controls.maxDistance = 12500;
  controls.enabled = false;

  const [r, g, b] = rgb;
  const starColor = hex(r, g, b);
  scene.add(new THREE.AmbientLight(0xffffff, 0.04));
  scene.add(new THREE.PointLight(new THREE.Color(starColor).lerp(new THREE.Color(0xffffff), 0.5), 3.4, 0, 0));

  const starMass = host.mass ?? 1;
  const lum = host.logLum !== null ? Math.pow(10, host.logLum)
    : host.radius !== null && host.teff !== null ? host.radius ** 2 * (host.teff / 5772) ** 4 : null;
  // Conservative habitable zone: where a planet gets between about 1.1 and 0.36 times Earth's sunlight.
  const hz = lum !== null ? { inner: Math.sqrt(lum / 1.1), outer: Math.sqrt(lum / 0.36) } : null;

  const sphere = new THREE.SphereGeometry(1, 64, 40);
  const sprites: THREE.Sprite[] = [];
  const disposables: { dispose(): void }[] = [sphere];

  function makeBody(def: BodyDef, orbit: Pick<Body, 'a' | 'e' | 'periodDays' | 'peri' | 'phase'>, seed: number, planet?: ExoPlanet): Body {
    const map = surfaceTexture(def, seed);
    const material = planet
      ? new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 })
      : new THREE.MeshBasicMaterial({ map });
    const mesh = new THREE.Mesh(sphere, material);
    const radiusAU = def.radiusKm / AU_KM;
    mesh.scale.setScalar(radiusAU);
    scene.add(mesh);
    const dot = sprite(12, 12, (ctx) => {
      ctx.fillStyle = def.colors[0];
      ctx.beginPath();
      ctx.arc(6, 6, planet ? 3.5 : 5, 0, Math.PI * 2);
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
    disposables.push(map, material);
    return { def, radiusAU, position: new THREE.Vector3(), mesh, dot, label, pickable: true, planet, estimated: [], ...orbit };
  }

  const star = makeBody(
    {
      name: host.name, kind: 'Star', radiusKm: (host.radius ?? 1) * R_SUN_KM, rotationHours: 600, tiltDeg: 0, surface: 'sun',
      colors: [starColor, starColor, hex(r + 60, g + 60, b + 60), hex(r * 0.82, g * 0.82, b * 0.82)],
      fact: 'Orbits are drawn in one plane with made-up starting positions, because their real orientation is mostly unmeasured. Planet surfaces are illustrations.',
    },
    { a: 0, e: 0, periodDays: 1, peri: 0, phase: 0 },
    1,
  );
  const bodies: Body[] = [star];

  host.planets.forEach((p, i) => {
    const estimated: string[] = [];
    let a = p.a;
    let period = p.period;
    if (a === null && period !== null) {
      a = Math.cbrt(starMass * (period / 365.25) ** 2);
      estimated.push('orbit size');
    }
    if (a === null) return; // nothing to place it with
    if (period === null) {
      period = Math.sqrt(a ** 3 / starMass) * 365.25;
      estimated.push('year');
    }
    let radius = p.radius;
    if (radius === null) {
      radius = p.mass !== null ? radiusFromMass(p.mass) : 1;
      estimated.push('radius');
    }
    const body = makeBody(
      { name: p.name, radiusKm: radius * R_EARTH_KM, rotationHours: period * 24, tiltDeg: 0, fact: '', ...appearance(radius, p.eqT) },
      { a, e: Math.min(p.e ?? 0, 0.95), periodDays: period, peri: hash(p.name, 1) * Math.PI * 2, phase: hash(p.name, 2) * Math.PI * 2 },
      10 + i,
      p,
    );
    body.estimated = estimated;
    bodies.push(body);

    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < 360; k++) pts.push(orbitPoint(body, (k / 360) * Math.PI * 2, new THREE.Vector3()));
    const line = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: body.def.colors[0], transparent: true, opacity: 0.4, depthWrite: false }),
    );
    scene.add(line);
    disposables.push(line.geometry, line.material);
  });

  const maxA = Math.max(0.01, ...bodies.map((b) => b.a), hz ? hz.outer * 0.6 : 0);

  let hzLabel: THREE.Sprite | null = null;
  let hzMaterial: THREE.MeshBasicMaterial | null = null;
  if (hz) {
    const geo = new THREE.RingGeometry(hz.inner, hz.outer, 180, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0x4fd08a, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false });
    hzMaterial = mat;
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    scene.add(ring);
    disposables.push(geo, mat);
    hzLabel = sprite(110, 18, (ctx) => {
      ctx.font = '12px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#6fcf9a';
      ctx.fillText('Habitable zone', 4, 9);
    });
    hzLabel.center.set(0.5, 0.5);
    hzLabel.position.set(0, 0, -(hz.inner + hz.outer) / 2);
    scene.add(hzLabel);
    sprites.push(hzLabel);
  }

  const glow = sprite(64, 64, (ctx) => {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${Math.min(255, r + 70)},${Math.min(255, g + 70)},${Math.min(255, b + 70)},1)`);
    grad.addColorStop(0.15, `rgba(${r},${g},${b},0.8)`);
    grad.addColorStop(0.5, `rgba(${r},${g},${b},0.16)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }, true);
  scene.add(glow);
  sprites.push(glow);

  /** Point on a body's orbit (in the scene's horizontal plane) for an eccentric anomaly E. */
  function orbitPoint(o: Pick<Body, 'a' | 'e' | 'peri'>, E: number, out: THREE.Vector3) {
    const x = o.a * (Math.cos(E) - o.e);
    const z = o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(E);
    const [c, s] = [Math.cos(o.peri), Math.sin(o.peri)];
    return out.set(x * c - z * s, 0, -(x * s + z * c));
  }

  let simMs = Date.now();
  let speedDays = 1;
  let autoSpeed = true;
  let focused: Body = star;
  let anim: { t: number; offset: THREE.Vector3; d0: number; d1: number } | null = null;
  const prevTarget = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);

  function place() {
    const days = simMs / 86_400_000;
    for (const body of bodies) {
      if (!body.planet) continue;
      let M = (body.phase + (2 * Math.PI * days) / body.periodDays) % (2 * Math.PI);
      if (M > Math.PI) M -= 2 * Math.PI;
      let E = body.e > 0.8 ? Math.sign(M || 1) * Math.PI : M + body.e * Math.sin(M);
      for (let i = 0; i < (body.e > 0.8 ? 40 : 8); i++) E -= (E - body.e * Math.sin(E) - M) / (1 - body.e * Math.cos(E));
      orbitPoint(body, E, body.position);
      body.mesh.position.copy(body.position);
    }
  }

  function focus(body: SolarBody, distance?: number) {
    const target = body as Body;
    anim = {
      t: 0,
      offset: controls.target.clone().sub(target.position),
      d0: Math.max(camera.position.distanceTo(controls.target), 1e-9),
      d1: distance ?? target.radiusAU * 4.5,
    };
    focused = target;
  }

  function adopt(position: THREE.Vector3, quaternion: THREE.Quaternion) {
    place();
    focused = star;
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
      // Faster when zoomed out, so whatever is in view visibly moves.
      const dist = camera.position.distanceTo(controls.target);
      speedDays = Math.min(400, Math.max(0.03, 32 * Math.pow(dist / 10.8, 0.6)));
    }
    simMs += dt * speedDays * 86_400_000;
    place();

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
    controls.minDistance = focused.radiusAU * 1.25;
    controls.update();

    const starPx = pxPerUnit / Math.max(camera.position.length(), 1e-12); // pixels per AU at the star
    for (const body of bodies) {
      body.mesh.rotateOnAxis(Y, Math.min(dt * speedDays, 0.01) * ((2 * Math.PI * 24) / body.def.rotationHours));
      const apparentPx = (body.radiusAU * pxPerUnit) / camera.position.distanceTo(body.position);
      const shown = !body.planet || body === focused || body.a * starPx > 14;
      body.dot.position.copy(body.position);
      body.label.position.copy(body.position);
      body.dot.visible = shown && apparentPx < 3.5 && body !== star;
      body.label.visible = shown && apparentPx < 14;
      body.pickable = shown || apparentPx > 3;
      if (body === star) glow.visible = apparentPx < 20;
    }
    // The zone fades out in close-ups, where it would slice through the planet in view.
    if (hzMaterial && hz) hzMaterial.opacity = 0.1 * THREE.MathUtils.smoothstep(camera.position.distanceTo(controls.target) / hz.outer, 0.02, 0.3);
    if (hzLabel && hz) hzLabel.visible = hz.outer * starPx > 90 && hz.outer * starPx < 4000;
    const glowPx = 64 - 28 * THREE.MathUtils.smoothstep(Math.log(Math.max(camera.position.length(), 1e-9)), Math.log(50), Math.log(8000));
    glow.userData.px = [glowPx, glowPx];
    for (const s of sprites) {
      const [w, h] = s.userData.px as number[];
      s.scale.set(w / pxPerUnit, h / pxPerUnit, 1);
    }
  }

  const projected = new THREE.Vector3();
  function pick(x: number, y: number, pxPerUnit: number): SolarBody | null {
    let best: Body | null = null;
    let bestD = Infinity;
    for (const body of bodies) {
      if (!body.pickable) continue;
      projected.copy(body.position).project(camera);
      if (projected.z > 1) continue;
      const sx = (projected.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (1 - (projected.y * 0.5 + 0.5)) * window.innerHeight;
      const d = Math.hypot(sx - x, sy - y);
      const reach = Math.max(14, (body.radiusAU * pxPerUnit) / camera.position.distanceTo(body.position));
      if (d < reach && d < bestD) {
        best = body;
        bestD = d;
      }
    }
    return best;
  }

  const sig = (v: number) => (v >= 100 ? Math.round(v).toLocaleString() : Number(v.toPrecision(3)).toString());

  function describe(body: SolarBody): string {
    const item = body as Body;
    const rows: [string, string][] = [];
    const p = item.planet;
    if (!p) {
      if (host.teff !== null) rows.push(['Surface temperature', `${Math.round(host.teff - 273).toLocaleString()} °C`]);
      if (host.radius !== null) rows.push(['Radius', `${sig(host.radius)} × Sun`]);
      if (host.mass !== null) rows.push(['Mass', `${sig(host.mass)} × Sun`]);
      if (lum !== null) rows.push(['Brightness', `${sig(lum)} × Sun`]);
      rows.push(['Known planets', String(host.planets.length)]);
      if (hz) rows.push(['Habitable zone', `${sig(hz.inner)} to ${sig(hz.outer)} AU`]);
    } else {
      const est = (what: string) => (item.estimated.includes(what) ? ' (estimated)' : '');
      rows.push(['Distance from star', `${sig(item.a)} AU${est('orbit size')}`]);
      rows.push(['Year', (item.periodDays < 1000 ? `${sig(item.periodDays)} days` : `${sig(item.periodDays / 365.25)} years`) + est('year')]);
      rows.push(['Radius', `${sig(item.def.radiusKm / R_EARTH_KM)} × Earth${est('radius')}`]);
      if (p.mass !== null) rows.push([p.minMass ? 'Mass (at least)' : 'Mass', `${sig(p.mass)} × Earth`]);
      if (p.eqT !== null) rows.push(['Temperature', `about ${Math.round(p.eqT - 273).toLocaleString()} °C, ignoring any atmosphere`]);
      if (hz) rows.push(['In habitable zone', item.a >= hz.inner && item.a <= hz.outer ? 'Yes' : item.a < hz.inner ? 'No, too hot' : 'No, too cold']);
      if (p.year !== null) rows.push(['Discovered', `${p.year} · ${p.method}`]);
    }
    return (
      `<h2>${item.def.name}</h2><p class="note" style="margin:0 0 6px">${item.def.kind}</p>` +
      `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` +
      `<p class="note">${p ? 'Surface is an illustration; position along the orbit is made up.' : item.def.fact}</p>`
    );
  }

  return {
    scene,
    camera,
    controls,
    bodies,
    planets: bodies,
    smallBodies: [],
    homeDistance: maxA * 2.6,
    overviewDistance: maxA * 3.6,
    moonsOf: () => [],
    parentOf: () => undefined,
    focus,
    adopt,
    update,
    pick,
    describe,
    get date() {
      return new Date(simMs);
    },
    get speed() {
      return speedDays;
    },
    setSpeed(daysPerSecond: number | null) {
      autoSpeed = daysPerSecond === null;
      if (daysPerSecond !== null) speedDays = daysPerSecond;
    },
    setNow() {
      simMs = Date.now();
    },
    dispose() {
      controls.dispose();
      for (const s of sprites) {
        s.material.map?.dispose();
        s.material.dispose();
      }
      for (const d of disposables) d.dispose();
    },
  };
}
