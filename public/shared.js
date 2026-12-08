// Gemeinsame Daten für Server und Browser: Maps, Waffen, Regeln, Physik und Treffer-Mathematik.

export const PLAYER = { radius: 0.4, eye: 1.6, crouchEye: 1.05, height: 1.8, crouchHeight: 1.25, hp: 100, speed: 5.5, sprint: 8.5, crouchSpeed: 2.6 };
export const WIN_SCORE = 30;
export const RESPAWN_MS = 3000;
export const BOTS_PER_TEAM = 2;
export const FLASH = { count: 2, max: 3, fuse: 1500, speed: 16, radius: 25 };
export const ECHO = { cooldown: 28000, duration: 5000, radius: 40 };
export const ROUND_MIN = [3, 5, 10, 15]; // einstellbare Rundenlänge in Minuten
export const COINS = { start: 200, win: 100, lose: 30, kill: 10 };
// absorb = Anteil des Schadens, den die Platten abfangen
export const CARRIERS = [
  { name: 'Kein Plattenträger', price: 0, armor: 0, absorb: 0.5, speed: 1 },
  { name: 'Leichter Plattenträger', price: 200, armor: 50, absorb: 0.5, speed: 1 },
  { name: 'Mittlerer Plattenträger', price: 400, armor: 100, absorb: 0.55, speed: 0.96 },
  { name: 'Schwerer Plattenträger', price: 650, armor: 150, absorb: 0.65, speed: 0.9 },
];
// Schutzschild: -70 % Schaden von vorne, nur Pistole, Sehschlitz, langsamer (aber schneller als Ducken)
export const SHIELD = { name: 'Schutzschild', price: 1000, front: 0.3, speed: 3.8 };
export const SHOP = {
  medkit: { name: 'Medkit (H: +50 Leben)', price: 60, max: 3 },
  flashUp: { name: '+1 Blendgranate pro Leben', price: 150, max: 2 },
};
// turn = Drehgeschwindigkeit (rad/s), settle = wie schnell sich das Zielen beruhigt
export const DIFFICULTY = [
  { name: 'Leicht', react: [650, 1000], err: 1.6, sight: 35, rate: 1.8, turn: 2.2, settle: 1.1 },
  { name: 'Normal', react: [350, 700], err: 1, sight: 45, rate: 1.4, turn: 3.5, settle: 1.9 },
  { name: 'Schwer', react: [200, 400], err: 0.6, sight: 60, rate: 1.15, turn: 5.5, settle: 3 },
];
export const VEHICLES = {
  jeep: { name: 'Jeep', hp: 350, speed: 22, accel: 12, turn: 1.6, w: 2.2, l: 4.2, h: 1.7, eye: 1.7, mul: 0.5, respawn: 25000 },
  tank: { name: 'Panzer', hp: 1500, speed: 8, accel: 4, turn: 0.9, w: 3.4, l: 6.4, h: 2.4, eye: 3, mul: 0.08, respawn: 40000 },
};
// Panzer-Rakete: wer im Radius steht, ist sofort tot; Fahrzeuge bekommen vdamage
export const ROCKET = { cooldown: 3000, speed: 70, radius: 4, vdamage: 450, range: 160 };
export const MG = 5; // Waffen-Index des Panzer-MGs
export const LOOT_RESPAWN = 20000;
export const LOOT_TYPES = {
  health: { name: 'Medikit +50', color: 0xe04040 },
  armor: { name: 'Schutzweste +50', color: 0x3f7fff },
  ammo: { name: 'Munition aufgefüllt', color: 0xb5a642 },
  flash: { name: 'Blendgranate +1', color: 0xeeeeee },
};

