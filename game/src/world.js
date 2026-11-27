// The game's rules and state, with no drawing and no browser in it: the
// island, the course, the plane's flight model, the rings, the balloons, the
// collisions, the score and the clock. step() advances one fixed step and
// returns what happened as bit flags, so the caller can react without the
// world knowing about screens or sound. Nothing here allocates after
// createWorld returns.

import { BALLOONS, LIVES, MISSION_TIME, PLANE, RINGS, RUNWAY, SCORE } from './config.js';
import { clamp, createRandom, lerp, smoothstep } from './random.js';
import { fbm2 } from './noise.js';

export const EVENT_RING = 1;
export const EVENT_MISS = 2;
export const EVENT_CRASH = 4;
export const EVENT_OVER = 8;
export const EVENT_COMPLETE = 16;

/** The island's terrain seed: the same island every visit. */
const TERRAIN_SEED = 20261126;

/** The course weaves down the valley: x as a function of z. It stays well
 * inland of the coast (the coast sits near x = -150), so the valley floor
 * is always land. */
export function courseX(z) {
  return 160 + 150 * Math.sin(z * 0.0035) + 60 * Math.sin(z * 0.0011 + 2.0);
}

/** The course's heading (radians, 0 = due north / +z) at z. */
export function courseHeading(z) {
  const dx = 150 * 0.0035 * Math.cos(z * 0.0035) + 60 * 0.0011 * Math.cos(z * 0.0011 + 2.0);
  return Math.atan2(dx, 1);
}

/** Where the sea meets the land at z. */
export function coastX(z) {
  return -150 + 35 * Math.sin(z * 0.0016 + 0.5);
}

/** Height of the island at (x, z). The sea is -3. */
export function terrainHeight(x, z) {
  const cx = courseX(z);
  const coast = coastX(z);
  if (x < coast - 8) return -3;
  const dInland = x - coast;
  const m = smoothstep(1100, 2500, z); // the mountains grow along the course
  const valley = Math.exp(-((x - cx) * (x - cx)) / (2 * 95 * 95));
  const hills = fbm2(x * 0.006, z * 0.006, TERRAIN_SEED);
  let h = 4 + dInland * 0.015 + m * 26;
  h += hills * (16 + 120 * m) * (0.3 + 0.7 * smoothstep(0, 220, dInland)) * (1 - 0.8 * valley);
  h += valley * 3;
  h = lerp(1.5, h, smoothstep(0, 60, dInland)); // the beach stays low
  // Flat ground for both runways. The flat corridor follows the course
  // centreline at each z (the strip curves), so the whole strip is flat.
  const fStart = (1 - smoothstep(55 * 0.45, 55, Math.abs(x - courseX(z))))
    * (1 - smoothstep(170 * 0.45, 170, Math.abs(z - 70)));
  if (fStart > 0) h = lerp(h, 8, fStart);
  const fEnd = (1 - smoothstep(55 * 0.45, 55, Math.abs(x - courseX(z))))
    * (1 - smoothstep(180 * 0.45, 180, Math.abs(z - 2665)));
  if (fEnd > 0) h = lerp(h, 14, fEnd);
  return h;
}

/** Colour of the ground at height h, for the renderer's ground quads. */
export function groundColour(h, x, z) {
  if (h < 1) return '#2e7fa8';
  if (h < 5) return '#d9c48a';
  if (h < 26) {
    const n = fbm2(x * 0.02, z * 0.02, TERRAIN_SEED + 3);
    return n > 0.55 ? '#4a8a3c' : '#5da24a';
  }
  if (h < 70) return '#3d7a35';
  if (h < 120) return '#8a7f74';
  if (h < 160) return '#6e6459';
  return '#e8eef2';
}

