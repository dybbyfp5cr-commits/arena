// Spielserver: liefert die Webseite aus und steuert das Spiel per WebSocket.
// Der Server ist Schiedsrichter: Schüsse, Leben, Weste, Loot, Punkte, Map-Wechsel und Bots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  MAPS, setMap, PLAYER, WEAPONS, FLASH, WIN_SCORE, RESPAWN_MS, BOTS_PER_TEAM, LOOT_RESPAWN,
  ROUND_MIN, CARRIERS, SHOP, DIFFICULTY, SHIELD, VEHICLES, ROCKET, MG, terrain, rayVehicle,
  wallDist, rayPlayer, blocked, groundAt, tryMove, clearLine, aimDir, eyeHeight, simulateNade, flashStrength,
} from './public/shared.js';

const PORT = process.env.PORT || 3000;
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent((req.url || '/').split('?')[0]); } catch { p = '/'; }
  if (p === '/') p = '/index.html';
  const file = path.join(PUB, p);
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Nicht gefunden'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const players = new Map();
const score = { red: 0, blue: 0 };
const teamBots = { red: true, blue: true };
let nextId = 1;
let roundOver = false;
let roundEnd = 0; // Zeitpunkt, an dem die Runde endet
let difficulty = 1;
let roundLen = 1; // Index in ROUND_MIN
let vehicles = [];
let botKit = { primary: -1, carrier: 0, medkits: 0, flashUp: 0, shield: false };
let mapIndex = 0;
const votes = new Map(); // WebSocket -> Map-Index (auch aus dem Hauptmenü)
let loot = [];
let WAYPOINTS = [];

const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function broadcast(m, except) {
  const s = JSON.stringify(m);
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(s);
}
const pub = (p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot, x: p.x, y: p.y, z: p.z, yaw: p.yaw, w: p.w, alive: p.alive, kills: p.kills, deaths: p.deaths, sh: !!p.kit.shield, veh: p.veh });
const vpub = (v) => ({ id: v.id, type: v.type, team: v.team, x: v.x, y: v.y, z: v.z, yaw: v.yaw, hp: v.hp, alive: v.alive, driver: v.driver });
const humans = () => [...players.values()].filter((p) => !p.bot).length;
const lootState = () => loot.map((l) => ({ id: l.id, type: l.type, x: l.x, y: l.y, z: l.z, on: l.on }));
function lobby() {
  const c = { red: 0, blue: 0, botsRed: 0, botsBlue: 0 };
  for (const p of players.values()) {
    if (p.bot) c[p.team === 'red' ? 'botsRed' : 'botsBlue']++;
    else c[p.team]++;
  }
  const counts = MAPS.map(() => 0);
  for (const v of votes.values()) counts[v]++;
  const running = humans() > 0 && !roundOver;
  broadcast({ t: 'lobby', ...c, map: mapIndex, running, left: running ? roundEnd - Date.now() : 0, votes: counts, diff: difficulty, len: roundLen });
}
function voteWinner(fallback) {
  const counts = MAPS.map(() => 0);
  for (const v of votes.values()) counts[v]++;
  let best = fallback;
  counts.forEach((n, i) => { if (n > counts[best]) best = i; });
  return best;
}
const r2 = (v) => Math.round(v * 100) / 100;
const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
function unit(v) {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const d = v.map(Number);
  const len = Math.hypot(...d);
  return Number.isFinite(len) && len > 0.5 ? d.map((x) => x / len) : null;
}