// Index 0 = Pistole (Standard, immer dabei). Die anderen kauft man im Shop.
export const WEAPONS = [
  { name: 'Pistole', price: 0, interval: 220, mag: 17, reload: 1500, body: 20, head: 50, spread: 0.016, pellets: 1, auto: false, range: 60, ads: 1.25, kick: 0.02 },
  { name: 'Maschinenpistole', price: 250, interval: 75, mag: 45, reload: 1900, body: 15, head: 38, spread: 0.022, pellets: 1, auto: true, range: 60, ads: 1.3, kick: 0.006 },
  { name: 'Schrotflinte', price: 300, interval: 750, mag: 8, reload: 2400, body: 16, head: 24, spread: 0.07, pellets: 8, auto: false, range: 35, ads: 1.15, kick: 0.035 },
  { name: 'Sturmgewehr', price: 400, interval: 110, mag: 45, reload: 2000, body: 22, head: 55, spread: 0.014, pellets: 1, auto: true, range: 120, ads: 1.35, kick: 0.008 },
  { name: 'Scharfschütze', price: 600, interval: 1300, mag: 8, reload: 2800, body: 85, head: 150, spread: 0.05, scopedSpread: 0.0015, pellets: 1, auto: false, range: 200, ads: 3.5, scope: true, kick: 0.045 },
  { name: 'Panzer-MG', price: 0, vehicle: true, interval: 90, mag: 100, reload: 5000, body: 16, head: 30, spread: 0.02, pellets: 1, auto: true, range: 120, ads: 1, kick: 0 },
  // Raketenwerfer: 1 Rakete, 5 s Nachladen, Explosion mit Flächenschaden
  { name: 'Raketenwerfer', price: 450, interval: 600, mag: 1, reload: 5000, body: 0, head: 0, spread: 0.004, pellets: 1, auto: false, range: 150, ads: 1.4, kick: 0.06,
    rocket: { radius: 4, dmg: 160, vdamage: 400, speed: 55 } },
  // Flammenwerfer: kurze Reichweite, Tank reicht 5 s, dann 5 s nachfüllen
  { name: 'Flammenwerfer', price: 400, interval: 90, mag: 55, reload: 5000, body: 4, head: 4, spread: 0.07, pellets: 3, auto: true, range: 10, ads: 1.05, kick: 0.002, flame: true },
  // Messer: immer dabei (Taste 3), Nahkampf
  { name: 'Messer', price: 0, interval: 550, mag: 1, reload: 0, body: 55, head: 100, spread: 0, pellets: 1, auto: false, range: 2.3, ads: 1, kick: 0, melee: true },
];
export const KNIFE = 8;
export const HELMET = { name: 'Schutzhelm (−50 % Kopfschaden)', price: 150, head: 0.5 };
// Ei: wirft Schleim aufs Display, 15 % Chance auf ein böses Huhn, das jeden angreift
export const EGG = { name: 'Ei', key: 'I', price: 5, max: 20, chicken: 0.15, hp: 30, speed: 6, bite: 8, life: 25000 };
// Ausrüstung: einmal kaufen, dann beliebig oft mit 5 s Abklingzeit
export const EQUIP = {
  frag: { name: 'Handgranate', key: 'T', price: 150, cd: 5000, radius: 6, dmg: 120 },
  gas: { name: 'Giftgasgranate', key: 'V', price: 175, cd: 5000, radius: 5, dps: 14, time: 9000 },
  mine: { name: 'Tretmine', key: 'X', price: 150, cd: 5000, radius: 4, dmg: 150, max: 3 },
  dog: { name: 'Kampfhund', key: 'N', price: 250, cd: 5000, hp: 60, speed: 8.5, life: 20000, bite: 25, max: 2 },
  // Taser: betäubt 1 s (umfallen, einfrieren), lange Abklingzeit
  taser: { name: 'Taser', key: 'U', price: 50, cd: 40000, range: 14, stun: 1000 },
};
// Bomber-Map: jede Minute ein Überflug mit Bombenteppich (Dächer schützen)
export const BOMBER = { every: 60000, warn: 5000, fly: 5000, bombs: 9, radius: 7, dmg: 220, height: 45 };
// Namen für den Kill-Feed (Waffen-Index oder Ausrüstung)
export const killName = (w) => WEAPONS[w]?.name ?? EQUIP[w]?.name ?? ({ bomb: 'Luftangriff', chicken: 'Böses Huhn' }[w] ?? '?');

// ---------- Bausteine ----------
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Quader: Mitte x/z, Breite w (x), Tiefe d (z), Höhe h, Farbe c, Unterkante y, inv = unsichtbar aber fest
const box = (x, z, w, d, h, c, y = 0, inv = false) => ({ x, z, w, d, h, c, y, inv });
const mirror = (list) => list.flatMap((b) => [b, { ...b, x: -b.x, z: -b.z }]); // punktsymmetrisch = fair
const border = (size, h, c, inv = false) => {
  const s = size / 2;
  return [box(0, -s, size + 1, 1, h, c, 0, inv), box(0, s, size + 1, 1, h, c, 0, inv), box(-s, 0, 1, size, h, c, 0, inv), box(s, 0, 1, size, h, c, 0, inv)];
};

function wallLine(alongX, fixed, from, to, { h = 3, c, t = 0.3, gaps = [], gapW = 1.6, lintel = 2.3, windows = [], winW = 1.4 }) {
  const holes = [...gaps.map((p) => ({ p, w: gapW, door: true })), ...windows.map((p) => ({ p, w: winW, door: false }))].sort((a, b) => a.p - b.p);
  const out = [];
  const mk = (a0, a1, y0, y1) => {
    if (a1 - a0 < 0.01 || y1 - y0 < 0.01) return;
    out.push(alongX ? box((a0 + a1) / 2, fixed, a1 - a0, t, y1 - y0, c, y0) : box(fixed, (a0 + a1) / 2, t, a1 - a0, y1 - y0, c, y0));
  };
  let cur = from;
  for (const hl of holes) {
    const a = hl.p - hl.w / 2, b = hl.p + hl.w / 2;
    mk(cur, a, 0, h);
    if (hl.door) mk(a, b, lintel, h);
    else { mk(a, b, 0, 1); mk(a, b, 2, h); }
    cur = b;
  }
  mk(cur, to, 0, h);
  return out;
}

function house(cx, cz, w, d, doors, { h = 3, c = 0xd9ccb0, roof = 0x8a4b3a, roofOn = true, win = true } = {}) {
  const t = 0.3, x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  const o = (side, a, b) => ({
    h, c, t, lintel: Math.min(2.3, h),
    gaps: doors.includes(side) ? [(a + b) / 2] : [],
    windows: !doors.includes(side) && win && b - a > 4 ? [(a + b) / 2] : [],
  });
  return [
    ...wallLine(true, z0, x0, x1, o('n', x0, x1)),
    ...wallLine(true, z1, x0, x1, o('s', x0, x1)),
    ...wallLine(false, x0, z0 + t / 2, z1 - t / 2, o('w', z0, z1)),
    ...wallLine(false, x1, z0 + t / 2, z1 - t / 2, o('e', z0, z1)),
    ...(roofOn ? [box(cx, cz, w + 0.6, d + 0.6, 0.3, roof, h)] : []),
  ];
}

