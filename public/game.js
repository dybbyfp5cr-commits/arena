import {
  MAP, PLAYER, WEAPONS, FLASH, WIN_SCORE, RESPAWN_MS,
  wallDist, rayPlayer, blocked, groundAt, simulateNade, flashStrength,
} from './shared.js';

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
const step = (pct, text) => { $('bar').style.width = pct + '%'; $('loadText').textContent = text; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

// ---------- Laden ----------
step(10, 'Lade 3D-Engine …');
const THREE = await import('three');
const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
step(40, 'Baue Arena …');

const TEAM_COLOR = { red: 0xd94040, blue: 0x3f6fe0 };
const TEAM_CSS = { red: '#ff5a5a', blue: '#5a8cff' };
const TEAM_NAME = { red: 'ROT', blue: 'BLAU' };
const FOV = 75;

// ---------- Spielzustand ----------
const others = new Map(); // id -> { p, mesh, tx, ty, tz, tyaw, walk, fall }
const me = {
  x: 0, y: 8, z: 40, vy: 0, onGround: false, yaw: 0, pitch: -0.3, hp: PLAYER.hp,
  w: 0, ammo: WEAPONS.map((W) => W.mag), reloading: -1, lastShot: 0, switchUntil: 0,
  flashes: FLASH.count, kills: 0, deaths: 0, name: '', team: null,
};
const score = { red: 0, blue: 0 };
const keys = {};
const tracers = [];
const nades = [];
let myId = null, joined = false, alive = false, locked = false, ws = null;
let mouseDown = false, fireQueued = false, zoomed = false, reloadToken = 0;
let deathT = 0, killerId = null, respawnAt = 0;
let flashLevel = 0, flashStart = 0, flashDur = 1;

// ---------- Szene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = false; // Karte ist statisch: Schatten nur einmal berechnen
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc9ee);
scene.fog = new THREE.Fog(0x9fc9ee, 50, 140);
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.05, 300);
camera.rotation.order = 'YXZ';
scene.add(camera);

scene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 1.3));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(25, 45, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, far: 120 });
scene.add(sun);
const bangLight = new THREE.PointLight(0xffffff, 0, 30); // immer vorhanden, damit nichts neu kompiliert werden muss
scene.add(bangLight);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(MAP.size, MAP.size), new THREE.MeshStandardMaterial({ color: 0x7d8b72 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(MAP.size, MAP.size / 2, 0x000000, 0x000000);
grid.material.transparent = true;
grid.material.opacity = 0.1;
grid.position.y = 0.01;
scene.add(grid);
for (const [team, z] of [['red', -35.5], ['blue', 35.5]]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(40, 8), new THREE.MeshBasicMaterial({ color: TEAM_COLOR[team], transparent: true, opacity: 0.3 }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(0, 0.02, z);
  scene.add(m);
}

// Karte: alle Quader pro Material zu einem einzigen Mesh zusammenfassen (wenige Draw-Calls)
const MAP_MATS = {
  wall: new THREE.MeshStandardMaterial({ color: 0x8c8f96 }),
  house: new THREE.MeshStandardMaterial({ color: 0xd9ccb0 }),
  roof: new THREE.MeshStandardMaterial({ color: 0x8a4b3a }),
  crate: new THREE.MeshStandardMaterial({ color: 0xb08a5a }),
};
const byKind = {};
for (const b of MAP.boxes) {
  const g = new THREE.BoxGeometry(b.w, b.h, b.d);
  g.translate(b.x, (b.y || 0) + b.h / 2, b.z);
  (byKind[b.k] ||= []).push(g);
}
for (const [k, list] of Object.entries(byKind)) {
  const mesh = new THREE.Mesh(mergeGeometries(list), MAP_MATS[k]);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  list.forEach((g) => g.dispose());
}
renderer.shadowMap.needsUpdate = true;

// ---------- Waffen in der Hand ----------
const viewModel = new THREE.Group();
viewModel.position.set(0.2, -0.19, -0.38);
camera.add(viewModel);
const VM_MAT = {
  gun: new THREE.MeshStandardMaterial({ color: 0x24262b, metalness: 0.5, roughness: 0.45 }),
  accent: new THREE.MeshStandardMaterial({ color: 0x4a4f58, metalness: 0.3, roughness: 0.6 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x7a5232 }),
};
function fpGun(parts, muzzleZ) {
  const g = new THREE.Group();
  for (const [w, h, d, x, y, z, mat = 'gun'] of parts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), VM_MAT[mat]);
    m.position.set(x, y, z);
    g.add(m);
  }
  const tip = new THREE.Object3D();
  tip.position.set(0, 0, muzzleZ);
  g.add(tip);
  g.userData.tip = tip;
  g.visible = false;
  viewModel.add(g);
  return g;
}
const fpModels = [
  fpGun([[0.05, 0.07, 0.42, 0, 0, 0], [0.04, 0.1, 0.05, 0, -0.07, 0.08], [0.035, 0.09, 0.05, 0, -0.06, -0.07, 'accent'], [0.03, 0.03, 0.14, 0, 0, -0.27]], -0.35),
  fpGun([[0.07, 0.08, 0.34, 0, 0, 0], [0.05, 0.05, 0.3, 0, 0.012, -0.3], [0.04, 0.11, 0.05, 0, -0.08, 0.1], [0.065, 0.045, 0.18, 0, -0.06, -0.14, 'wood']], -0.46),
  fpGun([[0.045, 0.06, 0.5, 0, 0, 0], [0.025, 0.025, 0.3, 0, 0, -0.38], [0.05, 0.05, 0.18, 0, 0.065, -0.02, 'accent'], [0.04, 0.1, 0.05, 0, -0.07, 0.12], [0.05, 0.07, 0.14, 0, -0.01, 0.3, 'wood']], -0.54),
];
const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffdd66 }));
muzzleFlash.visible = false;
viewModel.add(muzzleFlash);

