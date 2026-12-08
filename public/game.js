import {
  MAPS, setMap, PLAYER, WEAPONS, FLASH, ECHO, LOOT_TYPES, RESPAWN_MS,
  COINS, CARRIERS, SHOP, DIFFICULTY, ROUND_MIN, SHIELD, VEHICLES, ROCKET, MG, terrain, KNIFE, HELMET, EQUIP, BOMBER, EGG, killName,
  wallDist, rayPlayer, blocked, groundAt, tryMove, simulateNade, flashStrength,
} from './shared.js';

// ---------- Profil (Münzen und Käufe bleiben im Browser gespeichert) ----------
const PROFILE_KEY = 'arenaProfile';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}'); } catch { /* neu */ }
const prof = Object.assign({ coins: COINS.start, weapons: [0], carriers: [0], medkits: 0, flashUp: 0, primary: -1, carrier: 0, shield: false, useShield: false, equip: [], helmet: false, eggs: 0 }, saved);
const saveProf = () => localStorage.setItem(PROFILE_KEY, JSON.stringify(prof));
const fmtTime = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
const step = (pct, text) => { $('bar').style.width = pct + '%'; $('loadText').textContent = text; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

// ---------- Laden ----------
step(10, 'Lade 3D-Engine …');
const THREE = await import('three');
const [{ mergeGeometries }, { EffectComposer }, { RenderPass }, { UnrealBloomPass }, { GTAOPass }, { OutputPass }, { Sky }, { RoomEnvironment }] = await Promise.all([
  import('three/addons/utils/BufferGeometryUtils.js'),
  import('three/addons/postprocessing/EffectComposer.js'),
  import('three/addons/postprocessing/RenderPass.js'),
  import('three/addons/postprocessing/UnrealBloomPass.js'),
  import('three/addons/postprocessing/GTAOPass.js'),
  import('three/addons/postprocessing/OutputPass.js'),
  import('three/addons/objects/Sky.js'),
  import('three/addons/environments/RoomEnvironment.js'),
]);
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
  slots: [0], medkits: 0, kit: null,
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
let myVote = -1, roundEndAt = 0;
let lobbyState = { map: 0, running: false, left: 0, at: 0, votes: MAPS.map(() => 0), diff: 1, len: 1 };
// Fahrzeuge: id -> { v, mesh, turret, barrel, tx, ty, tz, tyaw, ttyaw, ttp }
const vehs = new Map();
let myVeh = null, rocketQueued = false, stunUntil = 0, stunMs = 1000;
const drive = { vF: 0, vL: 0, vy: 0, yawRate: 0, steer: 0, acc: 0, land: 0, yaw: 0, lastRocket: 0, mg: 100, mgReady: 0 };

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
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.05, 700);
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
// ---------- Grafik: Nachbearbeitung, Himmel, Umgebungslicht ----------
const GFX = ['Niedrig', 'Mittel', 'Hoch'];
let gfx = clamp(Number(localStorage.getItem('arenaGfx') ?? 2), 0, 2);
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }));
composer.setPixelRatio(pixelRatio);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight); // Umgebungsschatten in Ecken und Fugen
composer.addPass(gtao);
// Leuchten nur für sehr helle Dinge (Mündungsfeuer, Explosion, Lampen) – nicht für den Himmel
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.4, 0.35, 3.5);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const sky = new Sky();
sky.scale.setScalar(600);
Object.assign(sky.material.uniforms.turbidity, { value: 6 });
sky.material.uniforms.rayleigh.value = 1.4;
sky.material.uniforms.mieCoefficient.value = 0.004;
sky.material.uniforms.mieDirectionalG.value = 0.8;
sky.material.uniforms.sunPosition.value.copy(sun.position).normalize();
scene.add(sky);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;
function applyGfx() {
  gtao.enabled = gfx >= 2;
  bloom.enabled = gfx >= 1;
  sun.castShadow = (MAPS[mapIndex]?.theme.sun ?? 1) > 0 && gfx > 0;
  renderer.shadowMap.needsUpdate = true;
}

// Feste Anzahl Lichter: Ein-/Ausschalten nur über die Helligkeit, damit nichts neu kompiliert wird (kein Ruckeln)
const bangLight = new THREE.PointLight(0xffffff, 0, 30);
scene.add(bangLight);
const lampPool = Array.from({ length: 8 }, () => {
  const l = new THREE.PointLight(0xffd9a0, 0, 18, 1.5);
  scene.add(l);
  return l;
});
const torch = new THREE.SpotLight(0xfff2d6, 0, 85, 0.62, 0.45, 1.0);
torch.position.set(0.15, -0.1, 0);
torch.target.position.set(0, -0.15, -6);
camera.add(torch, torch.target);

const FLAT_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const GROUND_MAT = new THREE.MeshStandardMaterial({ roughness: 0.95 });
const TERRAIN_MAT = new THREE.MeshStandardMaterial({ roughness: 0.95, vertexColors: true, flatShading: true });
const ground = new THREE.Mesh(FLAT_GEO, GROUND_MAT);
ground.receiveShadow = true;
// Höhenfeld als Gelände (Berge): Farbe nach Höhe – Weg, Gras, Fels, Schnee
function terrainGeo(M) {
  const seg = M.size > 200 ? 200 : 120, b = M.theme.bands || [3.2, 10, 17], g = new THREE.PlaneGeometry(M.size, M.size, seg, seg).rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = M.height(pos.getX(i), pos.getZ(i));
    pos.setY(i, h);
    c.setHex(h < b[0] ? 0x9a8a62 : h < b[1] ? 0x5f7d3e : h < b[2] ? 0x7c776e : 0xe9eef2);
    c.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
scene.add(ground);
const grid = new THREE.GridHelper(100, 50, 0x000000, 0x000000);
grid.material.transparent = true;
grid.position.y = 0.01;
scene.add(grid);

const world = new THREE.Group();
scene.add(world);
// Detail-Textur (hell, damit die Farben erhalten bleiben): Körnung und Flecken, auch als Relief
function noiseTex(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 215 + (Math.random() - 0.5) * 50;
    img.data.set([v, v, v, 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  for (let k = 0; k < 70; k++) {
    const d = Math.random() < 0.5 ? 0 : 255;
    g.fillStyle = `rgba(${d},${d},${d},0.05)`;
    g.beginPath();
    g.arc(Math.random() * size, Math.random() * size, 6 + Math.random() * 30, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const DETAIL = noiseTex();
const GROUND_TEX = DETAIL.clone();
GROUND_TEX.needsUpdate = true;
GROUND_MAT.map = GROUND_TEX;
TERRAIN_MAT.map = GROUND_TEX;
GROUND_MAT.bumpMap = TERRAIN_MAT.bumpMap = GROUND_TEX;
const BOX_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, map: DETAIL, bumpMap: DETAIL, bumpScale: 0.8 });
const GLOW_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });
GLOW_MAT.color.setScalar(6); // Lampen leuchten (Bloom)
// Textur-Koordinaten aus der Weltposition: Textur hat überall dieselbe Größe, egal wie groß der Quader ist
function worldUV(g, s = 0.5) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * s, y = p.getY(i) * s, z = p.getZ(i) * s;
    if (Math.abs(n.getX(i)) > 0.5) uv.setXY(i, z, y);
    else if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, x, z);
    else uv.setXY(i, x, y);
  }
  return g;
}

