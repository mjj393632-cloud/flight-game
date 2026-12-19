// The little mail plane: a forgiving but honest flight model (throttle, pitch,
// bank, rudder, flaps, stall, wind) and the hand-drawn aircraft herself —
// cream and teal, orange tips, registration on the wing, nav lights lit.

import { clamp, lerp, damp, DEG, TAU } from './util.js';
import { terrainHeight, project, VIEW_W } from './world.js';

export const STALL_SPEED = 23; // m/s, flaps up (~45 kt)
export const MAX_SPEED = 82; // m/s before the airframe complains (~160 kt)

export function createPlane() {
  return {
    x: 0, z: 0, alt: 14, heading: 90 * DEG,
    speed: 0, pitch: 0, bank: 0, vs: 0, // vs = vertical speed m/s
    throttle: 0, fuel: 100, hull: 100,
    flaps: false, onGround: true, stalled: false, buffet: 0,
    pitchIn: 0, bankIn: 0, rudderIn: 0, propAngle: 0,
    trackX: 0, trackZ: 0, // ground-track velocity incl. wind, for parcel drops
  };
}

export function placePlane(plane, { x, z, alt, heading, speed, throttle, fuel }) {
  Object.assign(plane, {
    x, z, alt, heading, speed, throttle,
    fuel: fuel ?? 100, hull: 100, pitch: 0, bank: 0, vs: 0,
    flaps: false, onGround: speed === 0, stalled: false,
  });
}

// Advance the flight model. input: {pitch, bank, rudder, throttleDelta} each
// in [-1,1] (throttleDelta is a rate). wind: {x,z} m/s. Returns nothing; the
// caller reads plane state and decides collisions and scoring.
export function stepPlane(plane, input, dt, wind) {
  plane.pitchIn = input.pitch;
  plane.bankIn = input.bank;
  plane.rudderIn = input.rudder;
  plane.throttle = clamp(plane.throttle + input.throttleDelta * dt * 0.55, 0, 1);
  if (plane.fuel <= 0) plane.throttle = Math.min(plane.throttle, 0); // engine starved
  plane.fuel = Math.max(0, plane.fuel - dt * (0.02 + plane.throttle * 0.13));
  plane.propAngle += dt * (6 + plane.throttle * 55);

  const stallSpeed = plane.flaps ? STALL_SPEED * 0.82 : STALL_SPEED;

  if (plane.onGround) {
    // Ground roll: throttle against drag and brakes, nosewheel steering,
    // rotate once the wing is ready and the pilot asks.
    const thrust = plane.throttle * 8.2 * (1 - plane.speed / 115);
    const drag = 0.00055 * plane.speed * plane.speed + (input.brake ? 4.2 : 0.35);
    plane.speed = Math.max(0, plane.speed + (thrust - drag) * dt);
    plane.heading += input.rudder * dt * clamp(plane.speed / 22, 0, 1) * 0.5;
    plane.heading += input.bank * dt * clamp(plane.speed / 30, 0, 1) * 0.22;
    plane.bank = damp(plane.bank, 0, 0.25, dt);
    plane.pitch = damp(plane.pitch, plane.speed > stallSpeed * 1.05 && input.pitch > 0.25 ? 0.16 : 0, 0.3, dt);
    plane.alt = terrainHeight(plane.x, plane.z) + 1.6;
    plane.vs = 0;
    if (plane.speed > stallSpeed * 1.12 && input.pitch > 0.25) {
      plane.onGround = false;
      plane.vs = 2.2;
      plane.alt += 0.6;
    }
  } else {
    // Attitude: pitch and bank chase the pilot's ask, slower when slow.
    const authority = clamp(plane.speed / 34, 0.35, 1.15);
    const pitchTarget = input.pitch * 0.42;
    plane.pitch = damp(plane.pitch, pitchTarget, 0.55 / authority, dt);
    const bankTarget = input.bank * 0.98;
    plane.bank = damp(plane.bank, bankTarget, 0.42 / authority, dt);

    // Stall: below flying speed the wing lets go — buffet, sink, nose drops.
    plane.stalled = plane.speed < stallSpeed;
    plane.buffet = damp(plane.buffet, plane.stalled ? clamp((stallSpeed - plane.speed) / 7, 0.25, 1) : 0, 0.18, dt);
    if (plane.stalled) plane.pitch = damp(plane.pitch, -0.3, 0.5, dt);

    // Coordinated turn from bank, plus a whisper of rudder.
    const turnRate = (9.81 * Math.tan(clamp(plane.bank, -1.15, 1.15))) / Math.max(plane.speed, 20);
    plane.heading += (turnRate * clamp(plane.speed / stallSpeed, 0.4, 1) + input.rudder * 0.14) * dt;

    // Energy: thrust and drag along the flight path, gravity trading speed
    // for height. Flaps add drag and lift; a steep bank bleeds speed.
    const thrust = plane.throttle * 8.2 * (1 - plane.speed / 115);
    const drag = 0.00055 * plane.speed * plane.speed * (plane.flaps ? 1.55 : 1)
      + Math.abs(Math.sin(plane.bank)) * 0.55;
    plane.speed = clamp(plane.speed + (thrust - drag - 9.81 * Math.sin(plane.pitch) * 0.82) * dt, 6, 96);

    const liftSink = plane.stalled ? (stallSpeed - plane.speed) * 0.62 : 0;
    const bankSink = Math.max(0, Math.abs(plane.bank) - 0.55) * 3.2;
    plane.vs = plane.speed * Math.sin(plane.pitch) * 0.92 - liftSink - bankSink
      + (plane.flaps ? 0.7 : 0);
    plane.alt += plane.vs * dt;
  }

  // Position: air velocity along the nose plus the wind's push.
  const vx = Math.sin(plane.heading) * plane.speed + wind.x;
  const vz = Math.cos(plane.heading) * plane.speed + wind.z;
  plane.trackX = vx;
  plane.trackZ = vz;
  plane.x += vx * dt;
  plane.z += vz * dt;
  // Soft world edge: a gentle headwind wall far out over the sea.
  const edge = Math.hypot(plane.x, plane.z);
  if (edge > 8200) {
    plane.x *= 8200 / edge;
    plane.z *= 8200 / edge;
  }
}

