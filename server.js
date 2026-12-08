// Spielserver: liefert die Webseite aus und steuert das Spiel per WebSocket.
// Der Server ist Schiedsrichter: Schüsse, Leben, Weste, Loot, Punkte, Map-Wechsel und Bots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  MAPS, setMap, PLAYER, WEAPONS, FLASH, WIN_SCORE, RESPAWN_MS, BOTS_PER_TEAM, LOOT_RESPAWN,
  ROUND_MIN, CARRIERS, SHOP, DIFFICULTY, SHIELD, VEHICLES, ROCKET, MG, terrain, rayVehicle, raySphere, KNIFE, HELMET, EQUIP, BOMBER, EGG,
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
// Ausrüstung in der Welt: Tretminen, Giftgaswolken, Kampfhunde; WORLD = Luftangriff (kein Team)
let mines = [], gasClouds = [], dogs = [], nextObj = 1, nextRaid = 0;
const WORLD = { id: 0, team: null, kills: 0, veh: null, w: 'bomb', alive: true };

const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
function broadcast(m, except) {
  const s = JSON.stringify(m);
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(s);
}
const pub = (p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot, x: p.x, y: p.y, z: p.z, yaw: p.yaw, w: p.w, alive: p.alive, kills: p.kills, deaths: p.deaths, sh: !!p.kit.shield, hm: !!p.kit.helmet, veh: p.veh });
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
      const g = M.floor ?? terrain(x, z);
      const steep = Math.max(Math.abs(terrain(x + 1, z) - terrain(x, z)), Math.abs(terrain(x, z + 1) - terrain(x, z))) > 0.8;
      if (!steep && !blocked(x, z, g, 0.8) && groundAt(x, z, g + 0.1) >= g - 0.5) WAYPOINTS.push({ x, z, y: g });
    }
  }
  mines = (M.mines || []).map(([x, z]) => ({ id: nextObj++, owner: WORLD, team: null, x, z, y: terrain(x, z), armAt: 0, map: i }));
  gasClouds = []; dogs = [];
  nextRaid = Date.now() + BOMBER.every;
  loot = M.loot.map(([x, z, type, y], id) => ({ id, type, x, z, y: y || 0, on: true, at: 0 }));
  vehicles = (M.vehicles || []).map((v, id) => ({ ...v, id, pad: v, y: terrain(v.x, v.z), hp: VEHICLES[v.type].hp, alive: true, driver: null, tyaw: v.yaw, tpitch: 0, lastRocket: 0 }));
}
loadMap(0);

// ---------- Spieler ----------
function newPlayer(name, team, bot = false, kit = botKit) {
  return { id: nextId++, name, team, bot, kit, kills: 0, deaths: 0, lastShot: 0, w: kit.primary > 0 ? kit.primary : 0, flashes: FLASH.count, armor: 0, medkits: 0, blindUntil: 0, cd: {}, pitch: 0, crouch: false, light: false, veh: null, mgAmmo: WEAPONS[MG].mag, mgReady: 0 };
}
// Loadout aus dem Menü prüfen (Münzen verwaltet der Browser)
function readKit(m) {
  const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  const shield = m.shield === true;
  return {
    primary: shield || m.primary === MG ? -1 : int(m.primary, 1, 7, -1), // mit Schild nur Pistole
    carrier: int(m.carrier, 0, CARRIERS.length - 1, 0),
    medkits: int(m.medkits, 0, SHOP.medkit.max, 0),
    flashUp: int(m.flashUp, 0, SHOP.flashUp.max, 0),
    shield,
    helmet: m.helmet === true,
    eggs: int(m.eggs, 0, EGG.max, 0),
    equip: Array.isArray(m.equip) ? [...new Set(m.equip.filter((k) => EQUIP[k]))] : [],
  };
}
function allowed(p, w) {
  if (p.veh !== null) return w === MG && vehicles[p.veh]?.type === 'tank';
  return w === 0 || w === KNIFE || w === p.kit.primary;
}
// Bots bekommen nur Ausrüstung, die mindestens ein Spieler freigeschaltet hat (die beste davon)
function updateBotKit() {
  const hs = [...players.values()].filter((p) => !p.bot);
  botKit = {
    primary: Math.max(-1, ...hs.map((p) => p.kit.primary)),
    carrier: Math.max(0, ...hs.map((p) => p.kit.carrier)),
    medkits: 0, flashUp: 0, shield: false, helmet: hs.some((p) => p.kit.helmet), equip: [],
  };
  for (const b of players.values()) if (b.bot) { b.kit = botKit; b.w = botKit.primary > 0 ? botKit.primary : 0; }
}

