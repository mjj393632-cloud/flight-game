// The archipelago: procedural terrain, sea, sky and everything standing on it.
// One seeded world — home island with the strip, five named neighbours, a ring
// of far mountains — painted fresh every frame on the 2D canvas. The ground is
// a perspective grid in camera space, so coastlines, fields and beaches scroll
// beneath the plane with real parallax; trees, houses, turbines, the lighthouse
// and clouds are billboards sorted far-to-near.

import { clamp, lerp, smoothstep, fbm, hash2, makeRng, mixRgb, css, shade, angleDelta, DEG, TAU } from './util.js';

export const VIEW_W = 1280;
export const VIEW_H = 720;
export const FOCAL = 800; // px per radian-ish; sets the field of view
export const HORIZON_Y = 274; // where sea meets sky when level
export const SUN_AZIMUTH = 288 * DEG; // low in the west-northwest, golden hour

// x east, z north, metres. peak = summit height above the sea.
export const ISLANDS = [
  { name: 'Kestrel Home', x: 0, z: 0, r: 1550, peak: 78, seed: 11 },
  { name: 'Bramble Isle', x: -2700, z: 1900, r: 920, peak: 118, seed: 23 },
  { name: 'Tern Rock', x: 2500, z: 2700, r: 720, peak: 152, seed: 37 },
  { name: 'Gullhaven', x: 4400, z: -700, r: 1150, peak: 92, seed: 41 },
  { name: 'Saltmarsh', x: -4000, z: -1500, r: 1050, peak: 56, seed: 53 },
  { name: 'Windward', x: -1300, z: 4500, r: 1250, peak: 186, seed: 67 },
  { name: 'Puffin Cay', x: 1500, z: -2900, r: 640, peak: 64, seed: 71 },
  // Far mountain ring: backdrop only, well outside the flying area.
  { name: '', x: -9500, z: 5200, r: 2600, peak: 460, seed: 83 },
  { name: '', x: -4200, z: 9800, r: 3000, peak: 540, seed: 89 },
  { name: '', x: 3800, z: 10200, r: 2800, peak: 500, seed: 97 },
  { name: '', x: 9800, z: 4600, r: 2600, peak: 430, seed: 101 },
  { name: '', x: 10400, z: -3200, r: 2900, peak: 470, seed: 103 },
  { name: '', x: 4200, z: -9800, r: 3000, peak: 520, seed: 107 },
  { name: '', x: -4600, z: -9600, r: 2800, peak: 480, seed: 109 },
  { name: '', x: -10200, z: -3600, r: 2700, peak: 440, seed: 113 },
];

// Villages that receive mail. y is filled in from the terrain at load.
export const VILLAGES = [
  { name: 'Bramble Town', x: -3100, z: 1300 },
  { name: 'Gullhaven', x: 5050, z: -400 },
  { name: 'Saltmarsh', x: -4650, z: -1900 },
  { name: 'Puffin Cay', x: 1050, z: -3200 },
  { name: 'Home Village', x: 780, z: 420 },
];

// The home strip: runway 09, threshold at the west end, on the flat south shore.
export const RUNWAY = { cx: 0, cz: -460, heading: 90 * DEG, len: 980, wid: 46, elev: 14 };
export const THRESHOLD = { x: RUNWAY.cx - RUNWAY.len / 2, z: RUNWAY.cz };
export const LIGHTHOUSE = { x: 2420, z: 2620 };

// ---------------------------------------------------------------- terrain ---

function islandHeight(isl, x, z) {
  const dx = x - isl.x;
  const dz = z - isl.z;
  const dist = Math.hypot(dx, dz);
  if (dist > isl.r * 1.45) return -Infinity;
  // Wobbly coastline: the effective radius breathes with low-frequency noise.
  const wobble = 0.78 + 0.5 * fbm(x, z, 1100, isl.seed);
  const t = dist / (isl.r * wobble);
  if (t >= 1) return -Infinity;
  const dome = Math.pow(1 - t * t, 1.35);
  const detail = 0.72 + 0.55 * fbm(x, z, 520, isl.seed + 3);
  return isl.peak * dome * detail + 6 * (1 - t);
}

