// Kestrel Post — main loop and game state. Wires input to the flight model,
// ticks the sortie, resolves landings and crashes, and paints each frame:
// sky, ground, runway, targets, scenery, parcels, the plane, instruments.
// Screenshot states (?shot=cover|runway|drop|menu) freeze a composed moment
// of real gameplay so the entry's pictures are honest renders.

import { clamp, DEG, angleDelta, dist2d } from './util.js';
import {
  VIEW_W, VIEW_H, terrainHeight, makeCamera, project,
  drawSky, drawGround, drawRunway, drawScenery, drawRing, drawDropZone,
  RUNWAY, THRESHOLD,
} from './world.js';
import { createPlane, placePlane, stepPlane, drawPlane, drawPlaneShadow } from './plane.js';
import { SORTIES, createMission, updateMission, dropParcel, completeLanding, finalGrade, drawParcels } from './missions.js';
import { drawHud, drawMenu, drawHelp, drawResults, drawPause, drawBanner, menuCardRects } from './hud.js';
import { SoundBank } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = VIEW_W;
canvas.height = VIEW_H;

const sound = new SoundBank();
const plane = createPlane();
const camState = { heading: 90 * DEG, alt: 120 };
let mission = createMission(SORTIES[3]);
let state = 'menu'; // menu | flying | paused | help | results
let helpReturn = 'menu';
let menuSelected = 0;
let time = 0;
let crashed = false;
let crashKind = '';
let crashTimer = 0;
let finishTimer = -1;
let landingBanner = null;
let particles = [];
const keys = new Set();
let wheelThrottle = 0;

const params = new URLSearchParams(location.search);
const shot = params.get('shot');

// Evening wind from the west-southwest, gusting gently.
function currentWind(t) {
  const from = 248 * DEG + Math.sin(t * 0.05) * 0.16;
  const speed = 5.6 + Math.sin(t * 0.23) * 1.5 + Math.sin(t * 0.71) * 0.7;
  return { x: -Math.sin(from) * speed, z: -Math.cos(from) * speed };
}

function resetCamera() {
  camState.heading = plane.heading;
  camState.alt = plane.alt + 11;
}

function startSortie(index) {
  const sortie = SORTIES[index];
  mission = createMission(sortie);
  placePlane(plane, sortie.start);
  crashed = false;
  crashTimer = 0;
  finishTimer = -1;
  landingBanner = null;
  particles = [];
  resetCamera();
  state = 'flying';
  sound.ensureStarted();
  sound.click();
}

function toMenu() {
  state = 'menu';
  mission = createMission(SORTIES[3]);
  // Demo flight: a lazy circuit over the home island behind the title.
  placePlane(plane, { x: -1250, z: -1250, alt: 245, heading: 48 * DEG, speed: 50, throttle: 0.66, fuel: 100 });
  plane.bank = 0.3;
  resetCamera();
}

// ------------------------------------------------------------------- input ---

