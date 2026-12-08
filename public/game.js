import { MAP, PLAYER, WEAPON, WIN_SCORE, HITBOX, wallDist, rayPlayer } from './shared.js';

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
const step = (pct, text) => { $('bar').style.width = pct + '%'; $('loadText').textContent = text; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------- Laden ----------
step(10, 'Lade 3D-Engine …');
const THREE = await import('three');
step(40, 'Baue Arena …');

const TEAM_COLOR = { red: 0xd94040, blue: 0x3f6fe0 };
const TEAM_CSS = { red: '#ff5a5a', blue: '#5a8cff' };
const TEAM_NAME = { red: 'ROT', blue: 'BLAU' };

// ---------- Spielzustand ----------
const others = new Map(); // id -> { p, mesh, tx, ty, tz, tyaw, walk }
const me = { x: 0, y: 7, z: 30, vy: 0, onGround: false, yaw: 0, pitch: -0.25, hp: PLAYER.hp, ammo: WEAPON.mag, reloading: false, lastShot: 0, kills: 0, deaths: 0, name: '', team: null };
const score = { red: 0, blue: 0 };
const keys = {};
const tracers = [];
let myId = null, joined = false, alive = false, locked = false, mouseDown = false, ws = null;

// ---------- Szene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc9ee);
scene.fog = new THREE.Fog(0x9fc9ee, 45, 120);
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 300);
camera.rotation.order = 'YXZ';
scene.add(camera);

scene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 1.3));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(20, 40, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40 });
scene.add(sun);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(MAP.size, MAP.size), new THREE.MeshStandardMaterial({ color: 0x7d8b72 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(MAP.size, MAP.size / 2, 0x000000, 0x000000);
grid.material.transparent = true;
grid.material.opacity = 0.12;
grid.position.y = 0.01;
scene.add(grid);
for (const [team, z] of [['red', -27.5], ['blue', 27.5]]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(44, 8), new THREE.MeshStandardMaterial({ color: TEAM_COLOR[team], transparent: true, opacity: 0.3 }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(0, 0.02, z);
  scene.add(m);
}
const wallMat = new THREE.MeshStandardMaterial({ color: 0x8c8f96 });
const crateMat = new THREE.MeshStandardMaterial({ color: 0xb08a5a });
for (const b of MAP.boxes) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), b.h <= 1.6 ? crateMat : wallMat);
  mesh.position.set(b.x, b.h / 2, b.z);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
}

// Waffe in der Hand (hängt an der Kamera)
const gun = new THREE.Group();
gun.position.set(0.25, -0.22, -0.45);
camera.add(gun);
const gunMat = new THREE.MeshStandardMaterial({ color: 0x222428, metalness: 0.4, roughness: 0.5 });
gun.add(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.5), gunMat));
const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.08), gunMat);
grip.position.set(0, -0.1, 0.12);
gun.add(grip);
const tip = new THREE.Object3D();
tip.position.set(0, 0.01, -0.27);
gun.add(tip);
const flash = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffdd66 }));
flash.position.copy(tip.position);
flash.visible = false;
gun.add(flash);

// ---------- Avatare ----------
function nameSprite(text, color) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 34px system-ui';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 6;
  g.strokeStyle = '#000';
  g.strokeText(text, 128, 32);
  g.fillStyle = color;
  g.fillText(text, 128, 32);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
  s.scale.set(1.6, 0.4, 1);
  return s;
}

function makeAvatar(p) {
  const g = new THREE.Group();
  const teamMat = new THREE.MeshStandardMaterial({ color: TEAM_COLOR[p.team] });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b2d33 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xf0c8a0 });
  const box = (w, h, d, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  const leg = (x) => {
    const m = box(0.22, 0.9, 0.25, dark, x, 0.9, 0);
    m.geometry.translate(0, -0.45, 0); // Drehpunkt an der Hüfte
    return m;
  };
  const legL = leg(-0.13), legR = leg(0.13);
  box(0.7, 0.6, 0.4, teamMat, 0, 1.2, 0);       // Körper
  box(0.4, 0.4, 0.4, skin, 0, 1.65, 0);         // Kopf
  box(0.32, 0.1, 0.05, dark, 0, 1.7, -0.21);    // Visier (vorne = -z)
  box(0.12, 0.12, 0.6, dark, 0.3, 1.3, -0.3);   // Arm mit Waffe
  const tag = nameSprite(p.name, TEAM_CSS[p.team]);
  tag.position.y = 2.2;
  g.add(tag);
  g.userData = { legL, legR };
  return g;
}

