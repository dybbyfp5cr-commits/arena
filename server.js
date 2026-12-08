// Spielserver: liefert die Webseite aus und steuert das Spiel per WebSocket.
// Der Server ist Schiedsrichter: Schüsse, Leben, Weste, Loot, Punkte, Map-Wechsel und Bots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  MAPS, setMap, PLAYER, WEAPONS, FLASH, WIN_SCORE, RESPAWN_MS, BOTS_PER_TEAM, LOOT_RESPAWN,
  ROUND_MS, CARRIERS, SHOP, DIFFICULTY, BOT_WEAPON,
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
let mapIndex = 0;
const votes = new Map(); // WebSocket -> Map-Index (auch aus dem Hauptmenü)
let loot = [];
let WAYPOINTS = [];

const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function broadcast(m, except) {
  const s = JSON.stringify(m);
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(s);
}
const pub = (p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot, x: p.x, y: p.y, z: p.z, yaw: p.yaw, w: p.w, alive: p.alive, kills: p.kills, deaths: p.deaths });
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
  broadcast({ t: 'lobby', ...c, map: mapIndex, running, left: running ? roundEnd - Date.now() : 0, votes: counts, diff: difficulty });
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
  const s = M.size / 2 - 4;
  WAYPOINTS = [];
  for (let x = -s; x <= s; x += 4) for (let z = -s; z <= s; z += 4) if (!blocked(x, z, 0, 0.8)) WAYPOINTS.push({ x, z });
  loot = M.loot.map(([x, z, type, y], id) => ({ id, type, x, z, y, on: true, at: 0 }));
}
loadMap(0);

// ---------- Spieler ----------
function newPlayer(name, team, bot = false, kit = { primary: -1, carrier: 0, medkits: 0, flashUp: 0 }) {
  return { id: nextId++, name, team, bot, kit, kills: 0, deaths: 0, lastShot: 0, w: bot ? BOT_WEAPON : kit.primary > 0 ? kit.primary : 0, flashes: FLASH.count, armor: 0, medkits: 0, blindUntil: 0, pitch: 0, crouch: false, light: false };
}
// Loadout aus dem Menü prüfen (Münzen verwaltet der Browser)
function readKit(m) {
  const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  return {
    primary: int(m.primary, 1, WEAPONS.length - 1, -1),
    carrier: int(m.carrier, 0, CARRIERS.length - 1, 0),
    medkits: int(m.medkits, 0, SHOP.medkit.max, 0),
    flashUp: int(m.flashUp, 0, SHOP.flashUp.max, 0),
  };
}
const allowed = (p, w) => (p.bot ? w === BOT_WEAPON : w === 0 || w === p.kit.primary);