// Height of the ground (or seabed) at a world point, metres above sea level.
export function terrainHeight(x, z) {
  let h = -16 - 10 * fbm(x, z, 1600, 5); // seabed
  for (const isl of ISLANDS) {
    const ih = islandHeight(isl, x, z);
    if (ih > h) h = ih;
  }
  if (h > 0) h += (fbm(x, z, 210, 9) - 0.5) * 7 * smoothstep(2, 30, h); // field-scale undulation
  // Flatten the airfield plateau around the strip.
  const rx = Math.abs(x - RUNWAY.cx);
  const rz = Math.abs(z - RUNWAY.cz);
  const flat = smoothstep(760, 560, rx) * smoothstep(300, 150, rz);
  if (flat > 0) h = lerp(h, RUNWAY.elev, flat);
  // Obstacle-clear approach and departure corridors along the strip axis, so
  // a 3-degree final never has a hill in it.
  const corridor = smoothstep(280, 130, rz);
  if (corridor > 0 && x < THRESHOLD.x) {
    const cap = RUNWAY.elev + (THRESHOLD.x - x) * 0.032;
    h = lerp(h, Math.min(h, cap), corridor * smoothstep(-2100, -1650, x));
  } else if (corridor > 0 && x > RUNWAY.cx + RUNWAY.len / 2) {
    const cap = RUNWAY.elev + (x - (RUNWAY.cx + RUNWAY.len / 2)) * 0.05;
    h = lerp(h, Math.min(h, cap), corridor * smoothstep(2100, 1650, x));
  }
  return h;
}

for (const v of VILLAGES) v.y = Math.max(4, terrainHeight(v.x, v.z));
LIGHTHOUSE.y = Math.max(20, terrainHeight(LIGHTHOUSE.x, LIGHTHOUSE.z));

// ------------------------------------------------------------- scenery sets ---

const rng = makeRng(20261219);

// Pine trees scattered where the land is green and not too steep.
export const TREES = [];
for (const isl of ISLANDS.slice(0, 7)) {
  let planted = 0;
  for (let tries = 0; tries < 900 && planted < 150; tries++) {
    const a = rng() * TAU;
    const d = Math.sqrt(rng()) * isl.r * 0.92;
    const x = isl.x + Math.cos(a) * d;
    const z = isl.z + Math.sin(a) * d;
    const h = terrainHeight(x, z);
    if (h < 5 || h > 95) continue;
    if (Math.abs(x - RUNWAY.cx) < 620 && Math.abs(z - RUNWAY.cz) < 190) continue; // keep the strip clear
    if (fbm(x, z, 700, 31) < 0.46) continue; // woods grow in stands, fields stay open
    TREES.push({ x, z, y: h, s: 9 + rng() * 9, tone: rng() });
    planted++;
  }
}

// Village houses: warm walls, terracotta or slate roofs, lit windows at dusk.
export const HOUSES = [];
const WALLS = [[243, 228, 199], [238, 205, 170], [232, 190, 160], [247, 240, 224], [226, 199, 178]];
const ROOFS = [[176, 84, 58], [150, 70, 52], [96, 104, 118], [164, 96, 64]];
for (const v of VILLAGES) {
  const n = 16 + Math.floor(rng() * 8);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU;
    const d = 30 + Math.sqrt(rng()) * 230;
    const x = v.x + Math.cos(a) * d;
    const z = v.z + Math.sin(a) * d;
    const h = terrainHeight(x, z);
    if (h < 3) continue;
    HOUSES.push({
      x, z, y: h, w: 14 + rng() * 12, ht: 8 + rng() * 6,
      wall: WALLS[Math.floor(rng() * WALLS.length)],
      roof: ROOFS[Math.floor(rng() * ROOFS.length)],
      lit: 0.4 + rng() * 0.6,
    });
  }
}

// Wind turbines along the Windward ridge.
export const TURBINES = [];
for (let i = 0; i < 6; i++) {
  const x = -1900 + i * 260;
  const z = 4380 + Math.sin(i * 1.7) * 220;
  TURBINES.push({ x, z, y: terrainHeight(x, z), phase: rng() * TAU });
}

// Golden-hour cumulus, drifting slowly east.
export const CLOUDS = [];
for (let i = 0; i < 80; i++) {
  const a = rng() * TAU;
  const d = 900 + Math.sqrt(rng()) * 9500;
  CLOUDS.push({
    x: Math.cos(a) * d, z: Math.sin(a) * d,
    y: 430 + rng() * 320, s: 170 + rng() * 300, seed: rng() * 100,
  });
}

// ------------------------------------------------------------------ camera ---