function addOther(p) {
  if (p.id === myId || others.has(p.id)) return;
  const mesh = makeAvatar(p);
  mesh.position.set(p.x, p.y, p.z);
  mesh.rotation.y = p.yaw;
  mesh.visible = p.alive;
  scene.add(mesh);
  others.set(p.id, { p, mesh, tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw, walk: 0 });
}

function removeOther(id) {
  const o = others.get(id);
  if (!o) return;
  scene.remove(o.mesh);
  o.mesh.traverse((c) => { c.geometry?.dispose(); c.material?.map?.dispose(); c.material?.dispose(); });
  others.delete(id);
}

// ---------- Effekte ----------
function tracer(a, b) {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([a, b]),
    new THREE.LineBasicMaterial({ color: 0xffee88, transparent: true }),
  );
  scene.add(line);
  tracers.push({ line, life: 0.08 });
}

let actx = null, noise = null;
function bang(vol) {
  try {
    if (!actx) {
      actx = new AudioContext();
      const len = actx.sampleRate * 0.08;
      noise = actx.createBuffer(1, len, actx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    const src = actx.createBufferSource();
    src.buffer = noise;
    const gain = actx.createGain();
    gain.gain.value = vol;
    src.connect(gain).connect(actx.destination);
    src.start();
  } catch { /* kein Ton möglich */ }
}

function hitmarker(head) {
  const c = $('crosshair');
  c.classList.add(head ? 'head' : 'hit');
  setTimeout(() => c.classList.remove('hit', 'head'), 140);
}

function flashDamage() {
  const el = $('dmg');
  el.style.transition = 'none';
  el.style.opacity = '0.5';
  void el.offsetWidth;
  el.style.transition = 'opacity .6s';
  el.style.opacity = '0';
}

// ---------- HUD ----------
const nameOf = (id) => (id === myId ? me.name : others.get(id)?.p.name ?? '?');
const teamOf = (id) => (id === myId ? me.team : others.get(id)?.p.team ?? 'red');

function updateHud() {
  const pct = clamp(me.hp / PLAYER.hp, 0, 1) * 100;
  $('hp').style.width = pct + '%';
  $('hp').style.background = pct > 50 ? '#4cd964' : pct > 25 ? '#ffcc00' : '#ff3b30';
  $('hpText').textContent = Math.max(0, me.hp);
  $('ammo').textContent = me.reloading ? 'Nachladen …' : `${me.ammo} / ${WEAPON.mag}`;
}

function updateScore() {
  $('sRed').textContent = score.red;
  $('sBlue').textContent = score.blue;
  $('goal').textContent = `Ziel ${WIN_SCORE}`;
}

function updateOverlays() {
  show('clickToPlay', joined && alive && !locked);
  show('death', joined && !alive);
  gun.visible = joined && alive;
}

function addFeed(killerId, victimId, head) {
  const row = document.createElement('div');
  const k = document.createElement('span');
  k.textContent = nameOf(killerId);
  k.style.color = TEAM_CSS[teamOf(killerId)];
  const v = document.createElement('span');
  v.textContent = nameOf(victimId);
  v.style.color = TEAM_CSS[teamOf(victimId)];
  row.append(k, document.createTextNode(head ? '  ✖ Kopfschuss  ' : '  ✖  '), v);
  $('feed').prepend(row);
  setTimeout(() => row.remove(), 5000);
  while ($('feed').children.length > 5) $('feed').lastChild.remove();
}

function renderBoard() {
  const rows = [{ id: myId, name: me.name, team: me.team, kills: me.kills, deaths: me.deaths }, ...[...others.values()].map((o) => o.p)];
  rows.sort((a, b) => b.kills - a.kills);
  const body = $('boardBody');
  body.replaceChildren();
  for (const r of rows) {
    const tr = document.createElement('tr');
    if (r.id === myId) tr.className = 'me';
    for (const [val, color] of [[r.name], [TEAM_NAME[r.team], TEAM_CSS[r.team]], [r.kills], [r.deaths]]) {
      const td = document.createElement('td');
      td.textContent = val;
      if (color) td.style.color = color;
      tr.append(td);
    }
    body.append(tr);
  }
}

// ---------- Netzwerk ----------
const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

function applySpawn(p) {
  Object.assign(me, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: 0, vy: 0, hp: PLAYER.hp, ammo: WEAPON.mag, reloading: false });
  alive = true;
  updateHud();
  updateOverlays();
}

function onMessage(ev) {
  const m = JSON.parse(ev.data);
  switch (m.t) {
    case 'lobby':
      $('cRed').textContent = `${m.red} Spieler`;
      $('cBlue').textContent = `${m.blue} Spieler`;
      break;
    case 'welcome':
      myId = m.id;
      joined = true;
      Object.assign(score, m.score);
      for (const p of m.players) {
        if (p.id === myId) applySpawn(p);
        else addOther(p);
      }
      updateScore();
      show('menu', false);
      show('hud');
      updateOverlays();
      break;
    case 'join':
      addOther(m.player);
      break;
    case 'leave':
      removeOther(m.id);
      break;
    case 'snap':
      for (const [id, x, y, z, yaw] of m.p) {
        const o = others.get(id);
        if (o) Object.assign(o, { tx: x, ty: y, tz: z, tyaw: yaw });
      }
      break;
    case 'shot': {
      const a = new THREE.Vector3(...m.o);
      a.y -= 0.3;
      tracer(a, new THREE.Vector3(...m.e));
      const dist = Math.hypot(m.o[0] - me.x, m.o[2] - me.z);
      bang(0.25 * Math.max(0.05, 1 - dist / 60));
      break;
    }
    case 'hit':
      if (m.by === myId) hitmarker(m.head);
      if (m.id === myId) { me.hp = m.hp; flashDamage(); updateHud(); }
      break;
    case 'kill': {
      Object.assign(score, m.score);
      updateScore();
      addFeed(m.killer, m.victim, m.head);
      const killer = m.killer === myId ? me : others.get(m.killer)?.p;
      if (killer) killer.kills++;
      if (m.victim === myId) {
        me.deaths++;
        alive = false;
        $('deathText').textContent = `Eliminiert von ${nameOf(m.killer)}`;
      } else {
        const o = others.get(m.victim);
        if (o) { o.p.deaths++; o.p.alive = false; o.mesh.visible = false; }
      }
      updateOverlays();
      break;
    }
    case 'respawn':
      if (m.id === myId) applySpawn(m);
      else {
        const o = others.get(m.id);
        if (o) {
          o.p.alive = true;
          o.mesh.visible = true;
          o.mesh.position.set(m.x, m.y, m.z);
          Object.assign(o, { tx: m.x, ty: m.y, tz: m.z, tyaw: m.yaw });
        }
      }
      break;
    case 'win':
      $('winText').textContent = `TEAM ${TEAM_NAME[m.team]} GEWINNT!`;
      $('winText').style.color = TEAM_CSS[m.team];
      show('win');
      break;
    case 'reset':
      Object.assign(score, m.score);
      me.kills = me.deaths = 0;
      for (const o of others.values()) o.p.kills = o.p.deaths = 0;
      updateScore();
      show('win', false);
      break;
  }
}

function join(team) {
  me.name = $('name').value.trim().slice(0, 16) || `Spieler${Math.floor(Math.random() * 1000)}`;
  me.team = team;
  localStorage.setItem('arenaName', me.name);
  $('name').blur();
  send({ t: 'join', name: me.name, team });
  renderer.domElement.requestPointerLock();
}

// ---------- Steuerung ----------
addEventListener('keydown', (e) => {
  if (document.activeElement === $('name')) return;
  keys[e.code] = true;
  if (e.code === 'Tab') { e.preventDefault(); if (joined) { renderBoard(); show('board'); } }
  if (e.code === 'KeyR') reload();
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Tab') show('board', false);
});
addEventListener('mousedown', (e) => { if (e.button === 0 && locked) mouseDown = true; });
addEventListener('mouseup', (e) => { if (e.button === 0) mouseDown = false; });
addEventListener('mousemove', (e) => {
  if (!locked) return;
  me.yaw -= e.movementX * 0.0022;
  me.pitch = clamp(me.pitch - e.movementY * 0.0022, -1.5, 1.5);
});
document.addEventListener('click', () => { if (joined && !locked) renderer.domElement.requestPointerLock(); });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  if (!locked) { mouseDown = false; for (const k in keys) keys[k] = false; }
  updateOverlays();
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
$('name').value = localStorage.getItem('arenaName') || '';
$('joinRed').onclick = () => join('red');
$('joinBlue').onclick = () => join('blue');

// ---------- Bewegung & Schießen ----------
const R = PLAYER.radius;
function blocked(x, z, y) {
  for (const b of MAP.boxes) {
    if (y < b.h - 0.05 && Math.abs(x - b.x) < b.w / 2 + R && Math.abs(z - b.z) < b.d / 2 + R) return true;
  }
  return false;
}
function groundAt(x, z, y) {
  let g = 0;
  for (const b of MAP.boxes) {
    if (y >= b.h - 0.05 && Math.abs(x - b.x) < b.w / 2 + R * 0.5 && Math.abs(z - b.z) < b.d / 2 + R * 0.5) g = Math.max(g, b.h);
  }
  return g;
}
function moveAxis(axis, delta) {
  const old = me[axis];
  me[axis] += delta;
  if (blocked(me.x, me.z, me.y)) me[axis] = old;
}

function reload() {
  if (me.reloading || me.ammo === WEAPON.mag || !alive) return;
  me.reloading = true;
  updateHud();
  setTimeout(() => { me.reloading = false; me.ammo = WEAPON.mag; updateHud(); }, WEAPON.reload);
}

function shoot() {
  me.lastShot = performance.now();
  me.ammo--;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  send({ t: 'shoot', dx: dir.x, dy: dir.y, dz: dir.z });

  // Leuchtspur lokal berechnen (Treffer entscheidet der Server)
  const o = [me.x, me.y + PLAYER.eye, me.z], d = [dir.x, dir.y, dir.z];
  let t = wallDist(o, d);
  for (const { p, mesh } of others.values()) {
    if (p.alive && p.team !== me.team) t = Math.min(t, rayPlayer(o, d, mesh.position).t);
  }
  camera.updateMatrixWorld();
  tracer(tip.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(...o).addScaledVector(dir, t));

  flash.visible = true;
  setTimeout(() => { flash.visible = false; }, 40);
  gun.position.z += 0.05;
  me.pitch = Math.min(1.5, me.pitch + 0.006);
  bang(0.3);
  if (me.ammo <= 0) reload();
  updateHud();
}

function updateMe(dt) {
  if (alive && locked) {
    const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
    const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    const mx = -Math.sin(me.yaw) * f + Math.cos(me.yaw) * s;
    const mz = -Math.cos(me.yaw) * f - Math.sin(me.yaw) * s;
    const len = Math.hypot(mx, mz);
    if (len > 0) {
      const sp = (keys.ShiftLeft ? 9 : 6) * dt / len;
      moveAxis('x', mx * sp);
      moveAxis('z', mz * sp);
    }
    if (keys.Space && me.onGround) { me.vy = 7; me.onGround = false; }
  }
  if (!alive) return;
  me.vy -= 20 * dt;
  const ground = groundAt(me.x, me.z, me.y);
  const ny = me.y + me.vy * dt;
  if (ny <= ground) { me.y = ground; me.vy = 0; me.onGround = true; }
  else { me.y = ny; me.onGround = false; }
}

function updateOthers(dt) {
  const k = 1 - Math.exp(-15 * dt);
  for (const o of others.values()) {
    const m = o.mesh;
    const dx = o.tx - m.position.x, dz = o.tz - m.position.z;
    m.position.x += dx * k;
    m.position.y += (o.ty - m.position.y) * k;
    m.position.z += dz * k;
    const dy = Math.atan2(Math.sin(o.tyaw - m.rotation.y), Math.cos(o.tyaw - m.rotation.y));
    m.rotation.y += dy * k;
    const moving = Math.hypot(dx, dz) > 0.05;
    o.walk = moving ? o.walk + dt * 10 : o.walk * 0.9;
    const swing = moving ? Math.sin(o.walk) * 0.6 : 0;
    m.userData.legL.rotation.x = swing;
    m.userData.legR.rotation.x = -swing;
  }
}

function updateTracers(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const tr = tracers[i];
    tr.life -= dt;
    tr.line.material.opacity = Math.max(0, tr.life / 0.08);
    if (tr.life <= 0) {
      scene.remove(tr.line);
      tr.line.geometry.dispose();
      tr.line.material.dispose();
      tracers.splice(i, 1);
    }
  }
}

