import {
  MAPS, setMap, PLAYER, WEAPONS, FLASH, ECHO, LOOT_TYPES, WIN_SCORE, RESPAWN_MS,
  wallDist, rayPlayer, blocked, groundAt, tryMove, simulateNade, flashStrength,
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
const HIP = new THREE.Vector3(0.2, -0.19, -0.38);
const ADS_POS = new THREE.Vector3(0, -0.125, -0.3);

// ---------- Spielzustand ----------
const others = new Map(); // id -> { p, mesh, tx, ty, tz, tyaw, walk, fall, crouch, light, xray }
const me = {
  x: 0, y: 8, z: 40, vy: 0, onGround: false, yaw: 0, pitch: -0.3, hp: PLAYER.hp, armor: 0,
  w: 0, ammo: WEAPONS.map((W) => W.mag), reloading: -1, lastShot: 0, switchUntil: 0,
  flashes: FLASH.count, kills: 0, deaths: 0, name: '', team: null, crouch: false, eyeH: PLAYER.eye, light: false,
};
const score = { red: 0, blue: 0 };
const teamBots = { red: true, blue: true };
const keys = {};
const tracers = [];
const nades = [];
const lootMeshes = new Map();
let mapIndex = -1, myId = null, joined = false, alive = false, locked = false, ws = null;
let mouseDown = false, rightDown = false, fireQueued = false, reloadToken = 0, reloadStart = 0;
let deathT = 0, killerId = null, respawnAt = 0;
let flashLevel = 0, flashStart = 0, flashDur = 1;
let echoReadyAt = 0, echoUntil = 0;
let adsT = 0, bobPhase = 0, stepTimer = 0, swayX = 0, swayY = 0, kickZ = 0, statusTimer = 0;

// ---------- Renderer & Licht ----------
const MAX_RATIO = Math.min(devicePixelRatio, 1.5);
let pixelRatio = MAX_RATIO;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // Map ist statisch: Schatten nur beim Map-Wechsel berechnen
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color();
scene.fog = new THREE.Fog(0xffffff, 50, 150);
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.05, 400);
camera.rotation.order = 'YXZ';
scene.add(camera);

const hemi = new THREE.HemisphereLight(0xffffff, 0x556677, 1.3);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
sun.position.set(25, 45, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.far = 140;
sun.shadow.bias = -0.0005;
scene.add(sun);
// Feste Anzahl Lichter: Ein-/Ausschalten nur über die Helligkeit, damit nichts neu kompiliert wird (kein Ruckeln)
const bangLight = new THREE.PointLight(0xffffff, 0, 30);
scene.add(bangLight);
const lampPool = Array.from({ length: 8 }, () => {
  const l = new THREE.PointLight(0xffd9a0, 0, 18, 1.5);
  scene.add(l);
  return l;
});
const torch = new THREE.SpotLight(0xfff2d6, 0, 45, 0.42, 0.5, 1.2);
torch.position.set(0.15, -0.1, 0);
torch.target.position.set(0, -0.15, -6);
camera.add(torch, torch.target);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(100, 50, 0x000000, 0x000000);
grid.material.transparent = true;
grid.position.y = 0.01;
scene.add(grid);

const world = new THREE.Group();
scene.add(world);
const BOX_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
const GLOW_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });
const ZONE_MAT = {
  red: new THREE.MeshBasicMaterial({ color: TEAM_COLOR.red, transparent: true, opacity: 0.25, depthWrite: false }),
  blue: new THREE.MeshBasicMaterial({ color: TEAM_COLOR.blue, transparent: true, opacity: 0.25, depthWrite: false }),
};

function colored(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}
function addMerged(list, mat, shadows) {
  if (!list.length) return;
  const mesh = new THREE.Mesh(mergeGeometries(list), mat);
  mesh.castShadow = mesh.receiveShadow = shadows;
  world.add(mesh);
  list.forEach((g) => g.dispose());
}