const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
window.addEventListener('keydown', (e) => {
  if (PREVENT.has(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  sound.ensureStarted();
  if (shot) return;

  if (state === 'menu') {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') menuSelected = (menuSelected + 3) % 4;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') menuSelected = (menuSelected + 1) % 4;
    if (e.code === 'Enter') startSortie(menuSelected);
    if (['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) startSortie(Number(e.code.slice(-1)) - 1);
    if (e.code === 'KeyH') { helpReturn = 'menu'; state = 'help'; }
    if (e.code === 'KeyM') sound.setMuted(!sound.muted);
    return;
  }
  if (state === 'help') {
    if (e.code === 'KeyH' || e.code === 'Escape') state = helpReturn;
    return;
  }
  if (state === 'results') {
    if (e.code === 'Enter') startSortie(SORTIES.indexOf(mission.sortie));
    if (e.code === 'Escape') toMenu();
    return;
  }
  if (state === 'paused') {
    if (e.code === 'KeyP' || e.code === 'Escape') state = 'flying';
    if (e.code === 'KeyH') { helpReturn = 'paused'; state = 'help'; }
    if (e.code === 'Backspace') toMenu();
    return;
  }
  // flying
  if (e.code === 'KeyP' || e.code === 'Escape') state = 'paused';
  if (e.code === 'KeyH') { helpReturn = 'flying'; state = 'help'; }
  if (e.code === 'KeyM') sound.setMuted(!sound.muted);
  if (e.code === 'Backspace') toMenu();
  if (e.code === 'KeyG' && !plane.onGround) {
    plane.flaps = !plane.flaps;
    sound.click();
  }
  if (e.code === 'Space') {
    if (dropParcel(mission, plane)) sound.dropWhistle();
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  sound.ensureStarted();
  wheelThrottle += e.deltaY < 0 ? 0.045 : -0.045;
}, { passive: false });

function canvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * VIEW_W,
    y: ((e.clientY - rect.top) / rect.height) * VIEW_H,
  };
}
canvas.addEventListener('pointermove', (e) => {
  if (state !== 'menu') return;
  const p = canvasPoint(e);
  menuCardRects().forEach((r, i) => {
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) menuSelected = i;
  });
});
canvas.addEventListener('pointerdown', (e) => {
  sound.ensureStarted();
  if (state !== 'menu') return;
  const p = canvasPoint(e);
  menuCardRects().forEach((r, i) => {
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) startSortie(i);
  });
});

function readInput() {
  const has = (...codes) => codes.some((c) => keys.has(c));
  const input = {
    pitch: (has('ArrowUp', 'KeyW') ? 1 : 0) - (has('ArrowDown', 'KeyS') ? 1 : 0),
    bank: (has('ArrowRight', 'KeyD') ? 1 : 0) - (has('ArrowLeft', 'KeyA') ? 1 : 0),
    rudder: (has('KeyE') ? 1 : 0) - (has('KeyQ') ? 1 : 0),
    throttleDelta: (has('ShiftLeft', 'ShiftRight', 'KeyR') ? 1 : 0)
      - (has('ControlLeft', 'ControlRight', 'KeyF') ? 1 : 0),
    brake: has('KeyB'),
  };
  if (wheelThrottle !== 0) {
    plane.throttle = clamp(plane.throttle + wheelThrottle, 0, 1);
    wheelThrottle = 0;
  }
  return input;
}

// ---------------------------------------------------------------- particles ---

function spawnParticles(x, y, z, count, { colour, speed = 6, up = 4, life = 1.4, size = 3, grow = 2 }) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    particles.push({
      x, y, z,
      vx: Math.cos(a) * speed * Math.random(),
      vy: up * (0.4 + Math.random()),
      vz: Math.sin(a) * speed * Math.random(),
      age: 0, life: life * (0.6 + Math.random() * 0.7),
      size: size * (0.7 + Math.random() * 0.7), grow, colour,
    });
  }
  if (particles.length > 420) particles.splice(0, particles.length - 420);
}

function stepParticles(dt) {
  for (const p of particles) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.vy += 1.2 * dt; // smoke and dust drift up and settle
    p.size += p.grow * dt;
  }
  particles = particles.filter((p) => p.age < p.life);
}

function drawParticles(cam) {
  const sorted = [...particles].sort((a, b) =>
    dist2d(b.x, b.z, cam.x, cam.z) - dist2d(a.x, a.z, cam.x, cam.z));
  for (const p of sorted) {
    const proj = project(cam, p.x, p.y, p.z);
    if (!proj) continue;
    const alpha = clamp(1 - p.age / p.life, 0, 1) * 0.5;
    ctx.beginPath();
    ctx.arc(proj.x, proj.y, clamp(p.size * proj.scale, 1, 90), 0, Math.PI * 2);
    ctx.fillStyle = p.colour.replace('A', String(alpha));
    ctx.fill();
  }
}

