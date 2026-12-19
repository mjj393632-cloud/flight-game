// Instruments and screens: compass ribbon, altitude and speed tapes with big
// honest numbers, artificial horizon, throttle/fuel/hull, minimap, mission
// card and warnings — plus the title menu, help and results cards. Everything
// is drawn to read at a glance, even shrunk to a thumbnail.

import { clamp, lerp, DEG, TAU, angleDelta, formatClock } from './util.js';
import { VIEW_W, VIEW_H, ISLANDS, VILLAGES, RUNWAY, terrainHeight } from './world.js';
import { objectiveText, targetPoint } from './missions.js';

const PANEL = 'rgba(13,26,38,0.72)';
const PANEL_EDGE = 'rgba(255,214,150,0.35)';
const CREAM = '#f6ecd6';
const AMBER = '#ffd34d';
const TEAL = '#57d8c9';
const RED = '#ff5a4a';

function panel(ctx, x, y, w, h, r = 12) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function label(ctx, text, x, y, size = 12, colour = 'rgba(246,236,214,0.72)', align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

function bigNumber(ctx, text, x, y, size, colour = CREAM, align = 'center') {
  ctx.font = `800 ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

// ------------------------------------------------------------- instruments ---

function drawCompass(ctx, plane) {
  const w = 480;
  const x = VIEW_W / 2 - w / 2;
  const y = 14;
  panel(ctx, x, y, w, 52, 12);
  const hdgDeg = ((plane.heading / DEG) % 360 + 360) % 360;
  const pxPerDeg = 3.4;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 4, y + 4, w - 8, 44, 9);
  ctx.clip();
  for (let d = -75; d <= 75; d += 5) {
    const deg = Math.round((hdgDeg + d) / 5) * 5;
    const offset = ((deg - hdgDeg + 540) % 360) - 180;
    const tx = VIEW_W / 2 + offset * pxPerDeg;
    const norm = ((deg % 360) + 360) % 360;
    const major = norm % 30 === 0;
    ctx.strokeStyle = major ? CREAM : 'rgba(246,236,214,0.45)';
    ctx.lineWidth = major ? 2.2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(tx, y + 40);
    ctx.lineTo(tx, y + (major ? 28 : 34));
    ctx.stroke();
    if (major) {
      const names = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
      label(ctx, names[norm] ?? String(norm / 10).padStart(2, '0'), tx, y + 24, 15, norm % 90 === 0 ? AMBER : CREAM, 'center', 800);
    }
  }
  ctx.restore();
  // Centre caret and the digital heading.
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(VIEW_W / 2 - 8, y + 52);
  ctx.lineTo(VIEW_W / 2 + 8, y + 52);
  ctx.lineTo(VIEW_W / 2, y + 64);
  ctx.closePath();
  ctx.fill();
  panel(ctx, VIEW_W / 2 - 54, y + 66, 108, 46, 10);
  label(ctx, 'HDG', VIEW_W / 2, y + 81, 9.5, 'rgba(246,236,214,0.65)', 'center', 700);
  bigNumber(ctx, `${String(Math.round(hdgDeg) % 360).padStart(3, '0')}°`, VIEW_W / 2, y + 106, 29, AMBER);
}

function drawTape(ctx, { x, y, w, h, value, step, pxPerUnit, title, unit, colour, dangerBelow, dangerAbove }) {
  panel(ctx, x, y, w, h, 14);
  label(ctx, title, x + w / 2, y + 24, 12, 'rgba(246,236,214,0.7)', 'center', 800);
  bigNumber(ctx, String(Math.round(value)), x + w / 2, y + 66, 42, colour);
  label(ctx, unit, x + w / 2, y + 86, 12, 'rgba(246,236,214,0.65)', 'center', 700);
  const tapeY = y + 100;
  const tapeH = h - 112;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 8, tapeY, w - 16, tapeH, 8);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(x + 8, tapeY, w - 16, tapeH);
  const midY = tapeY + tapeH / 2;
  const first = Math.floor((value - tapeH / 2 / pxPerUnit) / step) * step;
  for (let v = first; v < value + tapeH / 2 / pxPerUnit + step; v += step) {
    if (v < 0) continue;
    const ty = midY - (v - value) * pxPerUnit;
    const danger = (dangerBelow !== undefined && v < dangerBelow) || (dangerAbove !== undefined && v > dangerAbove);
    ctx.strokeStyle = danger ? RED : 'rgba(246,236,214,0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + 14, ty);
    ctx.lineTo(x + 34, ty);
    ctx.stroke();
    label(ctx, String(v), x + w - 14, ty + 5, 13, danger ? RED : 'rgba(246,236,214,0.8)', 'right', 700);
  }
  ctx.restore();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(x + 2, tapeY + tapeH / 2);
  ctx.lineTo(x + 14, tapeY + tapeH / 2 - 7);
  ctx.lineTo(x + 14, tapeY + tapeH / 2 + 7);
  ctx.closePath();
  ctx.fill();
}

function drawArtificialHorizon(ctx, plane, cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.bank);
  const pitchPx = clamp(plane.pitch / DEG, -30, 30) * 1.5;
  ctx.fillStyle = '#7fb2d9';
  ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#8a6a48';
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 1.6, pitchPx);
  ctx.lineTo(r * 1.6, pitchPx);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(246,236,214,0.65)';
  ctx.lineWidth = 1.4;
  for (const d of [-20, -10, 10, 20]) {
    const ly = pitchPx - d * 1.5;
    ctx.beginPath();
    ctx.moveTo(-r * 0.34, ly);
    ctx.lineTo(r * 0.34, ly);
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 2;
  ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy);
  ctx.lineTo(cx - r * 0.2, cy);
  ctx.lineTo(cx - r * 0.2, cy + 6);
  ctx.moveTo(cx + r * 0.62, cy);
  ctx.lineTo(cx + r * 0.2, cy);
  ctx.lineTo(cx + r * 0.2, cy + 6);
  ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.arc(cx, cy, 3.2, 0, TAU);
  ctx.fill();
}

function drawBar(ctx, x, y, w, frac, colour, title, valueText) {
  label(ctx, title, x, y + 4, 11.5, 'rgba(246,236,214,0.75)', 'left', 800);
  label(ctx, valueText, x + w, y + 4, 12, CREAM, 'right', 800);
  ctx.beginPath();
  ctx.roundRect(x, y + 9, w, 11, 5);
  ctx.fillStyle = 'rgba(255,255,255,0.13)';
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(x, y + 9, Math.max(6, w * clamp(frac, 0, 1)), 11, 5);
  ctx.fillStyle = colour;
  ctx.fill();
}

function drawMinimap(ctx, plane, mission, t) {
  const cx = 1164;
  const cy = 592;
  const r = 94;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = 'rgba(16,52,80,0.78)';
  ctx.fill();
  ctx.clip();
  const scale = r / 5900;
  const mx = (x) => cx + x * scale;
  const my = (z) => cy - z * scale;
  for (const isl of ISLANDS.slice(0, 7)) {
    ctx.beginPath();
    ctx.arc(mx(isl.x), my(isl.z), isl.r * scale * 0.86, 0, TAU);
    ctx.fillStyle = 'rgba(110,160,92,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(232,204,152,0.85)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  // Runway strip.
  ctx.strokeStyle = '#f6ecd6';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(mx(RUNWAY.cx - RUNWAY.len / 2), my(RUNWAY.cz));
  ctx.lineTo(mx(RUNWAY.cx + RUNWAY.len / 2), my(RUNWAY.cz));
  ctx.stroke();
  for (const v of VILLAGES) {
    ctx.beginPath();
    ctx.arc(mx(v.x), my(v.z), 2.6, 0, TAU);
    ctx.fillStyle = '#ffd9a0';
    ctx.fill();
  }
  // Remaining targets; the next one pulses.
  const s = mission.sortie;
  const targets = s.rings ?? s.zones ?? s.checkpoints ?? [];
  targets.forEach((target, i) => {
    if (i < mission.index) return;
    const isNext = i === mission.index;
    ctx.beginPath();
    ctx.arc(mx(target.x), my(target.z), isNext ? 6 + Math.sin(t * 4) * 1.6 : 4, 0, TAU);
    ctx.strokeStyle = isNext ? AMBER : TEAL;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  });
  // The plane, an arrow on her heading.
  ctx.save();
  ctx.translate(mx(plane.x), my(plane.z));
  ctx.rotate(plane.heading);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = 'rgba(13,26,38,0.8)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(7, 8);
  ctx.lineTo(0, 4);
  ctx.lineTo(-7, 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 2;
  ctx.stroke();
  label(ctx, 'N', cx, cy - r - 8, 14, AMBER, 'center', 800);
}

function drawMissionCard(ctx, mission, plane) {
  const x = 18;
  const y = 16;
  const w = 372;
  panel(ctx, x, y, w, 104, 14);
  ctx.fillStyle = AMBER;
  ctx.fillRect(x, y + 14, 5, 76);
  label(ctx, mission.sortie.name.toUpperCase(), x + 20, y + 32, 19, CREAM, 'left', 800);
  // Objective, wrapped by hand to the card width.
  const words = objectiveText(mission).split(' ');
  const lines = [''];
  ctx.font = '600 15.5px system-ui, sans-serif';
  for (const word of words) {
    const trial = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
    if (ctx.measureText(trial).width > w - 42 && lines.length < 2) lines.push(word);
    else lines[lines.length - 1] = trial;
  }
  lines.forEach((line, i) => label(ctx, line, x + 20, y + 56 + i * 20, 15.5, 'rgba(246,236,214,0.92)', 'left', 600));
  const par = mission.sortie.par;
  const clock = par > 0 ? `${formatClock(mission.timer)} / par ${formatClock(par)}` : formatClock(mission.timer);
  label(ctx, `SCORE ${mission.score}`, x + w - 18, y + 32, 17, TEAL, 'right', 800);
  label(ctx, clock, x + w - 18, y + 96, 13.5, mission.timer > par && par > 0 ? RED : 'rgba(246,236,214,0.75)', 'right', 700);
  void plane;
  // Transient message under the card (ring threaded, parcel delivered...).
  if (mission.messageT > 0 && mission.message) {
    const alpha = clamp(mission.messageT / 0.6, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '800 21px system-ui, sans-serif';
    const tw = ctx.measureText(mission.message).width;
    panel(ctx, VIEW_W / 2 - tw / 2 - 22, 132, tw + 44, 44, 12);
    label(ctx, mission.message, VIEW_W / 2, 161, 21, AMBER, 'center', 800);
    ctx.restore();
  }
}

function drawWarnings(ctx, plane, t) {
  const warnings = [];
  const agl = plane.alt - Math.max(terrainHeight(plane.x, plane.z), 0);
  if (plane.stalled && !plane.onGround) warnings.push(['STALL', RED]);
  else if (plane.speed > 79) warnings.push(['OVERSPEED', RED]);
  else if (!plane.onGround && agl < 55 && plane.vs < -7) warnings.push(['PULL UP', RED]);
  if (plane.fuel <= 0) warnings.push(['ENGINE OUT — GLIDE HOME', RED]);
  else if (plane.fuel < 14) warnings.push(['LOW FUEL', AMBER]);
  if (plane.flaps) warnings.push(['FLAPS DOWN', TEAL]);
  warnings.forEach(([text, colour], i) => {
    if (colour === RED && Math.floor(t * 2.6) % 2 === 1 && text === 'STALL') return; // flash
    ctx.font = '800 24px system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    const y = 196 + i * 46;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(VIEW_W / 2 - tw / 2 - 20, y - 30, tw + 40, 42, 10);
    ctx.fillStyle = colour === RED ? 'rgba(120,18,12,0.82)' : PANEL;
    ctx.fill();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    label(ctx, text, VIEW_W / 2, y, 24, colour === RED ? '#ffe2dc' : colour, 'center', 800);
    ctx.restore();
  });
}

// Guidance: an arrow around the flight-path marker pointing at the target,
// with its range. When the target is in view the ring/zone speaks for itself.
function drawGuidance(ctx, plane, mission) {
  const target = targetPoint(mission);
  const bearing = Math.atan2(target.x - plane.x, target.z - plane.z);
  const rel = angleDelta(bearing, plane.heading);
  const dist = Math.hypot(target.x - plane.x, target.z - plane.z);
  const cx = VIEW_W / 2;
  const cy = 392;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rel);
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(0, -58);
  ctx.lineTo(11, -38);
  ctx.lineTo(-11, -38);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  label(ctx, dist > 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`, cx + 62, cy - 46, 14, AMBER, 'left', 800);
  // Flight-path marker.
  ctx.strokeStyle = 'rgba(246,236,214,0.9)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 26, cy);
  ctx.lineTo(cx - 13, cy);
  ctx.moveTo(cx + 13, cy);
  ctx.lineTo(cx + 26, cy);
  ctx.moveTo(cx, cy - 20);
  ctx.lineTo(cx, cy - 13);
  ctx.stroke();
}