// Treppe: Stufen à 0.4 m (man läuft automatisch hoch)
function stairs(x, z, dx, dz, n, c, w = 2) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const px = x + dx * i * 0.6, pz = z + dz * i * 0.6;
    out.push(dx ? box(px, pz, 0.6, w, (i + 1) * 0.4, c) : box(px, pz, w, 0.6, (i + 1) * 0.4, c));
  }
  return out;
}

// Kleiner Tunnel (begehbar, 2,6 m breit)
function tunnel(x, z, alongX, len = 8, c = 0x6a6a64) {
  const w = 3, h = 2.4, t = 0.4;
  return alongX
    ? [box(x, z - w / 2, len, t, h, c), box(x, z + w / 2, len, t, h, c), box(x, z, len, w + t, 0.4, c, h)]
    : [box(x - w / 2, z, t, len, h, c), box(x + w / 2, z, t, len, h, c), box(x, z, w + t, len, 0.4, c, h)];
}
// Mini-Basecamp hinter dem Spawn (nur rote Seite, wird gespiegelt)
function basecamp(S) {
  const z = -(S + 1.5);
  const tent = (x, door) => house(x, z, 4, 3.4, [door], { h: 2.2, c: 0x6b7a4a, roof: 0x55633a, win: false });
  return [
    ...tent(-20, 'e'), ...tent(20, 'w'),
    box(-20, z + 3, 5, 0.8, 1, 0xb8a27a), box(20, z + 3, 5, 0.8, 1, 0xb8a27a),
    box(-24, z + 1, 1, 1, 1, 0x7a5c3a), box(24, z + 1, 1, 1, 1, 0x7a5c3a),
  ];
}

const spawnsAt = (z, xs = [-12, -6, 0, 6, 12]) => ({
  red: xs.map((x) => ({ x, z: -z })),
  blue: xs.map((x) => ({ x, z })),
});
const mirrorLoot = (list) => list.flatMap(([x, z, t, y = 0]) => (x || z ? [[x, z, t, y], [-x, -z, t, y]] : [[x, z, t, y]]));

// ---------- Maps ----------
function baseplate() {
  const C = [0xe05a47, 0x4f8ef0, 0xf2c14e, 0x5cc28a, 0xa070e0, 0xcfd3d8];
  const half = [
    box(-14, -10, 4, 4, 2.4, C[0]), ...stairs(-14, -15.3, 0, 1, 6, C[5]),
    box(12, -24, 6, 3, 1.6, C[1]), ...stairs(7, -24, 1, 0, 4, C[5]),
    box(0, -8, 10, 0.6, 1.2, C[1]), box(-6, -18, 1, 6, 3, C[2]), box(8, -14, 3, 3, 3, C[3]),
    box(20, -6, 6, 1, 2, C[4]), box(-24, -2, 2, 2, 1.2, C[5]), box(-24, -2, 1.2, 1.2, 1.2, C[0], 1.2),
    box(-26, -20, 1, 8, 2.5, C[3]), box(26, -28, 4, 1, 1.2, C[2]), box(-10, -30, 5, 0.8, 1.1, C[4]), box(10, -30, 5, 0.8, 1.1, C[4]),
  ];
  return {
    name: 'Baseplate', size: 80,
    theme: { sky: 0xbfd9f2, fog: [70, 170], ground: 0xb9bec4, grid: 0.18, sun: 1.7, hemi: 1.3 },
    view: [0, 14, 46, 0, -0.35],
    boxes: [...border(80, 6, 0x9aa0a6), ...mirror([...half, ...basecamp(36), ...tunnel(-20, -12, false)]), box(0, 0, 4, 4, 0.8, C[5]), box(0, 0, 2, 2, 0.8, C[1], 0.8)],
    deco: [],
    spawns: spawnsAt(36),
    loot: mirrorLoot([[-14, -10, 'health', 2.4], [0, -13, 'ammo'], [-20, -20, 'armor'], [10, -4, 'flash'], [-30, -30, 'ammo']]),
  };
}