// ---------- Map ----------
function loadMap(i) {
  mapIndex = i;
  setMap(i);
  const M = MAPS[i];
  const s = M.size / 2 - 4, st = M.size > 200 ? 6 : 4;
  WAYPOINTS = [];
  for (let x = -s; x <= s; x += st) {
    for (let z = -s; z <= s; z += st) {
      const g = terrain(x, z);
      const steep = Math.max(Math.abs(terrain(x + 1, z) - g), Math.abs(terrain(x, z + 1) - g)) > 0.8;
      if (!steep && !blocked(x, z, g, 0.8)) WAYPOINTS.push({ x, z });
    }
  }
  loot = M.loot.map(([x, z, type, y], id) => ({ id, type, x, z, y: y || 0, on: true, at: 0 }));
  vehicles = (M.vehicles || []).map((v, id) => ({ ...v, id, pad: v, y: terrain(v.x, v.z), hp: VEHICLES[v.type].hp, alive: true, driver: null, tyaw: v.yaw, tpitch: 0, lastRocket: 0 }));
}
loadMap(0);

// ---------- Spieler ----------
function newPlayer(name, team, bot = false, kit = botKit) {
  return { id: nextId++, name, team, bot, kit, kills: 0, deaths: 0, lastShot: 0, w: kit.primary > 0 ? kit.primary : 0, flashes: FLASH.count, armor: 0, medkits: 0, blindUntil: 0, pitch: 0, crouch: false, light: false, veh: null, mgAmmo: WEAPONS[MG].mag, mgReady: 0 };
}
// Loadout aus dem Menü prüfen (Münzen verwaltet der Browser)
function readKit(m) {
  const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  const shield = m.shield === true;
  return {
    primary: shield ? -1 : int(m.primary, 1, 4, -1), // mit Schild nur Pistole
    carrier: int(m.carrier, 0, CARRIERS.length - 1, 0),
    medkits: int(m.medkits, 0, SHOP.medkit.max, 0),
    flashUp: int(m.flashUp, 0, SHOP.flashUp.max, 0),
    shield,
  };
}
function allowed(p, w) {
  if (p.veh !== null) return w === MG && vehicles[p.veh]?.type === 'tank';
  return w === 0 || w === p.kit.primary;
}
// Bots bekommen nur Ausrüstung, die mindestens ein Spieler freigeschaltet hat (die beste davon)
function updateBotKit() {
  const hs = [...players.values()].filter((p) => !p.bot);
  botKit = {
    primary: Math.max(-1, ...hs.map((p) => p.kit.primary)),
    carrier: Math.max(0, ...hs.map((p) => p.kit.carrier)),
    medkits: 0, flashUp: 0, shield: false,
  };
  for (const b of players.values()) if (b.bot) { b.kit = botKit; b.w = botKit.primary > 0 ? botKit.primary : 0; }
}

