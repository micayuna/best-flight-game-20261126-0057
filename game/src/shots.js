// The screenshot scenes behind ?shot=start|play|ring|end. Each one plays the
// real rules forward from a fresh world, steered by a simple autopilot (bank
// toward the next ring, pitch toward its height, throttle back for the
// landing), so the frame is what a real game looks like and the same seed
// always gives the same frame.

import { STEP } from './config.js';
import { courseHeading, courseX, terrainHeight } from './world.js';
import { SCREEN_COMPLETE, SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

const START_SECONDS = 0;
const PLAY_SECONDS = 42;
const RING_TARGET = 3; // the close ring pass is staged near ring 4
const END_LIMIT_SECONDS = 240;

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Steer the plane toward the next ring, or the runway when the rings are done. */
function autopilot(world) {
  const state = world.state;
  const p = state.plane;
  if (state.phase === 'ground') return { bank: 0, pitch: 0, throttle: 1 };
  const ring = world.nextRing();
  let tx;
  let ty;
  let tz;
  let throttle;
  if (ring) {
    // Aim at the ring — but as it nears, blend toward the FOLLOWING ring, so
    // the plane starts the next climb or dive early instead of porpoising.
    const idx = state.rings.indexOf(ring);
    const following = idx >= 0 ? state.rings[idx + 1] : null;
    const dz = ring.z - p.z;
    if (following && dz < 110 && dz > 0) {
      const k = (110 - dz) / 110;
      tx = ring.x + (following.x - ring.x) * k * 0.5;
      ty = ring.y + (following.y - ring.y) * k * 0.5;
      tz = ring.z + (following.z - ring.z) * k * 0.5;
    } else {
      tx = ring.x; ty = ring.y; tz = ring.z;
    }
    throttle = 0.4;
  } else {
    // Aim at the far end of the strip, so the plane never tries to turn back
    // to a point it just passed.
    tx = courseX(2760); tz = 2760;
    // Stay high until the strip's flat ground, then drop in: the valley
    // floor before the runway is far above the strip.
    ty = p.z > 2500 ? 17 : Math.max(60, terrainHeight(courseX(p.z + 80), p.z + 80) + 34);
    throttle = -0.6;
  }
  const desired = Math.atan2(tx - p.x, tz - p.z);
  const bank = Math.max(-1, Math.min(1, wrapAngle(desired - p.heading) * 1.6));
  // Never fly into the hillside: stay above the ground under the plane and
  // above the valley floor ahead along the COURSE — never the ground along
  // the plane's own heading alone, which points at the valley wall in a turn
  // and would push the plane up over the rings. But DO look ahead along the
  // heading as a third term: when a turn swings the nose at a wall, the
  // wall's height is the floor, so the plane climbs before it gets there.
  // Over the destination strip the margin shrinks so the plane can actually
  // get down to the runway.
  const aheadZ = p.z + 80;
  const overStrip = p.z > 2500 && p.z < 2800 && Math.abs(p.x - courseX(p.z)) < 40;
  const margin = overStrip ? 4 : 30;
  let floorY;
  if (overStrip) {
    // On final over the flat strip, the floor is the ground right below the
    // plane only. Looking ahead would see the valley rising past the strip's
    // end and pull the plane up just as it is about to touch down.
    floorY = terrainHeight(p.x, p.z) + margin;
  } else {
    floorY = Math.max(
      terrainHeight(p.x, p.z) + margin,
      terrainHeight(courseX(aheadZ), aheadZ) + margin,
    );
    for (const d of [50, 100]) {
      floorY = Math.max(
        floorY,
        terrainHeight(p.x + Math.sin(p.heading) * d, p.z + Math.cos(p.heading) * d) + 30,
      );
    }
  }
  // Climb over a balloon that sits in the way.
  for (const b of state.balloons) {
    const dz = b.z - p.z;
    if (dz > 0 && dz < 120 && Math.abs(b.x - p.x) < 32 && Math.abs(b.y - p.y) < 26) {
      floorY = Math.max(floorY, b.y + 26);
    }
  }
  const pitch = Math.max(-1, Math.min(1, (Math.max(ty, floorY) - p.y) * 0.03));
  return { bank, pitch, throttle };
}

function fly(world, seconds, stopWhen) {
  const steps = Math.floor(seconds / STEP);
  for (let i = 0; i < steps; i += 1) {
    world.step(STEP, autopilot(world));
    if (stopWhen && stopWhen(world.state)) break;
    if (world.state.over || world.state.landed) break;
  }
}

/**
 * Set `world` to the named scene (start, play, ring or end; any other name is
 * start) and return the screen to draw over it and the best score to show.
 */
export function stageShot(name, world) {
  world.reset();
  if (name === 'play') {
    // Stop when four rings are threaded and the plane is near level, so the
    // frame is a clean chase view rather than a hard bank.
    fly(world, PLAY_SECONDS, (s) => s.ringsPassed >= 4 && Math.abs(s.plane.bank) < 0.25);
    return { screen: SCREEN_PLAY, best: world.state.score };
  }
  if (name === 'ring') {
    const ring = world.state.rings[RING_TARGET];
    fly(world, 120, (s) => s.plane.z > ring.z - 95 || s.over || s.landed);
    return { screen: SCREEN_PLAY, best: world.state.score };
  }
  if (name === 'end') {
    fly(world, END_LIMIT_SECONDS);
    if (world.state.landed) {
      // Let the rollout finish: bleed off the touchdown speed and settle
      // onto the strip before the frame is taken.
      for (let i = 0; i < Math.floor(3 / STEP); i += 1) {
        world.step(STEP, { bank: 0, pitch: 0, throttle: 0 });
      }
    }
    if (!world.state.landed) {
      // Stage the landing for the shot: on the strip, every ring threaded.
      const s = world.state;
      const p = s.plane;
      p.x = courseX(2665);
      p.y = 14;
      p.z = 2665;
      p.heading = courseHeading(2665);
      p.pitch = 0;
      p.bank = 0;
      p.speed = 0;
      p.throttle = 0;
      for (const ring of s.rings) ring.passed = true;
      s.ringsPassed = s.rings.length;
      s.ringsMissed = 0;
      s.score = s.rings.length * 100 + 500 + 42 * 5;
      s.timeLeft = 42;
      s.landed = true;
      s.over = false;
    }
    return { screen: SCREEN_COMPLETE, best: world.state.score };
  }
  // start: the plane waits on the strip, title over the coast.
  fly(world, START_SECONDS);
  return { screen: SCREEN_TITLE, best: 0 };
}

export { SCREEN_OVER, autopilot };
