// The three sorties of the evening post run, plus free flight. Each sortie is
// data (start point, targets, par time) plus a small state machine that the
// main loop ticks: rings threaded, parcels dropped, checkpoints visited.

import { clamp, DEG, TAU, dist2d } from './util.js';
import { VILLAGES, terrainHeight, project } from './world.js';

const village = (name) => VILLAGES.find((v) => v.name === name);

function ringCourse(points) {
  return points.map(([x, y, z], i) => {
    const next = points[Math.min(i + 1, points.length - 1)];
    const prev = points[Math.max(i - 1, 0)];
    return { x, y, z, r: 44, heading: Math.atan2(next[0] - prev[0], next[2] - prev[2]), tilt: (i % 3 - 1) * 0.12 };
  });
}

export const SORTIES = [
  {
    id: 'rings',
    name: 'Ring Run',
    tagline: 'Thread eight golden hoops around the islands',
    detail: 'Bank early, keep the speed up, mind the stall in the turns. Beat par for the time bonus.',
    par: 175,
    start: { x: -2100, z: -1050, alt: 195, heading: 72 * DEG, speed: 52, throttle: 0.72, fuel: 80 },
    rings: ringCourse([
      [-1150, 185, -620], [-150, 225, -180], [850, 265, 420], [1750, 305, 1250],
      [1250, 275, 2250], [150, 235, 2620], [-950, 205, 2150], [-1850, 180, 1050],
    ]),
  },
  {
    id: 'mail',
    name: 'Mail Drop',
    tagline: 'Parachute the evening post into five villages',
    detail: 'Line up into wind, press SPACE over the glowing green. Low and slow drops true; high drops drift.',
    par: 430,
    start: { x: -420, z: -1150, alt: 240, heading: 18 * DEG, speed: 50, throttle: 0.68, fuel: 100 },
    zones: ['Home Village', 'Bramble Town', 'Saltmarsh', 'Puffin Cay', 'Gullhaven'].map((name) => {
      const v = village(name);
      return { name, x: v.x, z: v.z, r: 130 };
    }),
    parcels: 8,
  },
  {
    id: 'hop',
    name: 'Island Hop',
    tagline: 'Take off, visit three islands, land before dark',
    detail: 'Full throttle, rotate at 55 kt. Three checkpoints, then land home on runway 09 — fuel is tight.',
    par: 390,
    start: { x: -430, z: -460, alt: 15.6, heading: 90 * DEG, speed: 0, throttle: 0, fuel: 58 },
    checkpoints: [
      { name: 'Windward turbines', x: -1300, z: 4500, r: 560 },
      { name: 'Tern Rock lighthouse', x: 2420, z: 2620, r: 460 },
      { name: 'Gullhaven', x: 5050, z: -400, r: 520 },
    ],
  },
  {
    id: 'free',
    name: 'Free Flight',
    tagline: 'No schedule. Just the evening and the islands',
    detail: 'Explore the archipelago, buzz the lighthouse, practise landings on runway 09.',
    par: 0,
    start: { x: -1500, z: -1500, alt: 260, heading: 55 * DEG, speed: 52, throttle: 0.7, fuel: 100 },
  },
];

export function createMission(sortie) {
  return {
    sortie,
    index: 0, // next ring / zone / checkpoint
    score: 0,
    timer: 0,
    done: false,
    landed: false,
    parcels: [],
    parcelsLeft: sortie.parcels ?? 0,
    delivered: new Set(),
    message: '',
    messageT: 0,
    splitFlash: 0,
    prevX: null, prevY: null, prevZ: null,
  };
}

export function objectiveText(m) {
  const s = m.sortie;
  if (m.done) return 'Sortie complete';
  if (s.id === 'rings') return `Ring ${Math.min(m.index + 1, s.rings.length)} of ${s.rings.length} — thread the gold hoop`;
  if (s.id === 'mail') {
    const zone = s.zones[m.index];
    return zone ? `Drop the post on ${zone.name}  ·  ${m.parcelsLeft} parcels aboard` : 'All villages served';
  }
  if (s.id === 'hop') {
    const cp = s.checkpoints[m.index];
    return cp ? `Checkpoint ${m.index + 1}/${s.checkpoints.length}: ${cp.name}` : 'Bring her home — land on runway 09';
  }
  return 'Free flight — land on runway 09 when you are ready';
}

// Where the guidance arrow points: next ring, zone, checkpoint, or home strip.
export function targetPoint(m) {
  const s = m.sortie;
  if (s.id === 'rings' && s.rings[m.index]) return s.rings[m.index];
  if (s.id === 'mail' && s.zones[m.index]) return { ...s.zones[m.index], y: terrainHeight(s.zones[m.index].x, s.zones[m.index].z) };
  if (s.id === 'hop' && s.checkpoints[m.index]) return { ...s.checkpoints[m.index], y: 180 };
  return { x: -490, y: 14, z: -460 }; // runway 09 threshold
}