function jungle() {
  const r = rng(7);
  const lootPts = [[0, 0, 'armor', 1.2], [-22, -18, 'health'], [18, -24, 'ammo'], [-34, -6, 'flash'], [8, -34, 'ammo']];
  const reserved = [[-24, -14, 7], [20, -22, 7], [-6, -28, 6], [-32, -28, 6]];
  const free = (x, z) => !(Math.abs(z + 40) < 8 && Math.abs(x) < 27) && !(Math.abs(x) < 9 && z > -9)
    && lootPts.every(([lx, lz]) => Math.hypot(lx - x, lz - z) > 2.5)
    && reserved.every(([rx, rz, rr]) => Math.hypot(rx - x, rz - z) > rr);
  const stone = 0x8f8f80;
  const half = [
    // Ruinen
    ...house(-24, -14, 8, 6, ['n', 'e'], { h: 2.4, c: stone, roofOn: false }),
    ...house(20, -22, 7, 7, ['w', 's'], { h: 2, c: 0x86857a, roofOn: false }),
    box(-9, -25, 0.8, 0.8, 3.5, stone), box(-3, -25, 0.8, 0.8, 3.5, stone),
    box(-9, -31, 0.8, 0.8, 3.5, stone), box(-3, -31, 0.8, 0.8, 2.2, stone),
    box(-6, -25, 7, 0.8, 0.6, stone, 3.5), box(-7, -29, 2, 1.2, 0.7, 0x7d7d70),
    ...tunnel(-32, -28, true, 8, 0x5f5e55),
    ...basecamp(40),
  ];
  const hdeco = [];
  const greens = [0x2f6b2a, 0x3d7d33, 0x285c25, 0x46863a];
  for (let i = 0; i < 28; i++) {
    const x = (r() - 0.5) * 84, z = -3 - r() * 39;
    if (!free(x, z)) continue;
    half.push(box(x, z, 0.7, 0.7, 7, 0x5a3d22));
    hdeco.push({ t: 's', x, y: 6 + r() * 1.5, z, r: 2.2 + r() * 1.3, c: greens[i % 4] });
    hdeco.push({ t: 's', x: x + 1, y: 7.5, z: z - 0.6, r: 1.6, c: greens[(i + 1) % 4] });
  }
  for (let i = 0; i < 34; i++) {
    const x = (r() - 0.5) * 84, z = -2 - r() * 40;
    if (free(x, z)) hdeco.push({ t: 's', x, y: 0.4, z, r: 0.8 + r() * 0.7, c: greens[i % 4] });
  }
  for (let i = 0; i < 9; i++) {
    const x = (r() - 0.5) * 80, z = -6 - r() * 34;
    if (free(x, z)) half.push(box(x, z, 1.5 + r() * 2, 1.5 + r() * 2, 0.8 + r() * 1.3, 0x7b7b74));
  }
  half.push(box(-14, -16, 6, 0.8, 0.8, 0x5a3d22), box(20, -12, 0.8, 5, 0.8, 0x5a3d22));
  // versteckte Landminen (gehören keinem Team) – nach dem Auslösen 30 s später wieder scharf
  const mines = [];
  for (let i = 0; i < 20 && mines.length < 8; i++) {
    const x = (r() - 0.5) * 80, z = -6 - r() * 26;
    if (free(x, z) && Math.hypot(x - 14, z + 34) > 6) mines.push([x, z]);
  }
  return {
    name: 'Dschungel', size: 90,
    theme: { sky: 0x9fb89a, fog: [10, 65], fogColor: 0x7d9878, ground: 0x4a6a32, sun: 1.0, hemi: 0.9 },
    view: [0, 10, 44, 0, -0.25],
    boxes: [
      ...border(90, 6, 0x3d4a2c), ...mirror(half),
      ...house(0, 0, 12, 10, ['n', 's', 'e', 'w'], { h: 3.5, c: 0x8f8f80, roofOn: false, win: false }),
      box(0, 0, 3, 3, 1.2, 0x7d7d70),
    ],
    deco: mirror(hdeco),
    spawns: spawnsAt(40),
    loot: mirrorLoot(lootPts),
    mines: mines.flatMap(([x, z]) => [[x, z], [-x, -z]]),
    vehicles: [{ type: 'jeep', team: 'red', x: 14, z: -34, yaw: Math.PI }, { type: 'jeep', team: 'blue', x: -14, z: 34, yaw: 0 }],
  };
}

function harbor() {
  const C = [0xb03a2e, 0x2e6db0, 0x2e9e5b, 0xd1a33a, 0x7a4bb0];
  const cont = (x, z, c, y = 0, rot = false) => (rot ? box(x, z, 2.45, 6.1, 2.6, c, y) : box(x, z, 6.1, 2.45, 2.6, c, y));
  const crane = (x, z, c) => [
    box(x - 3, z - 2.5, 0.8, 0.8, 12, c), box(x + 3, z - 2.5, 0.8, 0.8, 12, c),
    box(x - 3, z + 2.5, 0.8, 0.8, 12, c), box(x + 3, z + 2.5, 0.8, 0.8, 12, c),
    box(x, z, 18, 1.2, 1.2, c, 12), box(x + 2, z, 2.5, 2.2, 2, 0x333333, 13.2),
  ];
  const half = [
    cont(-20, -12, C[0]), cont(-20, -12, C[1], 2.6), cont(-20, -15, C[2]),
    cont(-8, -20, C[3], 0, true), cont(6, -10, C[4]), cont(6, -10, C[0], 2.6),
    cont(18, -22, C[1]), cont(18, -19.5, C[2]), cont(-34, -16, C[3], 0, true), cont(30, -8, C[4], 0, true),
    ...crane(8, -27, 0xe0a020),
    ...house(-26, -32, 14, 9, ['n', 'e'], { h: 4, c: 0x9aa3a8, roof: 0x55606a }),
    box(-6, -6, 1.2, 1.2, 1.2, 0x8a6a40), box(-4.6, -6, 1.2, 1.2, 1.2, 0x8a6a40), box(-5.3, -6, 1.2, 1.2, 1.2, 0x8a6a40, 1.2),
    box(30, -34, 2, 2, 1, 0x8a6a40), box(-12, -36, 4, 0.8, 1.1, 0x6d6d68), box(12, -36, 4, 0.8, 1.1, 0x6d6d68),
    ...basecamp(40), ...tunnel(0, -31, true),
  ];
  return {
    name: 'Hafen', size: 90,
    theme: { sky: 0xa9c4dc, fog: [45, 170], fogColor: 0xb5c6d4, ground: 0x85857f, sun: 1.6, hemi: 1.2 },
    view: [0, 16, 52, 0, -0.35],
    boxes: [...border(90, 0.8, 0x6d6d68), ...border(90, 8, 0, true), ...mirror(half), box(0, 0, 2, 6, 1.2, 0x8a6a40)],
    deco: [{ t: 'b', x: 0, y: -0.6, z: 0, w: 400, h: 0.2, d: 400, c: 0x2a5d7a }],
    spawns: spawnsAt(40),
    loot: mirrorLoot([[-26, -32, 'armor'], [6, -13, 'health'], [-12, -4, 'ammo'], [24, -30, 'flash'], [-38, -36, 'health']]),
  };
}