// Chase camera trailing the plane. Heading and height lag a touch so the view
// settles instead of snapping, and bank slides the camera sideways a little.
export function makeCamera(plane, camState, dt) {
  const k = dt > 0 ? 1 - Math.exp(-dt / 0.45) : 1;
  camState.heading += angleDelta(plane.heading, camState.heading) * k;
  camState.alt += (plane.alt + 11 - camState.alt) * (dt > 0 ? 1 - Math.exp(-dt / 0.6) : 1);
  const back = 46;
  const fx = Math.sin(camState.heading);
  const fz = Math.cos(camState.heading);
  const rx = Math.cos(camState.heading);
  const rz = -Math.sin(camState.heading);
  const side = -plane.bank * 14;
  return {
    x: plane.x - fx * back + rx * side,
    z: plane.z - fz * back + rz * side,
    alt: Math.max(camState.alt, terrainHeight(plane.x, plane.z) + 7),
    heading: camState.heading,
    fx, fz, rx, rz,
    pitch: plane.pitch * 0.35, // horizon breathes with the nose, never fights it
  };
}

// Project a world point. Returns null behind the camera. f = metres ahead,
// scale = pixels per metre at that depth.
export function project(cam, x, y, z) {
  const dx = x - cam.x;
  const dz = z - cam.z;
  const f = dx * cam.fx + dz * cam.fz;
  if (f < 6) return null;
  const r = dx * cam.rx + dz * cam.rz;
  return {
    x: VIEW_W / 2 + (r / f) * FOCAL,
    y: HORIZON_Y + cam.pitch * FOCAL * 0.55 - ((y - cam.alt) / f) * FOCAL,
    f, r, scale: FOCAL / f,
  };
}

// --------------------------------------------------------------------- sky ---

