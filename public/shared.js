// Gemeinsame Daten für Server und Browser: Karte, Regeln, Treffer-Mathematik.

export const MAP = {
  size: 64,
  // Quader: Mitte x/z, Breite w (x), Tiefe d (z), Höhe h. Unterkante immer bei y = 0.
  boxes: [
    // Außenwände
    { x: 0, z: -32, w: 64, d: 1, h: 6 },
    { x: 0, z: 32, w: 64, d: 1, h: 6 },
    { x: -32, z: 0, w: 1, d: 64, h: 6 },
    { x: 32, z: 0, w: 1, d: 64, h: 6 },
    // Mitte
    { x: 0, z: 0, w: 6, d: 6, h: 3 },
    { x: -10, z: 8, w: 2, d: 8, h: 2.5 },
    { x: 10, z: -8, w: 2, d: 8, h: 2.5 },
    { x: -14, z: -10, w: 6, d: 2, h: 1.1 },
    { x: 14, z: 10, w: 6, d: 2, h: 1.1 },
    // Deckung vor den Basen
    { x: -6, z: -22, w: 4, d: 1, h: 1.1 },
    { x: 6, z: -22, w: 4, d: 1, h: 1.1 },
    { x: -6, z: 22, w: 4, d: 1, h: 1.1 },
    { x: 6, z: 22, w: 4, d: 1, h: 1.1 },
    // Seitenwege
    { x: -22, z: 0, w: 1.5, d: 14, h: 4 },
    { x: 22, z: 0, w: 1.5, d: 14, h: 4 },
    { x: -22, z: -18, w: 3, d: 3, h: 1.5 },
    { x: 22, z: 18, w: 3, d: 3, h: 1.5 },
    { x: -22, z: 18, w: 3, d: 3, h: 1.5 },
    { x: 22, z: -18, w: 3, d: 3, h: 1.5 },
  ],
  spawns: {
    red: [{ x: -8, z: -28 }, { x: 0, z: -28 }, { x: 8, z: -28 }, { x: -16, z: -26 }, { x: 16, z: -26 }],
    blue: [{ x: -8, z: 28 }, { x: 0, z: 28 }, { x: 8, z: 28 }, { x: -16, z: 26 }, { x: 16, z: 26 }],
  },
};

export const PLAYER = { radius: 0.4, eye: 1.6, hp: 100 };
export const WEAPON = { interval: 120, mag: 30, reload: 1800, body: 25, head: 60, range: 120 };
export const WIN_SCORE = 30;
export const RESPAWN_MS = 3000;

// Trefferzonen relativ zu den Füßen: [Höhe, Radius]
export const HITBOX = { head: [1.65, 0.25], body: [1.05, 0.45], legs: [0.45, 0.4] };

// Strahl gegen Quader, liefert Distanz oder Infinity
export function rayBox(o, d, b) {
  const min = [b.x - b.w / 2, 0, b.z - b.d / 2];
  const max = [b.x + b.w / 2, b.h, b.z + b.d / 2];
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

// Strahl gegen Kugel, liefert Distanz oder Infinity
export function raySphere(o, d, c, r) {
  const ox = o[0] - c[0], oy = o[1] - c[1], oz = o[2] - c[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2];
  const h = b * b - (ox * ox + oy * oy + oz * oz - r * r);
  if (h < 0) return Infinity;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : Infinity;
}

// Distanz bis zur nächsten Wand bzw. zum Boden
export function wallDist(o, d) {
  let m = WEAPON.range;
  for (const b of MAP.boxes) m = Math.min(m, rayBox(o, d, b));
  if (d[1] < 0) m = Math.min(m, -o[1] / d[1]);
  return m;
}

// Trifft der Strahl einen Spieler an Position p? Liefert { t, head }
export function rayPlayer(o, d, p) {
  const th = raySphere(o, d, [p.x, p.y + HITBOX.head[0], p.z], HITBOX.head[1]);
  const tb = Math.min(
    raySphere(o, d, [p.x, p.y + HITBOX.body[0], p.z], HITBOX.body[1]),
    raySphere(o, d, [p.x, p.y + HITBOX.legs[0], p.z], HITBOX.legs[1]),
  );
  return { t: Math.min(th, tb), head: th <= tb };
}