function city() {
  const r = rng(42);
  const C = [0xb7a99a, 0x9fa8b3, 0xc4b59b, 0x8d7f74, 0xa39488];
  const car = (x, z, alongX, c) => (alongX
    ? [box(x, z, 4.2, 1.9, 1.1, c), box(x - 0.3, z, 2.2, 1.7, 0.7, 0x222831, 1.1)]
    : [box(x, z, 1.9, 4.2, 1.1, c), box(x, z - 0.3, 1.7, 2.2, 0.7, 0x222831, 1.1)]);
  const half = [], hdeco = [];
  for (const [x, z, w, d] of [[-32, -22, 18, 12], [0, -22, 18, 12], [32, -22, 18, 12]]) {
    half.push(box(x, z, w, d, 9 + Math.floor(r() * 12), C[Math.floor(r() * C.length)]));
    hdeco.push({ t: 'b', x, y: 0.06, z, w: w + 3, d: d + 3, h: 0.12, c: 0x9a9a96 });
  }
  half.push(...house(-32, 0, 14, 10, ['n', 's', 'e'], { h: 3.4, c: 0xc9b79c, roof: 0x5b5148 }));
  half.push(...car(-16, -12, false, 0xb02a2a), ...car(16, -34, false, 0x2a5ab0), ...car(-44, -10, false, 0xdddddd),
    ...car(4, -13, true, 0x2a2a2a), ...car(-28, -38, true, 0xd1a33a));
  for (const [x, z] of [[-14, -30], [14, -30], [-24, -14], [24, -14]]) half.push(box(x, z, 0.25, 0.25, 5, 0x333333));
  half.push(box(-6, -38, 4, 0.8, 1.1, 0x777777), box(6, -38, 4, 0.8, 1.1, 0x777777));
  half.push(...basecamp(46), ...tunnel(-16, -40, true));
  return {
    name: 'Stadt', size: 100,
    theme: { sky: 0xc8d5e2, fog: [55, 190], ground: 0x4b4d52, sun: 1.6, hemi: 1.2 },
    view: [0, 18, 56, 0, -0.35],
    boxes: [...border(100, 8, 0x8d7f74), ...mirror(half), box(0, 0, 5, 5, 0.6, 0x9aa0a6), box(0, 0, 1, 1, 2, 0x9aa0a6)],
    deco: mirror(hdeco),
    spawns: spawnsAt(46),
    loot: mirrorLoot([[-32, 0, 'armor'], [2, 2, 'health', 0.6], [-16, -6, 'ammo'], [16, -14, 'flash'], [-44, -40, 'health']]),
  };
}

function basement() {
  const r = rng(99);
  const wc = 0x5d5a54;
  const cells = [-24, -12, 0, 12, 24];
  const pickGaps = () => { const g = cells.filter(() => r() > 0.35); return g.length >= 2 ? g : [cells[1], cells[3]]; };
  const half = [];
  for (const line of [-18, -6]) {
    half.push(...wallLine(true, line, -30, 30, { h: 3.2, c: wc, gaps: pickGaps(), gapW: 2, lintel: 3.2 }));
    half.push(...wallLine(false, line, -30, 30, { h: 3.2, c: wc, gaps: pickGaps(), gapW: 2, lintel: 3.2 }));
  }
  const hdeco = [];
  const lootPts = [[-24, -24, 'health'], [0, -18, 'ammo'], [-12, -12, 'armor'], [24, -12, 'flash'], [-24, 0, 'ammo']];
  const nearLoot = (x, z) => lootPts.some(([lx, lz]) => Math.hypot(lx - x, lz - z) < 3.5 || Math.hypot(-lx - x, -lz - z) < 3.5);
  for (const cx of cells) {
    for (const cz of [-24, -12]) {
      const k = r();
      const x = cx + (r() - 0.5) * 4, z = cz + (r() - 0.5) * 4;
      if (cz === -24 && Math.abs(cx) <= 12) continue; // Spawnzone frei
      if (nearLoot(x, z)) continue;
      if (k < 0.35) half.push(box(x, z, 1.2, 1.2, 1.2, 0x7a5c3a), box(x + 1.3, z, 1.2, 1.2, 1.2, 0x7a5c3a));
      else if (k < 0.7) half.push(box(x, z, 4, 0.8, 2.2, 0x4a4f55));
      else half.push(box(x, z, 0.8, 0.8, 3.2, 0x6b6862));
    }
  }
  const lamps = [[-12, -24], [0, -12], [-24, -12], [24, -24], [12, 0]];
  for (const [x, z] of lamps) hdeco.push({ t: 'b', x, y: 3.12, z, w: 1.2, h: 0.08, d: 0.3, c: 0xfff1c0, glow: true });
  const allLamps = [...lamps, ...lamps.filter(([x, z]) => x || z).map(([x, z]) => [-x, -z])];
  return {
    name: 'Kellerräume', size: 60,
    theme: { sky: 0x000000, fog: [4, 34], fogColor: 0x050505, ground: 0x3b3a37, sun: 0, hemi: 0.06, dark: true, lamps: allLamps.slice(0, 8) },
    view: [-12, 1.7, -27, Math.PI, 0],
    boxes: [...border(60, 3.6, 0x4a4844), box(0, 0, 61, 61, 0.4, 0x2c2b29, 3.2), ...mirror(half)],
    deco: mirror(hdeco).filter((d, i, a) => a.findIndex((e) => e.x === d.x && e.z === d.z) === i),
    spawns: spawnsAt(26, [-12, -9, 0, 9, 12]),
    loot: mirrorLoot(lootPts),
  };
}

