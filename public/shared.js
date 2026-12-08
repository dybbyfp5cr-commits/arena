// Gemeinsame Daten für Server und Browser: Karte, Waffen, Regeln, Physik und Treffer-Mathematik.

export const PLAYER = { radius: 0.4, eye: 1.6, height: 1.8, hp: 100, speed: 6, sprint: 9 };
export const WIN_SCORE = 30;
export const RESPAWN_MS = 3000;
export const BOTS_PER_TEAM = 2;
export const FLASH = { count: 2, fuse: 1500, speed: 16, radius: 25 };

export const WEAPONS = [
  { name: 'Sturmgewehr', interval: 110, mag: 30, reload: 1800, body: 22, head: 55, spread: 0.012, pellets: 1, auto: true, range: 120 },
  { name: 'Schrotflinte', interval: 750, mag: 6, reload: 2200, body: 16, head: 24, spread: 0.07, pellets: 8, auto: false, range: 35 },
  { name: 'Scharfschütze', interval: 1300, mag: 5, reload: 2600, body: 85, head: 150, spread: 0.05, scopedSpread: 0.0015, pellets: 1, auto: false, range: 200, zoom: 3.5 },
];

// ---------- Karte ----------
// Quader: Mitte x/z, Breite w (x), Tiefe d (z), Unterkante y (Standard 0), Höhe h, Art k.
function house(cx, cz, w, d, doors) {
  const T = 0.3, H = 3, DOOR = 1.6, DOOR_H = 2.3, WIN = 1.4;
  const out = [];
  const side = (alongX, fixed, from, to, door) => {
    const mk = (a0, a1, y0, y1) => (alongX
      ? { x: (a0 + a1) / 2, z: fixed, w: a1 - a0, d: T, y: y0, h: y1 - y0, k: 'house' }
      : { x: fixed, z: (a0 + a1) / 2, w: T, d: a1 - a0, y: y0, h: y1 - y0, k: 'house' });
    const mid = (from + to) / 2;
    const gap = door ? DOOR : WIN;
    out.push(mk(from, mid - gap / 2, 0, H), mk(mid + gap / 2, to, 0, H));
    if (door) out.push(mk(mid - gap / 2, mid + gap / 2, DOOR_H, H));
    else out.push(mk(mid - gap / 2, mid + gap / 2, 0, 1), mk(mid - gap / 2, mid + gap / 2, 2, H)); // Fenster
  };
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  side(true, z0, x0, x1, doors.includes('n'));
  side(true, z1, x0, x1, doors.includes('s'));
  side(false, x0, z0 + T / 2, z1 - T / 2, doors.includes('w'));
  side(false, x1, z0 + T / 2, z1 - T / 2, doors.includes('e'));
  out.push({ x: cx, z: cz, w: w + 0.6, d: d + 0.6, y: H, h: 0.3, k: 'roof' });
  return out;
}
const crate = (x, z, s = 1.2, y = 0) => ({ x, z, w: s, d: s, y, h: s, k: 'crate' });
const low = (x, z, w, d) => ({ x, z, w, d, h: 1.1, k: 'crate' });

export const MAP = {
  size: 80,
  boxes: [
    // Außenwände
    { x: 0, z: -40, w: 80, d: 1, h: 6, k: 'wall' },
    { x: 0, z: 40, w: 80, d: 1, h: 6, k: 'wall' },
    { x: -40, z: 0, w: 1, d: 80, h: 6, k: 'wall' },
    { x: 40, z: 0, w: 1, d: 80, h: 6, k: 'wall' },
    // Häuser (punktsymmetrisch, damit es fair ist)
    ...house(-12, -8, 10, 7, ['n', 's']),
    ...house(12, 8, 10, 7, ['n', 's']),
    ...house(-22, 16, 8, 6, ['e', 's']),
    ...house(22, -16, 8, 6, ['w', 'n']),
    ...house(0, -22, 6, 5, ['s', 'e']),
    ...house(0, 22, 6, 5, ['n', 'w']),
    // Seitenmauern
    { x: -32, z: 0, w: 1, d: 16, h: 3.5, k: 'wall' },
    { x: 32, z: 0, w: 1, d: 16, h: 3.5, k: 'wall' },
    // Deckung
    low(0, 0, 3, 1), crate(-4, 0), crate(4, 0),
    low(-8, -31, 5, 0.8), low(8, -31, 5, 0.8), low(-8, 31, 5, 0.8), low(8, 31, 5, 0.8),
    crate(-5, -13), crate(5, 13),
    crate(-26, -6, 2), crate(-26, -6, 1.2, 2), crate(26, 6, 2), crate(26, 6, 1.2, 2),
    crate(-18, -26, 1.5), crate(18, 26, 1.5), crate(24, -30, 1.5), crate(-24, 30, 1.5),
    crate(-30, -24), crate(30, 24), low(-16, 0, 1, 4), low(16, 0, 1, 4),
  ],
  spawns: {
    red: [{ x: -10, z: -36 }, { x: -4, z: -36 }, { x: 4, z: -36 }, { x: 10, z: -36 }, { x: 0, z: -34 }],
    blue: [{ x: -10, z: 36 }, { x: -4, z: 36 }, { x: 4, z: 36 }, { x: 10, z: 36 }, { x: 0, z: 34 }],
  },
};