function spawn(p, announce = true) {
  const list = MAPS[mapIndex].spawns[p.team];
  const s = list[Math.floor(Math.random() * list.length)];
  Object.assign(p, {
    x: s.x + (Math.random() - 0.5) * 1.5, y: s.y ?? terrain(s.x, s.z), z: s.z, stunUntil: 0, veh: null, aimErr: 0,
    yaw: p.team === 'red' ? Math.PI : 0, pitch: 0, hp: PLAYER.hp, armor: CARRIERS[p.kit.carrier].armor, alive: true,
    flashes: FLASH.count + p.kit.flashUp, medkits: p.kit.medkits, blindUntil: 0, wp: null, target: null, crouch: false,
  });
  if (announce) broadcast({ t: 'respawn', id: p.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
}

function kill(killer, victim, head, w) {
  leaveVehicle(victim, false);
  victim.alive = false;
  victim.deaths++;
  const credit = killer.team && killer !== victim; // Luftangriff oder Selbst-Kill: kein Punkt
  if (credit) { killer.kills++; score[killer.team]++; }
  broadcast({ t: 'kill', killer: killer.id, victim: victim.id, head, w, score });
  setTimeout(() => {
    if (players.has(victim.id) && !victim.alive && !roundOver) spawn(victim);
  }, RESPAWN_MS);

  if (credit && score[killer.team] >= WIN_SCORE) endRound();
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
function fireRocket(s, d, wi = MG) {
  const v = s.veh !== null ? vehicles[s.veh] : null;
  const R = WEAPONS[wi].rocket, speed = R ? R.speed : ROCKET.speed;
  const o = eyeOf(s);
  let t = wallDist(o, d, R ? WEAPONS[wi].range : ROCKET.range);
  for (const p of players.values()) {
    if (p === s || !p.alive || p.veh !== null) continue;
    t = Math.min(t, rayPlayer(o, d, p).t);
  }
  for (const u of vehicles) if (u !== v && u.alive) t = Math.min(t, rayVehicle(o, d, u));
  const hit = o.map((c, i) => c + d[i] * t);
  broadcast({ t: 'rocket', id: s.id, o: o.map(r2), p: hit.map(r2), sp: speed });
  const map = mapIndex;
  setTimeout(() => {
    if (map !== mapIndex || roundOver) return;
    if (R) { blast([hit[0] - d[0] * 0.3, hit[1] - d[1] * 0.3, hit[2] - d[2] * 0.3], R.radius, R.dmg, s, wi, R.vdamage); return; }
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
  }, (t / speed) * 1000);
}

// Explosion mit Flächenschaden (Granate, Mine, Raketenwerfer, Bombe). Deckung zwischen Explosion und Körper schützt.
function blast(p, r, dmg, by, w, vdmg = 0) {
  broadcast({ t: 'boom', p: p.map(r2) });
  const top = [p[0], p[1] + 0.3, p[2]];
  for (const t of [...players.values()]) {
    if (!t.alive || t.veh !== null || (by.team && t.team === by.team && t !== by)) continue;
    const c = [t.x, t.y + 1, t.z], dist = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
    if (dist > r || !clearLine(top, c)) continue;
    damage(t, dmg * (1 - 0.7 * dist / r), { x: p[0], z: p[2] });
    broadcast({ t: 'hit', id: t.id, by: by.id, hp: Math.max(0, Math.ceil(t.hp)), armor: Math.round(t.armor), head: false });
    if (t.hp <= 0) kill(by, t, false, w);
  }
  for (const g of dogs) if (g.team !== by.team && Math.hypot(g.x - p[0], g.z - p[2]) < r) g.hp -= dmg;
  if (vdmg) for (const u of vehicles) {
    if (!u.alive || (by.team && u.team === by.team)) continue;
    const dist = Math.hypot(u.x - p[0], u.y + 1 - p[1], u.z - p[2]);
    if (dist < r + 2) damageVehicle(u, vdmg * Math.min(1, 1.3 - dist / (r + 2)), by);
  }
}

// ---------- Ausrüstung: Handgranate, Giftgas, Tretmine, Kampfhund ----------
function throwNade(s, d, kind) {
  const o = [s.x + d[0] * 0.6, s.y + eyeHeight(s) + d[1] * 0.6, s.z + d[2] * 0.6];
  const v = [d[0] * FLASH.speed, d[1] * FLASH.speed + 3, d[2] * FLASH.speed];
  const pts = simulateNade(o, v), p = pts[pts.length - 1], map = mapIndex;
  broadcast({ t: 'nade', id: s.id, o, v, k: kind });
  setTimeout(() => {
    if (map !== mapIndex || roundOver) return;
    if (kind === 'frag') blast(p, EQUIP.frag.radius, EQUIP.frag.dmg, s, 'frag', 120);
    else {
      gasClouds.push({ p, owner: s, team: s.team, until: Date.now() + EQUIP.gas.time });
      broadcast({ t: 'gas', p: p.map(r2), time: EQUIP.gas.time });
    }
  }, FLASH.fuse);
}
function useEquip(s, k, d) {
  if (k === 'frag' || k === 'gas') return throwNade(s, d, k);
  if (k === 'taser') { // Strahl: erster Gegner wird 1 s betäubt
    const o = eyeOf(s);
    let best = wallDist(o, d, EQUIP.taser.range), hit = null;
    for (const p of players.values()) {
      if (p === s || !p.alive || p.team === s.team || p.veh !== null) continue;
      const h = rayPlayer(o, d, p);
      if (h.t < best) { best = h.t; hit = p; }
    }
    if (hit) hit.stunUntil = Date.now() + EQUIP.taser.stun;
    broadcast({ t: 'stun', id: hit ? hit.id : null, o: o.map(r2), e: o.map((c, i) => r2(c + d[i] * best)), ms: EQUIP.taser.stun });
    return;
  }
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
  if (k === 'mine') {
    const own = mines.filter((m) => m.owner === s);
    if (own.length >= EQUIP.mine.max) { mines = mines.filter((m) => m !== own[0]); broadcast({ t: 'mineGone', id: own[0].id }); }
    const m = { id: nextObj++, owner: s, team: s.team, x: s.x + fx * 0.8, z: s.z + fz * 0.8, armAt: Date.now() + 1500 };
    m.y = groundAt(m.x, m.z, s.y + 0.5);
    mines.push(m);
    broadcast({ t: 'mine', id: m.id, team: m.team, p: [r2(m.x), r2(m.y), r2(m.z)] });
    return;
  }
  if (k === 'dog') {
    const own = dogs.filter((g) => g.owner === s);
    if (own.length >= EQUIP.dog.max) own[0].hp = 0;
    let x = s.x + fx * 1.2, z = s.z + fz * 1.2;
    if (blocked(x, z, s.y + 0.1, 0.35, 0.8)) { x = s.x; z = s.z; }
    dogs.push({ id: nextObj++, dog: true, owner: s, team: s.team, x, z, y: groundAt(x, z, s.y + 0.5), yaw: s.yaw, hp: EQUIP.dog.hp, until: Date.now() + EQUIP.dog.life, lastBite: 0 });
  }
}
// Kampfhund: rennt zum nächsten sichtbaren Gegner und beißt, sonst folgt er dem Besitzer
function dogThink(g, dt, now) {
  const E = EQUIP.dog, eye = [g.x, g.y + 0.6, g.z];
  let target = null, td = 45;
  for (const p of players.values()) {
    if (!p.alive || p.team === g.team || p.veh !== null) continue;
    const d = Math.hypot(p.x - g.x, p.z - g.z);
    if (d < td && clearLine(eye, [p.x, p.y + 1, p.z])) { target = p; td = d; }
  }
  const goal = target || (!g.chicken && g.owner.alive ? g.owner : null);
  if (!goal) return;
  const dx = goal.x - g.x, dz = goal.z - g.z, dist = Math.hypot(dx, dz) || 1;
  if (target && dist < 1.5) {
    if (now - g.lastBite > 800) {
      g.lastBite = now;
      damage(target, g.bite ?? E.bite, g);
      broadcast({ t: 'hit', id: target.id, by: g.owner.id, hp: Math.max(0, Math.ceil(target.hp)), armor: Math.round(target.armor), head: false });
      if (target.hp <= 0) kill(g.owner, target, false, g.chicken ? 'chicken' : 'dog');
    }
    g.yaw = Math.atan2(-dx, -dz);
    return;
  }
  if (!target && dist < 3) return;
  const mx = dx / dist, mz = dz / dist;
  const step = (g.speed ?? E.speed) * (target ? 1 : 0.7) * dt, p = { x: g.x, y: g.y, z: g.z };
  const okx = tryMove(p, 'x', mx * step, 0.8, 0.35), okz = tryMove(p, 'z', mz * step, 0.8, 0.35);
  if (!okx && !okz) { // festgefahren: seitlich ausweichen
    g.side = g.side || (Math.random() < 0.5 ? 1 : -1);
    tryMove(p, 'x', -mz * g.side * step, 0.8, 0.35);
    tryMove(p, 'z', mx * g.side * step, 0.8, 0.35);
  }
  p.y = groundAt(p.x, p.z, p.y + 0.5);
  Object.assign(g, { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(-mx, -mz) });
}
function updateEquip(dt, now) {
  for (const g of dogs) dogThink(g, dt, now);
  dogs = dogs.filter((g) => g.hp > 0 && now < g.until && (g.owner === WORLD || players.has(g.owner.id)));
  for (const m of [...mines]) {
    if (now < m.armAt) continue;
    const near = [...players.values()].some((p) => p.alive && p.team !== m.team && Math.hypot(p.x - m.x, p.z - m.z) < (p.veh !== null ? 2.6 : 1.3) && Math.abs(p.y - m.y) < 1.2);
    if (!near) continue;
    mines = mines.filter((x) => x !== m);
    broadcast({ t: 'mineGone', id: m.id });
    blast([m.x, m.y + 0.2, m.z], EQUIP.mine.radius, EQUIP.mine.dmg, m.owner, 'mine', 300);
    if (m.map !== undefined) setTimeout(() => { // Landmine der Map: nach 30 s wieder da
      if (m.map !== mapIndex) return;
      mines.push(m);
      broadcast({ t: 'mine', id: m.id, team: null, p: [r2(m.x), r2(m.y), r2(m.z)] });
    }, 30000);
  }
  gasClouds = gasClouds.filter((c) => now < c.until);
  for (const c of gasClouds) {
    for (const p of [...players.values()]) {
      if (!p.alive || p.team === c.team || p.veh !== null || Math.hypot(p.x - c.p[0], p.y + 1 - c.p[1], p.z - c.p[2]) > EQUIP.gas.radius) continue;
      p.hp -= EQUIP.gas.dps * dt; // Gas geht durch die Weste
      if (p.hp <= 0 || now - (p.gasMsg || 0) > 400) {
        p.gasMsg = now;
        broadcast({ t: 'hit', id: p.id, by: c.owner.id, hp: Math.max(0, Math.ceil(p.hp)), armor: Math.round(p.armor), head: false });
      }
      if (p.hp <= 0) kill(c.owner, p, false, 'gas');
    }
  }
}
// Luftangriff: Bomber überfliegt die Map auf einer zufälligen Linie und wirft einen Bombenteppich
function raid() {
  const s = MAPS[mapIndex].size / 2 - 6, alongX = Math.random() < 0.5, off = (Math.random() * 2 - 1) * s * 0.8, dir = Math.random() < 0.5 ? 1 : -1;
  const a = alongX ? [-s * dir, off] : [off, -s * dir], b = alongX ? [s * dir, off] : [off, s * dir];
  broadcast({ t: 'raid', a, b, warn: BOMBER.warn, fly: BOMBER.fly });
  const map = mapIndex;
  for (let i = 0; i < BOMBER.bombs; i++) {
    const k = (i + 0.5) / BOMBER.bombs;
    const x = a[0] + (b[0] - a[0]) * k + (Math.random() - 0.5) * 6, z = a[1] + (b[1] - a[1]) * k + (Math.random() - 0.5) * 6;
    setTimeout(() => {
      if (map !== mapIndex || roundOver) return;
      blast([x, groundAt(x, z, 60) + 0.3, z], BOMBER.radius, BOMBER.dmg, WORLD, 'bomb', 600);
    }, BOMBER.warn + BOMBER.fly * k + 900);
  }
}
// Ei: fliegt, trifft den ersten Spieler (außer dem Werfer) oder platzt beim ersten Aufprall
function throwEgg(s, d) {
  const o = [s.x + d[0] * 0.6, s.y + eyeHeight(s) + d[1] * 0.6, s.z + d[2] * 0.6];
  const v = [d[0] * FLASH.speed, d[1] * FLASH.speed + 2, d[2] * FLASH.speed];
  const pts = simulateNade(o, v);
  let idx = pts.length - 1, victim = null;
  for (let i = 2; i < pts.length && !victim; i++) {
    const p = pts[i];
    for (const t of players.values()) {
      if (t === s || !t.alive || t.veh !== null) continue;
      if (Math.hypot(t.x - p[0], t.z - p[2]) < 0.6 && p[1] > t.y && p[1] < t.y + 1.95) { victim = t; idx = i; break; }
    }
    if (!victim && pts[i - 1][1] < pts[i - 2][1] && p[1] >= pts[i - 1][1]) { idx = i - 1; break; }
  }
  const map = mapIndex, at = pts[idx];
  broadcast({ t: 'nade', id: s.id, o, v, k: 'egg', n: idx });
  setTimeout(() => {
    if (map !== mapIndex || roundOver) return;
    broadcast({ t: 'splat', p: at.map(r2), id: victim ? victim.id : null });
    if (Math.random() < EGG.chicken) {
      const y = groundAt(at[0], at[2], at[1] + 0.3);
      dogs.push({ id: nextObj++, dog: true, chicken: true, owner: WORLD, team: null, x: at[0], z: at[2], y, yaw: 0, hp: EGG.hp, until: Date.now() + EGG.life, lastBite: 0, bite: EGG.bite, speed: EGG.speed });
    }
  }, (idx / 60) * 1000);
}
function useWeapon(s, dirs, wi) {
  if (WEAPONS[wi].rocket) fireRocket(s, dirs[0], wi);
  else fire(s, dirs, wi);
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
    for (const g of dogs) {
      if (g.team === s.team) continue;
      const t = raySphere(o, d, [g.x, g.y + 0.5, g.z], 0.55);
      if (t < best) { best = t; target = g; head = false; }
    }
    ends.push(o.map((v, i) => r2(v + d[i] * best)));
    if (target && target.type) { damageVehicle(target, W.body * VEHICLES[target.type].mul, s); continue; }
    if (target && target.dog) { target.hp -= W.body; continue; }
    if (target) {
      const falloff = W.pellets > 1 ? Math.max(0.35, 1 - best / W.range) : 1;
      const e = dmg.get(target) || { amount: 0, head: false };
      e.amount += (head ? W.head * (target.kit.helmet ? HELMET.head : 1) : W.body) * falloff;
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
    return clearLine(eye, [w.x, (w.y ?? terrain(w.x, w.z)) + 1, w.z]);
  });
  const pool = options.length ? options : WAYPOINTS;
  b.wp = pool[Math.floor(Math.random() * pool.length)];
  b.wpUntil = now + 8000;
}

function botThink(b, dt, now) {
  if (!b.alive || now < (b.stunUntil || 0)) return;
  const M = MAPS[mapIndex];
  if (M.floor && b.y < M.floor - 1 && M.ladders) { // in die Kanalisation gefallen: zur nächsten Leiter und hoch
    const L = M.ladders.filter((l) => l.y0 < 1).sort((a, c) => Math.hypot(a.x - b.x, a.z - b.z) - Math.hypot(c.x - b.x, c.z - b.z))[0];
    const dx = L.x - b.x, dz = L.z - b.z, d = Math.hypot(dx, dz);
    if (d < 0.9) { b.x = L.x + L.nx * 1.2; b.z = L.z + L.nz * 1.2; b.y = L.top; b.wp = null; }
    else { b.yaw = Math.atan2(-dx, -dz); botMove(b, dx / d, dz / d, PLAYER.speed * 0.75 * dt); }
    return;
  }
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
      useWeapon(b, dirs, b.w);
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
      me.eggs = me.kit.eggs;
      spawn(me, false);
      players.set(me.id, me);
      updateBotKit();
      if (fresh) for (const b of players.values()) if (b.bot) spawn(b, false);
      send(ws, { t: 'welcome', id: me.id, players: [...players.values()].map(pub), score, map: mapIndex, loot: lootState(), bots: teamBots, left: roundEnd - Date.now(), vehicles: vehicles.map(vpub),
        mines: mines.map((x) => ({ id: x.id, team: x.team, p: [r2(x.x), r2(x.y), r2(x.z)] })) });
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
      if (!W || !allowed(me, m.w) || !me.alive || roundOver || now - me.lastShot < W.interval - 40 || now < me.stunUntil) return;
      if (!Array.isArray(m.d) || m.d.length < 1 || m.d.length > W.pellets) return;
      const dirs = m.d.map(unit);
      if (dirs.some((d) => !d)) return;
      if (m.w === MG) { // 100 Schuss, dann 5 s Nachladen
        if (now < me.mgReady) return;
        if (--me.mgAmmo <= 0) { me.mgAmmo = W.mag; me.mgReady = now + W.reload; }
      }
      me.lastShot = now;
      me.w = m.w;
      useWeapon(me, dirs, m.w);
      return;
    }

    if (m.t === 'equip' && typeof m.k === 'string' && EQUIP[m.k]) {
      const d = unit(m.d), now = Date.now();
      if (!d || !me.alive || me.veh !== null || roundOver || !me.kit.equip.includes(m.k) || now < (me.cd[m.k] || 0) || now < me.stunUntil) return;
      me.cd[m.k] = now + EQUIP[m.k].cd - 150;
      useEquip(me, m.k, d);
      return;
    }

    if (m.t === 'egg') {
      const d = unit(m.d), now = Date.now();
      if (!d || !me.alive || me.veh !== null || roundOver || me.eggs <= 0 || now - (me.lastEgg || 0) < 700) return;
      me.eggs--;
      me.lastEgg = now;
      throwEgg(me, d);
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
    updateEquip(dt, now);
    if (MAPS[mapIndex].bomber && now >= nextRaid) { nextRaid = now + BOMBER.every; raid(); }
  }
  for (const p of players.values()) { // Tempo für das Zielen der Bots
    p.spd = Math.hypot(p.x - (p.lx ?? p.x), p.z - (p.lz ?? p.z)) / Math.max(dt, 0.01);
    p.lx = p.x; p.lz = p.z;
  }
  broadcast({
    t: 'snap',
    p: [...players.values()].map((p) => [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), p.w, (p.crouch ? 1 : 0) | (p.light ? 2 : 0)]),
    v: vehicles.map((v) => [v.id, r2(v.x), r2(v.y), r2(v.z), r2(v.yaw), r2(v.tyaw), r2(v.tpitch)]),
    d: dogs.map((g) => [g.id, r2(g.x), r2(g.y), r2(g.z), r2(g.yaw), g.chicken ? 2 : g.team === 'red' ? 0 : 1]),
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