// Rauch und Staub (weiche Sprites, die aufsteigen und verblassen)
const SMOKE_TEX = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const puffs = [];
function puff(p, n, size, color, life, rise) {
  for (let k = 0; k < n && puffs.length < 140; k++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: SMOKE_TEX, color, transparent: true, depthWrite: false, opacity: 0.7 }));
    s.position.set(p[0] + (Math.random() - 0.5) * size, p[1] + Math.random() * size * 0.4, p[2] + (Math.random() - 0.5) * size);
    scene.add(s);
    puffs.push({ s, t: 0, life: life * (0.7 + Math.random() * 0.6), size, vy: rise * (0.5 + Math.random()), vx: (Math.random() - 0.5) * size, vz: (Math.random() - 0.5) * size });
  }
}
function updatePuffs(dt) {
  for (let i = puffs.length - 1; i >= 0; i--) {
    const q = puffs[i];
    q.t += dt;
    const k = q.t / q.life;
    if (k >= 1) { scene.remove(q.s); q.s.material.dispose(); puffs.splice(i, 1); continue; }
    q.s.position.x += q.vx * dt;
    q.s.position.y += q.vy * dt;
    q.s.position.z += q.vz * dt;
    q.s.scale.setScalar(q.size * (0.6 + k * 1.6));
    q.s.material.opacity = 0.7 * (1 - k);
  }
}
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
  for (const L of M.ladders || []) addLadder(L);

  scene.background.setHex(T.sky);
  scene.fog.color.setHex(T.fogColor ?? T.sky);
  scene.fog.near = T.fog[0];
  scene.fog.far = T.fog[1];
  hemi.intensity = T.hemi;
  sun.intensity = T.sun;
  sky.visible = !T.dark;
  scene.environmentIntensity = T.dark ? 0.05 : 0.35;
  GROUND_TEX.repeat.set(M.size / 3, M.size / 3);
  applyGfx();
  const h = M.size / 2 + 6;
  Object.assign(sun.shadow.camera, { left: -h, right: h, top: h, bottom: -h });
  sun.shadow.camera.updateProjectionMatrix();
  if (ground.geometry !== FLAT_GEO) ground.geometry.dispose();
  if (M.height) {
    ground.geometry = terrainGeo(M);
    ground.material = TERRAIN_MAT;
    ground.scale.set(1, 1, 1);
  } else {
    ground.geometry = FLAT_GEO;
    ground.material = GROUND_MAT;
    ground.scale.set(M.size, 1, M.size);
  }
  GROUND_MAT.color.setHex(T.ground);
  buildVehicles([]);
  clearCraters();
  grid.visible = !!T.grid;
  grid.scale.setScalar(M.size / 100);
  grid.material.opacity = T.grid || 0;

  addMerged(M.boxes.filter((b) => !b.inv).map((b) =>
    worldUV(colored(new THREE.BoxGeometry(b.w, b.h, b.d).toNonIndexed().translate(b.x, (b.y || 0) + b.h / 2, b.z), b.c))), BOX_MAT, true);
  const solid = [], glow = [];
  for (const d of M.deco) {
    const g = d.t === 's' ? new THREE.IcosahedronGeometry(d.r, 1) : new THREE.BoxGeometry(d.w, d.h, d.d).toNonIndexed();
    g.translate(d.x, d.y, d.z);
    (d.glow ? glow : solid).push(worldUV(colored(g, d.c)));
  }
  addMerged(solid, BOX_MAT, true);
  addMerged(glow, GLOW_MAT, false);
  for (const team of ['red', 'blue']) {
    const z = M.spawns[team][0].z;
    const zone = new THREE.Mesh(new THREE.PlaneGeometry(32, 6).rotateX(-Math.PI / 2), ZONE_MAT[team]);
    zone.position.set(0, (M.floor ?? terrain(0, z)) + 0.05, z);
    world.add(zone);
  }
  lampPool.forEach((l, k) => {
    const p = T.lamps?.[k];
    l.intensity = p ? 16 : 0;
    if (p) l.position.set(p[0], 2.85, p[1]);
  });
  renderer.shadowMap.needsUpdate = true;
  $('mapLabel').textContent = M.name;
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
// Reihenfolge wie WEAPONS: Pistole, MP, Schrotflinte, Sturmgewehr, Scharfschütze
const fpModels = [
  fpGun([[0.04, 0.06, 0.2, 0, 0, 0], [0.036, 0.1, 0.045, 0, -0.07, 0.05], [0.03, 0.08, 0.035, 0, -0.085, 0.05, 'accent', 'mag'],
    [0.025, 0.025, 0.025, 0, -0.04, -0.06, 'lamp', 'lens']], -0.11),
  fpGun([[0.055, 0.07, 0.3, 0, 0, 0], [0.03, 0.03, 0.08, 0, 0, -0.19], [0.035, 0.13, 0.04, 0, -0.1, -0.04, 'accent', 'mag'],
    [0.04, 0.09, 0.05, 0, -0.07, 0.09], [0.03, 0.03, 0.03, 0.035, -0.01, -0.14, 'lamp', 'lens']], -0.23),
];
fpModels.push(...[
  fpGun([[0.05, 0.07, 0.42, 0, 0, 0], [0.04, 0.1, 0.05, 0, -0.07, 0.08], [0.035, 0.1, 0.05, 0, -0.07, -0.07, 'accent', 'mag'],
    [0.03, 0.03, 0.14, 0, 0, -0.27], [0.03, 0.03, 0.03, 0.035, -0.01, -0.2, 'lamp', 'lens']], -0.35),
  fpGun([[0.07, 0.08, 0.34, 0, 0, 0], [0.05, 0.05, 0.3, 0, 0.012, -0.3], [0.04, 0.11, 0.05, 0, -0.08, 0.1],
    [0.065, 0.045, 0.18, 0, -0.06, -0.14, 'wood', 'mag'], [0.03, 0.03, 0.03, 0.045, -0.01, -0.22, 'lamp', 'lens']], -0.46),
  fpGun([[0.045, 0.06, 0.5, 0, 0, 0], [0.025, 0.025, 0.3, 0, 0, -0.38], [0.05, 0.05, 0.18, 0, 0.065, -0.02, 'accent'],
    [0.04, 0.1, 0.05, 0, -0.07, 0.12], [0.05, 0.07, 0.14, 0, -0.01, 0.3, 'wood'], [0.035, 0.07, 0.07, 0, -0.06, -0.06, 'accent', 'mag'],
    [0.03, 0.03, 0.03, 0.035, -0.01, -0.22, 'lamp', 'lens']], -0.54),
]);
// alte Reihenfolge war Sturmgewehr, Schrotflinte, Scharfschütze → umsortieren
[fpModels[2], fpModels[3]] = [fpModels[3], fpModels[2]];
fpModels.push(
  fpGun([], 0), // Panzer-MG (kein eigenes Modell)
  fpGun([[0.11, 0.11, 0.8, 0, 0.02, -0.1], [0.13, 0.13, 0.08, 0, 0.02, -0.5, 'accent'], [0.04, 0.1, 0.05, 0, -0.08, 0.02], [0.05, 0.06, 0.12, 0.07, 0.06, -0.05, 'accent'],
    [0.08, 0.08, 0.18, 0, 0.02, -0.55, 'wood', 'mag'], [0.03, 0.03, 0.03, 0.06, -0.01, -0.3, 'lamp', 'lens']], -0.62), // Raketenwerfer
  fpGun([[0.06, 0.06, 0.45, 0, 0, -0.05], [0.09, 0.2, 0.09, 0, -0.06, 0.12, 'accent', 'mag'], [0.04, 0.1, 0.05, 0, -0.08, 0.02], [0.03, 0.03, 0.12, 0, 0.01, -0.32],
    [0.03, 0.03, 0.03, 0.04, -0.03, -0.25, 'lamp', 'lens']], -0.4), // Flammenwerfer
  fpGun([[0.012, 0.035, 0.22, 0, 0, -0.08, 'accent'], [0.03, 0.04, 0.11, 0, -0.005, 0.08, 'wood'], [0.06, 0.012, 0.02, 0, 0, 0.02], [0.01, 0.01, 0.01, 0, 0, 0.1, 'lamp', 'lens']], -0.2), // Messer
);
const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(10, 7, 2.5) }));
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
  cone: new THREE.ConeGeometry(3.4, 15, 16, 1, true).rotateX(Math.PI / 2).translate(0, 0, -7.5),
  shield: new THREE.BoxGeometry(0.85, 1.45, 0.08),
  helmet: new THREE.BoxGeometry(0.46, 0.16, 0.48),
};
const AV_MAT = {
  red: new THREE.MeshStandardMaterial({ color: TEAM_COLOR.red }),
  blue: new THREE.MeshStandardMaterial({ color: TEAM_COLOR.blue }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2b2d33 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xf0c8a0 }),
  shield: new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.7, roughness: 0.35 }),
  helmet: new THREE.MeshStandardMaterial({ color: 0x4d5236, roughness: 0.8 }),
  shadow: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
  cone: new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
};
const GUN_LEN = [0.35, 0.5, 0.5, 0.6, 0.85, 0.6, 1.0, 0.7, 0.25];
// Echo: Umrisse liegen auf Ebene 1 und werden nur im Echo-Durchgang gezeichnet (durch Wände sichtbar)
const OUTLINE = {
  enemy: new THREE.MeshBasicMaterial({ color: 0xff2020, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false }),
  mate: new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false }),
  fill: new THREE.MeshBasicMaterial({ color: 0x3a3a3a, depthTest: false, depthWrite: false, fog: false }),
};
const ECHO_GREY = new THREE.MeshLambertMaterial({ color: 0x9a9a9a });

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
    const hull = new THREE.Mesh(geo, OUTLINE[p.team === me.team ? 'mate' : 'enemy']);
    hull.scale.setScalar(1.18);
    hull.renderOrder = 10;
    const fill = new THREE.Mesh(geo, OUTLINE.fill);
    fill.renderOrder = 11;
    for (const x of [hull, fill]) { x.layers.set(1); x.visible = false; m.add(x); xray.push(x); }
    return m;
  };
  const legL = part(AV_GEO.leg, AV_MAT.dark, -0.13, 0.9, 0);
  const legR = part(AV_GEO.leg, AV_MAT.dark, 0.13, 0.9, 0);
  part(AV_GEO.torso, AV_MAT[p.team], 0, 1.2, 0);
  part(AV_GEO.head, AV_MAT.skin, 0, 1.65, 0);
  part(AV_GEO.visor, AV_MAT.dark, 0, 1.7, -0.21);
  if (p.hm) part(AV_GEO.helmet, AV_MAT.helmet, 0, 1.86, 0.02);
  const gun = part(AV_GEO.gun, AV_MAT.dark, 0.3, 1.3, -0.05);
  gun.scale.z = GUN_LEN[p.w || 0] ?? 0.6;
  if (p.sh) part(AV_GEO.shield, AV_MAT.shield, 0, 1.05, -0.5);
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
const SHOT = [[0.6, 1.9], [0.6, 1.75], [1.3, 0.9], [0.8, 1.6], [1.2, 0.7]];
const bang = (vol, w = 0) => noiseHit(vol * (SHOT[w] ?? SHOT[0])[0], (SHOT[w] ?? SHOT[0])[1]);
const footstep = () => noiseHit(0.12, 0.6, 500);
const click = () => noiseHit(0.15, 3.5, 3000);