// Berglandschaft: Höhenfeld mit drei flachen Wegen, punktsymmetrisch (fair)
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
// 280 x 280 m: Gelände um Faktor K gestreckt, Gipfel höher, breitere Wege
const MK = 1.75;
const PATHS = [(z) => 10 * Math.sin(z / 26), (z) => 74 + 14 * Math.sin(z / 35), (z) => -74 + 14 * Math.sin(z / 35)];
function mountainHeight(x, z) {
  const u = x / MK, w = z / MK;
  const f = (x, z) => 9 + 7 * Math.sin(x * 0.07 + 0.5) * Math.cos(z * 0.06) + 5 * Math.sin(x * 0.13 + 1) * Math.sin(z * 0.11 + 2) + 2 * Math.sin(x * 0.31) * Math.cos(z * 0.27 + 1);
  const m = Math.max(0, (f(u, w) + f(-u, -w)) / 2) * 1.4;
  const path = 1.5 + 1.5 * Math.sin(w / 18) * Math.sin(u / 25);
  const d = Math.min(...PATHS.map((p) => Math.abs(x - p(z))));
  const k = smooth(5, 17, d) * (1 - smooth(92, 104, Math.abs(z))); // Wege und Spawnzonen flach
  const edge = Math.max(Math.abs(x), Math.abs(z));
  return path + (m - path) * k + Math.max(0, edge - 128) * 2;
}
function mountains() {
  const H = mountainHeight, r = rng(11);
  const onT = (b) => ({ ...b, y: (b.y || 0) + H(b.x, b.z) - 0.15 });
  const half = [];
  // Felsen am Wegrand
  for (let i = 0; i < 54; i++) {
    const z = -10 - r() * 80, p = PATHS[Math.floor(r() * 3)], side = r() < 0.5 ? -1 : 1;
    const x = p(z) + side * (6.5 + r() * 5), s = 1 + r() * 2.2;
    half.push(onT(box(x, z, s, s * (0.8 + r() * 0.5), s * (0.6 + r() * 0.8), r() < 0.5 ? 0x7d7a74 : 0x8f8a80)));
  }
  // Deckung auf den Wegen und Hütten am Spawn
  for (const z of [-22, -48, -70]) for (const p of PATHS) half.push(onT(box(p(z) + (z % 4 ? 2 : -2), z, 3, 0.8, 1.2, 0x8b7d5c)));
  half.push(...house(-70, -118, 7, 5, ['s'], { c: 0x9b7f5a, roof: 0x5a4632 }).map(onT), ...house(70, -118, 7, 5, ['s'], { c: 0x9b7f5a, roof: 0x5a4632 }).map(onT));
  half.push(...tunnel(PATHS[0](-82), -82, false, 10, 0x6f6c66).map(onT));
  const lootPts = [[PATHS[0](-35), -35, 'health'], [PATHS[1](-66), -66, 'ammo'], [PATHS[2](-26), -26, 'armor'], [PATHS[0](-95), -95, 'flash'], [PATHS[1](-14), -14, 'health'], [PATHS[2](-55), -55, 'ammo']];
  const veh = [{ type: 'jeep', team: 'red', x: -30, z: -112, yaw: Math.PI }, { type: 'tank', team: 'red', x: 30, z: -112, yaw: Math.PI }];
  return {
    name: 'Berge', size: 280, height: H,
    theme: { sky: 0xa9c8e8, fog: [140, 460], ground: 0x6f8a52, grid: 0, sun: 1.6, hemi: 1.2, bands: [4.5, 14, 24] },
    view: [0, 50, 130, 0, -0.32],
    boxes: [...border(280, 80, 0x777777, true), ...mirror(half)],
    deco: [],
    spawns: spawnsAt(104),
    loot: mirrorLoot(lootPts).map(([x, z, t]) => [x, z, t, H(x, z)]),
    vehicles: [...veh, ...veh.map((v) => ({ ...v, team: 'blue', x: -v.x, z: -v.z, yaw: 0 }))],
  };
}

// Flugfeld: offenes Gelände, Hangars und Bunker mit Dach als Schutz vor dem Bombenteppich
function airfield() {
  const bunker = (x, z, w, d, doors) => house(x, z, w, d, doors, { h: 2.4, c: 0x8c8a82, roof: 0x6e6c66, win: false });
  const sand = 0xb8a27a, crate = 0x7a5c3a, plane = 0x6d7368;
  const half = [
    ...house(-24, -28, 14, 10, ['n', 's'], { h: 5, c: 0x8a8f94, roof: 0x5e646a, win: false }), // Hangar
    ...bunker(18, -20, 6, 5, ['s', 'w']), ...bunker(-6, -12, 5, 4, ['e', 'w']), ...bunker(36, -6, 5, 5, ['w', 'n']),
    ...house(30, -36, 5, 5, ['w'], { h: 3, c: 0xa8a49a, roof: 0x55595e }), // Tower
    box(0, -22, 6, 0.8, 1.1, sand), box(-38, -14, 0.8, 6, 1.1, sand), box(10, -6, 5, 0.8, 1.1, sand), box(-18, -6, 0.8, 5, 1.1, sand),
    box(-12, -40, 1.4, 1.4, 1.4, crate), box(-10.4, -40, 1.4, 1.4, 1.4, crate), box(-11.2, -40, 1.4, 1.4, 1.4, crate, 1.4),
    box(26, -10, 1.4, 1.4, 1.4, crate), box(-30, -4, 1.4, 1.4, 1.4, crate),
    box(4, -34, 2.2, 10, 2, plane), box(4, -33, 12, 2, 0.3, plane, 1.2), box(4, -29.2, 4, 1, 0.3, plane, 1.8), // Flugzeugwrack
  ];
  return {
    name: 'Flugfeld', size: 110, bomber: true,
    theme: { sky: 0xc9d6e0, fog: [70, 210], ground: 0xa39f8a, grid: 0, sun: 1.6, hemi: 1.2 },
    view: [0, 20, 62, 0, -0.35],
    boxes: [...border(110, 5, 0x8a8478), ...mirror([...half, ...basecamp(46)])],
    deco: [],
    spawns: spawnsAt(46),
    loot: mirrorLoot([[-24, -28, 'armor'], [18, -20, 'health'], [-6, -12, 'ammo'], [30, -36, 'flash'], [0, -4, 'health']]),
  };
}