function spawn(p, announce = true) {
  const list = MAPS[mapIndex].spawns[p.team];
  const s = list[Math.floor(Math.random() * list.length)];
  Object.assign(p, {
    x: s.x + (Math.random() - 0.5) * 1.5, y: terrain(s.x, s.z), z: s.z, veh: null, aimErr: 0,
    yaw: p.team === 'red' ? Math.PI : 0, pitch: 0, hp: PLAYER.hp, armor: CARRIERS[p.kit.carrier].armor, alive: true,
    flashes: FLASH.count + p.kit.flashUp, medkits: p.kit.medkits, blindUntil: 0, wp: null, target: null, crouch: false,
  });
  if (announce) broadcast({ t: 'respawn', id: p.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
}

function kill(killer, victim, head, w) {
  leaveVehicle(victim, false);
  victim.alive = false;
  victim.deaths++;
  killer.kills++;
  score[killer.team]++;
  broadcast({ t: 'kill', killer: killer.id, victim: victim.id, head, w, score });
  setTimeout(() => {
    if (players.has(victim.id) && !victim.alive && !roundOver) spawn(victim);
  }, RESPAWN_MS);

  if (score[killer.team] >= WIN_SCORE) endRound();
}

// ---------- Runden ----------
// Erste Person betritt ein leeres Spiel: Map aus der Abstimmung laden, 5-Minuten-Uhr starten
function startRound(i) {
  score.red = score.blue = 0;
  loadMap(i);
  roundOver = false;
  roundEnd = Date.now() + ROUND_MIN[roundLen] * 60000;
  votes.clear();
  for (const p of players.values()) { p.kills = p.deaths = 0; spawn(p, false); }
}

// Zeit abgelaufen oder Punktelimit erreicht: Ergebnis zeigen, danach alle zurück ins Hauptmenü
function endRound() {
  if (roundOver) return;
  roundOver = true;
  const winner = score.red > score.blue ? 'red' : score.blue > score.red ? 'blue' : null;
  broadcast({ t: 'roundEnd', winner, score, players: [...players.values()].map(pub) });
  setTimeout(() => {
    for (const p of [...players.values()]) {
      players.delete(p.id);
      if (p.ws) { p.ws.me = null; send(p.ws, { t: 'menu' }); }
    }
    teamBots.red = teamBots.blue = true;
    score.red = score.blue = 0;
    roundOver = false;
    syncBots();
  }, 7000);
}

// Schaden mit Platten und Schild (Schild hält nur Treffer von vorne ab)
function damage(target, amount, from) {
  if (target.kit.shield && from) {
    const fx = -Math.sin(target.yaw), fz = -Math.cos(target.yaw);
    const dx = from.x - target.x, dz = from.z - target.z, l = Math.hypot(dx, dz) || 1;
    if ((fx * dx + fz * dz) / l > 0.2) amount *= SHIELD.front;
  }
  const absorbed = Math.min(target.armor, amount * CARRIERS[target.kit.carrier].absorb);
  target.armor -= absorbed;
  target.hp -= Math.round(amount - absorbed);
}

// ---------- Fahrzeuge ----------
const eyeOf = (s) => (s.veh !== null && vehicles[s.veh] ? [s.x, s.y + VEHICLES[vehicles[s.veh].type].eye, s.z] : [s.x, s.y + eyeHeight(s), s.z]);
function leaveVehicle(p, place = true) {
  const v = p.veh !== null ? vehicles[p.veh] : null;
  p.veh = null;
  if (!v) return;
  v.driver = null;
  if (place) {
    const side = VEHICLES[v.type].w / 2 + 1.2;
    p.x = v.x + Math.cos(v.yaw) * side;
    p.z = v.z - Math.sin(v.yaw) * side;
    p.y = groundAt(p.x, p.z, v.y + 1);
  }
  broadcast({ t: 'exit', v: v.id, id: p.id, x: p.x, y: p.y, z: p.z });
}
function damageVehicle(v, amount, by) {
  if (!v.alive) return;
  v.hp -= amount;
  broadcast({ t: 'vhit', v: v.id, hp: Math.max(0, Math.round(v.hp)), by: by.id });
  if (v.hp > 0) return;
  v.alive = false;
  const driver = v.driver !== null ? players.get(v.driver) : null;
  broadcast({ t: 'vdead', v: v.id, by: by.id });
  if (driver && driver.alive) kill(by, driver, false, by.veh !== null ? MG : by.w);
  v.driver = null;
  const map = mapIndex;
  setTimeout(() => {
    if (map !== mapIndex) return;
    Object.assign(v, { x: v.pad.x, z: v.pad.z, y: terrain(v.pad.x, v.pad.z), yaw: v.pad.yaw, tyaw: v.pad.yaw, tpitch: 0, hp: VEHICLES[v.type].hp, alive: true, driver: null });
    broadcast({ t: 'vspawn', vehicle: vpub(v) });
  }, VEHICLES[v.type].respawn);
}
function fireRocket(s, d) {
  const v = vehicles[s.veh];
  const o = eyeOf(s);
  let t = wallDist(o, d, ROCKET.range);
  for (const p of players.values()) {
    if (p === s || !p.alive || p.veh !== null) continue;
    t = Math.min(t, rayPlayer(o, d, p).t);
  }
  for (const u of vehicles) if (u !== v && u.alive) t = Math.min(t, rayVehicle(o, d, u));
  const hit = o.map((c, i) => c + d[i] * t);
  broadcast({ t: 'rocket', id: s.id, o: o.map(r2), p: hit.map(r2) });
  const map = mapIndex;
  setTimeout(() => {
    if (map !== mapIndex || roundOver) return;
    broadcast({ t: 'boom', p: hit.map(r2) });
    for (const p of [...players.values()]) {
      if (!p.alive || p.team === s.team || p.veh !== null) continue;
      const dist = Math.hypot(p.x - hit[0], p.y + 1 - hit[1], p.z - hit[2]);
      if (dist > ROCKET.radius) continue;
      p.hp = 0; // Volltreffer: sofort tot (auch mit Weste oder Schild)
      broadcast({ t: 'hit', id: p.id, by: s.id, hp: 0, armor: Math.round(p.armor), head: false });
      kill(s, p, false, MG);
    }
    for (const u of vehicles) {
      if (!u.alive || u.team === s.team) continue;
      const dist = Math.hypot(u.x - hit[0], u.y + 1 - hit[1], u.z - hit[2]);
      if (dist < ROCKET.radius + 2) damageVehicle(u, ROCKET.vdamage * Math.min(1, 1.3 - dist / (ROCKET.radius + 2)), s);
    }
  }, (t / ROCKET.speed) * 1000);
}

function fire(s, dirs, wi) {
  const W = WEAPONS[wi];
  const o = eyeOf(s);
  const ends = [];
  const dmg = new Map();
  for (const d of dirs) {
    let best = wallDist(o, d, W.range), target = null, head = false;
    for (const p of players.values()) {
      if (p === s || !p.alive || p.team === s.team || p.veh !== null) continue;
      const hit = rayPlayer(o, d, p);
      if (hit.t < best) { best = hit.t; target = p; head = hit.head; }
    }
    for (const v of vehicles) {
      if (!v.alive || v.team === s.team) continue;
      const t = rayVehicle(o, d, v);
      if (t < best) { best = t; target = v; head = false; }
    }
    ends.push(o.map((v, i) => r2(v + d[i] * best)));
    if (target && target.type) { damageVehicle(target, W.body * VEHICLES[target.type].mul, s); continue; }
    if (target) {
      const falloff = W.pellets > 1 ? Math.max(0.35, 1 - best / W.range) : 1;
      const e = dmg.get(target) || { amount: 0, head: false };
      e.amount += (head ? W.head : W.body) * falloff;
      e.head = e.head || head;
      dmg.set(target, e);
    }
  }
  broadcast({ t: 'shot', id: s.id, w: wi, o: o.map(r2), e: ends }, s.ws);
  for (const [target, e] of dmg) {
    if (!target.alive) continue;
    damage(target, e.amount, s);
    broadcast({ t: 'hit', id: target.id, by: s.id, hp: Math.max(0, target.hp), armor: Math.round(target.armor), head: e.head });
    if (target.hp <= 0) kill(s, target, e.head, wi);
  }
}

function throwFlash(s, d) {
  const o = [s.x + d[0] * 0.6, s.y + eyeHeight(s) + d[1] * 0.6, s.z + d[2] * 0.6];
  const v = [d[0] * FLASH.speed, d[1] * FLASH.speed + 3, d[2] * FLASH.speed];
  const pts = simulateNade(o, v);
  const p = pts[pts.length - 1];
  const map = mapIndex;
  broadcast({ t: 'nade', id: s.id, o, v });
  setTimeout(() => {
    if (map !== mapIndex) return;
    broadcast({ t: 'bang', p });
    const now = Date.now();
    for (const b of players.values()) {
      if (!b.bot || !b.alive) continue;
      const k = flashStrength(p, b);
      if (k > 0) b.blindUntil = now + 500 + 3000 * k;
    }
  }, FLASH.fuse);
}

// ---------- Loot ----------
function checkLoot(now) {
  for (const l of loot) {
    if (!l.on) {
      if (now >= l.at) { l.on = true; broadcast({ t: 'loot', id: l.id, on: true }); }
      continue;
    }
    for (const p of players.values()) {
      if (!p.alive || Math.hypot(p.x - l.x, p.z - l.z) > 1.3 || Math.abs(p.y - l.y) > 1.5) continue;
      if (l.type === 'health' && p.hp >= PLAYER.hp) continue;
      const maxArmor = Math.max(100, CARRIERS[p.kit.carrier].armor);
      if (l.type === 'armor' && p.armor >= maxArmor) continue;
      if (p.veh !== null) continue;
      if (p.bot && (l.type === 'ammo' || l.type === 'flash')) continue;
      if (l.type === 'flash' && p.flashes >= FLASH.max + p.kit.flashUp) continue;
      if (l.type === 'health') p.hp = Math.min(PLAYER.hp, p.hp + 50);
      if (l.type === 'armor') p.armor = Math.min(maxArmor, p.armor + 50);
      if (l.type === 'flash') p.flashes++;
      l.on = false;
      l.at = now + LOOT_RESPAWN;
      broadcast({ t: 'loot', id: l.id, on: false, by: p.id, type: l.type, hp: p.hp, armor: Math.round(p.armor), flashes: p.flashes });
      break;
    }
  }
}

// ---------- Bots ----------
const BOT_NAMES = { red: ['Bot Rex', 'Bot Kira', 'Bot Jax'], blue: ['Bot Max', 'Bot Nova', 'Bot Zed'] };
function syncBots() {
  for (const team of ['red', 'blue']) {
    const bots = [...players.values()].filter((p) => p.bot && p.team === team);
    const want = teamBots[team] ? BOTS_PER_TEAM : 0;
    for (let i = bots.length; i < want; i++) {
      const b = newPlayer(BOT_NAMES[team][i] || `Bot ${i + 1}`, team, true);
      spawn(b, false);
      players.set(b.id, b);
      broadcast({ t: 'join', player: pub(b) });
    }
    for (const b of bots.slice(want)) {
      players.delete(b.id);
      broadcast({ t: 'leave', id: b.id });
    }
  }
  lobby();
}

function botMove(b, mx, mz, dist) {
  const ox = b.x, oz = b.z;
  tryMove(b, 'x', mx * dist);
  tryMove(b, 'z', mz * dist);
  b.y = groundAt(b.x, b.z, b.y + 0.05);
  return Math.hypot(b.x - ox, b.z - oz);
}

function pickWaypoint(b, now) {
  const eye = [b.x, b.y + 1, b.z];
  const forward = b.team === 'red' ? 1 : -1;
  const push = Math.random() < 0.6;
  const options = WAYPOINTS.filter((w) => {
    const d = Math.hypot(w.x - b.x, w.z - b.z);
    if (d < 4 || d > 28) return false;
    if (push && (w.z - b.z) * forward < -2) return false;
    return clearLine(eye, [w.x, terrain(w.x, w.z) + 1, w.z]);
  });
  const pool = options.length ? options : WAYPOINTS;
  b.wp = pool[Math.floor(Math.random() * pool.length)];
  b.wpUntil = now + 8000;
}

function botThink(b, dt, now) {
  if (!b.alive) return;
  const blind = now < b.blindUntil;
  const eye = [b.x, b.y + PLAYER.eye, b.z];
  const D = DIFFICULTY[difficulty];
  const sight = MAPS[mapIndex].theme.dark ? D.sight * 0.5 : D.sight;
  let target = null, td = sight;
  if (!blind) {
    for (const p of players.values()) {
      if (!p.alive || p.team === b.team) continue;
      const d = Math.hypot(p.x - b.x, p.z - b.z);
      if (d < td && clearLine(eye, [p.x, p.y + (p.veh !== null ? 1.2 : p.crouch ? 0.9 : 1.3), p.z])) { target = p; td = d; }
    }
  }

  if (target) {
    // Realistisches Zielen: beim Erfassen ungenau, Fadenkreuz wandert langsam aufs Ziel und beruhigt sich;
    // Bewegung des Ziels und eigenes Laufen machen es wieder unruhiger
    if (b.target !== target.id) {
      b.target = target.id;
      b.reactAt = now + D.react[0] + Math.random() * (D.react[1] - D.react[0]);
      b.aimErr = (0.08 + td * 0.004) * D.err;
      b.seed = Math.random() * 100;
    }
    const W = WEAPONS[b.w];
    const dx = target.x - b.x, dz = target.z - b.z, dist = Math.hypot(dx, dz);
    const aimH = target.veh !== null ? 1 : target.crouch ? 0.8 : 1.15;
    b.aimErr = b.aimErr * Math.exp(-D.settle * dt) + (target.spd || 0) * 0.006 * D.err * dt * 10;
    b.aimErr = Math.max(b.aimErr, 0.004 * D.err);
    const wob = (now / 1000 + b.seed);
    const wantYaw = Math.atan2(-dx, -dz) + Math.sin(wob * 2.3) * b.aimErr;
    const wantPitch = Math.atan2(target.y + aimH - (b.y + PLAYER.eye), dist) + Math.cos(wob * 1.9) * b.aimErr * 0.6;
    const step = D.turn * dt;
    const dy = angleDiff(wantYaw, b.yaw);
    b.yaw += Math.max(-step, Math.min(step, dy));
    b.pitch += Math.max(-step, Math.min(step, wantPitch - b.pitch));
    const onTarget = Math.abs(angleDiff(Math.atan2(-dx, -dz), b.yaw)) < 0.06 + 0.6 / Math.max(dist, 1);
    const faceYaw = Math.atan2(-dx, -dz);
    if (!(now < b.strafeUntil)) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeUntil = now + 500 + Math.random() * 1000; }
    const fwd = td > 20 ? 1 : td < 8 ? -0.6 : 0;
    const mx = Math.cos(faceYaw) * b.strafe - Math.sin(faceYaw) * fwd;
    const mz = -Math.sin(faceYaw) * b.strafe - Math.cos(faceYaw) * fwd;
    const l = Math.hypot(mx, mz) || 1;
    const moved = botMove(b, mx / l, mz / l, PLAYER.speed * 0.55 * dt);
    if (moved < 0.001) b.strafe *= -1;
    if (onTarget && now >= b.reactAt && now >= (b.pauseUntil || 0) && now - b.lastShot >= W.interval * D.rate && dist < W.range && !roundOver) {
      b.lastShot = now;
      const spread = (W.scope ? W.spread * 0.3 : W.spread) * (moved > 0.001 ? 1.5 : 1);
      const dirs = [];
      for (let i = 0; i < W.pellets; i++) {
        dirs.push(aimDir(b.yaw + (Math.random() - 0.5) * spread * 2, b.pitch + (Math.random() - 0.5) * spread * 2));
      }
      fire(b, dirs, b.w);
      b.aimErr += W.kick * 0.8; // Rückstoß
      b.burst = (b.burst || 0) + 1;
      if (b.burst >= (W.auto ? 4 + Math.floor(Math.random() * 4) : 3)) { b.burst = 0; b.pauseUntil = now + 400 + Math.random() * 600; }
    }
  } else {
    b.target = null;
    if (!b.wp || Math.hypot(b.wp.x - b.x, b.wp.z - b.z) < 1.2 || now > b.wpUntil) pickWaypoint(b, now);
    const dx = b.wp.x - b.x, dz = b.wp.z - b.z, l = Math.hypot(dx, dz) || 1;
    b.yaw += angleDiff(Math.atan2(-dx, -dz), b.yaw) * Math.min(1, dt * 6);
    b.pitch = 0;
    const speed = PLAYER.speed * (blind ? 0.3 : 0.75);
    if (botMove(b, dx / l, dz / l, speed * dt) < 0.001) pickWaypoint(b, now);
  }
}

// ---------- Verbindungen ----------
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.me = null;
  lobby();

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    let me = ws.me;

    // Aus dem Hauptmenü: Map-Stimme und Bot-Schwierigkeit (gilt für beide Teams)
    if (m.t === 'vote' && Number.isInteger(m.map) && MAPS[m.map]) { votes.set(ws, m.map); lobby(); return; }
    if (m.t === 'diff' && Number.isInteger(m.d) && DIFFICULTY[m.d]) { difficulty = m.d; lobby(); return; }
    if (m.t === 'len' && Number.isInteger(m.l) && ROUND_MIN[m.l]) { roundLen = m.l; lobby(); return; }

    if (m.t === 'join' && !me) {
      if (roundOver) return send(ws, { t: 'menu' });
      const team = m.team === 'blue' ? 'blue' : 'red';
      const name = String(m.name || '').trim().slice(0, 16) || 'Spieler';
      const fresh = !humans();
      if (fresh) startRound(voteWinner(mapIndex));
      me = ws.me = newPlayer(name, team, false, readKit(m));
      me.ws = ws;
      spawn(me, false);
      players.set(me.id, me);
      updateBotKit();
      if (fresh) for (const b of players.values()) if (b.bot) spawn(b, false);
      send(ws, { t: 'welcome', id: me.id, players: [...players.values()].map(pub), score, map: mapIndex, loot: lootState(), bots: teamBots, left: roundEnd - Date.now(), vehicles: vehicles.map(vpub) });
      broadcast({ t: 'join', player: pub(me) }, ws);
      if (m.bots === false && teamBots[team]) { teamBots[team] = false; syncBots(); broadcast({ t: 'bots', team, on: false, by: me.id }); }
      else lobby();
      return;
    }
    if (!me) return;

    if (m.t === 'heal') {
      if (!me.alive || me.medkits <= 0 || me.hp >= PLAYER.hp) return;
      me.medkits--;
      me.hp = Math.min(PLAYER.hp, me.hp + 50);
      broadcast({ t: 'heal', id: me.id, hp: me.hp, medkits: me.medkits });
      return;
    }

    // ---- Fahrzeuge: einsteigen (E), aussteigen, fahren, Rakete ----
    if (m.t === 'enter' && me.alive && me.veh === null && !roundOver) {
      const v = vehicles[m.v];
      if (!v || !v.alive || v.driver !== null || v.team !== me.team || Math.hypot(v.x - me.x, v.z - me.z) > 5) return;
      v.driver = me.id;
      me.veh = v.id;
      me.crouch = false;
      Object.assign(me, { x: v.x, y: v.y, z: v.z });
      if (v.type === 'tank') { me.w = MG; me.mgAmmo = WEAPONS[MG].mag; }
      broadcast({ t: 'enter', v: v.id, id: me.id });
      return;
    }
    if (m.t === 'exit' && me.veh !== null) {
      leaveVehicle(me);
      me.w = me.kit.primary > 0 ? me.kit.primary : 0;
      return;
    }
    if (m.t === 'vstate' && me.alive && me.veh !== null) {
      const v = vehicles[me.veh], h = MAPS[mapIndex].size / 2 - 1;
      const x = num(m.x, -h, h), y = num(m.y, -5, 80), z = num(m.z, -h, h);
      const yaw = num(m.yaw, -1e6, 1e6), ty = num(m.ty, -1e6, 1e6), tp = num(m.tp, -0.6, 0.8);
      if ([x, y, z, yaw, ty, tp].some((n) => n === null)) return;
      Object.assign(v, { x, y, z, yaw, tyaw: ty, tpitch: tp });
      Object.assign(me, { x, y, z, yaw: ty, pitch: tp });
      return;
    }
    if (m.t === 'rocket' && me.alive && me.veh !== null && !roundOver) {
      const v = vehicles[me.veh], d = unit(m.d), now = Date.now();
      if (v.type !== 'tank' || !d || now - v.lastRocket < ROCKET.cooldown - 100) return;
      v.lastRocket = now;
      fireRocket(me, d);
      return;
    }

    if (m.t === 'state' && me.alive && me.veh === null) {
      const h = MAPS[mapIndex].size / 2;
      const x = num(m.x, -h, h), y = num(m.y, -5, 80), z = num(m.z, -h, h);
      const yaw = num(m.yaw, -1e6, 1e6), pitch = num(m.pitch, -1.6, 1.6);
      if (x === null || y === null || z === null || yaw === null || pitch === null) return;
      Object.assign(me, { x, y, z, yaw, pitch, crouch: !!m.c, light: !!m.f });
      if (Number.isInteger(m.w) && WEAPONS[m.w] && allowed(me, m.w)) me.w = m.w;
      return;
    }

    if (m.t === 'shoot') {
      const W = Number.isInteger(m.w) ? WEAPONS[m.w] : null;
      const now = Date.now();
      if (!W || !allowed(me, m.w) || !me.alive || roundOver || now - me.lastShot < W.interval - 40) return;
      if (!Array.isArray(m.d) || m.d.length < 1 || m.d.length > W.pellets) return;
      const dirs = m.d.map(unit);
      if (dirs.some((d) => !d)) return;
      if (m.w === MG) { // 100 Schuss, dann 5 s Nachladen
        if (now < me.mgReady) return;
        if (--me.mgAmmo <= 0) { me.mgAmmo = W.mag; me.mgReady = now + W.reload; }
      }
      me.lastShot = now;
      me.w = m.w;
      fire(me, dirs, m.w);
      return;
    }

    if (m.t === 'flash') {
      const d = unit(m.d);
      if (!d || !me.alive || me.flashes <= 0 || roundOver) return;
      me.flashes--;
      throwFlash(me, d);
      return;
    }

    if (m.t === 'bots' && typeof m.on === 'boolean' && teamBots[me.team] !== m.on) {
      teamBots[me.team] = m.on;
      syncBots();
      broadcast({ t: 'bots', team: me.team, on: m.on, by: me.id });
    }
  });

  ws.on('close', () => {
    votes.delete(ws);
    const me = ws.me;
    if (!me) return lobby();
    leaveVehicle(me, false);
    players.delete(me.id);
    broadcast({ t: 'leave', id: me.id });
    updateBotKit();
    // Wenn ein Team keine echten Spieler mehr hat, kommen seine Bots zurück
    if (![...players.values()].some((p) => !p.bot && p.team === me.team) && !teamBots[me.team]) {
      teamBots[me.team] = true;
      syncBots();
    } else lobby();
  });
});

syncBots();

// Spieltakt 20x pro Sekunde. Ohne echte Spieler ruht alles.
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!humans()) return;
  if (!roundOver && now >= roundEnd) endRound();
  if (!roundOver) {
    const dark = !!MAPS[mapIndex].theme.dark;
    for (const p of players.values()) if (p.bot) { botThink(p, dt, now); p.light = dark; }
    checkLoot(now);
  }
  for (const p of players.values()) { // Tempo für das Zielen der Bots
    p.spd = Math.hypot(p.x - (p.lx ?? p.x), p.z - (p.lz ?? p.z)) / Math.max(dt, 0.01);
    p.lx = p.x; p.lz = p.z;
  }
  broadcast({
    t: 'snap',
    p: [...players.values()].map((p) => [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), p.w, (p.crouch ? 1 : 0) | (p.light ? 2 : 0)]),
    v: vehicles.map((v) => [v.id, r2(v.x), r2(v.y), r2(v.z), r2(v.yaw), r2(v.tyaw), r2(v.tpitch)]),
  });
}, 50);

setInterval(() => {
  for (const c of wss.clients) {
    if (!c.isAlive) { c.terminate(); continue; }
    c.isAlive = false;
    c.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`Arena läuft auf Port ${PORT}`));