export function drawHud(ctx, plane, mission, wind, t) {
  drawCompass(ctx, plane);
  drawMissionCard(ctx, mission, plane);
  const altFt = plane.alt * 3.281;
  const aglFt = Math.max(0, (plane.alt - Math.max(terrainHeight(plane.x, plane.z), 0)) * 3.281);
  drawTape(ctx, {
    x: 18, y: 246, w: 128, h: 252, value: altFt, step: 200, pxPerUnit: 0.11,
    title: 'ALTITUDE', unit: `ft  ·  ${Math.round(aglFt)} AGL`, colour: CREAM,
  });
  const spdKt = plane.speed * 1.944;
  drawTape(ctx, {
    x: VIEW_W - 146, y: 246, w: 128, h: 252, value: spdKt, step: 20, pxPerUnit: 1.15,
    title: 'AIRSPEED', unit: 'knots', colour: plane.stalled ? RED : CREAM,
    dangerBelow: 48, dangerAbove: 155,
  });
  // Engine cluster, bottom left.
  panel(ctx, 18, 522, 216, 182, 14);
  drawBar(ctx, 36, 540, 180, plane.throttle, AMBER, 'THROTTLE', `${Math.round(plane.throttle * 100)}%`);
  drawBar(ctx, 36, 584, 180, plane.fuel / 100, plane.fuel < 14 ? RED : TEAL, 'FUEL', `${Math.round(plane.fuel)}%`);
  drawBar(ctx, 36, 628, 180, plane.hull / 100, plane.hull < 40 ? RED : '#9fd67a', 'HULL', `${Math.round(plane.hull)}%`);
  const windFrom = ((Math.atan2(-wind.x, -wind.z) / DEG) % 360 + 360) % 360;
  const windKt = Math.hypot(wind.x, wind.z) * 1.944;
  label(ctx, `WIND ${String(Math.round(windFrom)).padStart(3, '0')}° / ${Math.round(windKt)} kt`, 36, 692, 13, 'rgba(246,236,214,0.8)', 'left', 700);
  // Artificial horizon + vertical speed, bottom centre-left.
  drawArtificialHorizon(ctx, plane, 316, 616, 52);
  const vsFpm = plane.vs * 196.85;
  panel(ctx, 380, 578, 104, 76, 12);
  label(ctx, 'VERT SPEED', 432, 600, 10.5, 'rgba(246,236,214,0.7)', 'center', 800);
  bigNumber(ctx, `${vsFpm >= 0 ? '+' : ''}${Math.round(vsFpm / 10) * 10}`, 432, 632, 25, vsFpm < -700 ? RED : CREAM);
  label(ctx, 'ft/min', 432, 648, 10.5, 'rgba(246,236,214,0.65)', 'center', 700);
  drawMinimap(ctx, plane, mission, t);
  drawGuidance(ctx, plane, mission);
  drawWarnings(ctx, plane, t);
  // Soft vignette to seat the instruments in the evening.
  const vig = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.52, VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.98);
  vig.addColorStop(0, 'rgba(10,16,28,0)');
  vig.addColorStop(1, 'rgba(10,16,28,0.34)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}

// ------------------------------------------------------------------ screens ---

export function menuCardRects() {
  const w = 292;
  const h = 196;
  const gap = 18;
  const total = w * 4 + gap * 3;
  const x0 = (VIEW_W - total) / 2;
  return [0, 1, 2, 3].map((i) => ({ x: x0 + i * (w + gap), y: 398, w, h }));
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const words = text.split(' ');
  const lines = [''];
  for (const word of words) {
    const trial = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
    if (ctx.measureText(trial).width > maxWidth && lines.length < maxLines) lines.push(word);
    else lines[lines.length - 1] = trial;
  }
  lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineHeight));
  return lines.length;
}