// Großstadt: Straßen liegen 4 m hoch, darunter eine begehbare Kanalisation (Schächte mit Leitern).
// Leitern: x/z, unten y0, oben top, n = Richtung zum Absteigen oben (aufs Dach / auf die Straße)
function bigCity() {
  const asphalt = 0x4a4a4e, concrete = 0x5d5d60, F = 4;
  const up = (list) => list.map((b) => ({ ...b, y: (b.y || 0) + F }));
  const half = [
    // Untergrund (fest) mit Aussparungen für die Kanäle
    box(-51.25, -36.25, 37.5, 67.5, F, asphalt), box(-30, -62.5, 5, 15, F, asphalt), box(0, -36.25, 55, 67.5, F, asphalt),
    box(30, -62.5, 5, 15, F, asphalt), box(51.25, -36.25, 37.5, 67.5, F, asphalt), box(-65, 0, 10, 5, F, asphalt),
    // Kanaldecken mit offenen Schächten
    box(-53, 0, 14, 5, 0.4, concrete, 3.6), box(-22, 0, 44, 5, 0.4, concrete, 3.6),
    box(-30, -48, 5, 14, 0.4, concrete, 3.6), box(-30, -20.75, 5, 36.5, 0.4, concrete, 3.6),
    box(30, -38, 5, 34, 0.4, concrete, 3.6), box(30, -10.75, 5, 16.5, 0.4, concrete, 3.6),
    // Gebäude auf Straßenhöhe
    ...up(house(-48, -30, 12, 10, ['n'], { h: 9, c: 0x9a8f80, roof: 0x4a4a50 })),
    ...up(house(12, -40, 14, 12, ['n', 'w'], { h: 12, c: 0x7f8a94, roof: 0x45474d })),
    ...up(house(44, -48, 10, 8, ['n'], { h: 6, c: 0xa68b6b, roof: 0x55443a })),
    ...up(house(-14, -16, 10, 8, ['n', 's'], { h: 4, c: 0xc9b28a, roof: 0x7a4a3a })),
    ...up(house(46, -16, 10, 8, ['w', 'n'], { h: 4, c: 0xb7a58c, roof: 0x6a4a3a })),
    ...up(house(-56, -54, 8, 8, ['e'], { h: 5, c: 0x8e8a84, roof: 0x4f4f52 })),
    // Autos, Kisten, Bushaltestelle
    ...up([box(-6, -30, 2, 4, 1.4, 0x8a2b2b), box(26, -8, 4, 2, 1.4, 0x2b4f8a), box(-38, -14, 2, 4, 1.4, 0x9a9a9a),
      box(-22, -44, 4, 2, 1.4, 0x3a6a3a), box(20, -24, 1.4, 1.4, 1.4, 0x7a5c3a), box(-48, -8, 6, 1.2, 2.4, 0x6f7f8f)]),
  ];
  const lad = [
    { x: -45.6, z: 0, y0: 0, top: F, nx: -1, nz: 0 }, { x: -30, z: -40.6, y0: 0, top: F, nx: 0, nz: -1 }, { x: 30, z: -20.6, y0: 0, top: F, nx: 0, nz: -1 },
    { x: -41.3, z: -32, y0: F, top: F + 9.3, nx: -1, nz: 0 }, { x: 16, z: -46.7, y0: F, top: F + 12.3, nx: 0, nz: 1 }, { x: 38.3, z: -50, y0: F, top: F + 6.3, nx: 1, nz: 0 },
  ];
  const sp = spawnsAt(64);
  for (const t of ['red', 'blue']) sp[t] = sp[t].map((s) => ({ ...s, y: F }));
  return {
    name: 'Großstadt', size: 140, floor: F,
    theme: { sky: 0xb8c4d0, fog: [80, 240], ground: 0x2e3a2c, grid: 0, sun: 1.5, hemi: 1.1 },
    view: [0, 34, 86, 0, -0.35],
    boxes: [...border(140, 24, 0x6a6a6e), ...mirror(half)],
    deco: [],
    ladders: lad.flatMap((l) => [l, { ...l, x: -l.x, z: -l.z, nx: -l.nx, nz: -l.nz }]),
    spawns: sp,
    loot: mirrorLoot([[-48, -30, 'armor', F], [12, -40, 'ammo', F], [-14, -16, 'health', F], [-30, -30, 'health', 0], [0, 0, 'flash', 0], [30, -40, 'ammo', 0]]),
  };
}