// ------------------------------------------------------------- the drawing ---

const CREAM = '#f4ead3';
const CREAM_SHADE = '#e2d3b2';
const TEAL = '#177e7a';
const TEAL_DARK = '#0f5f5c';
const ORANGE = '#e8763a';

// Soft shadow blob where the sun throws the plane onto land or sea.
export function drawPlaneShadow(ctx, cam, plane) {
  const gy = Math.max(terrainHeight(plane.x, plane.z), 0);
  const heightAbove = plane.alt - gy;
  if (heightAbove > 420) return;
  const p = project(cam, plane.x + heightAbove * 0.42, gy + 0.6, plane.z + heightAbove * 0.16);
  if (!p) return;
  const w = clamp(13 * p.scale, 4, 104);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(-plane.bank * 0.4);
  ctx.beginPath();
  ctx.ellipse(0, 0, w, w * 0.3, 0, 0, TAU);
  ctx.fillStyle = `rgba(20,34,44,${clamp(0.27 - heightAbove / 1600, 0.04, 0.27)})`;
  ctx.fill();
  ctx.restore();
}

// The aircraft from the chase view: tail nearest, nose away, wings spanning
// the frame. Bank rolls her, pitch slides her, control surfaces answer.
export function drawPlane(ctx, plane, t, view = {}) {
  const shake = plane.buffet * 3.2;
  const cx = VIEW_W / 2 - plane.bank * 26 + Math.sin(t * 47) * shake;
  const cy = (view.cy ?? 512) - plane.pitch * 105 + Math.cos(t * 53) * shake * 0.7;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.bank * 0.94);
  ctx.scale(1.1, 0.84); // foreshorten: chase view, not top view
  const S = view.scale ?? 1; // wingspan ~472 px at S=1

  // Propeller disc, seen edge-on past the cowling: a translucent ellipse with
  // two blade streaks sweeping through it.
  ctx.save();
  ctx.translate(0, -104 * S);
  ctx.beginPath();
  ctx.ellipse(0, 0, 92 * S, 21 * S, 0, 0, TAU);
  ctx.fillStyle = `rgba(52,48,44,${0.1 + plane.throttle * 0.13})`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,62,54,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let i = 0; i < 2; i++) {
    const a = plane.propAngle + i * Math.PI;
    ctx.strokeStyle = 'rgba(40,36,32,0.55)';
    ctx.lineWidth = 5 * S;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * -88 * S, Math.sin(a) * -19 * S);
    ctx.lineTo(Math.cos(a) * 88 * S, Math.sin(a) * 19 * S);
    ctx.stroke();
  }
  ctx.restore();

  // Main wing: tapered, slight dihedral, teal with orange tips. Ailerons
  // deflect against each other with bank input.
  const wing = (side) => {
    const tipX = side * 236 * S;
    const tipY = -34 * S;
    const rootY = -6 * S;
    const grad = ctx.createLinearGradient(0, rootY, tipX, tipY);
    grad.addColorStop(0, TEAL);
    grad.addColorStop(0.78, TEAL);
    grad.addColorStop(0.82, ORANGE);
    grad.addColorStop(1, '#f08a4c');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(side * 16 * S, rootY - 17 * S);
    ctx.lineTo(tipX, tipY - 8 * S);
    ctx.quadraticCurveTo(side * 246 * S, tipY + 2 * S, tipX, tipY + 13 * S);
    ctx.lineTo(side * 16 * S, rootY + 19 * S);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,50,48,0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Aileron hinge line + deflection shading.
    const ail = plane.bankIn * side * 7 * S;
    ctx.strokeStyle = 'rgba(8,44,42,0.6)';
    ctx.beginPath();
    ctx.moveTo(side * 128 * S, -20 * S + ail * 0.4);
    ctx.lineTo(side * 228 * S, tipY + 9 * S + ail);
    ctx.stroke();
    // Panel ribs.
    ctx.strokeStyle = 'rgba(255,255,255,0.13)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const rx = side * (46 + i * 42) * S;
      ctx.beginPath();
      ctx.moveTo(rx, -13 * S - i * 4.4 * S);
      ctx.lineTo(rx, 12 * S - i * 4.4 * S);
      ctx.stroke();
    }
  };
  wing(-1);
  wing(1);
  // Registration on the right wing, reading away from the viewer.
  ctx.save();
  ctx.translate(150 * S, -16 * S);
  ctx.rotate(-0.1);
  ctx.scale(1, 0.62);
  ctx.font = `700 ${25 * S}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(244,234,211,0.92)';
  ctx.fillText('KP-07', 0, 0);
  ctx.restore();

  // Wing struts down to the lower fuselage.
  ctx.strokeStyle = '#c9b489';
  ctx.lineWidth = 4.5 * S;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 118 * S, -12 * S);
    ctx.lineTo(side * 20 * S, 58 * S);
    ctx.stroke();
  }

  // Fixed landing gear: legs, spats and wheels tucked under the wing roots.
  for (const side of [-1, 1]) {
    ctx.strokeStyle = '#8a7a5c';
    ctx.lineWidth = 5 * S;
    ctx.beginPath();
    ctx.moveTo(side * 34 * S, 26 * S);
    ctx.lineTo(side * 58 * S, 66 * S);
    ctx.stroke();
    ctx.fillStyle = TEAL_DARK;
    ctx.beginPath();
    ctx.ellipse(side * 60 * S, 70 * S, 13 * S, 17 * S, side * 0.18, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#2c2c30';
    ctx.beginPath();
    ctx.ellipse(side * 60 * S, 80 * S, 10 * S, 9 * S, 0, 0, TAU);
    ctx.fill();
  }

  // Fuselage: a tapered teardrop from cowling (far) to tail (near), cream
  // over a teal belly stripe, warm light from the west.
  const bodyGrad = ctx.createLinearGradient(-34 * S, 0, 34 * S, 0);
  bodyGrad.addColorStop(0, '#fff6e0');
  bodyGrad.addColorStop(0.45, CREAM);
  bodyGrad.addColorStop(1, CREAM_SHADE);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(0, -112 * S);
  ctx.bezierCurveTo(30 * S, -104 * S, 36 * S, -62 * S, 33 * S, -18 * S);
  ctx.bezierCurveTo(30 * S, 34 * S, 22 * S, 88 * S, 13 * S, 126 * S);
  ctx.quadraticCurveTo(0, 136 * S, -13 * S, 126 * S);
  ctx.bezierCurveTo(-22 * S, 88 * S, -30 * S, 34 * S, -33 * S, -18 * S);
  ctx.bezierCurveTo(-36 * S, -62 * S, -30 * S, -104 * S, 0, -112 * S);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,96,60,0.5)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Cheatline sweeping along the flank.
  ctx.strokeStyle = ORANGE;
  ctx.lineWidth = 6 * S;
  ctx.beginPath();
  ctx.moveTo(-31 * S, -30 * S);
  ctx.bezierCurveTo(-29 * S, 30 * S, -20 * S, 84 * S, -11 * S, 122 * S);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(31 * S, -30 * S);
  ctx.bezierCurveTo(29 * S, 30 * S, 20 * S, 84 * S, 11 * S, 122 * S);
  ctx.stroke();
  // Engine cowling and exhaust stubs.
  ctx.fillStyle = TEAL;
  ctx.beginPath();
  ctx.ellipse(0, -98 * S, 27 * S, 19 * S, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.beginPath();
  ctx.ellipse(-9 * S, -104 * S, 11 * S, 6 * S, -0.4, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#6b5a44';
  ctx.fillRect(-30 * S, -84 * S, 7 * S, 12 * S);
  ctx.fillRect(23 * S, -84 * S, 7 * S, 12 * S);

  // Canopy bubble with a sunset glint and the pilot's silhouette inside.
  const canopyGrad = ctx.createLinearGradient(-20 * S, -70 * S, 20 * S, -20 * S);
  canopyGrad.addColorStop(0, '#bfe0e8');
  canopyGrad.addColorStop(0.45, '#4d7d94');
  canopyGrad.addColorStop(1, '#274b5e');
  ctx.fillStyle = canopyGrad;
  ctx.beginPath();
  ctx.ellipse(0, -46 * S, 17.5 * S, 27 * S, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,40,50,0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = 'rgba(38,34,40,0.85)';
  ctx.beginPath();
  ctx.arc(0, -38 * S, 7 * S, 0, TAU); // pilot's head
  ctx.fill();
  ctx.fillStyle = '#7a4a34';
  ctx.beginPath();
  ctx.arc(0, -40.5 * S, 7 * S, Math.PI, TAU); // leather cap
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,240,210,0.85)';
  ctx.lineWidth = 3 * S;
  ctx.beginPath();
  ctx.arc(0, -46 * S, 14 * S, Math.PI * 1.12, Math.PI * 1.5);
  ctx.stroke();
  // Mail sacks visible behind the seats.
  ctx.fillStyle = '#c8a468';
  ctx.beginPath();
  ctx.ellipse(-11 * S, 6 * S, 8.5 * S, 11 * S, 0.2, 0, TAU);
  ctx.ellipse(11 * S, 8 * S, 8 * S, 10.5 * S, -0.15, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(110,82,44,0.7)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Tailplane with elevator deflection, then the fin rising toward us.
  const elev = plane.pitchIn * 6 * S;
  for (const side of [-1, 1]) {
    ctx.fillStyle = TEAL;
    ctx.beginPath();
    ctx.moveTo(side * 8 * S, 104 * S);
    ctx.lineTo(side * 108 * S, 92 * S + elev * 0.5);
    ctx.quadraticCurveTo(side * 116 * S, 102 * S, side * 106 * S, 112 * S + elev);
    ctx.lineTo(side * 8 * S, 126 * S);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,50,48,0.55)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.moveTo(side * 88 * S, 95 * S + elev * 0.45);
    ctx.lineTo(side * 108 * S, 92 * S + elev * 0.5);
    ctx.quadraticCurveTo(side * 116 * S, 102 * S, side * 106 * S, 112 * S + elev);
    ctx.lineTo(side * 88 * S, 114 * S + elev * 0.8);
    ctx.closePath();
    ctx.fill();
  }
  // Fin: cream blade with the kestrel roundel, rudder hinged behind.
  const rud = plane.rudderIn * 5 * S;
  ctx.fillStyle = CREAM;
  ctx.beginPath();
  ctx.moveTo(-3 * S, 128 * S);
  ctx.bezierCurveTo(-6 * S, 84 * S, -4 * S, 48 * S, 4 * S, 30 * S);
  ctx.quadraticCurveTo(16 * S, 34 * S, 15 * S, 62 * S);
  ctx.bezierCurveTo(14 * S, 92 * S, 12 * S, 114 * S, 10 * S, 128 * S);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,96,60,0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.moveTo(4 * S, 30 * S);
  ctx.quadraticCurveTo(16 * S, 34 * S, 15 * S, 56 * S);
  ctx.lineTo(2 * S, 52 * S);
  ctx.closePath();
  ctx.fill();
  // Roundel: teal disc, cream kestrel chevron.
  ctx.beginPath();
  ctx.arc(4 * S, 82 * S, 11 * S, 0, TAU);
  ctx.fillStyle = TEAL;
  ctx.fill();
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 2.4 * S;
  ctx.beginPath();
  ctx.moveTo(-3 * S, 86 * S);
  ctx.lineTo(4 * S, 76 * S);
  ctx.lineTo(11 * S, 86 * S);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(120,96,60,0.6)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(11 * S, 70 * S);
  ctx.lineTo(11 * S + rud, 126 * S);
  ctx.stroke();

  // Navigation lights: red port, green starboard, white tail strobe.
  const blink = (t % 1.4) < 1.1;
  const strobe = (t % 1.4) < 0.07 || ((t + 0.16) % 1.4) < 0.07;
  const lamp = (x, y, colour, on) => {
    if (!on) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, 17 * S);
    g.addColorStop(0, colour);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 17 * S, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 3.4 * S, 0, TAU);
    ctx.fillStyle = '#fff';
    ctx.fill();
  };
  lamp(-240 * S, -30 * S, 'rgba(255,60,50,0.85)', blink);
  lamp(240 * S, -30 * S, 'rgba(60,255,140,0.85)', blink);
  lamp(0, 134 * S, 'rgba(255,255,255,0.95)', strobe);

  ctx.restore();
}