// Ganze Map in 1–3 Objekte zusammenfassen: sehr wenige Draw-Calls
function buildWorld(i) {
  if (i === mapIndex) return;
  mapIndex = i;
  setMap(i);
  const M = MAPS[i], T = M.theme;
  for (const c of [...world.children]) { world.remove(c); c.geometry?.dispose(); }

  scene.background.setHex(T.sky);
  scene.fog.color.setHex(T.fogColor ?? T.sky);
  scene.fog.near = T.fog[0];
  scene.fog.far = T.fog[1];
  hemi.intensity = T.hemi;
  sun.intensity = T.sun;
  sun.castShadow = T.sun > 0;
  const h = M.size / 2 + 6;
  Object.assign(sun.shadow.camera, { left: -h, right: h, top: h, bottom: -h });
  sun.shadow.camera.updateProjectionMatrix();
  ground.scale.set(M.size, M.size, 1);
  ground.material.color.setHex(T.ground);
  grid.visible = !!T.grid;
  grid.scale.setScalar(M.size / 100);
  grid.material.opacity = T.grid || 0;

  addMerged(M.boxes.filter((b) => !b.inv).map((b) =>
    colored(new THREE.BoxGeometry(b.w, b.h, b.d).toNonIndexed().translate(b.x, (b.y || 0) + b.h / 2, b.z), b.c)), BOX_MAT, true);
  const solid = [], glow = [];
  for (const d of M.deco) {
    const g = d.t === 's' ? new THREE.IcosahedronGeometry(d.r, 1) : new THREE.BoxGeometry(d.w, d.h, d.d).toNonIndexed();
    g.translate(d.x, d.y, d.z);
    (d.glow ? glow : solid).push(colored(g, d.c));
  }
  addMerged(solid, BOX_MAT, true);
  addMerged(glow, GLOW_MAT, false);
  for (const team of ['red', 'blue']) {
    const z = M.spawns[team][0].z;
    const zone = new THREE.Mesh(new THREE.PlaneGeometry(32, 6).rotateX(-Math.PI / 2), ZONE_MAT[team]);
    zone.position.set(0, 0.02, z);
    world.add(zone);
  }
  lampPool.forEach((l, k) => {
    const p = T.lamps?.[k];
    l.intensity = p ? 16 : 0;
    if (p) l.position.set(p[0], 2.85, p[1]);
  });
  renderer.shadowMap.needsUpdate = true;
  $('mapLabel').textContent = M.name;
  $('menuMap').textContent = `Aktuelle Map: ${M.name}`;
  if (!joined) {
    const [x, y, z, yaw, pitch] = M.view;
    Object.assign(me, { x, y, z, yaw, pitch });
  }
}

// ---------- Loot ----------
const LOOT_GEO = new THREE.BoxGeometry(0.5, 0.35, 0.5);
const LOOT_MAT = Object.fromEntries(Object.entries(LOOT_TYPES).map(([k, v]) =>
  [k, new THREE.MeshStandardMaterial({ color: v.color, emissive: v.color, emissiveIntensity: 0.45 })]));
function buildLoot(list) {
  for (const m of lootMeshes.values()) scene.remove(m);
  lootMeshes.clear();
  for (const l of list) {
    const m = new THREE.Mesh(LOOT_GEO, LOOT_MAT[l.type]);
    m.position.set(l.x, l.y + 0.45, l.z);
    m.userData.baseY = l.y + 0.45;
    m.visible = l.on;
    scene.add(m);
    lootMeshes.set(l.id, m);
  }
}

// ---------- Waffen in der Hand ----------
const viewModel = new THREE.Group();
viewModel.position.copy(HIP);
camera.add(viewModel);
const VM_MAT = {
  gun: new THREE.MeshStandardMaterial({ color: 0x24262b, metalness: 0.6, roughness: 0.4 }),
  accent: new THREE.MeshStandardMaterial({ color: 0x4a4f58, metalness: 0.3, roughness: 0.6 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.8 }),
  lamp: new THREE.MeshBasicMaterial({ color: 0xfff6d8 }),
};
// Teile: [breite, höhe, tiefe, x, y, z, material, rolle]
function fpGun(parts, muzzleZ) {
  const g = new THREE.Group();
  for (const [w, h, d, x, y, z, mat = 'gun', role] of parts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), VM_MAT[mat]);
    m.position.set(x, y, z);
    m.userData.base = m.position.clone();
    if (role) g.userData[role] = m;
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
  fpGun([[0.05, 0.07, 0.42, 0, 0, 0], [0.04, 0.1, 0.05, 0, -0.07, 0.08], [0.035, 0.1, 0.05, 0, -0.07, -0.07, 'accent', 'mag'],
    [0.03, 0.03, 0.14, 0, 0, -0.27], [0.03, 0.03, 0.03, 0.035, -0.01, -0.2, 'lamp', 'lens']], -0.35),
  fpGun([[0.07, 0.08, 0.34, 0, 0, 0], [0.05, 0.05, 0.3, 0, 0.012, -0.3], [0.04, 0.11, 0.05, 0, -0.08, 0.1],
    [0.065, 0.045, 0.18, 0, -0.06, -0.14, 'wood', 'mag'], [0.03, 0.03, 0.03, 0.045, -0.01, -0.22, 'lamp', 'lens']], -0.46),
  fpGun([[0.045, 0.06, 0.5, 0, 0, 0], [0.025, 0.025, 0.3, 0, 0, -0.38], [0.05, 0.05, 0.18, 0, 0.065, -0.02, 'accent'],
    [0.04, 0.1, 0.05, 0, -0.07, 0.12], [0.05, 0.07, 0.14, 0, -0.01, 0.3, 'wood'], [0.035, 0.07, 0.07, 0, -0.06, -0.06, 'accent', 'mag'],
    [0.03, 0.03, 0.03, 0.035, -0.01, -0.22, 'lamp', 'lens']], -0.54),
];
const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffdd66 }));
muzzleFlash.visible = false;
viewModel.add(muzzleFlash);