export function drawSky(ctx, cam, t) {
  const grad = ctx.createLinearGradient(0, 0, 0, HORIZON_Y + 130);
  grad.addColorStop(0, '#2c4a7c');
  grad.addColorStop(0.42, '#5f83b4');
  grad.addColorStop(0.72, '#c9a37e');
  grad.addColorStop(0.92, '#f2b879');
  grad.addColorStop(1, '#f7c98b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  // Sun disc and glow, fixed to its azimuth so turning away really turns away.
  const rel = angleDelta(SUN_AZIMUTH, cam.heading);
  if (Math.abs(rel) < 1.25) {
    const sx = VIEW_W / 2 + Math.tan(rel) * FOCAL;
    const sy = HORIZON_Y - 46 + cam.pitch * FOCAL * 0.55;
    const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, 330);
    glow.addColorStop(0, 'rgba(255,226,160,0.95)');
    glow.addColorStop(0.18, 'rgba(255,190,110,0.55)');
    glow.addColorStop(1, 'rgba(255,170,90,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sx - 340, sy - 340, 680, 680);
    ctx.beginPath();
    ctx.arc(sx, sy, 30, 0, TAU);
    ctx.fillStyle = '#ffe9b8';
    ctx.fill();
  }

  // Thin high cloud bands catching the light.
  ctx.save();
  for (let i = 0; i < 7; i++) {
    const seed = i * 17.3;
    const az = hash2(i, 4, 77) * TAU;
    const d = angleDelta(az, cam.heading);
    if (Math.abs(d) > 1.1) continue;
    const bx = VIEW_W / 2 + Math.tan(d) * FOCAL + Math.sin(t * 0.01 + seed) * 6;
    const by = 58 + hash2(i, 9, 77) * 150 + cam.pitch * FOCAL * 0.55;
    const bw = 190 + hash2(i, 12, 77) * 260;
    ctx.fillStyle = `rgba(255,214,178,${0.16 + hash2(i, 3, 77) * 0.14})`;
    ctx.beginPath();
    ctx.ellipse(bx, by, bw, 9 + hash2(i, 5, 77) * 10, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

// ------------------------------------------------------------------ ground ---

const FOG = [238, 190, 145];
const SEA_DEEP = [24, 74, 110];
const SEA_SHALLOW = [52, 138, 152];
const SAND = [232, 204, 152];
const FIELDS = [
  [126, 168, 84], [96, 148, 74], [170, 178, 96], [205, 180, 102],
  [140, 160, 78], [112, 140, 66], [188, 152, 96], [86, 128, 70],
];
const FOREST = [52, 96, 58];
const ROCK = [128, 112, 98];
const HIGH = [150, 132, 112];

function groundColour(x, z, h, f, t, cam) {
  let c;
  if (h < 0.4) {
    // Sea: shallow turquoise over the sandbanks, deep blue offshore, with a
    // moving sparkle and a glitter path under the sun.
    c = mixRgb(SEA_SHALLOW, SEA_DEEP, clamp(-h / 22, 0, 1));
    const cell = hash2(Math.floor(x / 18), Math.floor(z / 18), 201);
    const twinkle = hash2(Math.floor(x / 18), Math.floor(z / 18) + Math.floor(t * 1.6), 207);
    const bearing = Math.atan2(x - cam.x, z - cam.z);
    const glitter = Math.exp(-Math.pow(angleDelta(bearing, SUN_AZIMUTH) / 0.22, 2));
    const sparkle = cell > 0.93 ? 0.08 : 0;
    c = mixRgb(c, [255, 214, 150], clamp(glitter * (0.08 + twinkle * 0.3) + sparkle, 0, 0.4));
    c = shade(c, 0.985 + 0.03 * fbm(x, z, 300, 211));
  } else if (h < 3.6) {
    c = mixRgb(SAND, [216, 184, 128], fbm(x, z, 160, 223));
  } else if (h > 150) {
    c = mixRgb(ROCK, HIGH, clamp((h - 150) / 260, 0, 1));
  } else if (h > 92) {
    c = mixRgb(FOREST, ROCK, (h - 92) / 58);
  } else {
    // Patchwork fields in the lowlands, forest stands on the rises.
    const fieldId = hash2(Math.floor(x / 165), Math.floor(z / 165), 227);
    c = FIELDS[Math.floor(fieldId * FIELDS.length) % FIELDS.length];
    const woods = smoothstep(0.52, 0.68, fbm(x, z, 700, 31));
    c = mixRgb(c, FOREST, woods * 0.85);
    c = shade(c, 0.982 + 0.036 * fbm(x, z, 130, 229));
  }
  if (h > 0.4 && x > -1550 && x < 720 && Math.abs(z - RUNWAY.cz) < 280) {
    c = mixRgb(c, [112, 140, 86], 0.82);
  }
  // Warm aerial perspective: distant land melts into the evening haze.
  return mixRgb(c, FOG, clamp(1 - Math.exp(-f / 7200), 0, 0.76));
}

const ROWS = 66;
const COLS = 88;
const rowDist = [];
for (let i = 0; i <= ROWS; i++) rowDist.push(26 * Math.pow(8200 / 26, i / ROWS));

export function drawGround(ctx, cam, t) {
  // Grid of world points in camera space, heights sampled once per corner.
  const pts = [];
  for (let i = 0; i <= ROWS; i++) {
    const f = rowDist[i];
    const row = [];
    for (let j = 0; j <= COLS; j++) {
      const u = -0.94 + (1.88 * j) / COLS;
      const r = u * f;
      const x = cam.x + cam.fx * f + cam.rx * r;
      const z = cam.z + cam.fz * f + cam.rz * r;
      const h = terrainHeight(x, z);
      row.push({ x, z, h, sx: VIEW_W / 2 + u * FOCAL, sy: HORIZON_Y + cam.pitch * FOCAL * 0.55 - ((Math.max(h, 0) - cam.alt) / f) * FOCAL });
    }
    pts.push(row);
  }
  // Far to near so nearer shore overlaps correctly.
  for (let i = ROWS - 1; i >= 0; i--) {
    const f = rowDist[i];
    for (let j = 0; j < COLS; j++) {
      const a = pts[i][j];
      const b = pts[i][j + 1];
      const c = pts[i + 1][j + 1];
      const d = pts[i + 1][j];
      if (a.sy < HORIZON_Y - 190 && d.sy < HORIZON_Y - 190) continue;
      const cxw = (a.x + c.x) / 2;
      const czw = (a.z + c.z) / 2;
      const ch = (a.h + b.h + c.h + d.h) / 4;
      let col = groundColour(cxw, czw, ch, f, t, cam);
      // Slope shading: west faces catch the sun, east faces fall into shade.
      if (ch > 1) {
        const dh = (pts[i][Math.min(j + 1, COLS)].h - pts[i][Math.max(j - 1, 0)].h);
        col = shade(col, clamp(1 - dh * 0.0021, 0.9, 1.07));
      }
      ctx.fillStyle = css(col);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.lineTo(c.sx, c.sy);
      ctx.lineTo(d.sx, d.sy);
      ctx.closePath();
      ctx.fill();
    }
  }
}

// ------------------------------------------------------------------ runway ---

function groundQuad(ctx, cam, corners, fill) {
  const p = corners.map(([x, z, y]) => project(cam, x, y ?? RUNWAY.elev, z));
  if (p.some((q) => !q)) return false;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(p[0].x, p[0].y);
  for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
  ctx.closePath();
  ctx.fill();
  return true;
}

// Runway 09 with threshold piano keys, centreline, edge lights, approach
// lights and a PAPI whose reds/whites answer the pilot's glidepath.
export function drawRunway(ctx, cam, plane, t) {
  const { cx, cz, len, wid, elev } = RUNWAY;
  const x0 = cx - len / 2;
  const x1 = cx + len / 2;
  const z0 = cz - wid / 2;
  const z1 = cz + wid / 2;
  const near = project(cam, cx, elev, cz);
  if (!near || near.f > 7000) return;

  groundQuad(ctx, cam, [[x0 - 26, z0 - 16], [x1 + 26, z0 - 16], [x1 + 26, z1 + 16], [x0 - 26, z1 + 16]], '#7d8a68'); // graded shoulder
  groundQuad(ctx, cam, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], '#3c4148'); // asphalt
  groundQuad(ctx, cam, [[x0, z0], [x1, z0], [x1, z0 + 1.6], [x0, z0 + 1.6]], '#e8e4d8');
  groundQuad(ctx, cam, [[x0, z1 - 1.6], [x1, z1 - 1.6], [x1, z1], [x0, z1]], '#e8e4d8');
  // Threshold piano keys.
  for (let i = 0; i < 8; i++) {
    const kz = z0 + 4 + i * ((wid - 8) / 8);
    groundQuad(ctx, cam, [[x0 + 6, kz], [x0 + 42, kz], [x0 + 42, kz + 2.6], [x0 + 6, kz + 2.6]], '#f2eee2');
  }
  // Centreline dashes and touchdown-zone marks.
  for (let x = x0 + 70; x < x1 - 40; x += 62) {
    groundQuad(ctx, cam, [[x, cz - 0.9], [x + 32, cz - 0.9], [x + 32, cz + 0.9], [x, cz + 0.9]], '#e9e5d6');
  }
  for (const s of [-1, 1]) {
    groundQuad(ctx, cam, [[x0 + 150, cz + s * 9 - 1.6], [x0 + 196, cz + s * 9 - 1.6], [x0 + 196, cz + s * 9 + 1.6], [x0 + 150, cz + s * 9 + 1.6]], '#e9e5d6');
  }
  // Edge lights and the approach-light row reaching west over the shore.
  const light = (x, z, y, colour, r) => {
    const p = project(cam, x, y, z);
    if (!p || p.f > 5200) return;
    const rad = clamp(r * p.scale, 1.1, 7);
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad * 2.6, 0, TAU);
    ctx.fillStyle = colour.replace('A', '0.22');
    ctx.fill();
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad, 0, TAU);
    ctx.fillStyle = colour.replace('A', '1');
    ctx.fill();
  };
  for (let x = x0; x <= x1; x += 82) {
    light(x, z0 - 2.5, elev + 1, 'rgba(255,226,160,A)', 0.55);
    light(x, z1 + 2.5, elev + 1, 'rgba(255,226,160,A)', 0.55);
  }
  for (let i = 1; i <= 7; i++) light(x0 - i * 58, cz, elev + 1.5, 'rgba(255,240,200,A)', 0.7);

  // PAPI: four lamps left of the threshold. On a 3-degree glide two are
  // white, two red; high shows more white, low more red.
  const dx = THRESHOLD.x - plane.x;
  const dz = THRESHOLD.z - plane.z;
  const distToThr = Math.hypot(dx, dz);
  const glide = Math.atan2(plane.alt - elev, Math.max(1, distToThr)) / DEG;
  const whites = glide > 3.6 ? 4 : glide > 3.25 ? 3 : glide > 2.75 ? 2 : glide > 2.4 ? 1 : 0;
  for (let i = 0; i < 4; i++) {
    light(x0 + 120, z1 + 14 + i * 7, elev + 1.6, i < whites ? 'rgba(255,250,235,A)' : 'rgba(255,70,50,A)', 1.35);
  }

  // Windsock and the little hangar row north of the strip.
  const sock = project(cam, x0 + 210, elev, z1 + 66);
  if (sock && sock.f < 2600) {
    const s = sock.scale;
    ctx.strokeStyle = '#d8d4c8';
    ctx.lineWidth = Math.max(1, 0.35 * s);
    ctx.beginPath();
    ctx.moveTo(sock.x, sock.y);
    ctx.lineTo(sock.x, sock.y - 9 * s);
    ctx.stroke();
    const flutter = Math.sin(t * 6) * 0.12;
    ctx.fillStyle = '#e8763a';
    ctx.beginPath();
    ctx.moveTo(sock.x, sock.y - 9 * s);
    ctx.lineTo(sock.x + (7 + flutter * 8) * s, sock.y - 8.2 * s);
    ctx.lineTo(sock.x, sock.y - 7.4 * s);
    ctx.closePath();
    ctx.fill();
  }
}

// ----------------------------------------------------------------- objects ---

function drawTree(ctx, p, tree) {
  const s = p.scale;
  const hgt = tree.s * s;
  if (hgt < 2.5) return;
  const w = hgt * 0.42;
  ctx.fillStyle = '#5a4632';
  ctx.fillRect(p.x - 0.5 * s, p.y - 2.2 * s, Math.max(1, s), 2.2 * s);
  const greens = ['#2e5c38', '#356843', '#2a5234'];
  for (let layer = 0; layer < 3; layer++) {
    const ly = p.y - hgt * (0.24 + layer * 0.26);
    const lw = w * (1 - layer * 0.27);
    ctx.fillStyle = greens[(layer + Math.floor(tree.tone * 3)) % 3];
    ctx.beginPath();
    ctx.moveTo(p.x - lw, ly);
    ctx.lineTo(p.x, ly - hgt * 0.42);
    ctx.lineTo(p.x + lw, ly);
    ctx.closePath();
    ctx.fill();
  }
  // Warm rim where the low sun catches the west side.
  ctx.strokeStyle = 'rgba(255,190,120,0.5)';
  ctx.lineWidth = Math.max(1, 0.22 * s);
  ctx.beginPath();
  ctx.moveTo(p.x - w * 0.46, p.y - hgt * 0.5);
  ctx.lineTo(p.x, p.y - hgt * 1.04);
  ctx.stroke();
}

function drawHouse(ctx, p, house) {
  const s = p.scale;
  const w = house.w * s;
  const hgt = house.ht * s;
  if (w < 3) return;
  ctx.fillStyle = css(shade(house.wall, 0.94));
  ctx.fillRect(p.x - w / 2, p.y - hgt, w, hgt);
  ctx.fillStyle = css(house.roof);
  ctx.beginPath();
  ctx.moveTo(p.x - w * 0.62, p.y - hgt);
  ctx.lineTo(p.x, p.y - hgt - w * 0.34);
  ctx.lineTo(p.x + w * 0.62, p.y - hgt);
  ctx.closePath();
  ctx.fill();
  if (w > 14) {
    ctx.fillStyle = `rgba(255,206,120,${house.lit})`;
    const ww = Math.max(1.5, w * 0.13);
    ctx.fillRect(p.x - w * 0.3, p.y - hgt * 0.62, ww, ww * 1.25);
    ctx.fillRect(p.x + w * 0.16, p.y - hgt * 0.62, ww, ww * 1.25);
  }
}

function drawTurbine(ctx, p, turb, t) {
  const s = p.scale;
  const towerH = 62 * s;
  if (towerH < 4) return;
  ctx.strokeStyle = '#e9e7df';
  ctx.lineWidth = Math.max(1, 1.5 * s);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(p.x, p.y - towerH);
  ctx.stroke();
  const hubY = p.y - towerH;
  const blade = 30 * s;
  ctx.lineWidth = Math.max(1, 1.1 * s);
  for (let i = 0; i < 3; i++) {
    const a = turb.phase + t * 1.5 + (i * TAU) / 3;
    ctx.beginPath();
    ctx.moveTo(p.x, hubY);
    ctx.lineTo(p.x + Math.cos(a) * blade, hubY + Math.sin(a) * blade);
    ctx.stroke();
  }
  ctx.fillStyle = '#f4f2ea';
  ctx.beginPath();
  ctx.arc(p.x, hubY, Math.max(1, 1.8 * s), 0, TAU);
  ctx.fill();
}

function drawLighthouse(ctx, cam, t) {
  const base = project(cam, LIGHTHOUSE.x, LIGHTHOUSE.y, LIGHTHOUSE.z);
  if (!base || base.f > 9000) return;
  const s = base.scale;
  const hgt = 46 * s;
  if (hgt < 5) return;
  const w = 6.5 * s;
  // Rotating beam first, so the tower paints over its root.
  const lampY = base.y - hgt;
  const beamA = t * 0.45;
  const beamLen = 340 * s;
  const grad = ctx.createLinearGradient(base.x, lampY, base.x + Math.cos(beamA) * beamLen, lampY + Math.sin(beamA) * beamLen * 0.24);
  grad.addColorStop(0, 'rgba(255,240,190,0.5)');
  grad.addColorStop(1, 'rgba(255,240,190,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(base.x, lampY);
  ctx.lineTo(base.x + Math.cos(beamA) * beamLen, lampY + Math.sin(beamA) * beamLen * 0.24 - 16 * s);
  ctx.lineTo(base.x + Math.cos(beamA) * beamLen, lampY + Math.sin(beamA) * beamLen * 0.24 + 16 * s);
  ctx.closePath();
  ctx.fill();
  // Striped tower.
  for (let i = 0; i < 5; i++) {
    const y0 = base.y - (hgt * i) / 5;
    const y1 = base.y - (hgt * (i + 1)) / 5;
    const w0 = w * (1 - i * 0.07);
    const w1 = w * (1 - (i + 1) * 0.07);
    ctx.fillStyle = i % 2 ? '#c8433c' : '#f3eee2';
    ctx.beginPath();
    ctx.moveTo(base.x - w0 / 2, y0);
    ctx.lineTo(base.x + w0 / 2, y0);
    ctx.lineTo(base.x + w1 / 2, y1);
    ctx.lineTo(base.x - w1 / 2, y1);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#333a44';
  ctx.fillRect(base.x - w * 0.42, lampY - 4.5 * s, w * 0.84, 4.5 * s);
  ctx.beginPath();
  ctx.moveTo(base.x - w * 0.55, lampY - 4.5 * s);
  ctx.lineTo(base.x, lampY - 10 * s);
  ctx.lineTo(base.x + w * 0.55, lampY - 4.5 * s);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(base.x, lampY - 2.2 * s, Math.max(1.4, 2 * s), 0, TAU);
  ctx.fillStyle = '#ffeeb4';
  ctx.fill();
}

function drawCloud(ctx, p, cloud, t) {
  const s = p.scale;
  const w = cloud.s * s;
  if (w < 24 || p.y < -160) return;
  const drift = Math.sin(t * 0.008 + cloud.seed) * 8;
  const puffs = 6;
  for (let i = 0; i < puffs; i++) {
    const px = p.x + drift + (hash2(i, cloud.seed | 0, 301) - 0.5) * w * 1.5;
    const py = p.y + (hash2(i, cloud.seed | 0, 307) - 0.5) * w * 0.22;
    const pr = w * (0.22 + hash2(i, cloud.seed | 0, 311) * 0.2);
    const g = ctx.createRadialGradient(px, py - pr * 0.3, pr * 0.1, px, py, pr * 1.5);
    g.addColorStop(0, 'rgba(255,238,220,0.85)');
    g.addColorStop(0.65, 'rgba(250,214,188,0.62)');
    g.addColorStop(1, 'rgba(240,196,176,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(px, py, pr * 1.28, pr * 0.8, 0, 0, TAU);
    ctx.fill();
  }
}

// Every billboard in one far-to-near pass so villages sit inside their woods
// and clouds drift behind the hills they pass.
export function drawScenery(ctx, cam, t) {
  const items = [];
  const push = (kind, obj, x, y, z, maxF) => {
    const p = project(cam, x, y, z);
    if (p && p.f < maxF && p.x > -260 && p.x < VIEW_W + 260 && p.y > -320 && p.y < VIEW_H + 160) {
      items.push({ kind, obj, p });
    }
  };
  for (const tree of TREES) push('tree', tree, tree.x, tree.y, tree.z, 3600);
  for (const house of HOUSES) push('house', house, house.x, house.y, house.z, 4200);
  for (const turb of TURBINES) push('turbine', turb, turb.x, turb.y, turb.z, 7000);
  for (const cloud of CLOUDS) push('cloud', cloud, cloud.x, cloud.y, cloud.z, 12000);
  items.sort((a, b) => b.p.f - a.p.f);
  for (const it of items) {
    if (it.kind === 'tree') drawTree(ctx, it.p, it.obj);
    else if (it.kind === 'house') drawHouse(ctx, it.p, it.obj);
    else if (it.kind === 'turbine') drawTurbine(ctx, it.p, it.obj, t);
    else drawCloud(ctx, it.p, it.obj, t);
  }
  drawLighthouse(ctx, cam, t);
}

// A glowing target ring standing in the air, squashed by the viewing angle so
// it reads as a hoop you thread, not a circle pasted on the screen.
export function drawRing(ctx, cam, ring, state, t) {
  const p = project(cam, ring.x, ring.y, ring.z);
  if (!p || p.f > 6500) return null;
  const radiusPx = ring.r * p.scale;
  if (radiusPx < 2) return p;
  const facing = Math.abs(Math.cos(angleDelta(ring.heading, cam.heading)));
  const squash = clamp(0.34 + 0.66 * facing, 0.34, 1);
  const colours = {
    next: ['#ffd34d', 'rgba(255,190,60,'],
    later: ['#57d8c9', 'rgba(70,210,195,'],
    done: ['rgba(160,220,170,0.55)', 'rgba(140,210,160,'],
  }[state];
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(-(ring.tilt || 0));
  ctx.scale(squash, 1);
  const pulse = state === 'next' ? 1 + Math.sin(t * 4.2) * 0.035 : 1;
  ctx.beginPath();
  ctx.arc(0, 0, radiusPx * pulse, 0, TAU);
  ctx.strokeStyle = colours[1] + '0.28)';
  ctx.lineWidth = Math.max(3, radiusPx * 0.3);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, radiusPx * pulse, 0, TAU);
  ctx.strokeStyle = colours[0];
  ctx.lineWidth = clamp(radiusPx * 0.13, 2, 15);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, radiusPx * pulse * 0.9, 0, TAU);
  ctx.strokeStyle = 'rgba(255,252,240,0.75)';
  ctx.lineWidth = clamp(radiusPx * 0.035, 1, 4);
  ctx.stroke();
  // Chevrons on the hoop so its plane is unmistakable at a glance.
  ctx.fillStyle = colours[0];
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4 + t * (state === 'next' ? 0.7 : 0.15);
    const cxp = Math.cos(a) * radiusPx * pulse;
    const cyp = Math.sin(a) * radiusPx * pulse;
    const cs = clamp(radiusPx * 0.1, 2, 11);
    ctx.beginPath();
    ctx.moveTo(cxp, cyp - cs);
    ctx.lineTo(cxp + cs * 0.8, cyp + cs * 0.7);
    ctx.lineTo(cxp - cs * 0.8, cyp + cs * 0.7);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  return p;
}

// A mail drop zone: glowing target rings painted on the village green plus a
// soft beacon column so it can be found from altitude.
export function drawDropZone(ctx, cam, zone, state, t) {
  const gy = terrainHeight(zone.x, zone.z);
  const centre = project(cam, zone.x, gy, zone.z);
  if (!centre || centre.f > 7000) return null;
  const colour = state === 'next' ? '255,211,77' : state === 'done' ? '140,220,160' : '87,216,201';
  for (const rr of [zone.r, zone.r * 0.62, zone.r * 0.3]) {
    ctx.beginPath();
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * TAU;
      const p = project(cam, zone.x + Math.cos(a) * rr, gy + 1.2, zone.z + Math.sin(a) * rr);
      if (!p) continue;
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = `rgba(${colour},${state === 'next' ? 0.95 : 0.6})`;
    ctx.lineWidth = clamp(centre.scale * 2.4, 1.4, 6);
    ctx.stroke();
  }
  if (state === 'next') {
    const top = project(cam, zone.x, gy + 230, zone.z);
    if (top) {
      const g = ctx.createLinearGradient(0, top.y, 0, centre.y);
      g.addColorStop(0, `rgba(${colour},0)`);
      g.addColorStop(1, `rgba(${colour},${0.3 + Math.sin(t * 3) * 0.08})`);
      ctx.fillStyle = g;
      const w = clamp(zone.r * centre.scale * 0.5, 3, 90);
      ctx.fillRect(centre.x - w / 2, top.y, w, centre.y - top.y);
    }
  }
  return centre;
}
