// Loads the star file written by data/fetch.py.
//
// stars.json holds metadata and star names; stars.bin holds the columns back to back
// (little-endian), in this order:
//   source_id  int64   x n
//   xyz        float32 x 3n   galactic cartesian, pc
//   vel        float32 x 3n   galactic cartesian, km/s
//   abs_mag    float32 x n
//   g_mag      float32 x n
//   bp_rp      float32 x n    NaN if missing
//   rv         float32 x n    NaN if missing
//   rgb        uint8   x 3n

export interface StarMeta {
  count: number;
  table: string;
  service: string;
  /** Common names; `simbad` marks rows that come from SIMBAD rather than Gaia. */
  names: { name: string; index: number; simbad?: boolean }[];
}

export interface Stars {
  meta: StarMeta;
  count: number;
  sourceId: BigInt64Array;
  /** Position in scene space (y up), parsecs. */
  position: Float32Array;
  /** Velocity in scene space, parsecs per year. */
  velocity: Float32Array;
  absMag: Float32Array;
  gMag: Float32Array;
  bpRp: Float32Array;
  rv: Float32Array;
  rgb: Uint8Array;
}

const KMS_TO_PC_PER_YR = 1.0227e-6;

/** Galactic (x to centre, y along rotation, z to north pole) -> three.js y-up, in place. */
function galacticToScene(a: Float32Array, scale = 1): void {
  for (let i = 0; i < a.length; i += 3) {
    const y = a[i + 1];
    const z = a[i + 2];
    a[i] *= scale;
    a[i + 1] = z * scale;
    a[i + 2] = -y * scale;
  }
}

export async function loadStars(): Promise<Stars> {
  const [metaRes, binRes] = await Promise.all([fetch('stars.json'), fetch('stars.bin')]);
  if (!metaRes.ok || !binRes.ok) {
    throw new Error('Star data not found. Run data/fetch.py first (see README).');
  }
  const meta = (await metaRes.json()) as StarMeta;
  const buf = await binRes.arrayBuffer();
  const n = meta.count;

  let offset = 0;
  const sourceId = new BigInt64Array(buf, offset, n);
  offset += 8 * n;
  const f32 = (len: number) => {
    const a = new Float32Array(buf, offset, len);
    offset += 4 * len;
    return a;
  };
  const position = f32(3 * n);
  const velocity = f32(3 * n);
  const absMag = f32(n);
  const gMag = f32(n);
  const bpRp = f32(n);
  const rv = f32(n);
  const rgb = new Uint8Array(buf, offset, 3 * n);

  galacticToScene(position);
  galacticToScene(velocity, KMS_TO_PC_PER_YR);

  return { meta, count: n, sourceId, position, velocity, absMag, gMag, bpRp, rv, rgb };
}