// ---------- Hauptschleife ----------
const clock = new THREE.Clock();
let netTimer = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (joined) updateMe(dt);
  camera.position.set(me.x, me.y + PLAYER.eye, me.z);
  camera.rotation.set(me.pitch, me.yaw, 0);
  if (joined && alive && locked && mouseDown && !me.reloading && me.ammo > 0 && performance.now() - me.lastShot >= WEAPON.interval) shoot();
  if (joined && alive) {
    netTimer += dt;
    if (netTimer >= 0.05) {
      netTimer = 0;
      send({ t: 'state', x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: me.pitch });
    }
  }
  if (!joined) me.yaw += dt * 0.05; // langsamer Rundblick hinter dem Menü
  gun.position.z += (-0.45 - gun.position.z) * Math.min(1, dt * 15);
  updateOthers(dt);
  updateTracers(dt);
  renderer.render(scene, camera);
});

// ---------- Verbinden ----------
step(70, 'Verbinde mit Server …');
ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
ws.onmessage = onMessage;
ws.onclose = () => {
  show('loading');
  step(100, 'Verbindung getrennt – bitte Seite neu laden.');
};
await new Promise((resolve) => ws.addEventListener('open', resolve));
step(100, 'Fertig!');
setTimeout(() => {
  show('loading', false);
  show('menu');
  $('name').focus();
}, 300);