export function createWorld(random) {
  const state = {
    phase: 'ground', // 'ground' (takeoff roll) then 'air'
    plane: { x: 0, y: 8, z: 0, heading: 0, pitch: 0, bank: 0, speed: 0, throttle: 0.55 },
    lives: LIVES,
    score: 0,
    ringsPassed: 0,
    ringsMissed: 0,
    timeLeft: MISSION_TIME,
    elapsed: 0,
    invulnerable: 0,
    landed: false,
    over: false,
    toast: '',
    toastTime: 0,
    warnPullUp: false,
    warnOffCourse: false,
    rings: [],
    balloons: [],
    clouds: [],
    trees: [],
  };

  function buildCourse() {
    state.rings = [];
    for (let i = 0; i < RINGS.count; i += 1) {
      const z = RINGS.firstZ + i * RINGS.spacing;
      const x = courseX(z);
      const y = terrainHeight(x, z) + 52 + 26 * Math.sin(i * 1.35 + 0.6);
      state.rings.push({ x, y, z, r: RINGS.radius, passed: false, missed: false });
    }
    state.balloons = [];
    const colours = ['#e5534b', '#f2c94c', '#4fc3f7', '#e87ab0'];
    for (let i = 0; i < BALLOONS.count; i += 1) {
      const z = 520 + i * 330 + random() * 130;
      const x = courseX(z) + (random() - 0.5) * 230;
      const y = terrainHeight(x, z) + 58 + random() * 42;
      state.balloons.push({
        baseX: x, baseY: y, z, x, y,
        phase: random() * Math.PI * 2,
        colour: colours[i % colours.length],
        scale: 7 + random() * 3,
      });
    }
    state.clouds = [];
    for (let i = 0; i < 14; i += 1) {
      const z = random() * 2850;
      state.clouds.push({
        x: courseX(z) + (random() - 0.5) * 760,
        y: 175 + random() * 65,
        z,
        scale: 34 + random() * 42,
        phase: random() * Math.PI * 2,
      });
    }
    state.trees = [];
    for (let i = 0; i < 150; i += 1) {
      const z = random() * 2700;
      const x = courseX(z) + (random() - 0.5) * 540;
      const h = terrainHeight(x, z);
      if (h < 5 || h > 62 || x < coastX(z) + 12) continue;
      state.trees.push({ x, y: h, z, h: 7 + random() * 9, s: 5 + random() * 4 });
    }
  }

  function reset() {
    const p = state.plane;
    p.x = courseX(0);
    p.y = 8;
    p.z = 0;
    p.heading = courseHeading(0);
    p.pitch = 0;
    p.bank = 0;
    p.speed = 0;
    p.throttle = 0.55;
    state.phase = 'ground';
    state.lives = LIVES;
    state.score = 0;
    state.ringsPassed = 0;
    state.ringsMissed = 0;
    state.timeLeft = MISSION_TIME;
    state.elapsed = 0;
    state.invulnerable = 0;
    state.landed = false;
    state.over = false;
    state.toast = '';
    state.toastTime = 0;
    state.warnPullUp = false;
    state.warnOffCourse = false;
    buildCourse();
  }

  function nextRing() {
    for (let i = 0; i < state.rings.length; i += 1) {
      if (!state.rings[i].passed && !state.rings[i].missed) return state.rings[i];
    }
    return null;
  }

  function lastPassedRing() {
    for (let i = state.rings.length - 1; i >= 0; i -= 1) {
      if (state.rings[i].passed) return state.rings[i];
    }
    return null;
  }

  function showToast(text) {
    state.toast = text;
    state.toastTime = 2.2;
  }

  function crash() {
    state.lives -= 1;
    state.invulnerable = 2.5;
    if (state.lives <= 0) {
      state.over = true;
      return EVENT_CRASH | EVENT_OVER;
    }
    // Respawn at the last ring passed, or back on the start runway.
    const ring = lastPassedRing();
    const p = state.plane;
    if (ring) {
      const hd = courseHeading(ring.z);
      p.x = ring.x - Math.sin(hd) * 40;
      p.y = ring.y;
      p.z = ring.z - Math.cos(hd) * 40;
      p.heading = hd;
    } else {
      p.x = courseX(0);
      p.y = 8;
      p.z = 0;
      p.heading = courseHeading(0);
      state.phase = 'ground';
    }
    p.pitch = 0;
    p.bank = 0;
    p.speed = 52;
    p.throttle = 0.6;
    showToast('Crash! Back to the last ring.');
    return EVENT_CRASH;
  }

  /**
   * One fixed step. control: { bank: -1..1 (target bank fraction),
   * pitch: -1..1 (target pitch fraction, + = climb), throttle: -1/0/1 }.
   */
  function step(dt, control) {
    let events = 0;
    state.elapsed += dt;
    if (state.toastTime > 0) state.toastTime -= dt;
    if (state.invulnerable > 0) state.invulnerable -= dt;
    const p = state.plane;

    if (state.phase === 'ground') {
      // Takeoff roll: throttle builds speed along the strip.
      p.throttle = clamp(p.throttle + control.throttle * 0.45 * dt, 0, 1);
      const targetSpeed = lerp(PLANE.minSpeed, PLANE.maxSpeed, p.throttle);
      p.speed += clamp(targetSpeed - p.speed, -PLANE.accel * dt, PLANE.accel * dt);
      p.heading = courseHeading(p.z);
      p.z += Math.cos(p.heading) * p.speed * dt;
      p.x = courseX(p.z);
      p.y = 8;
      if (p.speed >= PLANE.rotateSpeed) {
        state.phase = 'air';
        p.pitch = 0.18;
        // Climbing out of the strip: the wheels leave the ground before the
        // plane is clear of it, so the first seconds are forgiven.
        state.invulnerable = 3;
        showToast('Airborne! Follow the rings.');
      }
      return events;
    }

    if (state.phase === 'landed') {
      // Roll out: bleed off the touchdown speed and settle onto the strip,
      // so the HUD and the view come to rest after the mission ends.
      p.speed = Math.max(0, p.speed - 25 * dt);
      p.pitch = 0;
      p.y += (16 - p.y) * Math.min(1, 3 * dt);
      return events;
    }

    state.timeLeft -= dt;
    if (state.timeLeft <= 0 && !state.landed) {
      state.timeLeft = 0;
      state.over = true;
      return EVENT_OVER;
    }

    p.throttle = clamp(p.throttle + control.throttle * 0.45 * dt, 0, 1);
    const targetSpeed = lerp(PLANE.minSpeed, PLANE.maxSpeed, p.throttle);
    p.speed += clamp(targetSpeed - p.speed, -PLANE.accel * dt, PLANE.accel * dt);
    // Climbing bleeds speed, diving gains it.
    p.speed = clamp(p.speed - Math.sin(p.pitch) * 9 * dt, PLANE.minSpeed * 0.6, PLANE.maxSpeed * 1.15);

    const bankTarget = clamp(control.bank, -1, 1) * PLANE.maxBank;
    p.bank += clamp(bankTarget - p.bank, -PLANE.bankRate * dt, PLANE.bankRate * dt);
    const pitchTarget = clamp(control.pitch, -1, 1) * PLANE.maxPitch;
    p.pitch += clamp(pitchTarget - p.pitch, -PLANE.pitchRate * dt, PLANE.pitchRate * dt);

    p.heading += p.bank * PLANE.turnFactor * p.speed * dt;
    const cp = Math.cos(p.pitch);
    const fx = Math.sin(p.heading) * cp;
    const fy = Math.sin(p.pitch);
    const fz = Math.cos(p.heading) * cp;
    p.x += fx * p.speed * dt;
    p.y += fy * p.speed * dt;
    p.z += fz * p.speed * dt;
    if (p.y > 280) p.y = 280;

    // Balloons drift gently.
    for (let i = 0; i < state.balloons.length; i += 1) {
      const b = state.balloons[i];
      b.x = b.baseX + Math.sin(state.elapsed * 0.05 + b.phase) * 9;
      b.y = b.baseY + Math.sin(state.elapsed * 0.3 + b.phase) * 2.5;
    }

    // Terrain clearance warnings.
    const ground = terrainHeight(p.x, p.z);
    const clearance = p.y - ground;
    state.warnPullUp = clearance < 16 && p.pitch < 0.1;
    state.warnOffCourse = Math.abs(p.x - courseX(p.z)) > 470;

    // Rings: pass through, or miss by flying past.
    for (let i = 0; i < state.rings.length; i += 1) {
      const ring = state.rings[i];
      if (ring.passed || ring.missed) continue;
      if (Math.abs(p.z - ring.z) < 16) {
        const dx = p.x - ring.x;
        const dy = p.y - ring.y;
        const dz = p.z - ring.z;
        if (Math.sqrt(dx * dx + dy * dy + dz * dz) < ring.r * 0.95) {
          ring.passed = true;
          state.ringsPassed += 1;
          state.score += SCORE.ring;
          showToast(`+${SCORE.ring}  Ring ${state.ringsPassed}/${RINGS.count}!`);
          events |= EVENT_RING;
        }
      } else if (p.z > ring.z + 16) {
        ring.missed = true;
        state.ringsMissed += 1;
        showToast('Ring missed.');
        events |= EVENT_MISS;
      }
    }

    // Landing: after the last ring, put her down on the Coral Bay strip.
    if (state.ringsPassed + state.ringsMissed >= RINGS.count && !state.landed) {
      const rwX = courseX(p.z);
      if (p.z > RUNWAY.z0 && p.z < RUNWAY.z1 && Math.abs(p.x - rwX) < RUNWAY.halfWidth
        && p.y <= 14 + 8 && p.speed < RUNWAY.maxLandSpeed
        && Math.abs(p.heading - courseHeading(p.z)) < 0.35) {
        state.landed = true;
        state.phase = 'landed';
        const bonus = SCORE.land + Math.round(state.timeLeft) * SCORE.timePerSecond;
        state.score += bonus;
        showToast(`Landed! +${bonus}`);
        return events | EVENT_COMPLETE;
      }
    }

    // Collisions (not while invulnerable after a crash).
    if (state.invulnerable <= 0) {
      if (clearance < PLANE.crashClearance) {
        events |= crash();
        if (state.over) return events;
        return events;
      }
      for (let i = 0; i < state.balloons.length; i += 1) {
        const b = state.balloons[i];
        const dx = p.x - b.x;
        const dy = p.y - b.y;
        const dz = p.z - b.z;
        if (dx * dx + dy * dy + dz * dz < BALLOONS.hitRadius * BALLOONS.hitRadius) {
          events |= crash();
          return events;
        }
      }
    }

    return events;
  }

  reset();
  return { state, reset, step, nextRing, terrainHeight };
}

export { createRandom };