// ---------- Avatare (Geometrien und Materialien werden geteilt) ----------
const AV_GEO = {
  leg: new THREE.BoxGeometry(0.22, 0.9, 0.25).translate(0, -0.45, 0),
  torso: new THREE.BoxGeometry(0.7, 0.6, 0.4),
  head: new THREE.BoxGeometry(0.4, 0.4, 0.4),
  visor: new THREE.BoxGeometry(0.32, 0.1, 0.05),
  gun: new THREE.BoxGeometry(0.12, 0.12, 1).translate(0, 0, -0.5),
  shadow: new THREE.CircleGeometry(0.45, 16).rotateX(-Math.PI / 2),
};
const AV_MAT = {
  red: new THREE.MeshStandardMaterial({ color: TEAM_COLOR.red }),
  blue: new THREE.MeshStandardMaterial({ color: TEAM_COLOR.blue }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2b2d33 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xf0c8a0 }),
  shadow: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
};
const GUN_LEN = [0.6, 0.5, 0.85];

function nameSprite(text, color) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 30px system-ui';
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
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const part = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    body.add(m);
    return m;
  };
  const legL = part(AV_GEO.leg, AV_MAT.dark, -0.13, 0.9, 0);
  const legR = part(AV_GEO.leg, AV_MAT.dark, 0.13, 0.9, 0);
  part(AV_GEO.torso, AV_MAT[p.team], 0, 1.2, 0);
  part(AV_GEO.head, AV_MAT.skin, 0, 1.65, 0);
  part(AV_GEO.visor, AV_MAT.dark, 0, 1.7, -0.21);
  const gun = part(AV_GEO.gun, AV_MAT.dark, 0.3, 1.3, -0.05);
  gun.scale.z = GUN_LEN[p.w || 0];
  const shadow = new THREE.Mesh(AV_GEO.shadow, AV_MAT.shadow);
  shadow.position.y = 0.02;
  root.add(shadow);
  const tag = nameSprite(p.bot ? `[BOT] ${p.name}` : p.name, TEAM_CSS[p.team]);
  tag.position.y = 2.2;
  root.add(tag);
  root.userData = { body, legL, legR, gun, tag };
  return root;
}

