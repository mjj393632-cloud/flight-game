// Small deterministic helpers shared by every module: seeded randomness, value
// noise for the terrain, easing and colour mixing. Nothing here touches the DOM.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// Frame-rate independent approach: move `a` toward `b` with time constant tau.
export const damp = (a, b, tau, dt) => lerp(a, b, 1 - Math.exp(-dt / tau));
// Shortest signed difference between two angles, in radians.
export const angleDelta = (a, b) => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};
export const wrapAngle = (a) => ((a % TAU) + TAU) % TAU;
export const dist2d = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

// Mulberry32: tiny seeded PRNG so the archipelago, villages and screenshot
// states are identical on every load.
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer lattice hash -> [0,1). The backbone of the value noise below.
export function hash2(ix, iz, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise at world scale `cell` metres.
export function valueNoise(x, z, cell, seed = 0) {
  const gx = x / cell;
  const gz = z / cell;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sz);
}

// Fractal noise, 3 octaves, roughly [0,1).
export function fbm(x, z, cell, seed = 0) {
  return (
    valueNoise(x, z, cell, seed) * 0.55 +
    valueNoise(x, z, cell / 2.7, seed + 7) * 0.3 +
    valueNoise(x, z, cell / 7.1, seed + 13) * 0.15
  );
}

// Colour helpers. Colours travel as [r,g,b] triples until the final css string.
export const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const css = (c, alpha = 1) =>
  alpha >= 1
    ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`
    : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`;
export const shade = (c, f) => [clamp(c[0] * f, 0, 255), clamp(c[1] * f, 0, 255), clamp(c[2] * f, 0, 255)];

// "04:37" style clock for mission timers.
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