export function drawMenu(ctx, sorties, selected, t) {
  const shadeGrad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  shadeGrad.addColorStop(0, 'rgba(10,20,36,0.42)');
  shadeGrad.addColorStop(0.55, 'rgba(10,20,36,0.12)');
  shadeGrad.addColorStop(1, 'rgba(10,20,36,0.55)');
  ctx.fillStyle = shadeGrad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  ctx.textAlign = 'center';
  ctx.font = '800 92px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(10,20,36,0.55)';
  ctx.fillText('KESTREL POST', VIEW_W / 2 + 3, 139);
  ctx.fillStyle = CREAM;
  ctx.fillText('KESTREL POST', VIEW_W / 2, 136);
  ctx.font = '600 23px system-ui, sans-serif';
  ctx.fillStyle = AMBER;
  ctx.fillText('The evening mail run over the archipelago', VIEW_W / 2, 176);
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(246,236,214,0.88)';
  ctx.fillText('Pick a sortie — keys 1–4 or click.  Arrows / WASD fly, Shift & Ctrl throttle, SPACE drops the post.', VIEW_W / 2, 206);

  const rects = menuCardRects();
  sorties.forEach((sortie, i) => {
    const r = rects[i];
    const isSel = i === selected;
    const lift = isSel ? Math.sin(t * 3) * 2 - 4 : 0;
    ctx.save();
    ctx.translate(0, lift);
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 16);
    ctx.fillStyle = isSel ? 'rgba(24,48,66,0.92)' : 'rgba(13,26,38,0.82)';
    ctx.fill();
    ctx.strokeStyle = isSel ? AMBER : PANEL_EDGE;
    ctx.lineWidth = isSel ? 2.6 : 1.4;
    ctx.stroke();
    ctx.fillStyle = isSel ? AMBER : TEAL;
    ctx.fillRect(r.x + 20, r.y + 18, 34, 5);
    label(ctx, `${i + 1}`, r.x + r.w - 24, r.y + 38, 20, 'rgba(246,236,214,0.55)', 'right', 800);
    label(ctx, sortie.name, r.x + 20, r.y + 58, 26, CREAM, 'left', 800);
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillStyle = AMBER;
    ctx.textAlign = 'left';
    wrapText(ctx, sortie.tagline, r.x + 20, r.y + 84, r.w - 40, 20, 2);
    ctx.font = '500 13.5px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(246,236,214,0.82)';
    wrapText(ctx, sortie.detail, r.x + 20, r.y + 128, r.w - 40, 18, 3);
    if (sortie.par > 0) label(ctx, `Par ${formatClock(sortie.par)}`, r.x + 20, r.y + r.h - 16, 13, TEAL, 'left', 800);
    ctx.restore();
  });

  label(ctx, 'H help  ·  P pause  ·  M mute  ·  G flaps  ·  Mouse wheel throttle', VIEW_W / 2, 648, 15, 'rgba(246,236,214,0.85)', 'center', 600);
  label(ctx, 'Golden hour over Kestrel Home — wind, fuel and hull all count. Land gently.', VIEW_W / 2, 676, 14, 'rgba(246,236,214,0.65)', 'center', 500);
}