function addOther(p) {
  if (p.id === myId || others.has(p.id)) return;
  const mesh = makeAvatar(p);
  mesh.position.set(p.x, p.y, p.z);
  mesh.rotation.y = p.yaw;
  scene.add(mesh);
  const o = { p, mesh, tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw, walk: 0, fall: p.alive ? -1 : 1 };
  others.set(p.id, o);
  setFallen(o, !p.alive);
}

function removeOther(id) {
  const o = others.get(id);
  if (!o) return;
  scene.remove(o.mesh);
  o.mesh.userData.tag.material.map.dispose();
  o.mesh.userData.tag.material.dispose();
  others.delete(id);
}

function setFallen(o, dead) {
  o.fall = dead ? Math.max(0, o.fall) : -1;
  o.mesh.userData.tag.visible = !dead;
  if (!dead) {
    o.mesh.userData.body.rotation.x = 0;
    o.mesh.userData.body.position.y = 0;
  }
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
function audio() {
  if (!actx) {
    actx = new AudioContext();
    const len = actx.sampleRate * 0.25;
    noise = actx.createBuffer(1, len, actx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 4;
  }
  return actx;
}
const SHOT_RATE = [1.6, 0.9, 0.7];
function bang(vol, w = 0) {
  try {
    const a = audio();
    const src = a.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = SHOT_RATE[w];
    const gain = a.createGain();
    gain.gain.value = vol * (w === 0 ? 0.8 : 1.2);
    src.connect(gain).connect(a.destination);
    src.start();
  } catch { /* kein Ton */ }
}
function ring(k) {
  try {
    const a = audio();
    const osc = a.createOscillator();
    osc.frequency.value = 3200;
    const gain = a.createGain();
    gain.gain.setValueAtTime(0.06 * k, a.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.5 + 3 * k);
    osc.connect(gain).connect(a.destination);
    osc.start();
    osc.stop(a.currentTime + 0.6 + 3 * k);
    bang(0.9, 1);
  } catch { /* kein Ton */ }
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

const NADE_GEO = new THREE.CylinderGeometry(0.06, 0.06, 0.16, 8);
const NADE_MAT = new THREE.MeshStandardMaterial({ color: 0x3f4a3a });
function spawnNade(o, v) {
  const mesh = new THREE.Mesh(NADE_GEO, NADE_MAT);
  scene.add(mesh);
  nades.push({ mesh, pts: simulateNade(o, v), t0: performance.now() });
}

function onBang(p) {
  bangLight.position.set(p[0], p[1] + 0.3, p[2]);
  bangLight.intensity = 60;
  const dist = Math.hypot(p[0] - me.x, p[2] - me.z);
  if (!joined || !alive) { bang(0.5 * Math.max(0.05, 1 - dist / 60), 1); return; }
  const k = flashStrength(p, me);
  if (k <= 0) { bang(0.5 * Math.max(0.05, 1 - dist / 60), 1); return; }
  flashLevel = Math.min(1, k * 1.4);
  flashStart = performance.now();
  flashDur = 600 + 3400 * k;
  ring(k);
}

// ---------- HUD ----------
const nameOf = (id) => (id === myId ? me.name : others.get(id)?.p.name ?? '?');
const teamOf = (id) => (id === myId ? me.team : others.get(id)?.p.team ?? 'red');

function buildWeaponUi() {
  $('weapons').replaceChildren();
  $('deathWeapons').replaceChildren();
  WEAPONS.forEach((W, i) => {
    const slot = document.createElement('div');
    slot.className = 'slot';
    slot.id = `slot${i}`;
    $('weapons').append(slot);
    const btn = document.createElement('button');
    btn.textContent = `${i + 1} ${W.name}`;
    btn.onclick = (e) => { e.stopPropagation(); selectWeapon(i); };
    $('deathWeapons').append(btn);
  });
  const fl = document.createElement('div');
  fl.className = 'slot';
  fl.id = 'slotFlash';
  $('weapons').append(fl);
}

function updateHud() {
  const pct = clamp(me.hp / PLAYER.hp, 0, 1) * 100;
  $('hp').style.width = pct + '%';
  $('hp').style.background = pct > 50 ? '#4cd964' : pct > 25 ? '#ffcc00' : '#ff3b30';
  $('hpText').textContent = Math.max(0, me.hp);
  WEAPONS.forEach((W, i) => {
    const slot = $(`slot${i}`);
    slot.className = i === me.w ? 'slot active' : 'slot';
    const ammo = me.reloading === i ? 'lädt …' : `${me.ammo[i]} / ${W.mag}`;
    slot.replaceChildren();
    const k = document.createElement('b');
    k.textContent = i + 1;
    slot.append(k, document.createTextNode(` ${W.name}  ${ammo}`));
  });
  $('slotFlash').textContent = `G  Blendgranate ×${me.flashes}`;
  [...$('deathWeapons').children].forEach((b, i) => b.classList.toggle('active', i === me.w));
  $('crosshair').classList.toggle('wide', me.w === 1);
}

function updateScore() {
  $('sRed').textContent = score.red;
  $('sBlue').textContent = score.blue;
  $('goal').textContent = `Ziel ${WIN_SCORE}`;
}

function updateOverlays() {
  show('hint', joined && alive && !locked);
  show('death', joined && !alive);
  document.body.classList.toggle('dead', joined && !alive);
  document.body.classList.toggle('scoped', zoomed);
  viewModel.visible = joined && alive && !zoomed;
  fpModels.forEach((g, i) => { g.visible = i === me.w; });
}

function addFeed(killerId, victimId, head, w) {
  const row = document.createElement('div');
  const k = document.createElement('span');
  k.textContent = nameOf(killerId);
  k.style.color = TEAM_CSS[teamOf(killerId)];
  const v = document.createElement('span');
  v.textContent = nameOf(victimId);
  v.style.color = TEAM_CSS[teamOf(victimId)];
  row.append(k, document.createTextNode(`  [${WEAPONS[w]?.name ?? '?'}${head ? ' · Kopfschuss' : ''}]  `), v);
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
    for (const [val, color] of [[r.bot ? `[BOT] ${r.name}` : r.name], [TEAM_NAME[r.team], TEAM_CSS[r.team]], [r.kills], [r.deaths]]) {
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
  Object.assign(me, {
    x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: 0, vy: 0, hp: PLAYER.hp,
    ammo: WEAPONS.map((W) => W.mag), reloading: -1, flashes: FLASH.count,
  });
  reloadToken++;
  alive = true;
  zoomed = false;
  updateHud();
  updateOverlays();
}

function onMessage(ev) {
  const m = JSON.parse(ev.data);
  switch (m.t) {
    case 'lobby':
      $('cRed').textContent = `${m.red} Spieler · ${m.bots} Bots`;
      $('cBlue').textContent = `${m.blue} Spieler · ${m.bots} Bots`;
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
      for (const [id, x, y, z, yaw, , w] of m.p) {
        const o = others.get(id);
        if (!o) continue;
        Object.assign(o, { tx: x, ty: y, tz: z, tyaw: yaw });
        if (o.p.w !== w) { o.p.w = w; o.mesh.userData.gun.scale.z = GUN_LEN[w] ?? 0.6; }
      }
      break;
    case 'shot': {
      const a = new THREE.Vector3(...m.o);
      a.y -= 0.3;
      for (const e of m.e) tracer(a, new THREE.Vector3(...e));
      const dist = Math.hypot(m.o[0] - me.x, m.o[2] - me.z);
      bang(0.25 * Math.max(0.05, 1 - dist / 70), m.w);
      break;
    }
    case 'hit':
      if (m.by === myId) hitmarker(m.head);
      if (m.id === myId) { me.hp = m.hp; flashDamage(); updateHud(); }
      break;
    case 'kill': {
      Object.assign(score, m.score);
      updateScore();
      addFeed(m.killer, m.victim, m.head, m.w);
      const killer = m.killer === myId ? me : others.get(m.killer)?.p;
      if (killer) killer.kills++;
      if (m.victim === myId) {
        me.deaths++;
        alive = false;
        zoomed = false;
        mouseDown = false;
        deathT = 0;
        killerId = m.killer;
        respawnAt = performance.now() + RESPAWN_MS;
        $('deathBy').textContent = `von ${nameOf(m.killer)} · ${WEAPONS[m.w]?.name ?? ''}${m.head ? ' · Kopfschuss' : ''}`;
        $('deathStats').textContent = `Deine Runde: ${me.kills} Kills · ${me.deaths} Tode`;
      } else {
        const o = others.get(m.victim);
        if (o) { o.p.deaths++; o.p.alive = false; setFallen(o, true); }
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
          setFallen(o, false);
          o.mesh.position.set(m.x, m.y, m.z);
          o.mesh.rotation.y = m.yaw;
          Object.assign(o, { tx: m.x, ty: m.y, tz: m.z, tyaw: m.yaw });
        }
      }
      break;
    case 'nade':
      spawnNade(m.o, m.v);
      break;
    case 'bang':
      onBang(m.p);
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
  tryLock();
}

function tryLock() {
  try { renderer.domElement.requestPointerLock()?.catch?.(() => {}); } catch { /* nicht erlaubt */ }
}

// ---------- Waffen ----------
function selectWeapon(i) {
  if (!WEAPONS[i] || i === me.w) return;
  me.w = i;
  me.reloading = -1;
  reloadToken++;
  zoomed = false;
  me.switchUntil = performance.now() + 300;
  if (me.ammo[i] <= 0) reload();
  updateHud();
  updateOverlays();
}

function reload() {
  const W = WEAPONS[me.w];
  if (me.reloading === me.w || me.ammo[me.w] === W.mag || !alive) return;
  me.reloading = me.w;
  zoomed = false;
  const token = ++reloadToken, w = me.w;
  setTimeout(() => {
    if (token !== reloadToken) return;
    me.ammo[w] = W.mag;
    me.reloading = -1;
    updateHud();
  }, W.reload);
  updateHud();
  updateOverlays();
}

function shoot(moving) {
  const W = WEAPONS[me.w];
  me.lastShot = performance.now();
  me.ammo[me.w]--;
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  let spread = W.spread;
  if (W.zoom) spread = zoomed ? W.scopedSpread : W.spread;
  if (moving) spread *= 1.6;
  const dirs = [];
  for (let i = 0; i < W.pellets; i++) {
    const d = fwd.clone();
    d.x += (Math.random() - 0.5) * 2 * spread;
    d.y += (Math.random() - 0.5) * 2 * spread;
    d.z += (Math.random() - 0.5) * 2 * spread;
    dirs.push(d.normalize());
  }
  send({ t: 'shoot', w: me.w, d: dirs.map((d) => [d.x, d.y, d.z]) });

  // Leuchtspuren lokal (Treffer entscheidet der Server)
  camera.updateMatrixWorld();
  const o = [me.x, me.y + PLAYER.eye, me.z];
  const start = zoomed ? new THREE.Vector3(o[0], o[1] - 0.2, o[2]) : fpModels[me.w].userData.tip.getWorldPosition(new THREE.Vector3());
  for (const dir of dirs) {
    const d = [dir.x, dir.y, dir.z];
    let t = wallDist(o, d, W.range);
    for (const { p, mesh } of others.values()) {
      if (p.alive && p.team !== me.team) t = Math.min(t, rayPlayer(o, d, mesh.position).t);
    }
    tracer(start, new THREE.Vector3(...o).addScaledVector(dir, t));
  }

  muzzleFlash.position.copy(fpModels[me.w].userData.tip.position);
  muzzleFlash.visible = true;
  setTimeout(() => { muzzleFlash.visible = false; }, 40);
  viewModel.position.z += [0.04, 0.09, 0.12][me.w];
  me.pitch = Math.min(1.5, me.pitch + [0.006, 0.03, 0.04][me.w]);
  bang(0.3, me.w);
  if (me.ammo[me.w] <= 0) reload();
  updateHud();
}

function throwFlash() {
  if (!alive || me.flashes <= 0) return;
  me.flashes--;
  const d = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  send({ t: 'flash', d: [d.x, d.y, d.z] });
  updateHud();
}

// ---------- Steuerung ----------
const typing = () => document.activeElement === $('name');
addEventListener('keydown', (e) => {
  if (typing()) return;
  keys[e.code] = true;
  if (e.code === 'Tab') { e.preventDefault(); if (joined) { renderBoard(); show('board'); } }
  if (!joined) return;
  if (e.code === 'KeyR') reload();
  if (e.code === 'KeyG' && !e.repeat) throwFlash();
  if (e.code.startsWith('Digit')) selectWeapon(Number(e.code.slice(5)) - 1);
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Tab') show('board', false);
});
renderer.domElement.addEventListener('mousedown', (e) => {
  if (!joined) return;
  if (!locked) tryLock();
  if (!alive) return;
  if (e.button === 0) { mouseDown = true; fireQueued = true; }
  if (e.button === 2 && WEAPONS[me.w].zoom && me.reloading < 0) { zoomed = true; updateOverlays(); }
});
addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseDown = false;
  if (e.button === 2 && zoomed) { zoomed = false; updateOverlays(); }
});
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('wheel', (e) => {
  if (!joined || !alive) return;
  selectWeapon((me.w + (e.deltaY > 0 ? 1 : WEAPONS.length - 1)) % WEAPONS.length);
});
addEventListener('mousemove', (e) => {
  if (!locked || !alive) return;
  const s = 0.0022 / (zoomed ? WEAPONS[me.w].zoom : 1);
  me.yaw -= e.movementX * s;
  me.pitch = clamp(me.pitch - e.movementY * s, -1.5, 1.5);
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  if (!locked) { mouseDown = false; zoomed = false; }
  updateOverlays();
});
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
$('name').value = localStorage.getItem('arenaName') || '';
$('joinRed').onclick = () => join('red');
$('joinBlue').onclick = () => join('blue');
buildWeaponUi();

// ---------- Bewegung ----------
function moveAxis(axis, delta) {
  const old = me[axis];
  me[axis] += delta;
  if (blocked(me.x, me.z, me.y)) me[axis] = old;
}

function updateMe(dt) {
  if (!alive) return false;
  // Pfeiltasten zum Umsehen (funktionieren auch ohne Maus)
  const look = 2.2 * dt / (zoomed ? WEAPONS[me.w].zoom : 1);
  if (keys.ArrowLeft) me.yaw += look;
  if (keys.ArrowRight) me.yaw -= look;
  if (keys.ArrowUp) me.pitch = clamp(me.pitch + look * 0.75, -1.5, 1.5);
  if (keys.ArrowDown) me.pitch = clamp(me.pitch - look * 0.75, -1.5, 1.5);

  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const mx = -Math.sin(me.yaw) * f + Math.cos(me.yaw) * s;
  const mz = -Math.cos(me.yaw) * f - Math.sin(me.yaw) * s;
  const len = Math.hypot(mx, mz);
  if (len > 0) {
    const sp = (keys.ShiftLeft && !zoomed ? PLAYER.sprint : zoomed ? PLAYER.speed * 0.5 : PLAYER.speed) * dt / len;
    moveAxis('x', mx * sp);
    moveAxis('z', mz * sp);
  }
  if (keys.Space && me.onGround) { me.vy = 7; me.onGround = false; }

  me.vy -= 20 * dt;
  const ground = groundAt(me.x, me.z, me.y);
  const ny = me.y + me.vy * dt;
  if (ny <= ground) { me.y = ground; me.vy = 0; me.onGround = true; }
  else if (me.vy > 0 && blocked(me.x, me.z, ny)) { me.vy = 0; } // Kopf an der Decke
  else { me.y = ny; me.onGround = false; }
  return len > 0 || !me.onGround;
}

function updateCamera(dt) {
  if (joined && !alive) {
    // Umfallen und zum Gegner schauen
    deathT += dt;
    const e = Math.min(1, deathT / 0.6);
    const ease = 1 - (1 - e) ** 3;
    const k = others.get(killerId);
    if (k && deathT > 0.7) {
      const dx = k.mesh.position.x - me.x, dz = k.mesh.position.z - me.z;
      me.yaw += angleDiff(Math.atan2(-dx, -dz), me.yaw) * Math.min(1, dt * 3);
      const pitchTo = Math.atan2(k.mesh.position.y + 1.2 - (me.y + 0.35), Math.hypot(dx, dz));
      me.pitch += (pitchTo - me.pitch) * Math.min(1, dt * 3);
    }
    camera.position.set(me.x, me.y + PLAYER.eye - (PLAYER.eye - 0.35) * ease, me.z);
    camera.rotation.set(me.pitch, me.yaw, ease * 0.8);
    $('deathCount').textContent = Math.max(0, Math.ceil((respawnAt - performance.now()) / 1000));
  } else {
    camera.position.set(me.x, me.y + PLAYER.eye, me.z);
    camera.rotation.set(me.pitch, me.yaw, 0);
  }
  const fov = zoomed ? FOV / WEAPONS[me.w].zoom : FOV;
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 20);
    camera.updateProjectionMatrix();
  }
}

function updateOthers(dt) {
  const k = 1 - Math.exp(-15 * dt);
  for (const o of others.values()) {
    const m = o.mesh, ud = m.userData;
    if (o.fall >= 0) {
      o.fall = Math.min(1, o.fall + dt * 2.5);
      const ease = 1 - (1 - o.fall) ** 2;
      ud.body.rotation.x = ease * 1.45;
      ud.body.position.y = ease * 0.2;
      continue;
    }
    const dx = o.tx - m.position.x, dz = o.tz - m.position.z;
    m.position.x += dx * k;
    m.position.y += (o.ty - m.position.y) * k;
    m.position.z += dz * k;
    m.rotation.y += angleDiff(o.tyaw, m.rotation.y) * k;
    const moving = Math.hypot(dx, dz) > 0.05;
    o.walk = moving ? o.walk + dt * 10 : 0;
    const swing = moving ? Math.sin(o.walk) * 0.6 : 0;
    ud.legL.rotation.x = swing;
    ud.legR.rotation.x = -swing;
  }
}

function updateEffects(dt, now) {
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
  for (let i = nades.length - 1; i >= 0; i--) {
    const n = nades[i];
    const idx = Math.floor((now - n.t0) / (1000 / 60));
    if (idx >= n.pts.length) { scene.remove(n.mesh); nades.splice(i, 1); continue; }
    n.mesh.position.set(...n.pts[idx]);
    n.mesh.rotation.x += dt * 12;
  }
  if (bangLight.intensity > 0) bangLight.intensity = Math.max(0, bangLight.intensity - dt * 300);
  if (flashLevel > 0) {
    const t = (now - flashStart) / flashDur;
    const op = t < 0.35 ? flashLevel : flashLevel * Math.max(0, 1 - (t - 0.35) / 0.65);
    $('flash').style.opacity = op;
    if (t >= 1) { flashLevel = 0; $('flash').style.opacity = 0; }
  }
}

// ---------- Hauptschleife ----------
const clock = new THREE.Clock();
let netTimer = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();
  const moving = joined ? updateMe(dt) : false;
  if (!joined) me.yaw += dt * 0.05; // langsamer Rundblick hinter dem Menü
  updateCamera(dt);

  if (joined && alive) {
    const W = WEAPONS[me.w];
    const wants = W.auto ? mouseDown : fireQueued;
    if (wants && me.reloading < 0 && me.ammo[me.w] > 0 && now >= me.switchUntil && now - me.lastShot >= W.interval) shoot(moving);
    fireQueued = false;
    netTimer += dt;
    if (netTimer >= 0.05) {
      netTimer = 0;
      send({ t: 'state', x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: me.pitch, w: me.w });
    }
  }
  viewModel.position.z += (-0.38 - viewModel.position.z) * Math.min(1, dt * 15);
  updateOthers(dt);
  updateEffects(dt, now);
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
