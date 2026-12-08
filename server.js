// Spielserver: liefert die Webseite aus und steuert das Spiel per WebSocket.
// Der Server ist Schiedsrichter: er prüft Schüsse, verwaltet Leben, Kills und Punkte.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MAP, PLAYER, WEAPON, WIN_SCORE, RESPAWN_MS, wallDist, rayPlayer } from './public/shared.js';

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
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const players = new Map();
const score = { red: 0, blue: 0 };
let nextId = 1;
let roundOver = false;

const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
function broadcast(m, except) {
  const s = JSON.stringify(m);
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(s);
}
const pub = (p) => ({ id: p.id, name: p.name, team: p.team, x: p.x, y: p.y, z: p.z, yaw: p.yaw, alive: p.alive, kills: p.kills, deaths: p.deaths });
function counts() {
  const c = { red: 0, blue: 0 };
  for (const p of players.values()) c[p.team]++;
  return c;
}
const r2 = (v) => Math.round(v * 100) / 100;
const num = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

function spawn(p, announce = true) {
  const list = MAP.spawns[p.team];
  const s = list[Math.floor(Math.random() * list.length)];
  Object.assign(p, {
    x: s.x + (Math.random() - 0.5) * 2, y: 0, z: s.z,
    yaw: p.team === 'red' ? Math.PI : 0, pitch: 0, hp: PLAYER.hp, alive: true,
  });
  if (announce) broadcast({ t: 'respawn', id: p.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
}

function kill(killer, victim, head) {
  victim.alive = false;
  victim.deaths++;
  killer.kills++;
  score[killer.team]++;
  broadcast({ t: 'kill', killer: killer.id, victim: victim.id, head, score });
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

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { t: 'lobby', ...counts() });
  let me = null;

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }

    if (m.t === 'join' && !me) {
      const team = m.team === 'blue' ? 'blue' : 'red';
      const name = String(m.name || '').trim().slice(0, 16) || 'Spieler';
      me = { id: nextId++, name, team, kills: 0, deaths: 0, lastShot: 0 };
      spawn(me, false);
      players.set(me.id, me);
      send(ws, { t: 'welcome', id: me.id, players: [...players.values()].map(pub), score });
      broadcast({ t: 'join', player: pub(me) }, ws);
      broadcast({ t: 'lobby', ...counts() });
      return;
    }
    if (!me) return;

    if (m.t === 'state' && me.alive) {
      const h = MAP.size / 2;
      const x = num(m.x, -h, h), y = num(m.y, 0, 10), z = num(m.z, -h, h);
      const yaw = num(m.yaw, -1e6, 1e6), pitch = num(m.pitch, -1.6, 1.6);
      if (x === null || y === null || z === null || yaw === null || pitch === null) return;
      Object.assign(me, { x, y, z, yaw, pitch });
      return;
    }

    if (m.t === 'shoot') {
      const now = Date.now();
      if (!me.alive || roundOver || now - me.lastShot < WEAPON.interval - 30) return;
      me.lastShot = now;
      let d = [Number(m.dx), Number(m.dy), Number(m.dz)];
      const len = Math.hypot(...d);
      if (!Number.isFinite(len) || len < 0.5) return;
      d = d.map((v) => v / len);
      const o = [me.x, me.y + PLAYER.eye, me.z];

      let best = wallDist(o, d), target = null, head = false;
      for (const p of players.values()) {
        if (p === me || !p.alive || p.team === me.team) continue;
        const hit = rayPlayer(o, d, p);
        if (hit.t < best) { best = hit.t; target = p; head = hit.head; }
      }
      const e = o.map((v, i) => r2(v + d[i] * best));
      broadcast({ t: 'shot', id: me.id, o: o.map(r2), e }, ws);

      if (target) {
        target.hp -= head ? WEAPON.head : WEAPON.body;
        broadcast({ t: 'hit', id: target.id, by: me.id, hp: Math.max(0, target.hp), head });
        if (target.hp <= 0) kill(me, target, head);
      }
    }
  });

  ws.on('close', () => {
    if (!me) return;
    players.delete(me.id);
    broadcast({ t: 'leave', id: me.id });
    broadcast({ t: 'lobby', ...counts() });
  });
});

// Positionen 20x pro Sekunde an alle schicken
setInterval(() => {
  if (!players.size) return;
  broadcast({ t: 'snap', p: [...players.values()].map((p) => [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch)]) });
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