// ---------- Avatare (geteilte Geometrien und Materialien) ----------
const AV_GEO = {
  leg: new THREE.BoxGeometry(0.22, 0.9, 0.25).translate(0, -0.45, 0),
  torso: new THREE.BoxGeometry(0.7, 0.6, 0.4),
  head: new THREE.BoxGeometry(0.4, 0.4, 0.4),
  visor: new THREE.BoxGeometry(0.32, 0.1, 0.05),
  gun: new THREE.BoxGeometry(0.12, 0.12, 1).translate(0, 0, -0.5),
  shadow: new THREE.CircleGeometry(0.45, 16).rotateX(-Math.PI / 2),
  cone: new THREE.ConeGeometry(1.4, 9, 16, 1, true).rotateX(Math.PI / 2).translate(0, 0, -4.5),
};
const AV_MAT = {
  red: new THREE.MeshStandardMaterial({ color: TEAM_COLOR.red }),
  blue: new THREE.MeshStandardMaterial({ color: TEAM_COLOR.blue }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2b2d33 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xf0c8a0 }),
  shadow: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
  xray: new THREE.MeshBasicMaterial({ color: 0xff3b3b, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false }),
  cone: new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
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
  const xray = [];
  const part = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    body.add(m);
    const xm = new THREE.Mesh(geo, AV_MAT.xray); // Röntgen-Silhouette, sichtbar durch Wände
    xm.renderOrder = 10;
    xm.visible = false;
    m.add(xm);
    xray.push(xm);
    return m;
  };
  const legL = part(AV_GEO.leg, AV_MAT.dark, -0.13, 0.9, 0);
  const legR = part(AV_GEO.leg, AV_MAT.dark, 0.13, 0.9, 0);
  part(AV_GEO.torso, AV_MAT[p.team], 0, 1.2, 0);
  part(AV_GEO.head, AV_MAT.skin, 0, 1.65, 0);
  part(AV_GEO.visor, AV_MAT.dark, 0, 1.7, -0.21);
  const gun = part(AV_GEO.gun, AV_MAT.dark, 0.3, 1.3, -0.05);
  gun.scale.z = GUN_LEN[p.w || 0];
  const cone = new THREE.Mesh(AV_GEO.cone, AV_MAT.cone);
  cone.position.set(0.3, 1.3, -0.6);
  cone.visible = false;
  body.add(cone);
  const shadow = new THREE.Mesh(AV_GEO.shadow, AV_MAT.shadow);
  shadow.position.y = 0.02;
  root.add(shadow);
  const tag = nameSprite(p.bot ? `[BOT] ${p.name}` : p.name, TEAM_CSS[p.team]);
  tag.position.y = 2.2;
  root.add(tag);
  root.userData = { body, legL, legR, gun, tag, cone, xray };
  return root;
}