export function drawHelp(ctx) {
  ctx.fillStyle = 'rgba(8,16,28,0.66)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const x = VIEW_W / 2 - 330;
  const y = 92;
  panel(ctx, x, y, 660, 536, 18);
  label(ctx, 'FLYING THE KESTREL', VIEW_W / 2, y + 52, 30, CREAM, 'center', 800);
  const rows = [
    ['↑ / W  ·  ↓ / S', 'Nose up / nose down'],
    ['← → / A D', 'Bank and turn (bank bleeds speed)'],
    ['Q / E', 'Rudder — line up the strip, steer on the ground'],
    ['Shift / Ctrl  ·  R / F', 'Throttle up / down (mouse wheel too)'],
    ['G', 'Flaps — slower stall, more drag, for landing'],
    ['SPACE', 'Drop a mail parcel (Mail Drop)'],
    ['B', 'Wheel brakes on the ground'],
    ['P / Esc', 'Pause  ·  M mute  ·  H this help'],
  ];
  rows.forEach(([keys, what], i) => {
    const ry = y + 104 + i * 40;
    label(ctx, keys, x + 44, ry, 17, AMBER, 'left', 800);
    label(ctx, what, x + 300, ry, 16.5, 'rgba(246,236,214,0.92)', 'left', 500);
  });
  ctx.font = '500 15px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(246,236,214,0.8)';
  ctx.textAlign = 'center';
  wrapText(ctx, 'Stall below ~48 kt (flaps lower it): the nose drops and she buffets — lower the nose, add power. Land on runway 09 heading east, sink under 350 ft/min for a smooth grade. The PAPI lamps beside the threshold read white-white-red-red on the glidepath. Watch fuel: the engine stops at zero, and she glides like a piano.', VIEW_W / 2, y + 448, 580, 22, 4);
  label(ctx, 'Press H or Esc to return', VIEW_W / 2, y + 508, 14, TEAL, 'center', 700);
}

