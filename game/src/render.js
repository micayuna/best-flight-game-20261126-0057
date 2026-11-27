// Drawing only: the world's state and the current screen in, pixels out.
// A true 3D chase view: the camera sits behind the plane, the island is a
// projected ground grid, the rings, balloons, clouds and trees are projected
// billboards, and the plane itself is drawn as a vector bush plane in the
// foreground. The HUD is drawn last, in screen space.

import { FIELD, FONT, LIVES, PALETTE, RINGS, RUNWAY } from './config.js';
import { clamp, lerp } from './random.js';
import { courseHeading, courseX, groundColour, terrainHeight } from './world.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';
export const SCREEN_COMPLETE = 'complete';

/** Half the field of view, in radians. */
const FOV = (62 * Math.PI) / 180;

function cachedLabel(prefix) {
  let value = null;
  let text = '';
  return function label(next) {
    if (next !== value) {
      value = next;
      text = prefix + next;
    }
    return text;
  };
}

export function createRenderer(canvas) {
  const context = canvas.getContext('2d');
  const view = { scale: 1, x: 0, y: 0 };
  const focal = (FIELD.height / 2) / Math.tan(FOV / 2);

  const speedLabel = cachedLabel('');
  const altLabel = cachedLabel('');
  const headingLabel = cachedLabel('');
  const scoreLabel = cachedLabel('SCORE ');
  const ringsLabel = cachedLabel('RINGS ');
  const timeLabel = cachedLabel('T-');
  const finalLabel = cachedLabel('Score ');
  const bestLabel = cachedLabel('Best ');

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * ratio);
    const height = Math.round(window.innerHeight * ratio);
    canvas.width = width;
    canvas.height = height;
    view.scale = Math.min(width / FIELD.width, height / FIELD.height);
    view.x = (width - FIELD.width * view.scale) / 2;
    view.y = (height - FIELD.height * view.scale) / 2;
  }

  const fonts = new Map();
  function text(value, x, y, size, color, align, weight) {
    const key = size + (weight || '');
    if (!fonts.has(key)) fonts.set(key, `${weight || ''} ${size}px ${FONT}`.trim());
    context.font = fonts.get(key);
    context.fillStyle = color;
    context.textAlign = align || 'left';
    context.fillText(value, x, y);
  }

  // ---- 3D projection -------------------------------------------------
  // Camera basis, rebuilt per frame from the plane.
  const cam = {
    pos: { x: 0, y: 0, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    fwd: { x: 0, y: 0, z: 1 },
  };

  function setupCamera(plane, rollExtra) {
    const cp = Math.cos(plane.pitch);
    const fx = Math.sin(plane.heading) * cp;
    const fy = Math.sin(plane.pitch);
    const fz = Math.cos(plane.heading) * cp;
    // Camera behind and above the plane.
    cam.pos.x = plane.x - fx * 17 + 0;
    cam.pos.y = plane.y - fy * 17 + 4.6;
    cam.pos.z = plane.z - fz * 17;
    // Look at a point well ahead of the plane.
    const lx = plane.x + fx * 60;
    const ly = plane.y + fy * 60 - 1.5;
    const lz = plane.z + fz * 60;
    let dx = lx - cam.pos.x;
    let dy = ly - cam.pos.y;
    let dz = lz - cam.pos.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= len; dy /= len; dz /= len;
    cam.fwd.x = dx; cam.fwd.y = dy; cam.fwd.z = dz;
    // Right = fwd x world-up; up = right x fwd.
    let rx = dz * 0 - dx * 0 + (dz * 1 - 0); // cross(fwd, up) with up=(0,1,0): (fz*1 - 0, 0 - 0, 0 - fx*1) -> (fz, 0, -fx)
    rx = dz; let ry = 0; let rz = -dx;
    const rl = Math.sqrt(rx * rx + rz * rz) || 1;
    rx /= rl; rz /= rl;
    let ux = ry * dz - rz * dy;
    let uy = rz * dx - rx * dz;
    let uz = rx * dy - ry * dx;
    // Roll the camera with the bank.
    const roll = plane.bank * 0.35 + (rollExtra || 0);
    const c = Math.cos(roll);
    const s = Math.sin(roll);
    const nrx = rx * c + ux * s;
    const nry = ry * c + uy * s;
    const nrz = rz * c + uz * s;
    const nux = ux * c - rx * s;
    const nuy = uy * c - ry * s;
    const nuz = uz * c - rz * s;
    cam.right.x = nrx; cam.right.y = nry; cam.right.z = nrz;
    cam.up.x = nux; cam.up.y = nuy; cam.up.z = nuz;
  }

  /** Project a world point to screen space; null when behind the camera. */
  function project(x, y, z) {
    const dx = x - cam.pos.x;
    const dy = y - cam.pos.y;
    const dz = z - cam.pos.z;
    const f = dx * cam.fwd.x + dy * cam.fwd.y + dz * cam.fwd.z;
    if (f < 1.5) return null;
    const r = dx * cam.right.x + dy * cam.right.y + dz * cam.right.z;
    const u = dx * cam.up.x + dy * cam.up.y + dz * cam.up.z;
    return {
      x: FIELD.width / 2 + (r * focal) / f,
      y: FIELD.height / 2 - (u * focal) / f,
      d: f,
      s: focal / f,
    };
  }

  /**
   * Project a ground point, sliding points that fall behind the camera forward
   * along the view direction onto the near plane instead of dropping them:
   * the ground grid must stay continuous right up to (and under) the camera,
   * or the near ground shows the backdrop through the holes.
   */
  function projectGround(x, y, z) {
    let dx = x - cam.pos.x;
    let dy = y - cam.pos.y;
    let dz = z - cam.pos.z;
    let f = dx * cam.fwd.x + dy * cam.fwd.y + dz * cam.fwd.z;
    if (f < 2) {
      const push = 2 - f;
      dx += cam.fwd.x * push;
      dy += cam.fwd.y * push;
      dz += cam.fwd.z * push;
      f = 2;
    }
    const r = dx * cam.right.x + dy * cam.right.y + dz * cam.right.z;
    const u = dx * cam.up.x + dy * cam.up.y + dz * cam.up.z;
    return {
      x: FIELD.width / 2 + (r * focal) / f,
      y: FIELD.height / 2 - (u * focal) / f,
      d: f,
      s: focal / f,
    };
  }

  // ---- Sky, sea and far ridges ---------------------------------------
  function drawSky(state, time) {
    const grad = context.createLinearGradient(0, 0, 0, FIELD.height * 0.62);
    grad.addColorStop(0, PALETTE.skyTop);
    grad.addColorStop(0.55, PALETTE.skyMid);
    grad.addColorStop(1, PALETTE.skyHorizon);
    context.fillStyle = grad;
    context.fillRect(0, 0, FIELD.width, FIELD.height * 0.62);
    // The sun, fixed to the west (left) sky.
    const sunX = FIELD.width * 0.2;
    const sunY = FIELD.height * 0.13;
    const glow = context.createRadialGradient(sunX, sunY, 4, sunX, sunY, 120);
    glow.addColorStop(0, 'rgba(255,244,200,0.95)');
    glow.addColorStop(0.25, 'rgba(255,230,150,0.55)');
    glow.addColorStop(1, 'rgba(255,230,150,0)');
    context.fillStyle = glow;
    context.fillRect(sunX - 120, sunY - 120, 240, 240);
    context.fillStyle = '#fff6cf';
    context.beginPath();
    context.arc(sunX, sunY, 22, 0, Math.PI * 2);
    context.fill();
    // Far ridge silhouettes, sliding with the heading so they feel fixed in
    // the world: two layers, the nearer one darker and lower.
    const heading = state.plane.heading;
    drawRidge(heading, 0.55, FIELD.height * 0.52, '#7d9cc4', 0.55, time);
    drawRidge(heading, 1.0, FIELD.height * 0.56, '#5d7ea6', 0.8, time);
  }

  function drawRidge(heading, parallax, baseY, colour, alpha, time) {
    context.globalAlpha = alpha;
    context.fillStyle = colour;
    context.beginPath();
    context.moveTo(0, FIELD.height * 0.62);
    const off = heading * 420 * parallax;
    for (let sx = 0; sx <= FIELD.width; sx += 32) {
      const w = (sx + off) * 0.004;
      const y = baseY - (Math.sin(w * 1.7) * 0.5 + 0.5) * 46
        - (Math.sin(w * 4.3 + 1.7) * 0.5 + 0.5) * 26
        - (Math.sin(w * 9.1 + 4.2) * 0.5 + 0.5) * 12;
      context.lineTo(sx, y);
    }
    context.lineTo(FIELD.width, FIELD.height * 0.62);
    context.closePath();
    context.fill();
    context.globalAlpha = 1;
  }

  // ---- Ground grid ----------------------------------------------------
  function drawGround(state) {
    const p = state.plane;
    drawNearGround(state);
    const cz = courseX(p.z);
    // Rows ahead of the camera, near to far spacing growing with distance.
    // They start just ahead of the plane: anything nearer is filled by the
    // near-ground skirt below, and rows behind the camera would smear.
    const rows = [];
    let z = p.z + 12;
    let step = 9;
    while (z < p.z + 460 && rows.length < 30) {
      rows.push(z);
      z += step;
      step *= 1.13;
    }
    // Columns across the valley, centred on the course.
    const cols = 17;
    const halfSpread = 320;
    // Painter's order: far rows first.
    for (let ri = rows.length - 1; ri >= 0; ri -= 1) {
      const z0 = rows[ri];
      const z1 = ri + 1 < rows.length ? rows[ri + 1] : z0 + step;
      const cx0 = courseX(z0);
      const cx1 = courseX(z1);
      for (let ci = 0; ci < cols; ci += 1) {
        const t0 = ci / cols;
        const t1 = (ci + 1) / cols;
        const x0a = cx0 - halfSpread + t0 * halfSpread * 2;
        const x0b = cx0 - halfSpread + t1 * halfSpread * 2;
        const x1a = cx1 - halfSpread + t0 * halfSpread * 2;
        const x1b = cx1 - halfSpread + t1 * halfSpread * 2;
        const h00 = terrainHeight(x0a, z0);
        const h01 = terrainHeight(x0b, z0);
        const h10 = terrainHeight(x1a, z1);
        const h11 = terrainHeight(x1b, z1);
        const a = projectGround(x0a, h00, z0);
        const b = projectGround(x0b, h01, z0);
        const c = projectGround(x1b, h11, z1);
        const d = projectGround(x1a, h10, z1);
        if (!a || !b || !c || !d) continue;
        const midH = (h00 + h01 + h10 + h11) / 4;
        const midX = (x0a + x0b + x1a + x1b) / 4;
        const midZ = (z0 + z1) / 2;
        context.fillStyle = groundColour(midH, midX, midZ);
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.lineTo(c.x, c.y);
        context.lineTo(d.x, d.y);
        context.closePath();
        context.fill();
      }
    }
    drawRiver(p);
    drawRunways(p);
  }

  /** The river winds down the valley floor beside the course. */
  function drawRiver(p) {
    context.fillStyle = '#3f8fb8';
    let z = p.z + 12;
    let step = 9;
    const pts = [];
    while (z < p.z + 460 && pts.length < 30) {
      const cx = courseX(z) - 34 - 14 * Math.sin(z * 0.004 + 1.2);
      pts.push({ z, cx });
      z += step;
      step *= 1.13;
    }
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const hA = Math.max(terrainHeight(a.cx, a.z), 0.6);
      const hB = Math.max(terrainHeight(b.cx, b.z), 0.6);
      const p1 = projectGround(a.cx - 7, hA + 0.4, a.z);
      const p2 = projectGround(a.cx + 7, hA + 0.4, a.z);
      const p3 = projectGround(b.cx + 7, hB + 0.4, b.z);
      const p4 = projectGround(b.cx - 7, hB + 0.4, b.z);
      if (!p1 || !p2 || !p3 || !p4) continue;
      context.beginPath();
      context.moveTo(p1.x, p1.y);
      context.lineTo(p2.x, p2.y);
      context.lineTo(p3.x, p3.y);
      context.lineTo(p4.x, p4.y);
      context.closePath();
      context.fill();
    }
  }

  function drawRunways(p) {
    drawRunwayStrip(p, RUNWAY.startZ0, RUNWAY.startZ1, 8);
    drawRunwayStrip(p, RUNWAY.z0, RUNWAY.z1, 14);
  }

  function drawRunwayStrip(p, z0, z1, h) {
    if (p.z > z1 + 40 || p.z + 460 < z0) return;
    const hw = RUNWAY.halfWidth;
    // In segments, so a segment that falls behind the camera is skipped
    // instead of smearing across the frame.
    const segs = 10;
    for (let s = 0; s < segs; s += 1) {
      const za = lerp(z0, z1, s / segs);
      const zb = lerp(z0, z1, (s + 1) / segs);
      const cxa = courseX(za);
      const cxb = courseX(zb);
      const a = project(cxa - hw, h + 0.3, za);
      const b = project(cxa + hw, h + 0.3, za);
      const c = project(cxb + hw, h + 0.3, zb);
      const d = project(cxb - hw, h + 0.3, zb);
      if (!a || !b || !c || !d) continue;
      context.fillStyle = PALETTE.runway;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.lineTo(c.x, c.y);
      context.lineTo(d.x, d.y);
      context.closePath();
      context.fill();
    }
    // Centreline dashes.
    context.fillStyle = PALETTE.runwayLine;
    const dashes = 8;
    for (let i = 0; i < dashes; i += 1) {
      const t0 = i / dashes;
      const t1 = (i + 0.45) / dashes;
      const za = lerp(z0, z1, t0);
      const zb = lerp(z0, z1, t1);
      const xa = courseX(za);
      const xb = courseX(zb);
      const p1 = project(xa - 1.1, h + 0.5, za);
      const p2 = project(xa + 1.1, h + 0.5, za);
      const p3 = project(xb + 1.1, h + 0.5, zb);
      const p4 = project(xb - 1.1, h + 0.5, zb);
      if (!p1 || !p2 || !p3 || !p4) continue;
      context.beginPath();
      context.moveTo(p1.x, p1.y);
      context.lineTo(p2.x, p2.y);
      context.lineTo(p3.x, p3.y);
      context.lineTo(p4.x, p4.y);
      context.closePath();
      context.fill();
    }
  }

  /**
   * The ground right under the camera, which the grid rows (they start ahead
   * of the plane) never reach: vertical strips from the near row's projected
   * line down to the bottom of the screen, each coloured like the ground
   * under it — runway grey over a strip, grass or sand beside it. Drawn
   * FIRST, so the grid rows paint over it everywhere they reach and it only
   * shows in the gap below the near row.
   */
  function drawNearGround(state) {
    const p = state.plane;
    const zNear = p.z + 12;
    const cx = courseX(zNear);
    const onStrip = (zNear > RUNWAY.startZ0 && zNear < RUNWAY.startZ1) || (zNear > RUNWAY.z0 && zNear < RUNWAY.z1);
    const samples = [];
    for (let x = cx - 360; x <= cx + 360; x += 20) {
      const q = project(x, terrainHeight(x, zNear), zNear);
      if (!q) continue;
      const h = terrainHeight(x, zNear);
      const col = onStrip && Math.abs(x - cx) < RUNWAY.halfWidth + 6
        ? PALETTE.runway
        : groundColour(h, x, zNear);
      samples.push({ x: clamp(q.x, -60, FIELD.width + 60), y: q.y, col });
    }
    for (let i = 0; i < samples.length - 1; i += 1) {
      const a = samples[i];
      const b = samples[i + 1];
      context.fillStyle = a.col;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.lineTo(b.x, FIELD.height);
      context.lineTo(a.x, FIELD.height);
      context.closePath();
      context.fill();
    }
  }

  // ---- Rings, balloons, clouds, trees --------------------------------
  function drawRing(ring, isNext, time) {
    const c = project(ring.x, ring.y, ring.z);
    if (!c) return;
    const r = ring.r * c.s;
    if (r < 2 || c.x < -r * 2 || c.x > FIELD.width + r * 2 || c.y < -r * 2 || c.y > FIELD.height + r * 2) return;
    const colour = ring.passed ? PALETTE.ringPassed : isNext ? PALETTE.ringNext : PALETTE.ringFar;
    const pulse = isNext ? 1 + Math.sin(time * 5) * 0.08 : 1;
    context.save();
    context.globalAlpha = ring.passed ? 0.45 : 0.9;
    context.strokeStyle = colour;
    context.lineWidth = Math.max(2, r * 0.1 * pulse);
    context.shadowColor = colour;
    context.shadowBlur = isNext ? 22 : 10;
    context.beginPath();
    context.arc(c.x, c.y, r * pulse, 0, Math.PI * 2);
    context.stroke();
    context.shadowBlur = 0;
    context.globalAlpha = ring.passed ? 0.25 : 0.55;
    context.lineWidth = Math.max(1, r * 0.03);
    context.beginPath();
    context.arc(c.x, c.y, r * 0.72 * pulse, 0, Math.PI * 2);
    context.stroke();
    context.restore();
    // A small chevron above the next ring.
    if (isNext && r > 8) {
      context.fillStyle = colour;
      const cy = c.y - r - 16;
      context.beginPath();
      context.moveTo(c.x, cy + 10);
      context.lineTo(c.x - 9, cy - 4);
      context.lineTo(c.x + 9, cy - 4);
      context.closePath();
      context.fill();
    }
  }

  function drawBalloon(b, time) {
    const c = project(b.x, b.y, b.z);
    if (!c) return;
    const s = b.scale * c.s * 0.55;
    if (s < 1.5) return;
    context.save();
    context.translate(c.x, c.y);
    // Envelope: striped circle.
    context.fillStyle = b.colour;
    context.beginPath();
    context.ellipse(0, -s * 0.4, s, s * 1.05, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = 'rgba(255,255,255,0.55)';
    context.beginPath();
    context.ellipse(0, -s * 0.4, s * 0.34, s * 1.05, 0, -Math.PI / 2, Math.PI / 2);
    context.fill();
    context.fillStyle = 'rgba(0,0,0,0.18)';
    context.beginPath();
    context.ellipse(0, -s * 0.4, s, s * 1.05, 0, Math.PI * 0.15, Math.PI * 0.6);
    context.fill();
    // Basket.
    context.fillStyle = '#7a5230';
    context.fillRect(-s * 0.28, s * 0.85, s * 0.56, s * 0.42);
    context.strokeStyle = '#5d3d22';
    context.lineWidth = Math.max(1, s * 0.06);
    context.beginPath();
    context.moveTo(-s * 0.5, s * 0.55);
    context.lineTo(-s * 0.24, s * 0.85);
    context.moveTo(s * 0.5, s * 0.55);
    context.lineTo(s * 0.24, s * 0.85);
    context.stroke();
    context.restore();
  }

  function drawCloud(cloud, time) {
    const c = project(cloud.x, cloud.y + Math.sin(time * 0.2 + cloud.phase) * 2, cloud.z);
    if (!c) return;
    const s = cloud.scale * c.s * 0.5;
    if (s < 2) return;
    context.save();
    context.globalAlpha = 0.88;
    context.fillStyle = PALETTE.cloud;
    context.beginPath();
    context.ellipse(c.x, c.y, s, s * 0.42, 0, 0, Math.PI * 2);
    context.ellipse(c.x - s * 0.55, c.y + s * 0.08, s * 0.62, s * 0.34, 0, 0, Math.PI * 2);
    context.ellipse(c.x + s * 0.55, c.y + s * 0.06, s * 0.66, s * 0.36, 0, 0, Math.PI * 2);
    context.ellipse(c.x, c.y - s * 0.22, s * 0.6, s * 0.36, 0, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  function drawTree(tree) {
    const c = project(tree.x, tree.y + tree.h * 0.5, tree.z);
    if (!c || c.d > 320) return;
    const s = tree.s * c.s * 0.5;
    if (s < 1) return;
    context.fillStyle = '#2e6b2a';
    context.beginPath();
    context.moveTo(c.x, c.y - s * 1.6);
    context.lineTo(c.x - s * 0.8, c.y + s * 0.4);
    context.lineTo(c.x + s * 0.8, c.y + s * 0.4);
    context.closePath();
    context.fill();
    context.fillStyle = '#6b4a2a';
    context.fillRect(c.x - s * 0.12, c.y + s * 0.4, s * 0.24, s * 0.5);
  }

  /** The plane's soft shadow on the ground below it. */
  function drawPlaneShadow(state) {
    const p = state.plane;
    const ground = terrainHeight(p.x, p.z);
    if (p.y - ground > 90) return;
    const c = project(p.x, ground + 0.6, p.z);
    if (!c) return;
    const s = clamp(26 * (1 - (p.y - ground) / 90), 4, 26) * c.s * 0.4;
    context.save();
    context.globalAlpha = clamp(0.3 * (1 - (p.y - ground) / 90), 0.05, 0.3);
    context.fillStyle = '#101820';
    context.beginPath();
    context.ellipse(c.x, c.y, s * 2.4, s * 0.7, 0, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  // ---- The plane (chase view, foreground) -----------------------------
  function drawPlane(state, time) {
    const p = state.plane;
    const cx = FIELD.width / 2;
    const cy = FIELD.height * 0.66 + Math.sin(p.pitch) * 30;
    const scale = 1.05;
    const bank = p.bank;
    context.save();
    context.translate(cx, cy);
    context.rotate(-bank * 0.9);
    context.scale(scale, scale);
    // Blink while invulnerable after a crash.
    if (state.invulnerable > 0 && Math.floor(state.invulnerable * 8) % 2 === 0) {
      context.globalAlpha = 0.35;
    }
    // Wings: wide, slight dihedral, with aileron lines and tip lights.
    context.fillStyle = PALETTE.planeWing;
    context.strokeStyle = '#b9b2a2';
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(-118, 6);
    context.lineTo(-14, -8);
    context.lineTo(14, -8);
    context.lineTo(118, 6);
    context.lineTo(104, 16);
    context.lineTo(0, 10);
    context.lineTo(-104, 16);
    context.closePath();
    context.fill();
    context.stroke();
    context.strokeStyle = 'rgba(0,0,0,0.25)';
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(-96, 2);
    context.lineTo(-96, 12);
    context.moveTo(96, 2);
    context.lineTo(96, 12);
    context.stroke();
    // Nav lights.
    const blink = Math.sin(time * 6) > 0;
    context.fillStyle = '#ff3b30';
    context.beginPath();
    context.arc(-116, 10, blink ? 5 : 3.5, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#34d17b';
    context.beginPath();
    context.arc(116, 10, blink ? 5 : 3.5, 0, Math.PI * 2);
    context.fill();
    // Tailplane and fin.
    context.fillStyle = PALETTE.planeWing;
    context.beginPath();
    context.moveTo(-52, -42);
    context.lineTo(-10, -52);
    context.lineTo(10, -52);
    context.lineTo(52, -42);
    context.lineTo(44, -34);
    context.lineTo(0, -40);
    context.lineTo(-44, -34);
    context.closePath();
    context.fill();
    context.fillStyle = PALETTE.planeAccent;
    context.beginPath();
    context.moveTo(-8, -52);
    context.lineTo(0, -92);
    context.lineTo(10, -52);
    context.closePath();
    context.fill();
    // Fuselage, seen from behind and above: tapered body, canopy, cowling.
    const body = context.createLinearGradient(0, -90, 0, 30);
    body.addColorStop(0, '#f7f3e8');
    body.addColorStop(0.55, PALETTE.planeBody);
    body.addColorStop(1, '#c9c2b0');
    context.fillStyle = body;
    context.beginPath();
    context.moveTo(-13, -58);
    context.quadraticCurveTo(-20, -10, -12, 26);
    context.quadraticCurveTo(0, 34, 12, 26);
    context.quadraticCurveTo(20, -10, 13, -58);
    context.quadraticCurveTo(0, -66, -13, -58);
    context.closePath();
    context.fill();
    context.strokeStyle = 'rgba(0,0,0,0.28)';
    context.lineWidth = 1.5;
    context.stroke();
    // Canopy glass.
    context.fillStyle = PALETTE.planeGlass;
    context.beginPath();
    context.ellipse(0, -34, 9, 15, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = 'rgba(255,255,255,0.35)';
    context.beginPath();
    context.ellipse(-3, -40, 3, 6, -0.4, 0, Math.PI * 2);
    context.fill();
    // Red cheatline and tail number.
    context.fillStyle = PALETTE.planeAccent;
    context.fillRect(-13, -6, 26, 5);
    context.fillStyle = '#5a5142';
    context.font = 'bold 9px ' + FONT;
    context.textAlign = 'center';
    context.fillText('CC-07', 0, -44);
    // Prop blur disc at the nose (the camera is above, so its top shows).
    const prop = Math.sin(time * 40) * 0.5 + 0.5;
    context.fillStyle = `rgba(40,50,60,${0.10 + prop * 0.08})`;
    context.beginPath();
    context.ellipse(0, 30, 26, 7, 0, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  // ---- HUD -------------------------------------------------------------
  function drawHud(state, best) {
    const p = state.plane;
    const knots = Math.round(p.speed * 1.94);
    const feet = Math.round(p.y * 3.28);
    const hdg = ((Math.round((p.heading * 180) / Math.PI) % 360) + 360) % 360;
    context.textBaseline = 'top';
    // Airspeed, top left.
    text('AIRSPEED', 24, 18, 15, PALETTE.muted, 'left', 'bold');
    text(speedLabel(knots), 24, 36, 40, PALETTE.text, 'left', 'bold');
    text('KT', 24 + context.measureText(String(knots)).width + 12, 52, 16, PALETTE.muted, 'left');
    // Altitude, top right.
    text('ALTITUDE', FIELD.width - 24, 18, 15, PALETTE.muted, 'right', 'bold');
    text(altLabel(feet), FIELD.width - 24, 36, 40, PALETTE.text, 'right', 'bold');
    text('FT', FIELD.width - 24 - context.measureText(String(feet)).width - 12, 52, 16, PALETTE.muted, 'right');
    const vsi = Math.round(Math.sin(p.pitch) * p.speed * 196);
    text((vsi >= 0 ? '+' : '') + vsi + ' FPM', FIELD.width - 24, 84, 16, vsi >= 0 ? '#7ee081' : '#ff9d5c', 'right');
    // Compass tape, top centre.
    const cx = FIELD.width / 2;
    context.fillStyle = 'rgba(16,24,32,0.55)';
    context.fillRect(cx - 170, 14, 340, 46);
    context.strokeStyle = PALETTE.panelEdge;
    context.lineWidth = 1;
    context.strokeRect(cx - 170, 14, 340, 46);
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const tape0 = Math.floor((hdg - 60) / 15) * 15;
    for (let deg = tape0; deg <= hdg + 60; deg += 15) {
      const shown = ((deg % 360) + 360) % 360;
      const x = cx + (deg - hdg) * 2.4;
      const isCard = shown % 45 === 0;
      const showNumber = shown % 30 === 0;
      if (showNumber) text(isCard ? dirs[Math.round(shown / 45) % 8] : String(shown), x, 22, isCard ? 17 : 13, isCard ? PALETTE.text : PALETTE.muted, 'center', isCard ? 'bold' : '');
      context.fillStyle = PALETTE.muted;
      context.fillRect(x - 1, 46, 2, 8);
    }
    context.fillStyle = PALETTE.gold;
    context.beginPath();
    context.moveTo(cx, 60);
    context.lineTo(cx - 6, 50);
    context.lineTo(cx + 6, 50);
    context.closePath();
    context.fill();
    text(headingLabel(String(hdg).padStart(3, '0') + '°'), cx, 64, 15, PALETTE.gold, 'center', 'bold');
    // Artificial horizon + throttle, bottom left.
    const hx = 92;
    const hy = FIELD.height - 92;
    const hr = 52;
    context.save();
    context.beginPath();
    context.arc(hx, hy, hr, 0, Math.PI * 2);
    context.clip();
    context.translate(hx, hy);
    context.rotate(-p.bank);
    context.translate(0, p.pitch * 90);
    context.fillStyle = '#4a90d9';
    context.fillRect(-hr - 4, -hr - 40, hr * 2 + 8, hr + 40);
    context.fillStyle = '#8a6a45';
    context.fillRect(-hr - 4, 0, hr * 2 + 8, hr + 40);
    context.restore();
    context.strokeStyle = PALETTE.text;
    context.lineWidth = 2;
    context.beginPath();
    context.arc(hx, hy, hr, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.moveTo(hx - hr, hy);
    context.lineTo(hx - 18, hy);
    context.moveTo(hx + 18, hy);
    context.lineTo(hx + hr, hy);
    context.stroke();
    context.fillStyle = PALETTE.gold;
    context.beginPath();
    context.moveTo(hx, hy - 6);
    context.lineTo(hx - 8, hy + 6);
    context.lineTo(hx + 8, hy + 6);
    context.closePath();
    context.fill();
    // Throttle bar.
    const tx = 170;
    context.fillStyle = 'rgba(16,24,32,0.55)';
    context.fillRect(tx, hy - hr, 16, hr * 2);
    context.fillStyle = '#4fc3f7';
    const th = p.throttle * hr * 2;
    context.fillRect(tx, hy + hr - th, 16, th);
    context.strokeStyle = PALETTE.panelEdge;
    context.strokeRect(tx, hy - hr, 16, hr * 2);
    text('THR', tx + 8, hy + hr + 8, 13, PALETTE.muted, 'center', 'bold');
    // Rings / time / score, bottom right.
    const rx = FIELD.width - 24;
    text(ringsLabel(`${state.ringsPassed}/${RINGS.count}`), rx, FIELD.height - 104, 22, PALETTE.text, 'right', 'bold');
    const mm = Math.floor(state.timeLeft / 60);
    const ss = Math.floor(state.timeLeft % 60);
    text(timeLabel(`${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`), rx, FIELD.height - 70, 26, state.timeLeft < 30 ? PALETTE.warn : PALETTE.text, 'right', 'bold');
    text(scoreLabel(state.score), rx, FIELD.height - 36, 20, PALETTE.gold, 'right', 'bold');
    // Lives, bottom centre-left as little plane marks.
    for (let i = 0; i < LIVES; i += 1) {
      const lx = FIELD.width / 2 - 130 + i * 26;
      const ly = FIELD.height - 30;
      context.fillStyle = i < state.lives ? PALETTE.planeAccent : 'rgba(255,255,255,0.18)';
      context.beginPath();
      context.moveTo(lx, ly - 6);
      context.lineTo(lx + 8, ly + 4);
      context.lineTo(lx - 8, ly + 4);
      context.closePath();
      context.fill();
    }
    // Flight-path marker, centre.
    const fx = FIELD.width / 2;
    const fy = FIELD.height * 0.52;
    context.strokeStyle = 'rgba(238,241,245,0.85)';
    context.lineWidth = 2;
    context.beginPath();
    context.arc(fx, fy, 11, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.moveTo(fx, fy - 18);
    context.lineTo(fx, fy - 12);
    context.moveTo(fx, fy + 12);
    context.lineTo(fx, fy + 18);
    context.moveTo(fx - 18, fy);
    context.lineTo(fx - 12, fy);
    context.moveTo(fx + 12, fy);
    context.lineTo(fx + 18, fy);
    context.stroke();
    // Next-ring pointer + distance.
    const next = state.rings.find((r) => !r.passed && !r.missed);
    if (next) {
      const c = project(next.x, next.y, next.z);
      const dist = Math.round(Math.sqrt((next.x - p.x) ** 2 + (next.y - p.y) ** 2 + (next.z - p.z) ** 2) * 3.28);
      if (!c || c.x < 40 || c.x > FIELD.width - 40 || c.y < 80 || c.y > FIELD.height - 80) {
        // Off-screen: an edge arrow pointing at it.
        const ang = Math.atan2((c ? c.y : FIELD.height / 2) - fy, (c ? c.x : fx) - fx);
        const ax = fx + Math.cos(ang) * 210;
        const ay = fy + Math.sin(ang) * 150;
        context.save();
        context.translate(ax, ay);
        context.rotate(ang);
        context.fillStyle = PALETTE.ringNext;
        context.beginPath();
        context.moveTo(14, 0);
        context.lineTo(-10, -11);
        context.lineTo(-4, 0);
        context.lineTo(-10, 11);
        context.closePath();
        context.fill();
        context.restore();
        text(`${dist} FT`, ax, ay + 16, 15, PALETTE.ringNext, 'center', 'bold');
      } else if (next.r * c.s < 40) {
        // Far away: the label goes under the compass, clear of the plane
        // and of the toast.
        text(`NEXT RING ${dist} FT`, FIELD.width / 2, 150, 16, PALETTE.ringNext, 'center', 'bold');
      } else if (next.r * c.s < 150) {
        text(`RING ${dist} FT`, c.x, c.y + next.r * c.s + 22, 15, PALETTE.ringNext, 'center', 'bold');
      }
    }
    // Toast.
    if (state.toastTime > 0) {
      context.globalAlpha = clamp(state.toastTime, 0, 1);
      text(state.toast, FIELD.width / 2, 108, 26, PALETTE.gold, 'center', 'bold');
      context.globalAlpha = 1;
    }
    // Warnings.
    if (state.warnPullUp) {
      const blink = Math.sin(state.elapsed * 10) > 0;
      if (blink) text('⚠ PULL UP ⚠', FIELD.width / 2, FIELD.height * 0.3, 34, PALETTE.warn, 'center', 'bold');
    }
    if (state.warnOffCourse) {
      text('OFF COURSE — TURN BACK TO THE VALLEY', FIELD.width / 2, FIELD.height * 0.3 + 40, 18, PALETTE.warn, 'center', 'bold');
    }
    if (state.phase === 'ground') {
      text('HOLD SHIFT TO SPOOL UP — SHE LIFTS OFF BY HERSELF', FIELD.width / 2, FIELD.height - 150, 18, PALETTE.text, 'center', 'bold');
    }
  }

  // ---- Panels ------------------------------------------------------------
  function drawPanel(title, lines, prompt, best) {
    const width = 640;
    const height = 190 + lines.length * 34;
    const x = (FIELD.width - width) / 2;
    const y = (FIELD.height - height) / 2;
    context.fillStyle = 'rgba(16,24,32,0.88)';
    context.fillRect(x, y, width, height);
    context.strokeStyle = PALETTE.panelEdge;
    context.lineWidth = 2;
    context.strokeRect(x, y, width, height);
    context.textBaseline = 'alphabetic';
    text(title, FIELD.width / 2, y + 72, 46, PALETTE.text, 'center', 'bold');
    for (let i = 0; i < lines.length; i += 1) {
      text(lines[i], FIELD.width / 2, y + 122 + i * 34, 20, PALETTE.muted, 'center');
    }
    if (best !== undefined) text(bestLabel(best), FIELD.width / 2, y + 122 + lines.length * 34, 20, PALETTE.gold, 'center', 'bold');
    text(prompt, FIELD.width / 2, y + height - 36, 22, PALETTE.gold, 'center', 'bold');
  }

  const TITLE_LINES = [
    'Twelve rings down the Coral Coast valley.',
    'Thread them all, miss the balloons, land on the strip.',
    '← → bank · ↑ ↓ pitch · Shift / Ctrl throttle · mouse steers too.',
  ];

  /** Paint one frame: sky, ground, features, plane, HUD or a panel. */
  function draw(state, screen, best, time) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#0b1520';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    setupCamera(state.plane, 0);
    drawSky(state, time);
    drawGround(state);
    // Features, far to near.
    const feats = [];
    for (const cloud of state.clouds) feats.push({ d: cloud.z - state.plane.z, kind: 'cloud', o: cloud });
    for (const ring of state.rings) feats.push({ d: ring.z - state.plane.z, kind: 'ring', o: ring });
    for (const b of state.balloons) feats.push({ d: b.z - state.plane.z, kind: 'balloon', o: b });
    for (const tree of state.trees) feats.push({ d: tree.z - state.plane.z, kind: 'tree', o: tree });
    feats.sort((a, b) => b.d - a.d);
    const next = state.rings.find((r) => !r.passed && !r.missed);
    for (const f of feats) {
      if (f.kind === 'cloud') drawCloud(f.o, time);
      else if (f.kind === 'ring') drawRing(f.o, f.o === next, time);
      else if (f.kind === 'balloon') drawBalloon(f.o, time);
      else drawTree(f.o);
    }
    drawPlaneShadow(state);
    if (screen !== SCREEN_TITLE) drawPlane(state, time);
    if (screen === SCREEN_TITLE) {
      drawPanel('CORAL COAST COURIER', TITLE_LINES, 'Press Space or click to fly', best);
      return;
    }
    drawHud(state, best);
    if (screen === SCREEN_PAUSED) {
      drawPanel('Paused', ['The valley will wait for you.'], 'Press P to resume');
    } else if (screen === SCREEN_OVER) {
      const lines = [
        finalLabel(state.score),
        `Rings ${state.ringsPassed}/${RINGS.count} · Best ${best}`,
        state.timeLeft <= 0 ? 'The clock ran out.' : 'Out of lives.',
      ];
      drawPanel('Flight over', lines, 'Press Space to fly again');
    } else if (screen === SCREEN_COMPLETE) {
      const lines = [
        finalLabel(state.score),
        `Rings ${state.ringsPassed}/${RINGS.count} · Landed at Coral Bay`,
        `Time left ${Math.round(state.timeLeft)}s · Best ${best}`,
      ];
      drawPanel('Mission complete!', lines, 'Press Space to fly again');
    }
  }

  resize();
  window.addEventListener('resize', resize);
  return { draw };
}