function say(m, text) {
  m.message = text;
  m.messageT = 3.2;
}

// Release a mail parcel from the belly hatch. It keeps the plane's ground
// track, falls, then the canopy blooms and the wind takes a vote.
export function dropParcel(m, plane) {
  if (m.sortie.id !== 'mail' || m.parcelsLeft <= 0 || plane.onGround) return false;
  m.parcelsLeft--;
  m.parcels.push({
    x: plane.x, z: plane.z, y: plane.alt - 3,
    vx: plane.trackX, vz: plane.trackZ, vy: plane.vs - 1,
    age: 0, landed: false, score: 0,
  });
  return true;
}

function stepParcels(m, dt, wind, events) {
  for (const p of m.parcels) {
    if (p.landed) continue;
    p.age += dt;
    if (p.age < 0.75) {
      p.vy -= 9.81 * dt; // free fall before the canopy opens
    } else {
      p.vy += (-6.2 - p.vy) * Math.min(1, dt * 2.4); // parachute descent
      p.vx += (wind.x * 0.85 - p.vx) * Math.min(1, dt * 0.55);
      p.vz += (wind.z * 0.85 - p.vz) * Math.min(1, dt * 0.55);
    }
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    p.y += p.vy * dt;
    const ground = Math.max(terrainHeight(p.x, p.z), 0);
    if (p.y <= ground + 1) {
      p.y = ground + 1;
      p.landed = true;
      // Score against the nearest village still waiting for its post.
      let best = null;
      m.sortie.zones.forEach((zone, i) => {
        if (m.delivered.has(i)) return;
        const d = dist2d(p.x, p.z, zone.x, zone.z);
        if (!best || d < best.d) best = { i, d, zone };
      });
      if (best && best.d <= best.zone.r * 1.9) {
        const accuracy = clamp(1 - best.d / (best.zone.r * 1.9), 0, 1);
        p.score = Math.round(250 + accuracy * 750);
        m.score += p.score;
        m.delivered.add(best.i);
        say(m, best.d < 45 ? `Bullseye at ${best.zone.name}! +${p.score}` : `Delivered to ${best.zone.name}  +${p.score}`);
        events.push('delivered');
        while (m.index < m.sortie.zones.length && m.delivered.has(m.index)) m.index++;
        if (m.delivered.size >= m.sortie.zones.length) finishMission(m, events);
      } else {
        say(m, best ? `Missed ${best.zone.name} by ${Math.round(best.d)} m` : 'Parcel lost');
        events.push('missed');
        if (m.parcelsLeft <= 0 && m.parcels.every((q) => q.landed)) finishMission(m, events);
      }
    }
  }
}

function finishMission(m, events) {
  if (m.done) return;
  m.done = true;
  const par = m.sortie.par;
  if (par > 0 && m.timer < par) {
    const bonus = Math.round((par - m.timer) * 6);
    m.score += bonus;
    say(m, `Under par! Time bonus +${bonus}`);
  }
  events.push('finished');
}

// Tick the sortie. Pushes event names ('ring', 'scrape', 'checkpoint',
// 'delivered', 'missed', 'finished') for sound and feedback.
export function updateMission(m, plane, dt, wind) {
  const events = [];
  if (m.done) return events;
  m.timer += dt;
  if (m.messageT > 0) m.messageT -= dt;
  if (m.splitFlash > 0) m.splitFlash -= dt;
  const s = m.sortie;

  if (s.id === 'rings') {
    const ring = s.rings[m.index];
    if (ring && m.prevX !== null) {
      const nx = Math.sin(ring.heading);
      const nz = Math.cos(ring.heading);
      const before = (m.prevX - ring.x) * nx + (m.prevZ - ring.z) * nz;
      const after = (plane.x - ring.x) * nx + (plane.z - ring.z) * nz;
      if (before < 0 && after >= 0) {
        // Lateral offset where she crossed the hoop's plane.
        const t = -before / Math.max(0.001, after - before);
        const cxp = m.prevX + (plane.x - m.prevX) * t;
        const cyp = m.prevY + (plane.alt - m.prevY) * t;
        const czp = m.prevZ + (plane.z - m.prevZ) * t;
        const lateral = Math.hypot(cxp - ring.x, cyp - ring.y, czp - ring.z);
        if (lateral <= ring.r) {
          const centred = clamp(1 - lateral / ring.r, 0, 1);
          const gained = Math.round(400 + centred * 400 + clamp(plane.speed - 40, 0, 30) * 4);
          m.score += gained;
          m.index++;
          m.splitFlash = 1;
          say(m, centred > 0.75 ? `Dead centre! +${gained}` : `Through the hoop  +${gained}`);
          events.push('ring');
          if (m.index >= s.rings.length) finishMission(m, events);
        } else if (lateral <= ring.r + 13) {
          plane.hull = Math.max(0, plane.hull - 9);
          say(m, 'Scraped the hoop! Hull -9');
          events.push('scrape');
        }
      }
    }
  } else if (s.id === 'mail') {
    stepParcels(m, dt, wind, events);
  } else if (s.id === 'hop') {
    const cp = s.checkpoints[m.index];
    if (cp && !plane.onGround && dist2d(plane.x, plane.z, cp.x, cp.z) < cp.r && plane.alt < 560) {
      m.score += 600;
      m.index++;
      m.splitFlash = 1;
      say(m, `${cp.name} — checkpoint logged  +600`);
      events.push('checkpoint');
    }
  }

  m.prevX = plane.x;
  m.prevY = plane.alt;
  m.prevZ = plane.z;
  return events;
}