// ------------------------------------------------------- landing and crash ---

function resolveGroundContact() {
  if (plane.onGround || crashed) return;
  const ground = terrainHeight(plane.x, plane.z);
  if (plane.alt > ground + 1.6 || plane.vs > 1.0) return; // vs guard: liftoff is not a landing

  const onStrip = Math.abs(plane.x - RUNWAY.cx) < RUNWAY.len / 2 + 24
    && Math.abs(plane.z - RUNWAY.cz) < RUNWAY.wid / 2 + 17; // asphalt or the mown grass beside it
  const aligned = Math.abs(angleDelta(plane.heading, 90 * DEG)) < 0.42
    || Math.abs(angleDelta(plane.heading, 270 * DEG)) < 0.42;

  if (onStrip && aligned && plane.speed < 50 && plane.vs > -6.8 && Math.abs(plane.bank) < 0.5) {
    // A landing. Grade her by sink rate; hard arrivals bend the hull.
    const grade = plane.vs > -1.7 ? 'smooth' : plane.vs > -3.4 ? 'firm' : 'hard';
    if (grade === 'hard') plane.hull = Math.max(0, plane.hull - 22);
    plane.onGround = true;
    plane.alt = RUNWAY.elev + 1.6;
    plane.pitch = 0;
    plane.bank = 0;
    plane.flaps = false;
    sound.touchdown(grade === 'hard');
    spawnParticles(plane.x, plane.alt, plane.z, grade === 'hard' ? 26 : 14,
      { colour: 'rgba(216,196,160,A)', speed: 5, up: 2.5, life: 1.1, size: 2.6 });
    const events = completeLanding(mission, plane, grade);
    const titles = { smooth: 'Smooth landing', firm: 'Firm landing', hard: 'Hard landing!' };
    landingBanner = {
      title: titles[grade],
      sub: events.includes('finished')
        ? 'The post is home. Well flown.'
        : 'Brake with B. Throttle up and rotate to fly again, or Backspace for the hangar.',
      until: time + 3.4,
    };
    if (events.includes('finished')) {
      sound.fanfare();
      finishTimer = 2.6;
    }
    return;
  }

  // Anything else is a crash: water, hillside, or a strip arrival gone wrong.
  crashed = true;
  crashKind = ground < 0.4 ? 'splash' : onStrip ? 'strip' : 'terrain';
  crashTimer = 2.4;
  plane.hull = 0;
  if (crashKind === 'splash') {
    sound.splash();
    spawnParticles(plane.x, 2, plane.z, 60, { colour: 'rgba(220,240,248,A)', speed: 9, up: 11, life: 1.6, size: 3.4 });
  } else {
    sound.crash();
    spawnParticles(plane.x, plane.alt + 2, plane.z, 46, { colour: 'rgba(70,62,58,A)', speed: 7, up: 6, life: 2.6, size: 4, grow: 5 });
    spawnParticles(plane.x, plane.alt + 2, plane.z, 22, { colour: 'rgba(240,140,60,A)', speed: 5, up: 7, life: 0.9, size: 3 });
  }
}

function handleMissionEvents(events) {
  for (const event of events) {
    if (event === 'ring') {
      sound.ringChime();
      spawnParticles(plane.x, plane.alt, plane.z, 26, { colour: 'rgba(255,211,77,A)', speed: 8, up: 2, life: 0.9, size: 2 });
    } else if (event === 'scrape') sound.scrape();
    else if (event === 'checkpoint') sound.checkpoint();
    else if (event === 'delivered') sound.delivered();
    else if (event === 'finished' && finishTimer < 0) {
      sound.fanfare();
      finishTimer = 1.8;
    }
  }
}

// ------------------------------------------------------------------ update ---