export const MAPS = [baseplate(), jungle(), harbor(), city(), basement(), mountains(), airfield(), bigCity()];
let BOXES = MAPS[0].boxes;
export let MAP = MAPS[0];
export function setMap(i) { MAP = MAPS[i]; BOXES = MAP.boxes; }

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

export function wallDist(o, d, range = 120) {
  let m = range;
  for (const b of BOXES) {
    const t = rayBox(o, d, b);
    if (t < m) m = t;
  }
  if (MAP.height) {
    for (let t = 0.5; t < m; t += 1) {
      if (o[1] + d[1] * t < MAP.height(o[0] + d[0] * t, o[2] + d[2] * t)) { m = Math.max(0, t - 0.5); break; }
    }
  } else if (d[1] < 0) m = Math.min(m, -o[1] / d[1]);
  return m;
}
export const terrain = (x, z) => (MAP.height ? MAP.height(x, z) : 0);

// Strahl gegen gedrehtes Fahrzeug (in Fahrzeug-Koordinaten umrechnen)
export function rayVehicle(o, d, v) {
  const T = VEHICLES[v.type], c = Math.cos(v.yaw), s = Math.sin(v.yaw);
  const rx = o[0] - v.x, rz = o[2] - v.z;
  const lo = [rx * c - rz * s, o[1] - v.y, rx * s + rz * c];
  const ld = [d[0] * c - d[2] * s, d[1], d[0] * s + d[2] * c];
  return rayBox(lo, ld, { x: 0, z: 0, w: T.w, d: T.l, h: T.h, y: 0 });
}

export function clearLine(a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 0.01) return true;
  return wallDist(a, d.map((v) => v / len), len) >= len - 0.2;
}

export function rayPlayer(o, d, p) {
  const k = p.crouch ? 0.68 : 1;
  const th = raySphere(o, d, [p.x, p.y + HITBOX.head[0] * k, p.z], HITBOX.head[1]);
  const tb = Math.min(
    raySphere(o, d, [p.x, p.y + HITBOX.body[0] * k, p.z], HITBOX.body[1]),
    raySphere(o, d, [p.x, p.y + HITBOX.legs[0] * k, p.z], HITBOX.legs[1]),
  );
  return { t: Math.min(th, tb), head: th <= tb };
}

export const aimDir = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
export const eyeHeight = (p) => (p.crouch ? PLAYER.crouchEye : PLAYER.eye);

// ---------- Kollision ----------
export function blocked(x, z, y, r = PLAYER.radius, h = PLAYER.height) {
  for (const b of BOXES) {
    const y0 = b.y || 0;
    if (y < y0 + b.h - 0.05 && y + h > y0 + 0.01
      && Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r) return true;
  }
  return false;
}

export function groundAt(x, z, y) {
  let g = terrain(x, z);
  const r = PLAYER.radius * 0.5;
  for (const b of BOXES) {
    const top = (b.y || 0) + b.h;
    if (y >= top - 0.05 && top > g && Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r) g = top;
  }
  return g;
}

// Bewegung mit automatischem Hochsteigen von Stufen (bis 0.5 m)
export function tryMove(p, axis, delta, h = PLAYER.height, r = PLAYER.radius) {
  const nx = axis === 'x' ? p.x + delta : p.x, nz = axis === 'z' ? p.z + delta : p.z;
  // Berghang zu steil (über ~50°)? Dann geht es nicht weiter
  if (MAP.height && MAP.height(nx, nz) > p.y + Math.abs(delta) * 1.2 + 0.03 && MAP.height(nx, nz) > MAP.height(p.x, p.z)) return false;
  if (!blocked(nx, nz, p.y, r, h)) { p.x = nx; p.z = nz; return true; }
  if (!blocked(nx, nz, p.y + 0.5, r, h)) {
    const g = groundAt(nx, nz, p.y + 0.5);
    if (g <= p.y + 0.5) { p.x = nx; p.z = nz; p.y = g; return true; }
  }
  return false;
}

// ---------- Blendgranate ----------
function inBox(p, b, pad) {
  const y0 = b.y || 0;
  return Math.abs(p[0] - b.x) < b.w / 2 + pad && Math.abs(p[2] - b.z) < b.d / 2 + pad && p[1] > y0 - pad && p[1] < y0 + b.h + pad;
}

export function simulateNade(o, v) {
  const p = [...o], vel = [...v], pts = [];
  const dt = 1 / 60, steps = Math.round(FLASH.fuse / 1000 / dt), pad = 0.08;
  for (let i = 0; i < steps; i++) {
    const prev = [...p];
    vel[1] -= 20 * dt;
    for (let k = 0; k < 3; k++) p[k] += vel[k] * dt;
    const g = terrain(p[0], p[2]);
    if (p[1] < g + 0.1) { p[1] = g + 0.1; vel[1] *= -0.35; vel[0] *= 0.7; vel[2] *= 0.7; }
    for (const b of BOXES) {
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

export function flashStrength(p, v) {
  const e = [v.x, v.y + eyeHeight(v), v.z];
  const d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len > FLASH.radius || !clearLine(e, p)) return 0;
  const f = aimDir(v.yaw, v.pitch);
  const dot = len > 0.01 ? (f[0] * d[0] + f[1] * d[1] + f[2] * d[2]) / len : 1;
  return (1 - len / FLASH.radius) * (dot > 0.5 ? 1 : dot > 0 ? 0.6 : 0.25);
}