export function drawResults(ctx, mission, plane, grade, crashed) {
  ctx.fillStyle = 'rgba(8,16,28,0.5)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const w = 560;
  const h = 452;
  const x = VIEW_W / 2 - w / 2;
  const y = 128;
  panel(ctx, x, y, w, h, 20);
  label(ctx, crashed ? 'SORTIE LOST' : 'SORTIE COMPLETE', VIEW_W / 2, y + 54, 17, TEAL, 'center', 800);
  // Stars.
  for (let i = 0; i < 3; i++) {
    const sx = VIEW_W / 2 + (i - 1) * 76;
    const sy = y + 112;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 ? 15 : 34;
      const px = sx + Math.cos(a) * rr;
      const py = sy + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = i < grade.stars ? AMBER : 'rgba(246,236,214,0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,211,77,0.6)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  label(ctx, grade.title, VIEW_W / 2, y + 188, 32, CREAM, 'center', 800);
  ctx.font = '500 16px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(246,236,214,0.85)';
  ctx.textAlign = 'center';
  wrapText(ctx, grade.line, VIEW_W / 2, y + 220, w - 90, 22, 2);
  const stats = [
    ['Score', String(mission.score)],
    ['Time', mission.sortie.par > 0 ? `${formatClock(mission.timer)}  (par ${formatClock(mission.sortie.par)})` : formatClock(mission.timer)],
    ['Fuel remaining', `${Math.round(plane.fuel)}%`],
    ['Hull', `${Math.round(plane.hull)}%`],
  ];
  stats.forEach(([name, value], i) => {
    const ry = y + 286 + i * 34;
    label(ctx, name, x + 70, ry, 16, 'rgba(246,236,214,0.72)', 'left', 600);
    label(ctx, value, x + w - 70, ry, 17, CREAM, 'right', 800);
  });
  label(ctx, 'ENTER  fly it again        ESC  back to the hangar', VIEW_W / 2, y + h - 26, 15.5, AMBER, 'center', 800);
}

export function drawPause(ctx) {
  ctx.fillStyle = 'rgba(8,16,28,0.45)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  label(ctx, 'PAUSED', VIEW_W / 2, 340, 54, CREAM, 'center', 800);
  label(ctx, 'P or Esc to resume  ·  H for help  ·  Backspace returns to the hangar', VIEW_W / 2, 382, 16, 'rgba(246,236,214,0.85)', 'center', 600);
}

export function drawBanner(ctx, title, sub, colour = AMBER) {
  ctx.font = '800 44px system-ui, sans-serif';
  const tw = Math.max(ctx.measureText(title).width, 420);
  panel(ctx, VIEW_W / 2 - tw / 2 - 34, 238, tw + 68, 112, 16);
  label(ctx, title, VIEW_W / 2, 292, 44, colour, 'center', 800);
  label(ctx, sub, VIEW_W / 2, 326, 17, 'rgba(246,236,214,0.9)', 'center', 600);
}