function addOther(p) {
  if (p.id === myId || others.has(p.id)) return;
  const mesh = makeAvatar(p);
  mesh.position.set(p.x, p.y, p.z);
  mesh.rotation.y = p.yaw;
  scene.add(mesh);
  const o = { p, mesh, tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw, walk: 0, fall: -1, crouch: false, light: false, xray: false };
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

function placeOther(o, p) {
  o.p.alive = true;
  setFallen(o, false);
  o.mesh.position.set(p.x, p.y, p.z);
  o.mesh.rotation.y = p.yaw;
  Object.assign(o, { tx: p.x, ty: p.y, tz: p.z, tyaw: p.yaw });
}

// ---------- Ton ----------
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
function noiseHit(vol, rate, lowpass = 0) {
  try {
    const a = audio();
    const src = a.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = rate;
    const gain = a.createGain();
    gain.gain.value = vol;
    let node = src;
    if (lowpass) {
      const f = a.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lowpass;
      node = node.connect(f);
    }
    node.connect(gain).connect(a.destination);
    src.start();
  } catch { /* kein Ton */ }
}
function tone(freq, vol, dur) {
  try {
    const a = audio();
    const osc = a.createOscillator();
    osc.frequency.value = freq;
    const gain = a.createGain();
    gain.gain.setValueAtTime(vol, a.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    osc.connect(gain).connect(a.destination);
    osc.start();
    osc.stop(a.currentTime + dur + 0.05);
  } catch { /* kein Ton */ }
}
const SHOT = [[0.8, 1.6, 0], [1.3, 0.9, 0], [1.2, 0.7, 0]];
const bang = (vol, w = 0) => noiseHit(vol * SHOT[w][0], SHOT[w][1]);
const footstep = () => noiseHit(0.12, 0.6, 500);
const click = () => noiseHit(0.15, 3.5, 3000);

// ---------- Effekte ----------
function tracer(a, b) {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([a, b]),
    new THREE.LineBasicMaterial({ color: 0xffee88, transparent: true }),
  );
  scene.add(line);
  tracers.push({ line, life: 0.08 });
}

function hitmarker(head) {
  const c = $('crosshair');
  c.classList.add(head ? 'head' : 'hit');
  noiseHit(0.12, 4, 6000);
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

let toastTimer = 0;
function toast(text) {
  $('toast').textContent = text;
  $('toast').style.opacity = 1;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').style.opacity = 0; }, 1600);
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
  bangLight.intensity = 80;
  const dist = Math.hypot(p[0] - me.x, p[2] - me.z);
  const k = joined && alive ? flashStrength(p, me) : 0;
  if (k <= 0) { bang(0.5 * Math.max(0.05, 1 - dist / 60), 1); return; }
  flashLevel = Math.min(1, k * 1.4);
  flashStart = performance.now();
  flashDur = 600 + 3400 * k;
  bang(0.9, 1);
  tone(3200, 0.06 * k, 0.5 + 3 * k);
}

function echo() {
  const now = performance.now();
  if (!alive) return;
  if (now < echoReadyAt) { toast(`Echo lädt noch ${Math.ceil((echoReadyAt - now) / 1000)} s`); return; }
  echoReadyAt = now + ECHO.cooldown;
  echoUntil = now + ECHO.duration;
  tone(900, 0.08, 0.6);
  setTimeout(() => tone(1400, 0.05, 0.5), 120);
  toast('Echo – Gegner in der Nähe markiert');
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
  $('hpText').textContent = `♥ ${Math.max(0, me.hp)}`;
  $('armor').style.width = clamp(me.armor, 0, 100) + '%';
  $('armorText').textContent = `🛡 ${Math.round(me.armor)}`;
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

function updateStatus(now) {
  const left = Math.ceil((echoReadyAt - now) / 1000);
  const echoTxt = now < echoUntil ? '<span class="ready">aktiv</span>' : left > 0 ? `${left} s` : '<span class="ready">bereit</span>';
  $('status').innerHTML = `<b>Q</b> Echo: ${echoTxt} &nbsp; <b>F</b> Lampe: ${me.light ? 'an' : 'aus'}<br>`
    + `<b>B</b> Bots im Team: ${me.team && teamBots[me.team] ? 'an' : 'aus'}${me.crouch ? ' &nbsp; <b>C</b> geduckt' : ''}`;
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
  fpModels.forEach((g, i) => { g.visible = i === me.w; });
}

function addFeedNode(...nodes) {
  const row = document.createElement('div');
  row.append(...nodes);
  $('feed').prepend(row);
  setTimeout(() => row.remove(), 5000);
  while ($('feed').children.length > 5) $('feed').lastChild.remove();
}
function coloredName(id) {
  const s = document.createElement('span');
  s.textContent = nameOf(id);
  s.style.color = TEAM_CSS[teamOf(id)];
  return s;
}
function addFeed(killerId, victimId, head, w) {
  addFeedNode(coloredName(killerId), document.createTextNode(`  [${WEAPONS[w]?.name ?? '?'}${head ? ' · Kopfschuss' : ''}]  `), coloredName(victimId));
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
    x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: 0, vy: 0, hp: PLAYER.hp, armor: 0, crouch: false,
    ammo: WEAPONS.map((W) => W.mag), reloading: -1, flashes: FLASH.count,
  });
  reloadToken++;
  alive = true;
  updateHud();
  updateOverlays();
}

function onMessage(ev) {
  const m = JSON.parse(ev.data);
  switch (m.t) {
    case 'lobby':
      $('cRed').textContent = `${m.red} Spieler · ${m.botsRed} Bots`;
      $('cBlue').textContent = `${m.blue} Spieler · ${m.botsBlue} Bots`;
      if (!joined) buildWorld(m.map);
      break;
    case 'welcome':
      myId = m.id;
      joined = true;
      buildWorld(m.map);
      buildLoot(m.loot);
      Object.assign(score, m.score);
      Object.assign(teamBots, m.bots);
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
      for (const [id, x, y, z, yaw, , w, flags] of m.p) {
        const o = others.get(id);
        if (!o) continue;
        Object.assign(o, { tx: x, ty: y, tz: z, tyaw: yaw, crouch: !!(flags & 1), light: !!(flags & 2) });
        if (o.p.w !== w) { o.p.w = w; o.mesh.userData.gun.scale.z = GUN_LEN[w] ?? 0.6; }
      }
      break;
    case 'shot': {
      const a = new THREE.Vector3(...m.o);
      a.y -= 0.3;
      for (const e of m.e) tracer(a, new THREE.Vector3(...e));
      const dist = Math.hypot(m.o[0] - me.x, m.o[2] - me.z);
      bang(0.25 * Math.max(0.04, 1 - dist / 70), m.w);
      break;
    }
    case 'hit':
      if (m.by === myId) hitmarker(m.head);
      if (m.id === myId) { me.hp = m.hp; me.armor = m.armor; flashDamage(); updateHud(); }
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
        mouseDown = rightDown = false;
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
      else if (others.get(m.id)) placeOther(others.get(m.id), m);
      break;
    case 'nade':
      spawnNade(m.o, m.v);
      break;
    case 'bang':
      onBang(m.p);
      break;
    case 'loot': {
      const mesh = lootMeshes.get(m.id);
      if (mesh) mesh.visible = m.on;
      if (m.by === myId) {
        Object.assign(me, { hp: m.hp, armor: m.armor, flashes: m.flashes });
        if (m.type === 'ammo') { me.ammo = WEAPONS.map((W) => W.mag); me.reloading = -1; reloadToken++; }
        toast(LOOT_TYPES[m.type].name);
        tone(880, 0.06, 0.15);
        setTimeout(() => tone(1320, 0.05, 0.2), 90);
        updateHud();
      }
      break;
    }
    case 'bots': {
      teamBots[m.team] = m.on;
      addFeedNode(coloredName(m.by), document.createTextNode(`  hat Bots in Team ${TEAM_NAME[m.team]} ${m.on ? 'eingeschaltet' : 'ausgeschaltet'}`));
      break;
    }
    case 'win':
      $('winText').textContent = `TEAM ${TEAM_NAME[m.team]} GEWINNT!`;
      $('winText').style.color = TEAM_CSS[m.team];
      $('winNext').textContent = `Nächste Map: ${MAPS[m.next].name} …`;
      show('win');
      break;
    case 'reset':
      buildWorld(m.map);
      buildLoot(m.loot);
      Object.assign(score, m.score);
      me.kills = me.deaths = 0;
      for (const p of m.players) {
        if (p.id === myId) applySpawn(p);
        else {
          const o = others.get(p.id);
          if (o) { o.p.kills = o.p.deaths = 0; placeOther(o, p); }
        }
      }
      updateScore();
      show('win', false);
      break;
  }
}

function join(team) {
  me.name = $('name').value.trim().slice(0, 16) || `Spieler${Math.floor(Math.random() * 1000)}`;
  me.team = team;
  me.light = !!MAPS[mapIndex]?.theme.dark;
  localStorage.setItem('arenaName', me.name);
  $('name').blur();
  send({ t: 'join', name: me.name, team, bots: $('botsOwn').checked });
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
  me.switchUntil = performance.now() + 350;
  kickZ = 0.15; // Waffe kommt von unten ins Bild
  if (me.ammo[i] <= 0) reload();
  updateHud();
  updateOverlays();
}

function reload() {
  const W = WEAPONS[me.w];
  if (me.reloading === me.w || me.ammo[me.w] === W.mag || !alive) return;
  me.reloading = me.w;
  reloadStart = performance.now();
  const token = ++reloadToken, w = me.w;
  setTimeout(() => { if (token === reloadToken) click(); }, W.reload * 0.3);
  setTimeout(() => { if (token === reloadToken) click(); }, W.reload * 0.72);
  setTimeout(() => {
    if (token !== reloadToken) return;
    me.ammo[w] = W.mag;
    me.reloading = -1;
    updateHud();
  }, W.reload);
  updateHud();
}

function shoot(moving) {
  const W = WEAPONS[me.w];
  me.lastShot = performance.now();
  me.ammo[me.w]--;
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  let spread = W.spread;
  if (W.scope) spread = adsT > 0.9 ? W.scopedSpread : W.spread;
  else if (adsT > 0.5) spread *= 0.45;
  if (moving) spread *= 1.6;
  if (!me.onGround) spread *= 2.5;
  if (me.crouch) spread *= 0.7;
  const dirs = [];
  for (let i = 0; i < W.pellets; i++) {
    const d = fwd.clone();
    d.x += (Math.random() - 0.5) * 2 * spread;
    d.y += (Math.random() - 0.5) * 2 * spread;
    d.z += (Math.random() - 0.5) * 2 * spread;
    dirs.push(d.normalize());
  }
  send({ t: 'shoot', w: me.w, d: dirs.map((d) => [d.x, d.y, d.z]) });

  camera.updateMatrixWorld();
  const o = [me.x, me.y + me.eyeH, me.z];
  const scoped = W.scope && adsT > 0.9;
  const start = scoped ? new THREE.Vector3(o[0], o[1] - 0.2, o[2]) : fpModels[me.w].userData.tip.getWorldPosition(new THREE.Vector3());
  for (const dir of dirs) {
    const d = [dir.x, dir.y, dir.z];
    let t = wallDist(o, d, W.range);
    for (const ot of others.values()) {
      if (ot.p.alive && ot.p.team !== me.team) {
        const q = ot.mesh.position;
        t = Math.min(t, rayPlayer(o, d, { x: q.x, y: q.y, z: q.z, crouch: ot.crouch }).t);
      }
    }
    tracer(start, new THREE.Vector3(...o).addScaledVector(dir, t));
  }

  muzzleFlash.position.copy(fpModels[me.w].userData.tip.position);
  muzzleFlash.visible = true;
  setTimeout(() => { muzzleFlash.visible = false; }, 40);
  kickZ += [0.04, 0.09, 0.12][me.w];
  const recoil = W.kick * (adsT > 0.5 ? 0.6 : 1) * (me.crouch ? 0.7 : 1);
  me.pitch = Math.min(1.5, me.pitch + recoil);
  me.yaw += (Math.random() - 0.5) * recoil * 0.6;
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
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'KeyR') reload();
  if (e.code === 'KeyG') throwFlash();
  if (e.code === 'KeyQ') echo();
  if (e.code === 'KeyJ') fireQueued = true;
  if (e.code === 'KeyF') { me.light = !me.light; click(); }
  if (e.code === 'KeyB') send({ t: 'bots', on: !teamBots[me.team] });
  if (e.code.startsWith('Digit')) selectWeapon(Number(e.code.slice(5)) - 1);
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
  if (e.button === 2) rightDown = true;
});
addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseDown = false;
  if (e.button === 2) rightDown = false;
});
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('wheel', (e) => {
  if (!joined || !alive) return;
  selectWeapon((me.w + (e.deltaY > 0 ? 1 : WEAPONS.length - 1)) % WEAPONS.length);
});
const zoomNow = () => 1 + (WEAPONS[me.w].ads - 1) * adsT;
addEventListener('mousemove', (e) => {
  if (!locked || !alive) return;
  const s = 0.0022 / zoomNow();
  me.yaw -= e.movementX * s;
  me.pitch = clamp(me.pitch - e.movementY * s, -1.5, 1.5);
  swayX = clamp(swayX - e.movementX * 0.00006, -0.02, 0.02);
  swayY = clamp(swayY + e.movementY * 0.00006, -0.02, 0.02);
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  if (!locked) mouseDown = rightDown = false;
  updateOverlays();
});
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = rightDown = false; });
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
function updateMe(dt) {
  if (!alive) return { moving: false, sprint: false };
  const zoom = zoomNow();
  const look = 2.2 * dt / zoom;
  if (keys.ArrowLeft) me.yaw += look;
  if (keys.ArrowRight) me.yaw -= look;
  if (keys.ArrowUp) me.pitch = clamp(me.pitch + look * 0.75, -1.5, 1.5);
  if (keys.ArrowDown) me.pitch = clamp(me.pitch - look * 0.75, -1.5, 1.5);

  // Ducken (Aufstehen nur, wenn Platz über dem Kopf ist)
  if (keys.KeyC) me.crouch = true;
  else if (me.crouch && !blocked(me.x, me.z, me.y)) me.crouch = false;
  const h = me.crouch ? PLAYER.crouchHeight : PLAYER.height;
  me.eyeH += ((me.crouch ? PLAYER.crouchEye : PLAYER.eye) - me.eyeH) * Math.min(1, dt * 12);

  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const mx = -Math.sin(me.yaw) * f + Math.cos(me.yaw) * s;
  const mz = -Math.cos(me.yaw) * f - Math.sin(me.yaw) * s;
  const len = Math.hypot(mx, mz);
  const firing = mouseDown || keys.KeyJ;
  const sprint = keys.ShiftLeft && f > 0 && !me.crouch && adsT < 0.3 && !firing && me.reloading < 0;
  if (len > 0) {
    const speed = me.crouch ? PLAYER.crouchSpeed : sprint ? PLAYER.sprint : adsT > 0.5 ? PLAYER.speed * 0.6 : PLAYER.speed;
    const sp = speed * dt / len;
    tryMove(me, 'x', mx * sp, h);
    tryMove(me, 'z', mz * sp, h);
  }
  if (keys.Space && me.onGround && !me.crouch) { me.vy = 7; me.onGround = false; }

  me.vy -= 20 * dt;
  const ground = groundAt(me.x, me.z, me.y);
  const ny = me.y + me.vy * dt;
  if (ny <= ground) {
    if (!me.onGround && me.vy < -9) footstep();
    me.y = ground; me.vy = 0; me.onGround = true;
  } else if (me.vy > 0 && blocked(me.x, me.z, ny, PLAYER.radius, h)) me.vy = 0;
  else { me.y = ny; me.onGround = false; }

  const moving = len > 0 && me.onGround;
  if (moving && !me.crouch) {
    stepTimer -= dt;
    if (stepTimer <= 0) { footstep(); stepTimer = sprint ? 0.3 : 0.45; }
  }
  return { moving: len > 0 || !me.onGround, sprint, walking: moving };
}