// ---------- Effekte ----------
function tracer(a, b) {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([a, b]),
    new THREE.LineBasicMaterial({ color: new THREE.Color(6, 5, 2.4), transparent: true }),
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
const NADE_KIND = { frag: new THREE.MeshStandardMaterial({ color: 0x2f3a2a }), gas: new THREE.MeshStandardMaterial({ color: 0x9bb83a }), egg: new THREE.MeshStandardMaterial({ color: 0xf3ead8 }) };
const EGG_GEO = new THREE.SphereGeometry(0.07, 10, 8).scale(1, 1.3, 1);
function spawnNade(o, v, k, n) {
  const mesh = new THREE.Mesh(k === 'egg' ? EGG_GEO : NADE_GEO, NADE_KIND[k] || NADE_MAT);
  scene.add(mesh);
  const pts = simulateNade(o, v);
  nades.push({ mesh, pts: n !== undefined ? pts.slice(0, n + 1) : pts, t0: performance.now() });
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
  toast('Echo');
}

// Echo-Bild: Welt grau, danach Umrisse (Gegner rot, Team weiß) durch Wände darüber
const ECHO_BG = new THREE.Color(0x5c5c5c);
function renderEcho() {
  const bg = scene.background, fogColor = scene.fog.color.getHex();
  scene.background = ECHO_BG;
  scene.fog.color.setHex(0x5c5c5c);
  scene.overrideMaterial = ECHO_GREY;
  for (const o of others.values()) o.mesh.userData.tag.visible = false;
  renderer.render(scene, camera);
  scene.overrideMaterial = null;
  scene.background = null;
  renderer.autoClear = false;
  renderer.clearDepth();
  camera.layers.set(1);
  renderer.render(scene, camera);
  camera.layers.set(0);
  renderer.autoClear = true;
  scene.background = bg;
  scene.fog.color.setHex(fogColor);
  for (const o of others.values()) o.mesh.userData.tag.visible = o.fall < 0;
}

// ---------- HUD ----------
const nameOf = (id) => (id === myId ? me.name : id === 0 ? '💥' : others.get(id)?.p.name ?? '?');
const teamOf = (id) => (id === myId ? me.team : others.get(id)?.p.team ?? 'red');

function buildWeaponUi() {
  $('weapons').replaceChildren();
  $('deathWeapons').replaceChildren();
  me.slots.forEach((w, n) => {
    const slot = document.createElement('div');
    slot.className = 'slot';
    slot.id = `slot${n}`;
    $('weapons').append(slot);
    const btn = document.createElement('button');
    btn.textContent = `${n + 1} ${WEAPONS[w].name}`;
    btn.onclick = (e) => { e.stopPropagation(); selectWeapon(w); };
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
  $('armor').style.width = clamp(me.armor / Math.max(100, CARRIERS[me.kit?.carrier ?? 0].armor) * 100, 0, 100) + '%';
  $('armorText').textContent = `🛡 ${Math.round(me.armor)}`;
  me.slots.forEach((i, n) => {
    const W = WEAPONS[i];
    const slot = $(`slot${n}`);
    if (!slot) return;
    slot.className = i === me.w ? 'slot active' : 'slot';
    const ammo = W.melee ? '' : me.reloading === i ? 'lädt …' : `${me.ammo[i]} / ${W.mag}`;
    slot.replaceChildren();
    const k = document.createElement('b');
    k.textContent = n + 1;
    slot.append(k, document.createTextNode(` ${W.name}  ${ammo}`));
  });
  $('slotFlash').textContent = `G  Blendgranate ×${me.flashes}   H  Medkit ×${me.medkits}`
    + (me.kit?.equip || []).map((k) => `   ${EQUIP[k].key}  ${EQUIP[k].name}`).join('') + (me.kit?.eggs ? `   I  Ei ×${me.kit.eggs}` : '');
  [...$('deathWeapons').children].forEach((b, n) => b.classList.toggle('active', me.slots[n] === me.w));
  $('crosshair').classList.toggle('wide', me.w === 2);
}

function updateStatus(now) {
  const left = Math.ceil((echoReadyAt - now) / 1000);
  const echoTxt = now < echoUntil ? '<span class="ready">aktiv</span>' : left > 0 ? `${left} s` : '<span class="ready">bereit</span>';
  const vo = myVeh !== null ? vehs.get(myVeh) : null;
  let extra = '';
  if (vo) {
    const T = VEHICLES[vo.v.type];
    extra = `<br><b>${T.name}</b> ♥ ${vo.v.hp} · <b>E</b> aussteigen`;
    if (vo.v.type === 'tank') {
      const rl = Math.ceil((drive.lastRocket + ROCKET.cooldown - now) / 1000);
      const mg = now < drive.mgReady ? `lädt ${Math.ceil((drive.mgReady - now) / 1000)} s` : `${drive.mg}/${WEAPONS[MG].mag}`;
      extra += `<br><b>Leertaste</b> Rakete: ${rl > 0 ? rl + ' s' : '<span class="ready">bereit</span>'} · <b>Klick</b> MG: ${mg}`;
    }
  } else {
    const nv = nearVehicle();
    if (nv) extra = `<br><b>E</b> einsteigen: ${VEHICLES[nv.v.type].name}`;
  }
  const now2 = performance.now();
  const eq = (me.kit?.equip || []).map((k) => { const l = Math.ceil(((me.cd?.[k] || 0) - now2) / 1000); return `<b>${EQUIP[k].key}</b> ${EQUIP[k].name}: ${l > 0 ? l + ' s' : '<span class="ready">bereit</span>'}`; });
  if (eq.length && !vo) extra += '<br>' + eq.join(' &nbsp; ');
  $('status').innerHTML = `<b>Q</b> Echo: ${echoTxt} &nbsp; <b>E</b> Lampe: ${me.light ? 'an' : 'aus'}<br>`
    + `<b>B</b> Bots im Team: ${me.team && teamBots[me.team] ? 'an' : 'aus'}${me.crouch ? ' &nbsp; <b>C</b> geduckt' : ''}${extra}`;
  $('goal').textContent = fmtTime(roundEndAt - now);
}

function updateScore() {
  $('sRed').textContent = score.red;
  $('sBlue').textContent = score.blue;
}

function updateOverlays() {
  show('hint', joined && alive && !locked);
  show('death', joined && !alive);
  document.body.classList.toggle('dead', joined && !alive);
  document.body.classList.toggle('shielded', joined && alive && !!me.kit?.shield && myVeh === null);
  document.body.classList.toggle('driving', joined && alive && myVeh !== null);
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
  addFeedNode(coloredName(killerId), document.createTextNode(`  [${killName(w)}${head ? ' · Kopfschuss' : ''}]  `), coloredName(victimId));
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

// ---------- Hauptmenü: Map-Abstimmung, Schwierigkeit, Loadout, Shop ----------
function fill(id, rows) {
  const el = $(id);
  el.replaceChildren();
  for (const [label, extra, active, fn, disabled] of rows) {
    const b = document.createElement('button');
    const s = document.createElement('span');
    s.textContent = extra;
    b.append(document.createTextNode(label), s);
    b.classList.toggle('on', !!active);
    b.disabled = !!disabled;
    b.onclick = () => { fn(); renderMenu(); };
    b.onmousedown = (e) => e.preventDefault(); // Fokus bleibt beim Namensfeld
    el.append(b);
  }
}
function buy(price, apply) {
  if (prof.coins < price) return;
  prof.coins -= price;
  apply();
  saveProf();
  tone(1200, 0.05, 0.15);
}
function renderRoundInfo() {
  const L = lobbyState;
  $('roundInfo').textContent = L.running
    ? `Runde läuft auf ${MAPS[L.map].name} – noch ${fmtTime(L.left - (performance.now() - L.at))}. Deine Stimme zählt für die nächste Runde.`
    : 'Keine Runde aktiv – die Map mit den meisten Stimmen startet, sobald jemand beitritt.';
}
function renderMenu() {
  const L = lobbyState;
  $('coins').textContent = `🪙 ${prof.coins}`;
  renderRoundInfo();
  fill('mapVote', MAPS.map((M, i) => [M.name, `${L.votes[i] || 0}`, i === myVote, () => { myVote = i; send({ t: 'vote', map: i }); }]));
  fill('diffBtns', DIFFICULTY.map((D, i) => [D.name, '', i === L.diff, () => send({ t: 'diff', d: i })]));
  fill('gfxBtns', GFX.map((n, i) => [n, '', i === gfx, () => { gfx = i; localStorage.setItem('arenaGfx', i); applyGfx(); }]));
  fill('lenBtns', ROUND_MIN.map((n, i) => [`${n} Min`, '', i === L.len, () => send({ t: 'len', l: i })]));
  fill('shieldBtns', [['Kein Schild', '', !(prof.shield && prof.useShield), () => { prof.useShield = false; saveProf(); }],
    [SHIELD.name, prof.shield ? 'nur Pistole' : 'im Shop', prof.shield && prof.useShield, () => { prof.useShield = true; saveProf(); }, !prof.shield]]);
  const setPrimary = (i) => () => { prof.primary = i; saveProf(); };
  fill('primaryBtns', [['Nur Pistole', '', prof.primary < 0, setPrimary(-1)],
    ...prof.weapons.filter((i) => i > 0).sort().map((i) => [WEAPONS[i].name, '+ Pistole', prof.primary === i, setPrimary(i)])]);
  fill('carrierBtns', prof.carriers.slice().sort().map((i) => [CARRIERS[i].name, CARRIERS[i].armor ? `🛡 ${CARRIERS[i].armor}` : '', prof.carrier === i,
    () => { prof.carrier = i; saveProf(); }]));
  const items = [];
  WEAPONS.forEach((W, i) => {
    if (!W.price) return;
    const own = prof.weapons.includes(i);
    items.push([W.name, own ? '✓' : `🪙 ${W.price}`, false, () => buy(W.price, () => { prof.weapons.push(i); prof.primary = i; }), own || prof.coins < W.price]);
  });
  CARRIERS.forEach((C, i) => {
    if (!C.price) return;
    const own = prof.carriers.includes(i);
    items.push([C.name, own ? '✓' : `🪙 ${C.price}`, false, () => buy(C.price, () => { prof.carriers.push(i); prof.carrier = i; }), own || prof.coins < C.price]);
  });
  items.push([`${SHIELD.name} (−70 % von vorne)`, prof.shield ? '✓' : `🪙 ${SHIELD.price}`, false,
    () => buy(SHIELD.price, () => { prof.shield = true; prof.useShield = true; }), prof.shield || prof.coins < SHIELD.price]);
  items.push([HELMET.name, prof.helmet ? '✓' : `🪙 ${HELMET.price}`, false, () => buy(HELMET.price, () => { prof.helmet = true; }), prof.helmet || prof.coins < HELMET.price]);
  for (const [k, E] of Object.entries(EQUIP)) {
    const own = prof.equip.includes(k);
    items.push([`${E.name} (${E.key}, ${E.cd / 1000} s)`, own ? '✓' : `🪙 ${E.price}`, false, () => buy(E.price, () => { prof.equip.push(k); }), own || prof.coins < E.price]);
  }
  items.push([`Ei (${EGG.key}, Schleim – vielleicht ein böses Huhn) (${prof.eggs}/${EGG.max})`, prof.eggs >= EGG.max ? '✓' : `🪙 ${EGG.price}`, false,
    () => buy(EGG.price, () => { prof.eggs++; }), prof.eggs >= EGG.max || prof.coins < EGG.price]);
  for (const key of ['medkit', 'flashUp']) {
    const S = SHOP[key], have = key === 'medkit' ? prof.medkits : prof.flashUp, full = have >= S.max;
    items.push([`${S.name} (${have}/${S.max})`, full ? '✓' : `🪙 ${S.price}`, false,
      () => buy(S.price, () => { if (key === 'medkit') prof.medkits++; else prof.flashUp++; }), full || prof.coins < S.price]);
  }
  fill('shop', items);
}

// Zurück ins Hauptmenü (nach Rundenende)
function backToMenu() {
  for (const id of [...others.keys()]) removeOther(id);
  buildLoot([]);
  buildVehicles([]);
  clearExtras();
  myVeh = null;
  joined = alive = false;
  myId = null;
  mouseDown = rightDown = false;
  echoUntil = 0;
  if (document.pointerLockElement) document.exitPointerLock();
  show('result', false);
  show('hud', false);
  show('death', false);
  document.body.classList.remove('dead', 'scoped');
  const [x, y, z, yaw, pitch] = MAPS[mapIndex].view;
  Object.assign(me, { x, y, z, yaw, pitch });
  myVote = -1;
  renderMenu();
  show('menu');
}

// ---------- Fahrzeuge ----------
const VEH_MAT = {
  red: new THREE.MeshStandardMaterial({ color: 0x7a5440, roughness: 0.8 }),
  blue: new THREE.MeshStandardMaterial({ color: 0x45587a, roughness: 0.8 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x23262a, roughness: 0.9 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x9fb8c8, metalness: 0.4, roughness: 0.2 }),
  wreck: new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 1 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.95 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x5b5f63, metalness: 0.6, roughness: 0.45 }),
  hub: new THREE.MeshStandardMaterial({ color: 0x8a8d90, metalness: 0.5, roughness: 0.5 }),
  olive: new THREE.MeshStandardMaterial({ color: 0x4d5236, roughness: 0.9 }),
  light: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.8, 3) }),
  tail: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.1) }),
};
const WHEEL_GEO = new THREE.CylinderGeometry(0.45, 0.45, 0.35, 12).rotateZ(Math.PI / 2);
const BOOM_GEO = new THREE.SphereGeometry(1, 12, 10);
const ROCKET_GEO = new THREE.CylinderGeometry(0.1, 0.1, 0.8, 6).rotateX(Math.PI / 2);
const ROCKET_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(10, 6, 2) });
const rockets = [], booms = [];
function boxMesh(w, h, d, mat, x, y, z, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}
// Zylinder: Achse 'x' (Rad), 'z' (Rohr) oder 'y'
function cyl(r, len, mat, x, y, z, parent, axis = 'y', seg = 14, r2 = r) {
  const g = new THREE.CylinderGeometry(r2, r, len, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}
// Rad: Lenk-Gelenk (pivot) -> drehender Teil (spin) mit Reifen, Felge, Nabe
function makeWheel(parent, x, z, r, width, steer, list) {
  const pivot = new THREE.Group(), spin = new THREE.Group();
  pivot.position.set(x, r, z);
  pivot.add(spin);
  parent.add(pivot);
  const out = Math.sign(x) * width * 0.5;
  cyl(r, width, VEH_MAT.tire, 0, 0, 0, spin, 'x', 16);
  cyl(r * 0.62, width + 0.04, VEH_MAT.metal, 0, 0, 0, spin, 'x', 10);
  cyl(r * 0.22, 0.1, VEH_MAT.hub, out + Math.sign(x) * 0.03, 0, 0, spin, 'x', 8);
  boxMesh(0.06, r * 1.1, 0.12, VEH_MAT.hub, out, 0, 0, spin); // Speiche, damit man das Drehen sieht
  list.push({ pivot, spin, x, z, r, steer, off: 0 });
}
function makeVehicle(v) {
  // root: Position + Gierwinkel · chassis: Geländeneigung (Räder, Ketten) · body: gefedert (Aufbau, Turm)
  const root = new THREE.Group(), chassis = new THREE.Group(), body = new THREE.Group();
  root.add(chassis);
  chassis.add(body);
  const M = VEH_MAT[v.team], D = VEH_MAT.dark, X = VEH_MAT.metal;
  const turret = new THREE.Group(), barrel = new THREE.Group();
  const wheels = [];
  if (v.type === 'jeep') {
    for (const [x, z] of [[-1.02, -1.35], [1.02, -1.35], [-1.02, 1.35], [1.02, 1.35]]) makeWheel(chassis, x, z, 0.45, 0.34, z < 0, wheels);
    boxMesh(1.5, 0.18, 3.9, D, 0, 0.62, 0, body); // Rahmen
    boxMesh(1.8, 0.55, 2.3, M, 0, 1.05, 0.75, body); // Wanne hinten
    boxMesh(1.75, 0.5, 1.45, M, 0, 1.05, -1.3, body); // Motorhaube
    boxMesh(1.6, 0.06, 1.3, X, 0, 1.33, -1.3, body); // Haubenblech
    boxMesh(1.45, 0.5, 0.08, D, 0, 1.02, -2.04, body); // Kühlergrill
    for (let i = -3; i <= 3; i++) boxMesh(0.05, 0.4, 0.04, X, i * 0.18, 1.02, -2.09, body);
    for (const sx of [-1, 1]) {
      const hl = cyl(0.12, 0.08, VEH_MAT.light, sx * 0.58, 1.12, -2.1, body, 'z', 12);
      hl.castShadow = false;
      boxMesh(0.42, 0.1, 1.15, M, sx * 1.0, 0.98, -1.35, body); // Kotflügel vorne
      boxMesh(0.42, 0.1, 1.05, M, sx * 1.0, 0.98, 1.35, body); // Kotflügel hinten
      boxMesh(0.5, 0.55, 0.5, D, sx * 0.45, 1.45, 0.05, body); // Sitze
      boxMesh(0.5, 0.65, 0.12, D, sx * 0.45, 1.75, 0.33, body);
      boxMesh(0.08, 1.0, 0.08, D, sx * 0.85, 1.85, 0.95, body); // Überrollbügel
      boxMesh(0.06, 0.06, 0.06, VEH_MAT.tail, sx * 0.75, 1.1, 1.92, body); // Rücklichter
    }
    boxMesh(1.78, 0.08, 0.08, D, 0, 2.35, 0.95, body);
    boxMesh(0.08, 0.08, 1.2, D, -0.85, 2.35, 0.4, body);
    boxMesh(0.08, 0.08, 1.2, D, 0.85, 2.35, 0.4, body);
    boxMesh(1.7, 0.5, 0.5, D, 0, 1.45, 1.45, body); // Rückbank
    boxMesh(1.75, 0.7, 0.05, VEH_MAT.glass, 0, 1.72, -0.58, body); // Windschutzscheibe
    boxMesh(1.85, 0.07, 0.09, D, 0, 2.08, -0.58, body);
    const sw = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.025, 6, 16), D);
    sw.position.set(-0.45, 1.6, -0.35);
    sw.rotation.x = -0.9;
    body.add(sw);
    boxMesh(1.0, 0.55, 0.05, X, 0, 1.2, -0.55, body); // Armaturenbrett
    boxMesh(2.1, 0.16, 0.2, D, 0, 0.75, -2.15, body); // Stoßstangen
    boxMesh(1.9, 0.16, 0.18, D, 0, 0.78, 2.0, body);
    const spare = cyl(0.42, 0.28, VEH_MAT.tire, 0, 1.35, 2.12, body, 'z', 16); // Reserverad
    cyl(0.25, 0.3, X, 0, 0, 0, spare, 'y', 10);
    boxMesh(0.25, 0.42, 0.35, VEH_MAT.olive, 0.7, 1.55, 1.6, body); // Kanister
    cyl(0.015, 1.8, D, -0.8, 2.2, 1.6, body, 'y', 4); // Antenne
  } else {
    // Laufwerk: Ketten mit sichtbaren Laufrollen, Antriebs- und Leitrad
    for (const sx of [-1, 1]) {
      const x = sx * 1.35;
      for (let i = 0; i < 6; i++) makeWheel(chassis, x, -2.3 + i * 0.92, 0.38, 0.6, false, wheels);
      for (const [z, r] of [[-3.0, 0.42], [3.0, 0.36]]) makeWheel(chassis, x, z, r, 0.55, false, wheels);
      wheels.at(-2).y0 = 0.25; wheels.at(-1).y0 = 0.25; // Antriebs-/Leitrad etwas höher
      boxMesh(0.72, 0.1, 6.0, VEH_MAT.tire, x, 0.92, 0, chassis); // Kette oben
      boxMesh(0.72, 0.1, 5.0, VEH_MAT.tire, x, 0.04, 0, chassis); // Kette unten
      for (const sz of [-1, 1]) {
        const e = boxMesh(0.72, 0.1, 1.15, VEH_MAT.tire, x, 0.42, sz * 2.95, chassis);
        e.rotation.x = sz * 1.05;
      }
      for (let i = 0; i < 5; i++) cyl(0.08, 0.1, D, x, 1.0, -2.0 + i, chassis, 'x', 6); // Stützrollen
      boxMesh(0.06, 0.55, 5.6, M, sx * 1.76, 1.05, 0.1, body); // Kettenschürze
    }
    boxMesh(2.5, 0.75, 6.0, M, 0, 0.85, 0, body); // Wanne
    boxMesh(3.45, 0.42, 5.5, M, 0, 1.43, 0.25, body); // Aufbau
    const glacis = boxMesh(3.3, 0.12, 1.35, M, 0, 1.12, -2.95, body); // schräge Frontpanzerung
    glacis.rotation.x = 0.55;
    boxMesh(2.6, 0.5, 0.12, D, 0, 1.2, 3.02, body); // Heckplatte
    for (let i = 0; i < 4; i++) boxMesh(2.2, 0.04, 0.12, D, 0, 1.66, 1.4 + i * 0.32, body); // Motorgitter
    for (const sx of [-1, 1]) {
      cyl(0.09, 0.3, D, sx * 0.9, 1.25, 3.12, body, 'z', 8); // Auspuff
      const hl = cyl(0.09, 0.07, VEH_MAT.light, sx * 1.35, 1.45, -2.55, body, 'z', 10);
      hl.castShadow = false;
      boxMesh(0.55, 0.3, 1.1, VEH_MAT.olive, sx * 1.4, 1.8, 1.6, body); // Staukisten
    }
    boxMesh(0.6, 0.15, 0.5, D, -0.9, 1.7, -2.0, body); // Fahrerluke
    turret.position.set(0, 1.64, 0.35);
    body.add(turret);
    boxMesh(2.3, 0.68, 2.6, M, 0, 0.34, 0.15, turret);
    boxMesh(2.0, 0.6, 0.9, M, 0, 0.32, -1.25, turret); // Turmfront
    for (const sx of [-1, 1]) { const ch = boxMesh(0.5, 0.6, 1.0, M, sx * 1.05, 0.32, -1.1, turret); ch.rotation.y = sx * 0.5; }
    boxMesh(1.9, 0.5, 0.75, VEH_MAT.olive, 0, 0.4, 1.75, turret); // Turmkorb
    cyl(0.36, 0.28, M, 0.6, 0.82, 0.5, turret, 'y', 12); // Kommandantenkuppel
    cyl(0.32, 0.06, D, 0.6, 0.98, 0.5, turret, 'y', 12);
    cyl(0.04, 0.9, D, 0.6, 1.15, 0.05, turret, 'z', 6); // Fla-MG
    boxMesh(0.12, 0.18, 0.3, D, 0.6, 1.1, 0.45, turret);
    cyl(0.02, 2.4, D, -0.85, 1.85, 1.3, turret, 'y', 4); // Antenne
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) { // Nebelwerfer
      const sm = cyl(0.07, 0.3, D, sx * (1.05 + i * 0.1), 0.6, -0.4 - i * 0.12, turret, 'z', 6);
      sm.rotation.x = -0.6;
    }
    barrel.position.set(0, 0.35, -1.7);
    turret.add(barrel);
    boxMesh(0.9, 0.55, 0.45, D, 0, 0, 0, barrel); // Blende
    cyl(0.13, 3.9, X, 0, 0, -2.1, barrel, 'z', 12, 0.1); // Rohr
    cyl(0.19, 0.6, X, 0, 0, -2.4, barrel, 'z', 12); // Rauchabsauger
    boxMesh(0.34, 0.26, 0.42, D, 0, 0, -4.15, barrel); // Mündungsbremse
  }
  root.userData = { chassis, body, turret, barrel, wheels };
  return root;
}
function addVehicle(v) {
  const mesh = makeVehicle(v);
  mesh.position.set(v.x, v.y, v.z);
  mesh.rotation.y = v.yaw;
  scene.add(mesh);
  const o = { v, mesh, tx: v.x, ty: v.y, tz: v.z, tyaw: v.yaw, ttyaw: v.yaw, ttp: 0 };
  vehs.set(v.id, o);
  if (!v.alive) wreck(o);
}
function removeVehicle(id) {
  const o = vehs.get(id);
  if (!o) return;
  scene.remove(o.mesh);
  o.mesh.traverse((c) => { if (c.isMesh && c.geometry !== WHEEL_GEO) c.geometry.dispose(); });
  vehs.delete(id);
}
function buildVehicles(list) {
  for (const id of [...vehs.keys()]) removeVehicle(id);
  for (const v of list) addVehicle(v);
}
function wreck(o) { o.mesh.traverse((c) => { if (c.isMesh) c.material = VEH_MAT.wreck; }); }
function explosion(p) {
  bangLight.position.set(p[0], p[1] + 1, p[2]);
  bangLight.intensity = 120;
  const m = new THREE.Mesh(BOOM_GEO, new THREE.MeshBasicMaterial({ color: new THREE.Color(12, 5, 1.5), transparent: true }));
  m.position.set(...p);
  scene.add(m);
  booms.push({ m, t: 0 });
  puff(p, 10, 2.2, 0x4a4540, 3, 1.6); // Rauchwolke
  puff([p[0], p[1] - 0.3, p[2]], 6, 1.6, 0x8a7a62, 1.4, 0.6); // Erdstaub
  const dist = Math.hypot(p[0] - me.x, p[2] - me.z);
  noiseHit(1.4 * Math.max(0.08, 1 - dist / 120), 0.35, 1200);
}
// Krater am Einschlag: dunkle Mulde mit aufgeworfenem Erdrand (max. 30, älteste verschwinden)
const CRATER_GEO = new THREE.CircleGeometry(1.5, 20).rotateX(-Math.PI / 2);
const RIM_GEO = new THREE.TorusGeometry(1.6, 0.28, 6, 20).rotateX(Math.PI / 2);
const CRATER_MAT = new THREE.MeshStandardMaterial({ color: 0x241f1a, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 });
const RIM_MAT = new THREE.MeshStandardMaterial({ color: 0x5a4a38, roughness: 1, flatShading: true });
const craters = [];
function crater(p) {
  const g = groundAt(p[0], p[2], p[1] + 0.3);
  if (p[1] - g > 1.2) return; // Einschlag in der Luft oder an einer Wand: kein Krater
  const c = new THREE.Group();
  const floor = new THREE.Mesh(CRATER_GEO, CRATER_MAT);
  floor.position.y = 0.03;
  const rim = new THREE.Mesh(RIM_GEO, RIM_MAT);
  rim.scale.y = 0.6;
  rim.receiveShadow = true;
  c.add(floor, rim);
  c.position.set(p[0], g, p[2]);
  c.rotation.y = Math.random() * Math.PI;
  scene.add(c);
  craters.push(c);
  if (craters.length > 30) scene.remove(craters.shift());
}
function clearCraters() { for (const c of craters) scene.remove(c); craters.length = 0; }
// Fahrphysik: Haftung quer, Rollwiderstand, Luftwiderstand, Bremse, Lenkung, Federung (Steifigkeit k, Dämpfung c)
const PHYS = {
  jeep: { grip: 5, roll: 2.5, drag: 0.012, brake: 16, steer: 0.55, wb: 2.7, k: 70, c: 7, squat: 0.005, lean: 0.006, bump: 0.6, hold: 0.45 },
  tank: { grip: 14, roll: 4, drag: 0.02, brake: 12, steer: 0, wb: 0, k: 110, c: 18, squat: 0.012, lean: 0.004, bump: 0.15, hold: 0.6 },
};
const GRAV = 20;
// Gelände-Neigung unter dem Fahrzeug: Nicken (vorne höher = +) und Rollen (rechts höher = +)
function slopeAt(x, z, yaw, T) {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const hl = T.l * 0.45, hw = T.w * 0.45;
  const f = terrain(x + fx * hl, z + fz * hl), b = terrain(x - fx * hl, z - fz * hl);
  const r = terrain(x + rx * hw, z + rz * hw), l = terrain(x - rx * hw, z - rz * hw);
  return { pitch: Math.atan2(f - b, 2 * hl), roll: Math.atan2(r - l, 2 * hw) };
}
function nearVehicle() {
  let best = null, bd = 5;
  for (const o of vehs.values()) {
    if (!o.v.alive || o.v.driver !== null || o.v.team !== me.team) continue;
    const d = Math.hypot(o.mesh.position.x - me.x, o.mesh.position.z - me.z);
    if (d < bd) { bd = d; best = o; }
  }
  return best;
}
// Selbst fahren: W/S Gas, A/D lenken, Pfeiltasten/Maus = Turm und Kamera
function updateDriving(dt) {
  const o = vehs.get(myVeh);
  if (!o) return;
  const T = VEHICLES[o.v.type];
  const look = 2.2 * dt;
  if (keys.ArrowLeft) me.yaw += look;
  if (keys.ArrowRight) me.yaw -= look;
  if (keys.ArrowUp) me.pitch = clamp(me.pitch + look * 0.6, -0.5, 0.7);
  if (keys.ArrowDown) me.pitch = clamp(me.pitch - look * 0.6, -0.5, 0.7);
  dt = Math.min(dt, 0.05);
  const P = PHYS[o.v.type], tank = o.v.type === 'tank';
  const thr = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), steerIn = (keys.KeyA ? 1 : 0) - (keys.KeyD ? 1 : 0);
  const p = { x: o.mesh.position.x, y: o.mesh.position.y, z: o.mesh.position.z };
  const onGround = p.y <= groundAt(p.x, p.z, p.y + 0.8) + 0.08;
  const grip = onGround ? 1 : 0.03; // in der Luft kaum Kontrolle
  const sl = slopeAt(p.x, p.z, drive.yaw, T), v0 = drive.vF, sgn = Math.sign(drive.vF);
  // Antrieb (Kraft fällt zur Höchstgeschwindigkeit ab) bzw. Bremsen bei Gegenrichtung
  if (thr && thr * drive.vF >= -0.3) {
    const lim = thr > 0 ? T.speed : T.speed * 0.4;
    drive.vF += thr * T.accel * grip * dt * Math.max(0, 1 - (drive.vF / lim) ** 2);
  } else if (thr) drive.vF -= sgn * Math.min(Math.abs(drive.vF), P.brake * grip * dt);
  else drive.vF -= sgn * Math.min(Math.abs(drive.vF), P.roll * grip * dt); // Rollwiderstand + Motorbremse
  drive.vF -= P.drag * drive.vF * Math.abs(drive.vF) * dt;
  // Hangabtrieb: bergauf langsamer, bergab schneller, quer rutschen; Handbremse im Stand
  if (onGround) {
    drive.vF -= GRAV * Math.sin(sl.pitch) * dt;
    drive.vL -= GRAV * Math.sin(sl.roll) * dt * 0.6;
    if (!thr && Math.abs(drive.vF) < 0.6 && Math.abs(Math.sin(sl.pitch)) < P.hold) drive.vF = 0;
  }
  // Lenkung: Jeep mit Lenkwinkel (Radstand), Panzer dreht auf der Stelle über die Ketten
  let target;
  if (tank) {
    target = steerIn * T.turn * (drive.vF < -0.5 ? -1 : 1);
    drive.vF *= 1 - Math.abs(steerIn) * 0.35 * dt;
  } else {
    drive.steer += (steerIn * P.steer / (1 + Math.abs(drive.vF) / 14) - drive.steer) * Math.min(1, 8 * dt);
    target = drive.vF * Math.tan(drive.steer) / P.wb;
  }
  drive.yawRate += (target * grip - drive.yawRate) * Math.min(1, (onGround ? 10 : 1) * dt);
  // Drehen: Geschwindigkeit bleibt in der Welt erhalten, Seitenhaftung baut den Querschlupf ab
  const cy0 = Math.cos(drive.yaw), sy0 = Math.sin(drive.yaw);
  const vx = -sy0 * drive.vF + cy0 * drive.vL, vz = -cy0 * drive.vF - sy0 * drive.vL;
  drive.yaw += drive.yawRate * dt;
  if (!tank) me.yaw += drive.yawRate * dt; // im Jeep dreht die Kamera mit
  const cy = Math.cos(drive.yaw), sy = Math.sin(drive.yaw);
  drive.vF = -sy * vx - cy * vz;
  drive.vL = (cy * vx - sy * vz) * Math.exp(-P.grip * grip * dt);
  // Bewegen mit Kollision: Aufprall federt zurück
  const wx = -sy * drive.vF + cy * drive.vL, wz = -cy * drive.vF - sy * drive.vL, r = T.w / 2, prevY = p.y;
  const okx = tryMove(p, 'x', wx * dt, T.h, r), okz = tryMove(p, 'z', wz * dt, T.h, r);
  if (!okx || !okz) {
    const imp = Math.hypot(wx, wz);
    if (!okx && !okz) { drive.vF *= -0.2; drive.vL *= 0.3; } else { drive.vF *= 0.6; drive.vL *= 0.6; }
    if (imp > 4) { drive.land += imp * 0.25; noiseHit(Math.min(0.8, imp / 25), 0.25, 400); }
  }
  // Senkrecht: Schwerkraft, über Kuppen abheben, harte Landung staucht die Federung
  const g = groundAt(p.x, p.z, p.y + 0.8);
  drive.vy -= GRAV * dt;
  p.y += drive.vy * dt;
  if (p.y <= g) {
    const step = g - prevY > 0.4, rise = step ? 0 : clamp((g - prevY) / dt, -30, 6);
    if (drive.vy < rise - 3) drive.land += rise - drive.vy;
    p.y = g;
    drive.vy = rise;
  }
  if (p.y < -5) p.y = g;
  drive.acc = (drive.vF - v0) / dt;
  o.mesh.position.set(p.x, p.y, p.z);
  o.mesh.rotation.y = drive.yaw;
  Object.assign(me, { x: p.x, y: p.y, z: p.z });
}
function updateVehicles(dt, now) {
  const k = 1 - Math.exp(-12 * dt);
  for (const o of vehs.values()) {
    const m = o.mesh, ud = m.userData, T = VEHICLES[o.v.type], P = PHYS[o.v.type], mine = o.v.id === myVeh;
    const s = o.s || (o.s = { dp: 0, vp: 0, dr: 0, vr: 0, dh: 0, vh: 0, bp: 0, br: 0, vF: 0, yr: 0, acc: 0, odo: 0, lx: m.position.x, lz: m.position.z, ly: m.rotation.y });
    const h = Math.max(Math.min(dt, 0.033), 1e-3);
    let vF, yr, steer = 0, acc, land = 0;
    if (mine) {
      ({ vF, yawRate: yr, steer, acc } = drive);
      land = drive.land;
      drive.land = 0;
    } else {
      m.position.x += (o.tx - m.position.x) * k;
      m.position.y += (o.ty - m.position.y) * k;
      m.position.z += (o.tz - m.position.z) * k;
      m.rotation.y += angleDiff(o.tyaw, m.rotation.y) * k;
      // Geschwindigkeit aus der Bewegung schätzen (für Federung und Räder)
      const dx = m.position.x - s.lx, dz = m.position.z - s.lz;
      const vf = (-Math.sin(m.rotation.y) * dx - Math.cos(m.rotation.y) * dz) / h;
      const sm = Math.min(1, 6 * h);
      vF = s.vF + (vf - s.vF) * sm;
      yr = s.yr + (angleDiff(m.rotation.y, s.ly) / h - s.yr) * sm;
      acc = (vF - s.vF) / h;
      if (P.wb && Math.abs(vF) > 0.5) steer = clamp(Math.atan(yr * P.wb / vF), -P.steer, P.steer);
    }
    s.acc += (clamp(acc, -40, 40) - s.acc) * Math.min(1, 8 * h);
    Object.assign(s, { vF, yr, lx: m.position.x, lz: m.position.z, ly: m.rotation.y });
    // Chassis folgt dem Gelände, der Aufbau schwingt gefedert darüber
    const near = Math.hypot(m.position.x - me.x, m.position.z - me.z) < 150;
    if (near) {
      const sl = slopeAt(m.position.x, m.position.z, m.rotation.y, T), kk = Math.min(1, 10 * h);
      s.bp += (sl.pitch - s.bp) * kk;
      s.br += (sl.roll - s.br) * kk;
      ud.chassis.rotation.set(s.bp, 0, s.br);
    }
    if (near && o.v.alive) {
      s.odo += Math.abs(vF) * h;
      const sp = Math.min(1, Math.abs(vF) / 8);
      const bump = Math.sin(s.odo * 2.3) * Math.sin(s.odo * 0.77 + 1) * P.bump * sp, bump2 = Math.sin(s.odo * 1.7 + 2) * P.bump * sp;
      s.vp += (P.k * (P.squat * s.acc - s.dp) - P.c * s.vp + bump2 * 6) * h; // Nicken: Anfahren hebt die Front, Bremsen senkt sie
      s.vr += (P.k * (-P.lean * vF * yr - s.dr) - P.c * s.vr) * h; // Rollen: in der Kurve nach außen
      s.vh += (P.k * -s.dh - P.c * s.vh + bump * 25) * h - land * 0.3; // Heben: Unebenheiten, Landungen
      s.dp = clamp(s.dp + s.vp * h, -0.22, 0.22);
      s.dr = clamp(s.dr + s.vr * h, -0.2, 0.2);
      s.dh = clamp(s.dh + s.vh * h, -0.35, 0.3);
      ud.body.position.y = s.dh;
      ud.body.rotation.set(s.dp, 0, s.dr);
      // Räder: Bodenkontakt je Rad (Einfedern), Drehen, Lenken
      const cy = Math.cos(m.rotation.y), sy = Math.sin(m.rotation.y), sp2 = Math.sin(s.bp), sr = Math.sin(s.br);
      for (const w of ud.wheels) {
        const wx = m.position.x + w.x * cy + w.z * sy, wz = m.position.z - w.x * sy + w.z * cy;
        const plane = m.position.y - w.z * sp2 + w.x * sr;
        const off = clamp(groundAt(wx, wz, m.position.y + 0.8) - plane, -0.3, 0.3);
        w.off += (off - w.off) * Math.min(1, 15 * h);
        w.pivot.position.y = w.r + (w.y0 || 0) + w.off;
        w.spin.rotation.x -= vF * h / w.r;
        if (w.steer) w.pivot.rotation.y = steer;
      }
    }
    if (o.v.type === 'tank') {
      const mine = o.v.id === myVeh;
      ud.turret.rotation.y = angleDiff(mine ? me.yaw : o.ttyaw, m.rotation.y);
      ud.barrel.rotation.x = clamp(mine ? me.pitch : o.ttp, -0.15, 0.5);
    }
  }
  for (let i = rockets.length - 1; i >= 0; i--) {
    const r = rockets[i], t = (now - r.t0) / r.dur;
    if (t >= 1) { scene.remove(r.mesh); rockets.splice(i, 1); continue; }
    r.mesh.position.lerpVectors(r.a, r.b, t);
  }
  for (let i = booms.length - 1; i >= 0; i--) {
    const b = booms[i];
    b.t += dt;
    b.m.scale.setScalar(1 + b.t * ROCKET.radius * 2);
    b.m.material.opacity = Math.max(0, 1 - b.t / 0.5);
    if (b.t >= 0.5) { scene.remove(b.m); b.m.material.dispose(); booms.splice(i, 1); }
  }
}
// ---------- Ausrüstung: Granaten, Minen, Hunde, Gas, Luftangriff ----------
function useEquip(k) {
  const E = EQUIP[k], now = performance.now();
  if (!alive || myVeh !== null) return;
  if (!me.kit?.equip?.includes(k)) { toast(`${E.name}: im Shop kaufen`); return; }
  if (now < (me.cd[k] || 0)) { toast(`${E.name} in ${Math.ceil((me.cd[k] - now) / 1000)} s`); return; }
  me.cd[k] = now + E.cd;
  const d = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  send({ t: 'equip', k, d: [d.x, d.y, d.z] });
  click();
  updateHud();
}
function throwEgg() {
  if (!alive || myVeh !== null || performance.now() < stunUntil) return;
  if (!(me.kit?.eggs > 0)) { toast('Keine Eier – im Shop kaufen (5 Münzen)'); return; }
  me.kit.eggs--;
  prof.eggs = Math.max(0, prof.eggs - 1);
  saveProf();
  const d = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  send({ t: 'egg', d: [d.x, d.y, d.z] });
  updateHud();
}
// Leiter: zwei Holme und Sprossen, zeigt zur Wand (n)
const LADDER_MAT = new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.6, roughness: 0.4 });
function addLadder(L) {
  const g = new THREE.Group(), h = L.top - L.y0;
  g.position.set(L.x, L.y0, L.z);
  g.rotation.y = Math.atan2(L.nx, L.nz);
  for (const x of [-0.28, 0.28]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, h + 0.9, 0.06), LADDER_MAT); r.position.set(x, (h + 0.9) / 2, 0); g.add(r); }
  for (let y = 0.3; y < h + 0.8; y += 0.35) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.04, 0.04), LADDER_MAT); r.position.set(0, y, 0); g.add(r); }
  g.traverse((c) => { c.castShadow = true; });
  world.add(g);
}
// Taser-Blitz: zackige, grell blaue Linie
function zapBolt(o, e) {
  const pts = [], a = new THREE.Vector3(...o), b = new THREE.Vector3(...e), n = 10;
  a.y -= 0.25;
  for (let i = 0; i <= n; i++) {
    const p = a.clone().lerp(b, i / n);
    if (i > 0 && i < n) p.add(new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.35));
    pts.push(p);
  }
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: new THREE.Color(3, 4, 12) }));
  scene.add(line);
  setTimeout(() => { scene.remove(line); line.geometry.dispose(); }, 180);
}
// Ei getroffen: Schleim läuft das Display herunter
function showSlime() {
  const box = $('slime');
  box.replaceChildren();
  for (let i = 0; i < 9; i++) {
    const d = document.createElement('div');
    d.className = 'drip';
    d.style.left = `${5 + Math.random() * 85}%`;
    d.style.width = `${6 + Math.random() * 10}%`;
    d.style.animationDelay = `${Math.random() * 0.6}s`;
    d.style.animationDuration = `${3.5 + Math.random() * 2}s`;
    box.append(d);
  }
  const yolk = document.createElement('div');
  yolk.className = 'yolk';
  box.append(yolk);
  box.classList.remove('on');
  void box.offsetWidth;
  box.classList.add('on');
  toast('🥚 Ei ins Gesicht!');
}
// Böses Huhn: weiß, roter Kamm, glühende Augen
const CHICK_MAT = { w: new THREE.MeshStandardMaterial({ color: 0xf4f1ea }), r: new THREE.MeshStandardMaterial({ color: 0xc8231d }), y: new THREE.MeshStandardMaterial({ color: 0xe8b020 }) };
function makeChicken() {
  const root = new THREE.Group();
  boxMesh(0.36, 0.34, 0.48, CHICK_MAT.w, 0, 0.42, 0, root);
  const head = boxMesh(0.2, 0.22, 0.2, CHICK_MAT.w, 0, 0.72, -0.24, root);
  boxMesh(0.06, 0.1, 0.14, CHICK_MAT.r, 0, 0.15, 0.01, head); // Kamm
  boxMesh(0.08, 0.06, 0.1, CHICK_MAT.y, 0, -0.02, -0.14, head); // Schnabel
  for (const x of [-0.06, 0.06]) { const e = new THREE.Mesh(LED_GEO, LED_MAT.red); e.position.set(x, 0.04, -0.1); head.add(e); }
  const tail = boxMesh(0.24, 0.24, 0.08, CHICK_MAT.w, 0, 0.58, 0.26, root);
  const legs = [];
  for (const x of [-0.08, 0.08]) {
    const l = new THREE.Group();
    l.position.set(x, 0.26, 0);
    boxMesh(0.04, 0.26, 0.04, CHICK_MAT.y, 0, -0.13, 0, l);
    root.add(l);
    legs.push(l);
  }
  root.userData = { legs, tail, phase: 0 };
  return root;
}
const FLAME_COL = [new THREE.Color(5, 2, 0.4), new THREE.Color(3, 0.9, 0.15)];
function flameAlong(a, b) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.min(5, Math.ceil(len / 2));
  for (let i = 1; i <= n; i++) {
    const k = (i / n) * 0.95;
    puff([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k], 1, 0.3 + k * 0.9, FLAME_COL[i % 2], 0.3, 0.8);
  }
}
const mineMeshes = new Map(), dogMeshes = new Map(), bombsFalling = [];
let gasFx = [], raidFx = null;
const MINE_GEO = new THREE.CylinderGeometry(0.22, 0.25, 0.08, 14);
const MINE_MAT = new THREE.MeshStandardMaterial({ color: 0x4a4d3a, roughness: 0.8 });
const LED_GEO = new THREE.SphereGeometry(0.035, 6, 4);
const LED_MAT = { red: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.3, 0.2) }), blue: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.8, 4) }) };
function addMine(m) {
  const g = new THREE.Mesh(MINE_GEO, MINE_MAT);
  g.position.set(m.p[0], m.p[1] + 0.04, m.p[2]);
  const led = new THREE.Mesh(LED_GEO, LED_MAT[m.team] || LED_MAT.red);
  led.position.y = 0.05;
  g.add(led);
  g.userData.team = m.team;
  scene.add(g);
  mineMeshes.set(m.id, g);
}
const DOG_MAT = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9 });
const DOG_DARK = new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.9 });
function makeDog(team) {
  const root = new THREE.Group();
  boxMesh(0.32, 0.32, 0.8, DOG_MAT, 0, 0.62, 0, root);
  const head = boxMesh(0.26, 0.26, 0.3, DOG_MAT, 0, 0.84, -0.5, root);
  boxMesh(0.14, 0.12, 0.2, DOG_DARK, 0, -0.05, -0.2, head); // Schnauze
  boxMesh(0.06, 0.13, 0.06, DOG_DARK, -0.09, 0.18, 0.05, head); // Ohren
  boxMesh(0.06, 0.13, 0.06, DOG_DARK, 0.09, 0.18, 0.05, head);
  boxMesh(0.3, 0.07, 0.07, AV_MAT[team], 0, 0.74, -0.36, root); // Halsband in Teamfarbe
  const tail = boxMesh(0.06, 0.06, 0.35, DOG_MAT, 0, 0.78, 0.52, root);
  tail.rotation.x = -0.6;
  const legs = [];
  for (const [x, z] of [[-0.11, -0.3], [0.11, -0.3], [-0.11, 0.3], [0.11, 0.3]]) {
    const l = new THREE.Group();
    l.position.set(x, 0.5, z);
    boxMesh(0.08, 0.5, 0.08, DOG_MAT, 0, -0.25, 0, l);
    root.add(l);
    legs.push(l);
  }
  root.userData = { legs, tail, phase: 0 };
  return root;
}
function syncDogs(list) {
  const seen = new Set();
  for (const [id, x, y, z, yaw, t] of list) {
    seen.add(id);
    let o = dogMeshes.get(id);
    if (!o) {
      const mesh = t === 2 ? makeChicken() : makeDog(t ? 'blue' : 'red');
      mesh.position.set(x, y, z);
      scene.add(mesh);
      o = { mesh };
      dogMeshes.set(id, o);
      if (Math.hypot(x - me.x, z - me.z) < 40) { tone(420, 0.06, 0.1); setTimeout(() => tone(360, 0.06, 0.12), 160); } // Bellen
    }
    Object.assign(o, { tx: x, ty: y, tz: z, tyaw: yaw });
  }
  for (const [id, o] of dogMeshes) if (!seen.has(id)) { scene.remove(o.mesh); dogMeshes.delete(id); }
}
// Bomber: Nase zeigt nach +z (lookAt)
const PLANE_MAT = new THREE.MeshStandardMaterial({ color: 0x4a5048, roughness: 0.6, metalness: 0.3 });
const PLANE = new THREE.Group();
cyl(1.1, 16, PLANE_MAT, 0, 0, 0, PLANE, 'z', 12, 0.6);
boxMesh(24, 0.35, 3.2, PLANE_MAT, 0, 0, 1, PLANE); // Flügel
boxMesh(8, 0.3, 1.8, PLANE_MAT, 0, 0.4, -6.8, PLANE); // Höhenleitwerk
boxMesh(0.3, 3, 2, PLANE_MAT, 0, 1.6, -6.8, PLANE); // Seitenleitwerk
for (const x of [-7.5, -3.8, 3.8, 7.5]) cyl(0.5, 2.4, VEH_MAT.dark, x, -0.3, 1.6, PLANE, 'z', 10);
PLANE.visible = false;
scene.add(PLANE);
const BOMB_GEO = new THREE.CylinderGeometry(0.2, 0.2, 0.9, 8);
function startRaid(m) {
  const a = new THREE.Vector3(m.a[0], BOMBER.height, m.a[1]), b = new THREE.Vector3(m.b[0], BOMBER.height, m.b[1]);
  raidFx = { a, b, t0: performance.now() + m.warn, fly: m.fly, dropped: 0, roar: false };
  PLANE.position.copy(a);
  PLANE.lookAt(b);
  toast('⚠ LUFTANGRIFF – ab unter ein Dach!');
  for (let i = 0; i < 3; i++) setTimeout(() => { tone(600, 0.07, 0.6); setTimeout(() => tone(900, 0.07, 0.6), 600); }, i * 1300);
}
function clearExtras() {
  for (const g of mineMeshes.values()) scene.remove(g);
  for (const o of dogMeshes.values()) scene.remove(o.mesh);
  for (const f of bombsFalling) scene.remove(f.m);
  mineMeshes.clear();
  dogMeshes.clear();
  bombsFalling.length = 0;
  gasFx = [];
  raidFx = null;
  PLANE.visible = false;
}
function updateExtras(dt, now) {
  const k = 1 - Math.exp(-12 * dt);
  for (const o of dogMeshes.values()) {
    const m = o.mesh, ud = m.userData;
    const moved = Math.hypot(o.tx - m.position.x, o.tz - m.position.z);
    m.position.x += (o.tx - m.position.x) * k;
    m.position.y += (o.ty - m.position.y) * k;
    m.position.z += (o.tz - m.position.z) * k;
    m.rotation.y += angleDiff(o.tyaw, m.rotation.y) * k;
    ud.phase += Math.min(moved, 0.6) * dt * 60;
    ud.legs.forEach((l, i) => { l.rotation.x = Math.sin(ud.phase + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI / 2 : 0)) * Math.min(0.8, moved * 3); });
    ud.tail.rotation.y = Math.sin(now / 90) * 0.5;
  }
  for (const g of mineMeshes.values()) g.visible = g.userData.team === me.team || Math.hypot(g.position.x - me.x, g.position.z - me.z) < 7;
  gasFx = gasFx.filter((c) => now < c.until);
  for (const c of gasFx) {
    if (now < c.next) continue;
    c.next = now + 120;
    puff([c.p[0] + (Math.random() - 0.5) * 7, c.p[1] - 0.4 + Math.random(), c.p[2] + (Math.random() - 0.5) * 7], 1, 2.6, 0x9fc040, 1.8, 0.25);
  }
  if (raidFx) {
    const t = (now - raidFx.t0) / raidFx.fly;
    PLANE.visible = t > -0.8 && t < 1.8;
    PLANE.position.lerpVectors(raidFx.a, raidFx.b, t);
    if (t > -0.6 && !raidFx.roar) { raidFx.roar = true; noiseHit(0.7, 0.12, 350); }
    while (raidFx.dropped < BOMBER.bombs && t >= (raidFx.dropped + 0.5) / BOMBER.bombs) {
      raidFx.dropped++;
      const m = new THREE.Mesh(BOMB_GEO, VEH_MAT.dark);
      m.position.copy(PLANE.position);
      scene.add(m);
      bombsFalling.push({ m, t: 0, y0: PLANE.position.y, g: groundAt(PLANE.position.x, PLANE.position.z, 60) });
    }
    if (t > 1.8) { raidFx = null; PLANE.visible = false; }
  }
  for (let i = bombsFalling.length - 1; i >= 0; i--) {
    const f = bombsFalling[i];
    f.t += dt / 0.9;
    f.m.position.y = f.y0 - (f.y0 - f.g) * Math.min(1, f.t * f.t);
    if (f.t >= 1) { scene.remove(f.m); bombsFalling.splice(i, 1); }
  }
}