// Called by the main loop when the plane comes to rest on the strip.
export function completeLanding(m, plane, grade) {
  const landingPoints = { smooth: 900, firm: 550, hard: 250 }[grade] ?? 0;
  m.score += landingPoints;
  m.landed = true;
  if (m.sortie.id === 'hop' && m.index >= m.sortie.checkpoints.length) {
    m.score += Math.round(plane.fuel * 9 + plane.hull * 4);
    const events = [];
    finishMission(m, events);
    return events;
  }
  if (m.sortie.id === 'free') {
    m.done = true;
    return ['finished'];
  }
  return [];
}

// Stars and a verdict for the results card.
export function finalGrade(m, plane, crashed) {
  if (crashed) return { stars: 0, title: 'Down in the drink', line: 'The post is soggy and the kestrel needs a workshop. Fly again.' };
  const s = m.sortie;
  const ratio = s.id === 'rings' ? m.index / s.rings.length
    : s.id === 'mail' ? m.delivered.size / s.zones.length
    : s.id === 'hop' ? (m.index + (m.landed ? 1 : 0)) / (s.checkpoints.length + 1)
    : 1;
  const timeBonus = s.par > 0 ? clamp(1 - m.timer / (s.par * 1.7), 0, 1) : 0.6;
  const care = (plane.hull / 100) * 0.5 + clamp(plane.fuel / 60, 0, 1) * 0.5;
  const quality = ratio * 0.62 + timeBonus * 0.2 + care * 0.18;
  const stars = quality > 0.82 ? 3 : quality > 0.58 ? 2 : quality > 0.34 ? 1 : 0;
  const titles = ['A rough evening', 'Post delivered', 'A fine evening run', 'Kestrel of the archipelago'];
  const lines = [
    'Some of the post will be late. The islands forgive; the schedule does not.',
    'Every village served, more or less on time. Tea at the hangar.',
    'Clean flying. The lighthouse keeper tips his cap as you pass.',
    'Flawless. They will name a headland after you.',
  ];
  return { stars, title: titles[stars], line: lines[stars] };
}

// Parcels under canopy, drawn as little sacks swinging beneath striped silk.
export function drawParcels(ctx, cam, m, t) {
  for (const p of m.parcels) {
    const top = project(cam, p.x, p.y + 13, p.z);
    const sack = project(cam, p.x, p.y, p.z);
    if (!top || !sack) continue;
    const s = sack.scale;
    if (sack.x < -80 || sack.x > 1360) continue;
    if (!p.landed && p.age > 0.75) {
      const canopyR = clamp(7.5 * s, 2, 64);
      const sway = Math.sin(t * 1.7 + p.x * 0.01) * canopyR * 0.14;
      ctx.strokeStyle = 'rgba(60,50,40,0.75)';
      ctx.lineWidth = Math.max(1, 0.14 * s);
      for (const side of [-1, 0, 1]) {
        ctx.beginPath();
        ctx.moveTo(top.x + sway + side * canopyR, top.y + canopyR * 0.32);
        ctx.lineTo(sack.x, sack.y - 2 * s);
        ctx.stroke();
      }
      for (let i = 0; i < 5; i++) {
        const a0 = Math.PI + (i / 5) * Math.PI;
        const a1 = Math.PI + ((i + 1) / 5) * Math.PI;
        ctx.fillStyle = i % 2 ? '#f2e7d0' : '#e8763a';
        ctx.beginPath();
        ctx.moveTo(top.x + sway, top.y + canopyR * 0.34);
        ctx.arc(top.x + sway, top.y + canopyR * 0.34, canopyR, a0, a1);
        ctx.closePath();
        ctx.fill();
      }
    }
    const w = clamp(3.4 * s, 2, 30);
    ctx.fillStyle = '#b98d54';
    ctx.fillRect(sack.x - w / 2, sack.y - w * 0.8, w, w * 0.8);
    ctx.strokeStyle = 'rgba(90,64,32,0.8)';
    ctx.lineWidth = 1;
    ctx.strokeRect(sack.x - w / 2, sack.y - w * 0.8, w, w * 0.8);
    ctx.fillStyle = '#f4ead3';
    ctx.fillRect(sack.x - w * 0.22, sack.y - w * 0.62, w * 0.44, w * 0.3);
  }
}