function updateCamera(dt) {
  if (joined && !alive) {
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
    camera.position.set(me.x, me.y + me.eyeH - (me.eyeH - 0.35) * ease, me.z);
    camera.rotation.set(me.pitch, me.yaw, ease * 0.8);
    $('deathCount').textContent = Math.max(0, Math.ceil((respawnAt - performance.now()) / 1000));
  } else {
    camera.position.set(me.x, me.y + me.eyeH, me.z);
    camera.rotation.set(me.pitch, me.yaw, 0);
  }
  const fov = FOV / zoomNow();
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

// Waffe: Zielen, Laufbewegung, Schwanken, Rückstoß, Nachladeanimation
function updateViewModel(dt, now, mv) {
  const W = WEAPONS[me.w];
  const aiming = joined && alive && (rightDown || keys.KeyK) && me.reloading < 0 && !mv.sprint;
  adsT = clamp(adsT + (aiming ? dt : -dt) * 7, 0, 1);
  const scoped = !!W.scope && adsT > 0.9;
  document.body.classList.toggle('scoped', scoped);
  viewModel.visible = joined && alive && !scoped;
  if (!viewModel.visible) return;

  if (mv.walking) bobPhase += dt * (mv.sprint ? 13 : me.crouch ? 6 : 9);
  const bob = (1 - adsT * 0.85) * (me.crouch ? 0.5 : 1) * (mv.walking ? 1 : 0.15);
  const decay = Math.exp(-8 * dt);
  swayX *= decay;
  swayY *= decay;
  kickZ *= Math.exp(-14 * dt);

  let rl = 0;
  const model = fpModels[me.w];
  const mag = model.userData.mag;
  if (me.reloading >= 0) {
    const t = clamp((now - reloadStart) / W.reload, 0, 1);
    rl = Math.sin(t * Math.PI);
    if (mag) {
      let off = 0;
      if (t > 0.2 && t < 0.45) off = (t - 0.2) / 0.25;
      else if (t >= 0.45 && t < 0.6) off = 1;
      else if (t >= 0.6 && t < 0.8) off = 1 - (t - 0.6) / 0.2;
      mag.position.y = mag.userData.base.y - off * 0.25;
      mag.visible = !(t > 0.45 && t < 0.6);
    }
  } else if (mag) {
    mag.position.copy(mag.userData.base);
    mag.visible = true;
  }
  model.userData.lens.material = me.light ? VM_MAT.lamp : VM_MAT.accent;

  const base = HIP.clone().lerp(ADS_POS, adsT);
  viewModel.position.set(
    base.x + Math.sin(bobPhase) * 0.012 * bob + swayX,
    base.y - Math.abs(Math.cos(bobPhase)) * 0.01 * bob + swayY - rl * 0.07,
    base.z + kickZ,
  );
  const sprintT = mv.sprint ? 1 : 0;
  viewModel.rotation.set(-rl * 0.3 - sprintT * 0.25, sprintT * 0.6, rl * 0.5);
}

function updateOthers(dt, now) {
  const k = 1 - Math.exp(-15 * dt);
  const echoOn = now < echoUntil;
  for (const o of others.values()) {
    const m = o.mesh, ud = m.userData;
    const showX = echoOn && o.p.alive && o.p.team !== me.team && Math.hypot(m.position.x - me.x, m.position.z - me.z) < ECHO.radius;
    if (showX !== o.xray) { o.xray = showX; ud.xray.forEach((x) => { x.visible = showX; }); }
    ud.cone.visible = o.light && o.p.alive;
    if (o.fall >= 0) {
      o.fall = Math.min(1, o.fall + dt * 2.5);
      const ease = 1 - (1 - o.fall) ** 2;
      ud.body.rotation.x = ease * 1.45;
      ud.body.position.y = ease * 0.2;
      continue;
    }
    ud.body.scale.y += ((o.crouch ? 0.7 : 1) - ud.body.scale.y) * k;
    const dx = o.tx - m.position.x, dz = o.tz - m.position.z;
    m.position.x += dx * k;
    m.position.y += (o.ty - m.position.y) * k;
    m.position.z += dz * k;
    m.rotation.y += angleDiff(o.tyaw, m.rotation.y) * k;
    const moving = Math.hypot(dx, dz) > 0.05;
    o.walk = moving ? o.walk + dt * (o.crouch ? 6 : 10) : 0;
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
  if (bangLight.intensity > 0) bangLight.intensity = Math.max(0, bangLight.intensity - dt * 400);
  if (flashLevel > 0) {
    const t = (now - flashStart) / flashDur;
    const op = t < 0.35 ? flashLevel : flashLevel * Math.max(0, 1 - (t - 0.35) / 0.65);
    $('flash').style.opacity = op;
    if (t >= 1) { flashLevel = 0; $('flash').style.opacity = 0; }
  }
  for (const m of lootMeshes.values()) {
    if (!m.visible) continue;
    m.rotation.y += dt * 1.5;
    m.position.y = m.userData.baseY + Math.sin(now / 400 + m.position.x) * 0.08;
  }
  torch.intensity = joined && alive && me.light ? 140 : 0;
}

// Automatische Auflösung: bei niedriger Bildrate etwas runter, sonst wieder hoch
let frames = 0, fpsTime = 0;
function adaptResolution(rawDt) {
  frames++;
  fpsTime += rawDt;
  if (fpsTime < 2) return;
  const fps = frames / fpsTime;
  frames = 0;
  fpsTime = 0;
  if (document.hidden) return;
  if (fps < 45 && pixelRatio > 0.6) pixelRatio = Math.max(0.6, pixelRatio - 0.2);
  else if (fps > 58 && pixelRatio < MAX_RATIO) pixelRatio = Math.min(MAX_RATIO, pixelRatio + 0.1);
  else return;
  renderer.setPixelRatio(pixelRatio);
}

// ---------- Hauptschleife ----------
const clock = new THREE.Clock();
let netTimer = 0;
renderer.setAnimationLoop(() => {
  const raw = clock.getDelta();
  const dt = Math.min(raw, 0.05);
  const now = performance.now();
  adaptResolution(raw);
  const mv = joined ? updateMe(dt) : { moving: false, sprint: false, walking: false };
  if (!joined) me.yaw += dt * 0.05;
  updateViewModel(dt, now, mv);
  updateCamera(dt);

  if (joined && alive) {
    const W = WEAPONS[me.w];
    const wants = W.auto ? (mouseDown || keys.KeyJ || fireQueued) : fireQueued;
    if (wants && !mv.sprint && me.reloading < 0 && me.ammo[me.w] > 0 && now >= me.switchUntil && now - me.lastShot >= W.interval) shoot(mv.moving);
    else if (wants && me.ammo[me.w] <= 0 && me.reloading < 0) reload();
    fireQueued = false;
    netTimer += dt;
    if (netTimer >= 0.05) {
      netTimer = 0;
      send({ t: 'state', x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: me.pitch, w: me.w, c: me.crouch, f: me.light });
    }
    statusTimer -= dt;
    if (statusTimer <= 0) { statusTimer = 0.25; updateStatus(now); }
  }
  updateOthers(dt, now);
  updateEffects(dt, now);
  renderer.render(scene, camera);
});

// ---------- Verbinden ----------
buildWorld(0);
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
