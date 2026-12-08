// Spielserver: liefert die Webseite aus und steuert das Spiel per WebSocket.
// Der Server ist Schiedsrichter: er prüft Schüsse, verwaltet Leben, Kills, Punkte und steuert die Bots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  MAP, PLAYER, WEAPONS, FLASH, WIN_SCORE, RESPAWN_MS, BOTS_PER_TEAM,
  wallDist, rayPlayer, blocked, clearLine, aimDir, simulateNade, flashStrength,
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
let nextId = 1;
let roundOver = false;

const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function broadcast(m, except) {
  const s = JSON.stringify(m);
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(s);
}
const pub = (p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot, x: p.x, y: p.y, z: p.z, yaw: p.yaw, w: p.w, alive: p.alive, kills: p.kills, deaths: p.deaths });
const humans = () => [...players.values()].filter((p) => !p.bot).length;
function lobby() {
  const c = { red: 0, blue: 0 };
  for (const p of players.values()) if (!p.bot) c[p.team]++;
  broadcast({ t: 'lobby', ...c, bots: BOTS_PER_TEAM });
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

function newPlayer(name, team, bot = false) {
  return { id: nextId++, name, team, bot, kills: 0, deaths: 0, lastShot: 0, w: 0, flashes: FLASH.count, blindUntil: 0, pitch: 0 };
}

function spawn(p, announce = true) {
  const list = MAP.spawns[p.team];
  const s = list[Math.floor(Math.random() * list.length)];
  Object.assign(p, {
    x: s.x + (Math.random() - 0.5) * 2, y: 0, z: s.z,
    yaw: p.team === 'red' ? Math.PI : 0, pitch: 0, hp: PLAYER.hp, alive: true,
    flashes: FLASH.count, blindUntil: 0, wp: null, target: null,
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

  if (score[killer.team] >= WIN_SCORE && !roundOver) {
    roundOver = true;
    broadcast({ t: 'win', team: killer.team });
    setTimeout(() => {
      score.red = score.blue = 0;
      roundOver = false;
      for (const p of players.values()) { p.kills = p.deaths = 0; spawn(p); }
      broadcast({ t: 'reset', score });
    }, 6000);
  }
}

// Schuss auswerten (für Spieler und Bots)
function fire(s, dirs, wi) {
  const W = WEAPONS[wi];
  const o = [s.x, s.y + PLAYER.eye, s.z];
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
    target.hp -= Math.round(e.amount);
    broadcast({ t: 'hit', id: target.id, by: s.id, hp: Math.max(0, target.hp), head: e.head });
    if (target.hp <= 0) kill(s, target, e.head, wi);
  }
}

function throwFlash(s, d) {
  const o = [s.x + d[0] * 0.6, s.y + PLAYER.eye + d[1] * 0.6, s.z + d[2] * 0.6];
  const v = [d[0] * FLASH.speed, d[1] * FLASH.speed + 3, d[2] * FLASH.speed];
  const pts = simulateNade(o, v);
  const p = pts[pts.length - 1];
  broadcast({ t: 'nade', id: s.id, o, v });
  setTimeout(() => {
    broadcast({ t: 'bang', p });
    const now = Date.now();
    for (const b of players.values()) {
      if (!b.bot || !b.alive) continue;
      const k = flashStrength(p, b);
      if (k > 0) b.blindUntil = now + 500 + 3000 * k;
    }
  }, FLASH.fuse);
}

// ---------- Bots ----------
const WAYPOINTS = [];
for (let x = -36; x <= 36; x += 4) for (let z = -36; z <= 36; z += 4) if (!blocked(x, z, 0, 0.8)) WAYPOINTS.push({ x, z });

function botMove(b, mx, mz, dist) {
  const ox = b.x, oz = b.z;
  if (!blocked(b.x + mx * dist, b.z, b.y)) b.x += mx * dist;
  if (!blocked(b.x, b.z + mz * dist, b.y)) b.z += mz * dist;
  return Math.hypot(b.x - ox, b.z - oz);
}

function pickWaypoint(b, now) {
  const eye = [b.x, b.y + 1, b.z];
  const forward = b.team === 'red' ? 1 : -1;
  const push = Math.random() < 0.6; // meistens Richtung Gegner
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
  let target = null, td = 45;
  if (!blind) {
    for (const p of players.values()) {
      if (!p.alive || p.team === b.team) continue;
      const d = Math.hypot(p.x - b.x, p.z - b.z);
      if (d < td && clearLine(eye, [p.x, p.y + 1.3, p.z])) { target = p; td = d; }
    }
  }

  if (target) {
    if (b.target !== target.id) { b.target = target.id; b.reactAt = now + 350 + Math.random() * 450; }
    const dx = target.x - b.x, dz = target.z - b.z;
    b.yaw = Math.atan2(-dx, -dz);
    b.pitch = Math.atan2(target.y + 1.2 - (b.y + PLAYER.eye), Math.hypot(dx, dz));
    if (!(now < b.strafeUntil)) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeUntil = now + 500 + Math.random() * 1000; }
    const fwd = td > 20 ? 1 : td < 8 ? -0.6 : 0;
    const mx = Math.cos(b.yaw) * b.strafe - Math.sin(b.yaw) * fwd;
    const mz = -Math.sin(b.yaw) * b.strafe - Math.cos(b.yaw) * fwd;
    const l = Math.hypot(mx, mz) || 1;
    if (botMove(b, mx / l, mz / l, PLAYER.speed * 0.55 * dt) < 0.001) b.strafe *= -1;
    if (now >= b.reactAt && now >= (b.pauseUntil || 0) && now - b.lastShot >= WEAPONS[0].interval * 1.6 && !roundOver) {
      b.lastShot = now;
      const err = 0.03 + td * 0.0012;
      fire(b, [aimDir(b.yaw + (Math.random() - 0.5) * err * 2, b.pitch + (Math.random() - 0.5) * err * 2)], 0);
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

const BOT_NAMES = { red: ['Bot Rex', 'Bot Kira'], blue: ['Bot Max', 'Bot Nova'] };
for (const team of ['red', 'blue']) {
  for (let i = 0; i < BOTS_PER_TEAM; i++) {
    const b = newPlayer(BOT_NAMES[team][i] || `Bot ${i + 1}`, team, true);
    spawn(b, false);
    players.set(b.id, b);
  }
}

// ---------- Verbindungen ----------
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  lobby();
  let me = null;

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }

    if (m.t === 'join' && !me) {
      const team = m.team === 'blue' ? 'blue' : 'red';
      const name = String(m.name || '').trim().slice(0, 16) || 'Spieler';
      me = newPlayer(name, team);
      me.ws = ws;
      spawn(me, false);
      players.set(me.id, me);
      send(ws, { t: 'welcome', id: me.id, players: [...players.values()].map(pub), score });
      broadcast({ t: 'join', player: pub(me) }, ws);
      lobby();
      return;
    }
    if (!me) return;

    if (m.t === 'state' && me.alive) {
      const h = MAP.size / 2;
      const x = num(m.x, -h, h), y = num(m.y, 0, 10), z = num(m.z, -h, h);
      const yaw = num(m.yaw, -1e6, 1e6), pitch = num(m.pitch, -1.6, 1.6);
      if (x === null || y === null || z === null || yaw === null || pitch === null) return;
      Object.assign(me, { x, y, z, yaw, pitch });
      if (Number.isInteger(m.w) && WEAPONS[m.w]) me.w = m.w;
      return;
    }

    if (m.t === 'shoot') {
      const W = Number.isInteger(m.w) ? WEAPONS[m.w] : null;
      const now = Date.now();
      if (!W || !me.alive || roundOver || now - me.lastShot < W.interval - 40) return;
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
    }
  });

  ws.on('close', () => {
    if (!me) return;
    players.delete(me.id);
    broadcast({ t: 'leave', id: me.id });
    lobby();
  });
});

// Spieltakt: Bots denken und Positionen gehen 20x pro Sekunde an alle.
// Ohne echte Spieler ruht alles (spart Rechenzeit).
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!humans()) return;
  if (!roundOver) for (const p of players.values()) if (p.bot) botThink(p, dt, now);
  broadcast({ t: 'snap', p: [...players.values()].map((p) => [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), p.w]) });
}, 50);

// Tote Verbindungen aufräumen
setInterval(() => {
  for (const c of wss.clients) {
    if (!c.isAlive) { c.terminate(); continue; }
    c.isAlive = false;
    c.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`Arena läuft auf Port ${PORT}`));