function update(dt) {
  time += dt;
  const wind = currentWind(time);

  if (state === 'menu') {
    // Autopilot circuit for the title backdrop.
    const bearingHome = Math.atan2(-plane.x, -plane.z);
    const tangent = bearingHome + Math.PI / 2;
    plane.heading += angleDelta(tangent, plane.heading) * Math.min(1, dt * 0.5);
    plane.bank += (0.32 - plane.bank) * Math.min(1, dt * 2);
    plane.pitch = Math.sin(time * 0.4) * 0.04;
    plane.alt += (248 + Math.sin(time * 0.3) * 14 - plane.alt) * Math.min(1, dt * 0.5);
    plane.x += Math.sin(plane.heading) * plane.speed * dt;
    plane.z += Math.cos(plane.heading) * plane.speed * dt;
    plane.propAngle += dt * 42;
    stepParticles(dt);
    return;
  }
  if (state !== 'flying') return;

  if (crashed) {
    crashTimer -= dt;
    plane.speed = Math.max(0, plane.speed - dt * 26);
    plane.bank += (0.85 - plane.bank) * Math.min(1, dt * 1.6);
    plane.pitch += (-0.22 - plane.pitch) * Math.min(1, dt * 1.6);
    const ground = Math.max(terrainHeight(plane.x, plane.z), 0);
    plane.alt = Math.max(ground + 1.2, plane.alt - dt * 7);
    plane.x += Math.sin(plane.heading) * plane.speed * dt;
    plane.z += Math.cos(plane.heading) * plane.speed * dt;
    if (Math.random() < 0.7) {
      spawnParticles(plane.x, plane.alt + 3, plane.z, 2,
        { colour: 'rgba(70,62,58,A)', speed: 1.5, up: 5, life: 2.2, size: 3.4, grow: 4 });
    }
    stepParticles(dt);
    sound.update(plane, false);
    if (crashTimer <= 0) state = 'results';
    return;
  }

  const input = readInput();
  stepPlane(plane, input, dt, wind);
  handleMissionEvents(updateMission(mission, plane, dt, wind));
  resolveGroundContact();

  // Exhaust wisps at high power, wingtip vapour in hard turns.
  if (!plane.onGround && plane.throttle > 0.72 && Math.random() < 0.5) {
    spawnParticles(plane.x - Math.sin(plane.heading) * 7, plane.alt - 1, plane.z - Math.cos(plane.heading) * 7,
      1, { colour: 'rgba(240,234,220,A)', speed: 0.6, up: 0.6, life: 0.8, size: 1.6, grow: 3 });
  }
  stepParticles(dt);
  sound.update(plane, true);

  if (finishTimer > 0) {
    finishTimer -= dt;
    if (finishTimer <= 0) state = 'results';
  }
}

// ------------------------------------------------------------------ render ---

function drawTargets(cam) {
  const s = mission.sortie;
  if (s.rings) {
    // Far hoops first so the next one paints on top.
    const order = s.rings.map((ring, i) => ({ ring, i }))
      .sort((a, b) => dist2d(b.ring.x, b.ring.z, cam.x, cam.z) - dist2d(a.ring.x, a.ring.z, cam.x, cam.z));
    for (const { ring, i } of order) {
      drawRing(ctx, cam, ring, i < mission.index ? 'done' : i === mission.index ? 'next' : 'later', time);
    }
  }
  if (s.zones) {
    s.zones.forEach((zone, i) => {
      const stateName = mission.delivered.has(i) ? 'done' : i === mission.index ? 'next' : 'later';
      drawDropZone(ctx, cam, zone, stateName, time);
    });
  }
  if (s.checkpoints) {
    s.checkpoints.forEach((cp, i) => {
      if (i < mission.index) return;
      drawRing(ctx, cam,
        { x: cp.x, y: 215, z: cp.z, r: 82, heading: plane.heading, tilt: 0 },
        i === mission.index ? 'next' : 'later', time);
    });
  }
}