// Zielpunkt = was in der Bildmitte liegt (3rd-Person-Kamera)
function vehFire(kind, now) {
  const o = vehs.get(myVeh);
  if (!o) return;
  const T = VEHICLES[o.v.type];
  const eye = new THREE.Vector3(me.x, me.y + T.eye, me.z);
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const co = [camera.position.x, camera.position.y, camera.position.z];
  const target = camera.position.clone().addScaledVector(f, wallDist(co, [f.x, f.y, f.z], 200));
  const dir = target.sub(eye).normalize();
  if (kind === 'rocket') {
    drive.lastRocket = now;
    send({ t: 'rocket', d: [dir.x, dir.y, dir.z] });
    noiseHit(0.9, 0.45, 2500);
    return;
  }
  const W = WEAPONS[MG];
  dir.x += (Math.random() - 0.5) * 2 * W.spread;
  dir.y += (Math.random() - 0.5) * 2 * W.spread;
  dir.z += (Math.random() - 0.5) * 2 * W.spread;
  dir.normalize();
  send({ t: 'shoot', w: MG, d: [[dir.x, dir.y, dir.z]] });
  const t = wallDist([eye.x, eye.y, eye.z], [dir.x, dir.y, dir.z], W.range);
  tracer(eye.clone().addScaledVector(dir, 1.2), eye.clone().addScaledVector(dir, t));
  bang(0.22, 3);
  me.lastShot = now;
  if (--drive.mg <= 0) { drive.mg = W.mag; drive.mgReady = now + W.reload; }
}