// Trefferzonen relativ zu den Füßen: [Höhe, Radius]
export const HITBOX = { head: [1.65, 0.25], body: [1.05, 0.45], legs: [0.45, 0.4] };

// ---------- Mathematik ----------
export function rayBox(o, d, b) {
  const y0 = b.y || 0;
  const min = [b.x - b.w / 2, y0, b.z - b.d / 2];
  const max = [b.x + b.w / 2, y0 + b.h, b.z + b.d / 2];
  let t0 = 0, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < min[i] || o[i] > max[i]) return Infinity;
      continue;
    }
    let a = (min[i] - o[i]) / d[i], c = (max[i] - o[i]) / d[i];
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t0 > t1) return Infinity;
  }
  return t0;
}

export function raySphere(o, d, c, r) {
  const ox = o[0] - c[0], oy = o[1] - c[1], oz = o[2] - c[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2];
  const h = b * b - (ox * ox + oy * oy + oz * oz - r * r);
  if (h < 0) return Infinity;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : Infinity;
}

// Distanz bis zur nächsten Wand bzw. zum Boden
export function wallDist(o, d, range = 120) {
  let m = range;
  for (const b of MAP.boxes) {
    const t = rayBox(o, d, b);
    if (t < m) m = t;
  }
  if (d[1] < 0) m = Math.min(m, -o[1] / d[1]);
  return m;
}

// Freie Sicht zwischen zwei Punkten?
export function clearLine(a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 0.01) return true;
  return wallDist(a, d.map((v) => v / len), len) >= len - 0.2;
}

export function rayPlayer(o, d, p) {
  const th = raySphere(o, d, [p.x, p.y + HITBOX.head[0], p.z], HITBOX.head[1]);
  const tb = Math.min(
    raySphere(o, d, [p.x, p.y + HITBOX.body[0], p.z], HITBOX.body[1]),
    raySphere(o, d, [p.x, p.y + HITBOX.legs[0], p.z], HITBOX.legs[1]),
  );
  return { t: Math.min(th, tb), head: th <= tb };
}

export const aimDir = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

// ---------- Kollision ----------
export function blocked(x, z, y, r = PLAYER.radius) {
  for (const b of MAP.boxes) {
    const y0 = b.y || 0;
    if (y < y0 + b.h - 0.05 && y + PLAYER.height > y0 + 0.01
      && Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r) return true;
  }
  return false;
}

export function groundAt(x, z, y) {
  let g = 0;
  const r = PLAYER.radius * 0.5;
  for (const b of MAP.boxes) {
    const top = (b.y || 0) + b.h;
    if (y >= top - 0.05 && top > g && Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r) g = top;
  }
  return g;
}

// ---------- Blendgranate ----------
function inBox(p, b, pad) {
  const y0 = b.y || 0;
  return Math.abs(p[0] - b.x) < b.w / 2 + pad && Math.abs(p[2] - b.z) < b.d / 2 + pad && p[1] > y0 - pad && p[1] < y0 + b.h + pad;
}

// Deterministische Flugbahn: Server und Browser rechnen exakt dasselbe
export function simulateNade(o, v) {
  const p = [...o], vel = [...v], pts = [];
  const dt = 1 / 60, steps = Math.round(FLASH.fuse / 1000 / dt), pad = 0.08;
  for (let i = 0; i < steps; i++) {
    const prev = [...p];
    vel[1] -= 20 * dt;
    for (let k = 0; k < 3; k++) p[k] += vel[k] * dt;
    if (p[1] < 0.1) { p[1] = 0.1; vel[1] *= -0.35; vel[0] *= 0.7; vel[2] *= 0.7; }
    for (const b of MAP.boxes) {
      if (!inBox(p, b, pad)) continue;
      const hx = inBox([p[0], prev[1], prev[2]], b, pad);
      const hy = inBox([prev[0], p[1], prev[2]], b, pad);
      const hz = inBox([prev[0], prev[1], p[2]], b, pad);
      p[0] = prev[0]; p[1] = prev[1]; p[2] = prev[2];
      if (hx) vel[0] *= -0.4;
      if (hz) vel[2] *= -0.4;
      if (hy) { vel[1] *= -0.35; vel[0] *= 0.7; vel[2] *= 0.7; }
      if (!hx && !hy && !hz) { vel[0] *= -0.4; vel[2] *= -0.4; }
      break;
    }
    pts.push([...p]);
  }
  return pts;
}

// Wie stark wird ein Spieler geblendet? 0 = gar nicht, 1 = voll
export function flashStrength(p, v) {
  const e = [v.x, v.y + PLAYER.eye, v.z];
  const d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len > FLASH.radius || !clearLine(e, p)) return 0;
  const f = aimDir(v.yaw, v.pitch);
  const dot = len > 0.01 ? (f[0] * d[0] + f[1] * d[1] + f[2] * d[2]) / len : 1;
  return (1 - len / FLASH.radius) * (dot > 0.5 ? 1 : dot > 0 ? 0.6 : 0.25);
}