function render() {
  const cam = makeCamera(plane, camState, shot ? 0 : 1 / 60);
  drawSky(ctx, cam, time);
  drawGround(ctx, cam, time);
  drawRunway(ctx, cam, plane, time);
  drawTargets(cam);
  drawScenery(ctx, cam, time);
  drawParcels(ctx, cam, mission, time);
  drawPlaneShadow(ctx, cam, plane);
  drawParticles(cam);
  if (state === 'menu') drawPlane(ctx, plane, time, { cy: 296, scale: 0.6 });
  else drawPlane(ctx, plane, time);

  if (state === 'menu') drawMenu(ctx, SORTIES, menuSelected, time);
  else if (state === 'help') {
    if (helpReturn !== 'menu') drawHud(ctx, plane, mission, currentWind(time), time);
    drawHelp(ctx);
  } else {
    drawHud(ctx, plane, mission, currentWind(time), time);
    if (crashed) {
      drawBanner(ctx,
        crashKind === 'splash' ? 'Down in the sea' : 'She is down',
        'The post is soggy. The kestrel will fly again…', '#ff8a7a');
    } else if (landingBanner && time < landingBanner.until) {
      drawBanner(ctx, landingBanner.title, landingBanner.sub);
    } else if (mission.done && state === 'flying') {
      drawBanner(ctx, 'Sortie complete!', 'Bringing the logbook up to date…');
    }
    if (state === 'paused') drawPause(ctx);
    if (state === 'results') drawResults(ctx, mission, plane, finalGrade(mission, plane, crashed), crashed);
  }
}

// -------------------------------------------------------- screenshot states ---
// Composed moments of real gameplay, frozen for the entry's pictures. The
// world is seeded, so these renders are identical every load.

function setupShot(name) {
  if (name === 'cover') {
    mission = createMission(SORTIES[0]);
    mission.index = 7;
    mission.score = 2450;
    mission.timer = 96;
    placePlane(plane, { x: -1454, z: 1106, alt: 198, heading: 262 * DEG, speed: 56, throttle: 0.74, fuel: 71 });
    plane.bank = -0.36;
    plane.bankIn = -0.5;
    plane.pitch = 0.05;
    time = 41.2;
  } else if (name === 'runway') {
    mission = createMission(SORTIES[2]);
    mission.index = 3;
    mission.score = 1800;
    mission.timer = 287;
    placePlane(plane, { x: -765, z: RUNWAY.cz, alt: 31, heading: 90 * DEG, speed: 30, throttle: 0.32, fuel: 29 });
    plane.flaps = true;
    plane.pitch = -0.045;
    plane.vs = -2.6;
    time = 87.5;
  } else if (name === 'drop') {
    mission = createMission(SORTIES[1]);
    mission.index = 1;
    mission.delivered.add(0);
    mission.score = 820;
    mission.timer = 74;
    mission.parcelsLeft = 6;
    mission.message = 'Post away — mind the drift';
    mission.messageT = 3;
    placePlane(plane, { x: -2520, z: 720, alt: 196, heading: 315 * DEG, speed: 48, throttle: 0.62, fuel: 84 });
    plane.bank = 0.22;
    plane.bankIn = 0.3;
    plane.pitch = 0.02;
    mission.parcels.push({
      x: -2749, z: 1029, y: 133, vx: -6, vz: 6, vy: -6.2, age: 2.4, landed: false, score: 0,
    });
    time = 63.8;
  } else if (name === 'menu') {
    toMenu();
    menuSelected = 0;
    time = 12.4;
    return;
  } else {
    return;
  }
  state = 'flying';
  resetCamera();
}

if (shot) {
  setupShot(shot);
  render();
  window.__shotReady = true;
} else {
  toMenu();
}

// Exposed for automated play-testing in a headless browser.
window.__game = {
  get state() { return state; },
  plane, get mission() { return mission; },
  startSortie, toMenu,
};

let lastStamp = performance.now();
function frame(stamp) {
  const dt = clamp((stamp - lastStamp) / 1000, 0, 0.05);
  lastStamp = stamp;
  if (!shot) update(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