// ---------- Netzwerk ----------
const send =(m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

function applySpawn(p) {
  Object.assign(me, {
    x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: 0, vy: 0, hp: PLAYER.hp, armor: CARRIERS[me.kit.carrier].armor, crouch: false,
    ammo: WEAPONS.map((W) => W.mag), reloading: -1, flashes: FLASH.count + me.kit.flashUp, medkits: me.kit.medkits,
  });
  if (!me.slots.includes(me.w)) me.w = me.slots[0];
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
      lobbyState = { map: m.map, running: m.running, left: m.left, at: performance.now(), votes: m.votes, diff: m.diff, len: m.len };
      if (!joined) { buildWorld(m.map); renderMenu(); }
      break;
    case 'welcome':
      myId = m.id;
      joined = true;
      roundEndAt = performance.now() + m.left;
      me.kills = me.deaths = 0;
      buildWorld(m.map);
      buildLoot(m.loot);
      buildVehicles(m.vehicles || []);
      clearExtras();
      for (const x of m.mines || []) addMine(x);
      myVeh = null;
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
      for (const [id, x, y, z, yaw, ty, tp] of m.v || []) {
        const o = vehs.get(id);
        if (o && id !== myVeh) Object.assign(o, { tx: x, ty: y, tz: z, tyaw: yaw, ttyaw: ty, ttp: tp });
      }
      syncDogs(m.d || []);
      break;
    case 'enter': {
      const o = vehs.get(m.v);
      if (o) o.v.driver = m.id;
      if (m.id === myId && o) {
        myVeh = m.v;
        Object.assign(drive, { vF: 0, vL: 0, vy: 0, yawRate: 0, steer: 0, acc: 0, land: 0, yaw: o.mesh.rotation.y, mg: WEAPONS[MG].mag, mgReady: 0 });
        me.yaw = o.mesh.rotation.y;
        me.pitch = 0;
        mouseDown = rightDown = false;
        toast(`${VEHICLES[o.v.type].name} – E zum Aussteigen`);
      } else if (others.get(m.id)) others.get(m.id).p.veh = m.v;
      updateOverlays();
      break;
    }
    case 'exit': {
      const o = vehs.get(m.v);
      if (o) o.v.driver = null;
      if (m.id === myId) {
        myVeh = null;
        Object.assign(me, { x: m.x, y: m.y, z: m.z, vy: 0 });
      } else if (others.get(m.id)) {
        const ot = others.get(m.id);
        ot.p.veh = null;
        ot.mesh.position.set(m.x, m.y, m.z);
        Object.assign(ot, { tx: m.x, ty: m.y, tz: m.z });
      }
      updateOverlays();
      break;
    }
    case 'vhit': {
      const o = vehs.get(m.v);
      if (o) o.v.hp = m.hp;
      if (m.by === myId) hitmarker(false);
      if (m.v === myVeh) flashDamage();
      break;
    }
    case 'vdead': {
      const o = vehs.get(m.v);
      if (o) { o.v.alive = false; wreck(o); explosion([o.mesh.position.x, o.mesh.position.y + 1, o.mesh.position.z]); }
      break;
    }
    case 'vspawn':
      removeVehicle(m.vehicle.id);
      addVehicle(m.vehicle);
      break;
    case 'rocket': {
      const a = new THREE.Vector3(...m.o), b = new THREE.Vector3(...m.p);
      const mesh = new THREE.Mesh(ROCKET_GEO, ROCKET_MAT);
      mesh.position.copy(a);
      mesh.lookAt(b);
      scene.add(mesh);
      rockets.push({ mesh, a, b, t0: performance.now(), dur: Math.max(30, (a.distanceTo(b) / (m.sp || ROCKET.speed)) * 1000) });
      if (m.id !== myId) noiseHit(0.5 * Math.max(0.05, 1 - Math.hypot(m.o[0] - me.x, m.o[2] - me.z) / 90), 0.45, 2500);
      break;
    }
    case 'boom':
      explosion(m.p);
      crater(m.p);
      break;
    case 'shot': {
      const a = new THREE.Vector3(...m.o);
      a.y -= 0.3;
      const SW = WEAPONS[m.w];
      if (SW?.melee) { noiseHit(0.15, 2.5, 1500); break; }
      if (SW?.flame) { for (const e of m.e) flameAlong([m.o[0], m.o[1] - 0.3, m.o[2]], e); noiseHit(0.12, 0.5, 900); break; }
      for (const e of m.e) {
        tracer(a, new THREE.Vector3(...e));
        if (Math.hypot(e[0] - me.x, e[2] - me.z) < 50) puff(e, 1, 0.35, 0xb8b0a0, 0.6, 0.3); // Einschlag-Staub
      }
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
        $('deathBy').textContent = `von ${nameOf(m.killer)} · ${killName(m.w)}${m.head ? ' · Kopfschuss' : ''}`;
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
      spawnNade(m.o, m.v, m.k, m.n);
      break;
    case 'splat':
      puff(m.p, 4, 0.5, 0xf2e6a0, 0.6, 0.2);
      noiseHit(0.25 * Math.max(0.1, 1 - Math.hypot(m.p[0] - me.x, m.p[2] - me.z) / 40), 1.6, 900);
      if (m.id === myId) showSlime();
      break;
    case 'stun': {
      zapBolt(m.o, m.e);
      noiseHit(0.35 * Math.max(0.1, 1 - Math.hypot(m.o[0] - me.x, m.o[2] - me.z) / 40), 5, 0);
      if (m.id === myId) {
        stunMs = m.ms;
        stunUntil = performance.now() + m.ms;
        mouseDown = false;
        document.body.classList.add('zapped');
        setTimeout(() => document.body.classList.remove('zapped'), m.ms);
      } else if (m.id) {
        const o = others.get(m.id);
        if (o && o.p.alive) { setFallen(o, true); setTimeout(() => { if (o.p.alive) setFallen(o, false); }, m.ms); }
      }
      break;
    }
    case 'gas':
      gasFx.push({ p: m.p, until: performance.now() + m.time, next: 0 });
      break;
    case 'mine':
      addMine(m);
      break;
    case 'mineGone': {
      const mm = mineMeshes.get(m.id);
      if (mm) { scene.remove(mm); mineMeshes.delete(m.id); }
      break;
    }
    case 'raid':
      startRaid(m);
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
    case 'heal':
      if (m.id === myId) {
        Object.assign(me, { hp: m.hp, medkits: m.medkits });
        toast('Medkit +50');
        tone(660, 0.06, 0.25);
        updateHud();
      }
      break;
    case 'roundEnd': {
      if (!joined) break;
      const win = m.winner === me.team, draw = !m.winner;
      const earned = (win ? COINS.win : COINS.lose) + me.kills * COINS.kill;
      prof.coins += earned;
      saveProf();
      $('resultText').textContent = draw ? 'UNENTSCHIEDEN' : `TEAM ${TEAM_NAME[m.winner]} GEWINNT!`;
      $('resultText').style.color = draw ? '#fff' : TEAM_CSS[m.winner];
      $('resultScore').textContent = `${m.score.red} : ${m.score.blue}`;
      $('resultCoins').textContent = `+${earned} Münzen (${win ? 'Sieg' : draw ? 'Unentschieden' : 'Niederlage'}, ${me.kills} Kills) · Gesamt 🪙 ${prof.coins}`;
      alive = false;
      mouseDown = rightDown = false;
      if (document.pointerLockElement) document.exitPointerLock();
      show('death', false);
      show('result');
      break;
    }
    case 'menu':
      backToMenu();
      break;
  }
}

function join(team) {
  me.name = $('name').value.trim().slice(0, 16) || `Spieler${Math.floor(Math.random() * 1000)}`;
  me.team = team;
  me.light = !!MAPS[mapIndex]?.theme.dark;
  localStorage.setItem('arenaName', me.name);
  $('name').blur();
  const shield = prof.shield && prof.useShield;
  me.kit = { primary: shield ? -1 : prof.primary, carrier: prof.carrier, medkits: prof.medkits, flashUp: prof.flashUp, shield, helmet: prof.helmet, equip: prof.equip, eggs: prof.eggs };
  me.slots = me.kit.primary > 0 ? [me.kit.primary, 0, KNIFE] : [0, KNIFE];
  me.cd = {};
  me.w = me.slots[0];
  buildWeaponUi();
  send({ t: 'join', name: me.name, team, bots: $('botsOwn').checked, ...me.kit });
  tryLock();
}

function tryLock() {
  try { renderer.domElement.requestPointerLock()?.catch?.(() => {}); } catch { /* nicht erlaubt */ }
}

// ---------- Waffen ----------
function selectWeapon(i) {
  if (!WEAPONS[i] || i === me.w || !me.slots.includes(i)) return;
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
  if (!W.melee) me.ammo[me.w]--;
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
    if (W.melee || W.rocket) break; // Messer: kein Leuchtspur; Rakete kommt vom Server
    const d = [dir.x, dir.y, dir.z];
    let t = wallDist(o, d, W.range);
    for (const ot of others.values()) {
      if (ot.p.alive && ot.p.team !== me.team) {
        const q = ot.mesh.position;
        t = Math.min(t, rayPlayer(o, d, { x: q.x, y: q.y, z: q.z, crouch: ot.crouch }).t);
      }
    }
    const end = new THREE.Vector3(...o).addScaledVector(dir, t);
    if (W.flame) { flameAlong([start.x, start.y, start.z], [end.x, end.y, end.z]); continue; }
    tracer(start, end);
    if (t < W.range - 0.5) puff([end.x, end.y, end.z], 1, 0.35, 0xb8b0a0, 0.6, 0.3);
  }

  muzzleFlash.position.copy(fpModels[me.w].userData.tip.position);
  muzzleFlash.visible = !W.melee;
  setTimeout(() => { muzzleFlash.visible = false; }, 40);
  kickZ += [0.05, 0.03, 0.09, 0.04, 0.12, 0, 0.15, 0.01, -0.25][me.w] ?? 0.05;
  const recoil = W.kick * (adsT > 0.5 ? 0.6 : 1) * (me.crouch ? 0.7 : 1);
  me.pitch = Math.min(1.5, me.pitch + recoil);
  me.yaw += (Math.random() - 0.5) * recoil * 0.6;
  if (W.melee) noiseHit(0.15, 2.5, 1500);
  else if (W.flame) noiseHit(0.12, 0.5, 900);
  else bang(W.rocket ? 0.6 : 0.3, W.rocket ? 4 : me.w);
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
  if (e.code === 'KeyE' && alive) {
    if (myVeh !== null) send({ t: 'exit' });
    else { const v = nearVehicle(); if (v) send({ t: 'enter', v: v.v.id }); else { me.light = !me.light; click(); } }
    return;
  }
  if (myVeh !== null) { // im Fahrzeug: Leertaste = Rakete, Linksklick/J = MG
    if (e.code === 'Space') rocketQueued = true;
    if (e.code === 'KeyJ' || e.code === 'KeyF') fireQueued = true;
    if (e.code === 'KeyQ') echo();
    if (e.code === 'KeyB') send({ t: 'bots', on: !teamBots[me.team] });
    return;
  }
  if (e.code === 'KeyR') reload();
  if (e.code === 'KeyH' && alive && me.medkits > 0 && me.hp < PLAYER.hp) send({ t: 'heal' });
  if (e.code === 'KeyG') throwFlash();
  for (const [k, E] of Object.entries(EQUIP)) if (e.code === 'Key' + E.key) useEquip(k);
  if (e.code === 'KeyI') throwEgg();
  if (e.code === 'KeyQ') echo();
  if (e.code === 'KeyJ' || e.code === 'KeyF') fireQueued = true;
  if (e.code === 'KeyB') send({ t: 'bots', on: !teamBots[me.team] });
  if (e.code.startsWith('Digit')) selectWeapon(me.slots[Number(e.code.slice(5)) - 1]);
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
  if (!joined || !alive || myVeh !== null) return;
  const n = me.slots.length, k = me.slots.indexOf(me.w);
  selectWeapon(me.slots[(k + (e.deltaY > 0 ? 1 : n - 1)) % n]);
});
const zoomNow = () => 1 + (WEAPONS[me.w].ads - 1) * adsT;
addEventListener('mousemove', (e) => {
  if (!locked || !alive || performance.now() < stunUntil) return;
  const s = 0.0022 / (myVeh !== null ? (rightDown ? 2 : 1) : zoomNow());
  me.yaw -= e.movementX * s;
  me.pitch = myVeh !== null ? clamp(me.pitch - e.movementY * s, -0.5, 0.7) : clamp(me.pitch - e.movementY * s, -1.5, 1.5);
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
  composer.setSize(innerWidth, innerHeight);
});
$('name').value = localStorage.getItem('arenaName') || '';
$('joinRed').onclick = () => join('red');
$('joinBlue').onclick = () => join('blue');
buildWeaponUi();