function spawn(p, announce = true) {
  const list = MAPS[mapIndex].spawns[p.team];
  const s = list[Math.floor(Math.random() * list.length)];
  Object.assign(p, {
    x: s.x + (Math.random() - 0.5) * 1.5, y: 0, z: s.z,
    yaw: p.team === 'red' ? Math.PI : 0, pitch: 0, hp: PLAYER.hp, armor: CARRIERS[p.kit.carrier].armor, alive: true,
    flashes: FLASH.count + p.kit.flashUp, medkits: p.kit.medkits, blindUntil: 0, wp: null, target: null, crouch: false,
  });
  if (announce) broadcast({ t: 'respawn', id: p.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
}

function kill(killer, victim, head, w) {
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
  roundEnd = Date.now() + ROUND_MS;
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

function damage(target, amount) {
  const absorbed = Math.min(target.armor, amount * 0.5);
  target.armor -= absorbed;
  target.hp -= Math.round(amount - absorbed);
}

function fire(s, dirs, wi) {
  const W = WEAPONS[wi];
  const o = [s.x, s.y + eyeHeight(s), s.z];
  const ends = [];
  const dmg = new Map();
  for (const d of dirs) {
    let best = wallDist(o, d, W.range), target = null, head = false;
    for (const p of players.values()) {
      if (p === s || !p.alive || p.team === s.team) continue;
      const hit = rayPlayer(o, d, p);
      if (hit.t < best) { best = hit.t; target = p; head = hit.head; }
    }
    ends.push(o.map((v, i) => r2(v + d[i] * best)));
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
    damage(target, e.amount);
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
      if (l.type === 'armor' && p.armor >= 100) continue;
      if (p.bot && (l.type === 'ammo' || l.type === 'flash')) continue;
      if (l.type === 'flash' && p.flashes >= FLASH.max + p.kit.flashUp) continue;
      if (l.type === 'health') p.hp = Math.min(PLAYER.hp, p.hp + 50);
      if (l.type === 'armor') p.armor = Math.min(100, p.armor + 50);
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
    return clearLine(eye, [w.x, 1, w.z]);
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
      if (d < td && clearLine(eye, [p.x, p.y + (p.crouch ? 0.9 : 1.3), p.z])) { target = p; td = d; }
    }
  }

  if (target) {
    if (b.target !== target.id) { b.target = target.id; b.reactAt = now + D.react[0] + Math.random() * (D.react[1] - D.react[0]); }
    const dx = target.x - b.x, dz = target.z - b.z;
    b.yaw = Math.atan2(-dx, -dz);
    b.pitch = Math.atan2(target.y + (target.crouch ? 0.8 : 1.2) - (b.y + PLAYER.eye), Math.hypot(dx, dz));
    if (!(now < b.strafeUntil)) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeUntil = now + 500 + Math.random() * 1000; }
    const fwd = td > 20 ? 1 : td < 8 ? -0.6 : 0;
    const mx = Math.cos(b.yaw) * b.strafe - Math.sin(b.yaw) * fwd;
    const mz = -Math.sin(b.yaw) * b.strafe - Math.cos(b.yaw) * fwd;
    const l = Math.hypot(mx, mz) || 1;
    if (botMove(b, mx / l, mz / l, PLAYER.speed * 0.55 * dt) < 0.001) b.strafe *= -1;
    if (now >= b.reactAt && now >= (b.pauseUntil || 0) && now - b.lastShot >= WEAPONS[BOT_WEAPON].interval * D.rate && !roundOver) {
      b.lastShot = now;
      const err = (0.03 + td * 0.0012 + (target.crouch ? 0.01 : 0)) * D.err;
      fire(b, [aimDir(b.yaw + (Math.random() - 0.5) * err * 2, b.pitch + (Math.random() - 0.5) * err * 2)], BOT_WEAPON);
      b.burst = (b.burst || 0) + 1;
      if (b.burst >= 4 + Math.floor(Math.random() * 4)) { b.burst = 0; b.pauseUntil = now + 500 + Math.random() * 600; }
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

    if (m.t === 'join' && !me) {
      if (roundOver) return send(ws, { t: 'menu' });
      const team = m.team === 'blue' ? 'blue' : 'red';
      const name = String(m.name || '').trim().slice(0, 16) || 'Spieler';
      if (!humans()) startRound(voteWinner(mapIndex));
      me = ws.me = newPlayer(name, team, false, readKit(m));
      me.ws = ws;
      spawn(me, false);
      players.set(me.id, me);
      send(ws, { t: 'welcome', id: me.id, players: [...players.values()].map(pub), score, map: mapIndex, loot: lootState(), bots: teamBots, left: roundEnd - Date.now(), flashes: me.flashes, medkits: me.medkits, armor: me.armor });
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

    if (m.t === 'state' && me.alive) {
      const h = MAPS[mapIndex].size / 2;
      const x = num(m.x, -h, h), y = num(m.y, 0, 20), z = num(m.z, -h, h);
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
    players.delete(me.id);
    broadcast({ t: 'leave', id: me.id });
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
  broadcast({ t: 'snap', p: [...players.values()].map((p) => [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), p.w, (p.crouch ? 1 : 0) | (p.light ? 2 : 0)]) });
}, 50);

setInterval(() => {
  for (const c of wss.clients) {
    if (!c.isAlive) { c.terminate(); continue; }
    c.isAlive = false;
    c.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`Arena läuft auf Port ${PORT}`));
