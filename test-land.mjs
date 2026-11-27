// Headless autopilot test: fly the whole course with the shot autopilot and
// log what happens (no forced staging). Run with: node test-land.mjs
import { createRandom } from './game/src/random.js';
import { STEP } from './game/src/config.js';
import { createWorld, EVENT_COMPLETE, EVENT_CRASH, EVENT_OVER, EVENT_RING } from './game/src/world.js';
import { autopilot } from './game/src/shots.js';

const world = createWorld(createRandom(7));
const s = world.state;
let crashes = 0;
for (let i = 0; i < 240 / STEP; i += 1) {
  const ev = world.step(STEP, autopilot(world));
  if (ev & EVENT_RING) console.log(`t=${(i * STEP).toFixed(0)}s ring ${s.ringsPassed} z=${Math.round(s.plane.z)} y=${Math.round(s.plane.y)}`);
  if (ev & EVENT_CRASH) { crashes += 1; console.log(`t=${(i * STEP).toFixed(0)}s CRASH lives=${s.lives} z=${Math.round(s.plane.z)} y=${Math.round(s.plane.y)}`); }
  if (ev & EVENT_COMPLETE) { console.log(`t=${(i * STEP).toFixed(0)}s LANDED score=${s.score} timeLeft=${Math.round(s.timeLeft)}`); break; }
  if (ev & EVENT_OVER) { console.log(`t=${(i * STEP).toFixed(0)}s OVER score=${s.score}`); break; }
}
console.log('final: landed:', s.landed, '| over:', s.over, '| lives:', s.lives,
  '| rings:', s.ringsPassed + '/' + s.rings.length, '| missed:', s.ringsMissed,
  '| crashes:', crashes, '| score:', s.score, '| timeLeft:', Math.round(s.timeLeft),
  '| plane z:', Math.round(s.plane.z), 'y:', Math.round(s.plane.y),
  '| speed:', Math.round(s.plane.speed));