// ---------- Bewegung ----------
function updateMe(dt) {
  if (!alive) return { moving: false, sprint: false };
  if (myVeh !== null) { updateDriving(dt); return { moving: false, sprint: false, walking: false }; }
  if (performance.now() < stunUntil) return { moving: false, sprint: false, walking: false }; // betäubt: eingefroren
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
  const firing = mouseDown || keys.KeyJ || keys.KeyF;
  const sprint = keys.ShiftLeft && f > 0 && !me.crouch && adsT < 0.3 && !firing && me.reloading < 0 && !me.kit?.shield;
  // Leiter: W klettert hoch, S runter; oben kann man auf das Dach / die Straße weitergehen
  const L = (MAPS[mapIndex].ladders || []).find((l) => Math.abs(me.x - l.x) < 0.6 && Math.abs(me.z - l.z) < 0.6 && me.y > l.y0 - 0.2 && me.y < l.top + 0.3);
  const atTop = L && me.y >= L.top - 0.05;
  if (L && (f !== 0 || me.y > groundAt(me.x, me.z, me.y) + 0.05) && !(atTop && f > 0)) {
    me.y = clamp(me.y + f * 3.2 * dt, L.y0, L.top);
    me.vy = 0;
    me.onGround = true;
    return { moving: f !== 0, sprint: false, walking: false };
  }
  if (len > 0) {
    const speed = me.crouch ? PLAYER.crouchSpeed : me.kit?.shield ? SHIELD.speed : sprint ? PLAYER.sprint : adsT > 0.5 ? PLAYER.speed * 0.6 : PLAYER.speed;
    const sp = speed * CARRIERS[me.kit?.carrier ?? 0].speed * dt / len;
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
  const vo = myVeh !== null && alive ? vehs.get(myVeh) : null;
  if (vo) { // 3rd Person hinter dem Fahrzeug, Rechtsklick/K = näher ran und zoomen
    const T = VEHICLES[vo.v.type], aim = rightDown || keys.KeyK;
    const f = new THREE.Vector3(-Math.sin(me.yaw) * Math.cos(me.pitch), Math.sin(me.pitch), -Math.cos(me.yaw) * Math.cos(me.pitch));
    const pivot = vo.mesh.position.clone().add(new THREE.Vector3(0, T.eye + (aim ? 0.4 : 1.2), 0));
    camera.position.copy(pivot).addScaledVector(f, aim ? -4 : -11);
    camera.position.y = Math.max(camera.position.y, terrain(camera.position.x, camera.position.z) + 0.6);
    camera.rotation.set(me.pitch, me.yaw, 0);
    const fov = aim ? 35 : 72;
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 10); camera.updateProjectionMatrix(); }
    return;
  }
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
  } else if (performance.now() < stunUntil) { // Taser: umfallen, zittern, nach 1 s wieder aufstehen
    const left = stunUntil - performance.now(), e = Math.min(1, (stunMs - left) / 180, left / 250), j = () => (Math.random() - 0.5) * 0.06;
    camera.position.set(me.x + j(), me.y + me.eyeH - 1.2 * e + j(), me.z + j());
    camera.rotation.set(me.pitch + j(), me.yaw + j(), 1.1 * e + j());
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
  if (myVeh !== null) { adsT = 0; viewModel.visible = false; document.body.classList.remove('scoped'); return; }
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
  if (model.userData.lens) model.userData.lens.material = me.light ? VM_MAT.lamp : VM_MAT.accent;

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
    m.visible = o.p.veh === null || o.p.veh === undefined; // Fahrer sitzt im Fahrzeug
    const showX = echoOn && o.p.alive && Math.hypot(m.position.x - me.x, m.position.z - me.z) < ECHO.radius;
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
  torch.intensity = joined && alive && me.light && myVeh === null ? 260 : 0;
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
  composer.setPixelRatio(pixelRatio);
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

  if (joined && alive && myVeh !== null) {
    const o = vehs.get(myVeh);
    if (o && o.v.type === 'tank') {
      const W = WEAPONS[MG];
      if ((mouseDown || keys.KeyJ || keys.KeyF || fireQueued) && now >= drive.mgReady && now - me.lastShot >= W.interval) vehFire('mg', now);
      if (rocketQueued && now - drive.lastRocket >= ROCKET.cooldown) vehFire('rocket', now);
    }
    fireQueued = rocketQueued = false;
    netTimer += dt;
    if (netTimer >= 0.05 && o) {
      netTimer = 0;
      const p = o.mesh.position;
      send({ t: 'vstate', x: p.x, y: p.y, z: p.z, yaw: drive.yaw, ty: me.yaw, tp: me.pitch });
    }
    statusTimer -= dt;
    if (statusTimer <= 0) { statusTimer = 0.2; updateStatus(now); }
  } else if (joined && alive) {
    const W = WEAPONS[me.w];
    const wants = performance.now() < stunUntil ? false : W.auto ? (mouseDown || keys.KeyJ || keys.KeyF || fireQueued) : fireQueued;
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
  updateVehicles(dt, now);
  updateExtras(dt, now);
  updateEffects(dt, now);
  updatePuffs(dt);
  if (joined && now < echoUntil) renderEcho();
  else if (gfx > 0) composer.render(dt);
  else renderer.render(scene, camera);
});
setInterval(() => { if (!joined) renderRoundInfo(); }, 1000);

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
