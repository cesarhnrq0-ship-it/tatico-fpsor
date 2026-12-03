// =====================================================================
// main.js — Cliente: renderização, controles FPS, HUD, menus e efeitos
// =====================================================================
import * as THREE from 'three';
import { buildMap, SITES, SPAWN_ZONES, MAP_GRID, MAP_HALF, inRect, groundHeight, isBlocked, PLAYER_RADIUS, STEP_HEIGHT, DYNAMIC, BARRIER_RECTS, makeBarrierMaterial } from './map.js';
import { WEAPONS, SHOP, itemInfo, buildWeaponModel } from './weapons.js';
import { AGENTS, AGENT_LIST, agentOf } from './agents.js';
import { RARITIES, SKINS, SKIN_BY_ID, skinLabel, skinCss, rollSkin, loadInventory, saveInventory } from './skins.js';
import { AudioSys } from './audio.js';
import { Network, HostGame, RULES } from './network.js';

const $ = id => document.getElementById(id);
const now = () => performance.now() / 1000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = v => Math.round(v * 100) / 100;
const audio = new AudioSys();

// =====================================================================
// CONFIGURAÇÕES (salvas no navegador)
// =====================================================================
const SKEY = 'taticofps_settings';
const DEFAULTS = { quality: 'medio', showFps: false, sens: 1.0, volume: 0.6, fov: 78, chColor: '#00ff88', chLen: 6, chGap: 4, chThick: 2, chDot: false, chOutline: true };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SKEY) || '{}') }; } catch (_) { /* ignore */ }
function saveSettings() { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch (_) { /* ignore */ } }

function applyCrosshairTo(el) {
  el.style.setProperty('--c', settings.chColor);
  el.style.setProperty('--len', settings.chLen + 'px');
  el.style.setProperty('--gap', settings.chGap + 'px');
  el.style.setProperty('--th', settings.chThick + 'px');
  el.style.setProperty('--ol', settings.chOutline ? '1px' : '0px');
  el.classList.toggle('dot', !!settings.chDot);
}
function applySettings() {
  applyCrosshairTo($('crosshair'));
  applyCrosshairTo($('crosshair-preview'));
  audio.setVolume(settings.volume);
  camera.fov = settings.fov; camera.updateProjectionMatrix();
  if (typeof applyQuality === 'function' && world) applyQuality();
  $('fps-counter').classList.toggle('hidden', !settings.showFps);
}

// =====================================================================
// RENDERIZAÇÃO
// =====================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(settings.quality === 'baixo' ? 0.75 : settings.quality === 'alto' ? Math.min(window.devicePixelRatio, 1.5) : 1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.autoClear = false;
$('game-container').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(settings.fov, window.innerWidth / window.innerHeight, 0.05, 400);
camera.rotation.order = 'YXZ';
scene.add(camera);

// Cena separada para a arma na mão (não atravessa paredes)
const vmScene = new THREE.Scene();
const vmCamera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.01, 10);
vmScene.add(new THREE.AmbientLight(0xffffff, 1.2));
const vmLight = new THREE.DirectionalLight(0xffffff, 1.6);
vmLight.position.set(1, 2, 1);
vmScene.add(vmLight);

const world = buildMap(scene);

// Qualidade gráfica: Baixo = sem sombras e resolução menor · Médio = sombras atualizadas a cada 2 quadros · Alto = tudo
function applyQuality() {
  const q = settings.quality;
  renderer.setPixelRatio(q === 'baixo' ? 0.75 : q === 'alto' ? Math.min(window.devicePixelRatio, 1.5) : 1);
  renderer.setSize(window.innerWidth, window.innerHeight);
  const shadows = q !== 'baixo';
  if (renderer.shadowMap.enabled !== shadows) {
    renderer.shadowMap.enabled = shadows;
    scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
  }
  world.sun.castShadow = shadows;
  const size = q === 'alto' ? 2048 : 1024;
  if (world.sun.shadow.mapSize.x !== size) {
    world.sun.shadow.mapSize.set(size, size);
    if (world.sun.shadow.map) { world.sun.shadow.map.dispose(); world.sun.shadow.map = null; }
  }
  renderer.shadowMap.autoUpdate = q === 'alto';
}
applyQuality();

// luz do clarão do disparo (presa na câmera)
const muzzleLight = new THREE.PointLight(0xffc870, 0, 8, 2);
muzzleLight.position.set(0.2, -0.1, -0.8);
camera.add(muzzleLight);

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = vmCamera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix(); vmCamera.updateProjectionMatrix();
});

// =====================================================================
// ARMA NA MÃO (viewmodel)
// =====================================================================
const vm = { group: new THREE.Group(), model: null, id: null, kick: 0, bobT: 0, flashT: 0, drawAnim: 0, swing: 0 };
vmScene.add(vm.group);
const gloveMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.8 });
const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x3b4a5a, roughness: 0.9 });
const hand = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.1), gloveMat);
hand.position.set(0, -0.06, 0.05);
const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.35), sleeveMat);
sleeve.position.set(0.03, -0.1, 0.25); sleeve.rotation.x = 0.25;
vm.group.add(hand, sleeve);
const vmFlash = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8),
  new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9 }));
vmFlash.visible = false;

function setViewModel(id, skin = null) {
  if (vm.model) vm.group.remove(vm.model);
  vm.model = buildWeaponModel(id, skin);
  vm.skin = skin;
  vm.model.add(vmFlash);
  vmFlash.position.copy(vm.model.userData.muzzle);
  vmFlash.scale.setScalar(id === 'operator' ? 1.6 : 1);
  vm.group.add(vm.model);
  vm.id = id;
  vm.drawAnim = 1;
}

// =====================================================================
// JOGADORES REMOTOS
// =====================================================================
const SIDE_COLORS = { ATK: 0xd9553b, DEF: 0x2aa9a0 };
const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a27a, roughness: 0.8 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.85 });

function makeNameSprite(name, color) {
  const c = document.createElement('canvas');
  c.width = 384; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 30px Arial';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(name, 192, 32);
  ctx.fillStyle = color; ctx.fillText(name, 192, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(2.4, 0.4, 1);
  s.renderOrder = 999;
  return s;
}

const revealMat = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ff2a3a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(32, 4); ctx.lineTo(60, 32); ctx.lineTo(32, 60); ctx.lineTo(4, 32); ctx.closePath(); ctx.fill(); ctx.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true });
})();
function isRevealed(pos) {
  const t = now();
  for (const r of G.reveals) {
    if (t < r.until && Math.hypot(pos.x - r.x, pos.z - r.z) <= r.r) return true;
  }
  return false;
}

class RemotePlayer {
  constructor(id, name) {
    this.id = id; this.name = name; this.side = null; this.ally = false; this.alive = false;
    this.pos = new THREE.Vector3(0, -50, 0); this.tpos = this.pos.clone();
    this.yaw = 0; this.tyaw = 0; this.pitch = 0; this.crouch = 0; this.tcrouch = 0;
    this.weapon = null; this.mv = 0; this.stepT = 0; this.hiddenForSpec = false;

    this.group = new THREE.Group();
    this.mat = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.7 });

    this.legs = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.86, 0.3), darkMat);
    this.legs.position.y = 0.43;
    this.torso = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.72, 0.34), this.mat);
    this.torso.position.y = 1.22;
    this.head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.32, 0.3), skinMat);
    this.head.position.y = 1.76;
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.34), this.mat);
    helmet.position.y = 0.14; this.head.add(helmet);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.08, 0.04), darkMat);
    visor.position.set(0, 0.03, -0.16); this.head.add(visor);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.55, 0.14), this.mat);
    armL.position.set(-0.36, 0.0, -0.08); armL.rotation.x = 0.7; this.torso.add(armL);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.55, 0.14), this.mat);
    armR.position.set(0.36, 0.0, -0.08); armR.rotation.x = 0.7; this.torso.add(armR);
    this.gunHolder = new THREE.Group();
    this.gunHolder.position.set(0.16, 0.12, -0.32);
    this.torso.add(this.gunHolder);

    this.group.add(this.legs, this.torso, this.head);
    const zones = [[this.head, 'head'], [helmet, 'head'], [this.torso, 'body'], [armL, 'body'], [armR, 'body'], [this.legs, 'legs']];
    this.hitboxes = [];
    for (const [m, z] of zones) { m.userData = { pid: id, zone: z }; this.hitboxes.push(m); }
    this.group.traverse(o => { if (o.isMesh) { o.castShadow = true; } });

    this.tag = null;
    this.group.visible = false;
    scene.add(this.group);
    // marcador vermelho (aparece através das paredes quando o inimigo está revelado)
    this.marker = new THREE.Sprite(revealMat);
    this.marker.scale.set(0.6, 0.6, 1);
    this.marker.renderOrder = 998;
    this.marker.visible = false;
    scene.add(this.marker);
    this.deathT = -1;
  }

  die() {
    this.alive = false;
    this.deathT = 0;
  }

  setInfo(name, side, ally, alive, agent) {
    if (side !== this.side || ally !== this.ally || name !== this.name || agent !== this.agent || !this.tag) {
      this.side = side; this.ally = ally; this.name = name; this.agent = agent;
      this.mat.color.setHex(SIDE_COLORS[side] || 0x888888);
      if (this.tag) { this.group.remove(this.tag); this.tag.material.map.dispose(); }
      this.tag = makeNameSprite(name + ' · ' + agentOf(agent).name, ally ? '#9fffe9' : '#ff8a8a');
      this.tag.position.y = 2.25;
      this.tag.visible = ally;
      this.group.add(this.tag);
    }
    this.alive = alive;
  }

  setWeapon(id, skin = null) {
    if (id === this.weapon && skin === this.wskin) return;
    this.weapon = id; this.wskin = skin;
    this.gunHolder.clear();
    if (id && WEAPONS[id]) { const m = buildWeaponModel(id, skin); m.scale.setScalar(1.25); this.gunHolder.add(m); }
  }

  teleport(x, y, z, yaw) {
    this.pos.set(x, y, z); this.tpos.set(x, y, z); this.yaw = this.tyaw = yaw;
  }

  setTarget(a) {
    this.tpos.set(a[0], a[1], a[2]);
    this.tyaw = a[3]; this.pitch = a[4] || 0; this.tcrouch = a[5] ? 1 : 0;
    this.setWeapon(a[6], a[8] || null); this.mv = a[7] || 0;
    if (this.pos.y < -20) this.pos.copy(this.tpos);
  }

  update(dt) {
    const k = 1 - Math.exp(-dt * 14);
    this.pos.lerp(this.tpos, k);
    let dy = this.tyaw - this.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * k;
    this.crouch += (this.tcrouch - this.crouch) * Math.min(1, dt * 12);

    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    // animação de queda ao morrer
    if (!this.alive && this.deathT >= 0) {
      this.deathT += dt;
      this.group.rotation.x = -Math.min(1, this.deathT / 0.35) * Math.PI / 2;
      this.group.position.y = this.pos.y + 0.15;
      this.group.visible = this.deathT < 3.5 && !this.hiddenForSpec;
      this.marker.visible = false;
      return;
    }
    this.group.rotation.x = 0;
    this.deathT = -1;
    const rev = this.alive && !this.ally && isRevealed(this.pos);
    this.marker.visible = rev;
    if (rev) this.marker.position.set(this.pos.x, this.pos.y + 2.3 - this.crouch * 0.5, this.pos.z);
    const c = this.crouch;
    this.legs.scale.y = 1 - 0.45 * c;
    this.legs.position.y = 0.43 * (1 - 0.45 * c);
    this.torso.position.y = 1.22 - 0.5 * c;
    this.head.position.y = 1.76 - 0.5 * c;
    this.head.rotation.x = this.pitch * 0.5;
    this.gunHolder.rotation.x = this.pitch;
    this.group.visible = this.alive && !this.hiddenForSpec;

    if (this.alive && this.mv === 2) {
      this.stepT -= dt;
      if (this.stepT <= 0) { audio.footstep(this.pos, 1); this.stepT = 0.36; }
    }
  }

  dispose() {
    scene.remove(this.group);
    scene.remove(this.marker);
  }
}

// =====================================================================
// ESTADO DO CLIENTE
// =====================================================================
const G = {
  net: null, host: null, myId: null, hostId: null, code: null, name: '',
  inMatch: false, state: null, timerLocal: 0, lobbyPlayers: [],
  me: { pos: new THREE.Vector3(0, 0, 34), vel: new THREE.Vector3(), yaw: 0, pitch: 0, onGround: true, crouchT: 0, alive: false, hp: 100, armor: 0 },
  inv: { primary: null, secondary: 'classic', smoke: 0, flash: 0, spike: false },
  lastPrimary: null, lastSecondary: null, pendingNades: { smoke: 0, flash: 0 },
  weapon: null, lastWeapon: 'knife', ammo: {},
  nextFire: 0, reloadingUntil: 0, reloadWeapon: null, drawUntil: 0, triggerHeld: false, mouseDown: false, scoped: false,
  recoil: { p: 0, y: 0 }, shotsFired: 0, lastShot: 0,
  keys: {}, locked: false, buyOpen: false, settingsOpen: false, paused: false, endOpen: false,
  remotes: new Map(),
  nades: [], smokes: [], tracers: [], decals: [], particles: [], explosions: [],
  planting: null, spectateId: null, deadAt: 0,
  lastPosSend: 0, stepT: 0, dmgFlash: 0, flashT: 0, shake: 0, beepT: 0, plantTickT: 0,
  halftimePending: false, bannerTimer: null, wasOnGround: true,
  agent: 'duelista', pendingQ: 0, eCdLocal: 0, furyUntil: 0, dashUntil: 0, dashDir: new THREE.Vector3(), healFlash: 0,
  walls: [], dynMeshes: [], dropMeshes: new Map(), barriersOn: false, leaving: false,
  skinInv: loadInventory(), invOpen: false, caseSpinning: false,
  reveals: [], arrows: [], fpsFrames: 0, fpsT: 0, frameN: 0, mmT: 0,
};

function myPlayer() { return G.state && G.state.players[G.myId]; }
function myTeam() { const p = myPlayer(); return p ? p.team : null; }
function sideOfTeam(team) { return G.state ? G.state.sideOf[team] : null; }
function mySide() { const t = myTeam(); return t ? sideOfTeam(t) : null; }
function playerName(id) { const p = G.state && G.state.players[id]; return p ? p.name : (id === G.myId ? G.name : '???'); }

// =====================================================================
// EFEITOS (tracers, impactos, granadas, fumaça, spike, explosão)
// =====================================================================
const tracerMat = new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.85 });
function addTracer(from, to) {
  const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
  const line = new THREE.Line(geo, tracerMat.clone());
  scene.add(line);
  G.tracers.push({ obj: line, t: 0.07 });
}

const decalGeo = new THREE.PlaneGeometry(0.1, 0.1);
const decalMat = new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -4, depthWrite: false });
const sparkGeo = new THREE.SphereGeometry(0.04, 6, 6);
function addImpact(point, normal, blood = false) {
  if (!blood && normal) {
    const d = new THREE.Mesh(decalGeo, decalMat);
    d.position.copy(point).addScaledVector(normal, 0.01);
    d.lookAt(point.clone().add(normal));
    scene.add(d);
    G.decals.push(d);
    if (G.decals.length > 80) scene.remove(G.decals.shift());
  }
  const n = blood ? 8 : 5;
  const mat = new THREE.MeshBasicMaterial({ color: blood ? 0xb0101a : 0xffd890 });
  for (let i = 0; i < n; i++) {
    const s = new THREE.Mesh(sparkGeo, mat);
    s.position.copy(point);
    const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(blood ? 3 : 4);
    if (normal) v.addScaledVector(normal, 2);
    scene.add(s);
    G.particles.push({ obj: s, vel: v, t: blood ? 0.4 : 0.25 });
  }
}

function spawnNade(kind, o, v) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 10),
    new THREE.MeshStandardMaterial({ color: kind === 'smoke' ? 0x7a8a6a : 0xe0e0e0, metalness: 0.4, roughness: 0.4 }));
  mesh.castShadow = true;
  mesh.position.set(o[0], o[1], o[2]);
  scene.add(mesh);
  G.nades.push({ kind, pos: mesh.position, vel: new THREE.Vector3(v[0], v[1], v[2]), t: 0, fuse: kind === 'smoke' ? 1.6 : 1.1, mesh });
}

function updateNades(dt) {
  for (let i = G.nades.length - 1; i >= 0; i--) {
    const n = G.nades[i];
    const steps = 3, h = dt / steps;
    for (let s = 0; s < steps; s++) {
      n.vel.y -= 14 * h;
      const nx = n.pos.x + n.vel.x * h;
      if (isBlocked(nx, n.pos.z, n.pos.y - 0.1, 0.2, 0.1, 0)) { n.vel.x *= -0.45; if (Math.abs(n.vel.x) > 1.5) audio.bounce(n.pos); }
      else n.pos.x = nx;
      const nz = n.pos.z + n.vel.z * h;
      if (isBlocked(n.pos.x, nz, n.pos.y - 0.1, 0.2, 0.1, 0)) { n.vel.z *= -0.45; if (Math.abs(n.vel.z) > 1.5) audio.bounce(n.pos); }
      else n.pos.z = nz;
      let ny = n.pos.y + n.vel.y * h;
      const g = groundHeight(n.pos.x, n.pos.z, n.pos.y, 0.05, 0.08) + 0.08;
      if (ny < g) {
        ny = g;
        if (n.vel.y < -2) audio.bounce(n.pos);
        n.vel.y = -n.vel.y * 0.35;
        n.vel.x *= 0.7; n.vel.z *= 0.7;
      }
      n.pos.y = ny;
    }
    n.t += dt;
    if (n.t >= n.fuse) {
      scene.remove(n.mesh);
      G.nades.splice(i, 1);
      if (n.kind === 'smoke') spawnSmoke(n.pos.clone());
      else detonateFlash(n.pos.clone());
    }
  }
}

function spawnSmoke(pos, scale = 1, dur = 15) {
  const mat = new THREE.MeshLambertMaterial({ color: 0xb8bec4, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const group = new THREE.Group();
  const offsets = [[0, 1.6, 0], [1.4, 1.3, 0.5], [-1.3, 1.4, -0.6], [0.4, 1.2, 1.5], [-0.5, 1.3, -1.5], [0.8, 2.8, -0.3], [-0.7, 2.7, 0.6], [0, 3.6, 0], [1.2, 1.0, -1.2]];
  for (const o of offsets) {
    const s = new THREE.Mesh(new THREE.SphereGeometry((2.0 + Math.random() * 0.5) * scale, 10, 8), mat);
    s.position.set(o[0] * scale, (o[1] - 0.6) * Math.max(0.75, scale), o[2] * scale);
    group.add(s);
  }
  group.position.copy(pos);
  group.position.y = Math.max(0, pos.y - 0.08);
  group.scale.setScalar(0.1);
  scene.add(group);
  G.smokes.push({ group, mat, t: 0, dur, pos: group.position.clone().add(new THREE.Vector3(0, 1.6 * Math.max(0.75, scale), 0)), radius: 3.6 * scale });
  audio.smokePop(pos);
}

function updateSmokes(dt) {
  let inside = 0;
  for (let i = G.smokes.length - 1; i >= 0; i--) {
    const s = G.smokes[i];
    s.t += dt;
    const grow = Math.min(1, s.t / 0.7);
    s.group.scale.setScalar(0.1 + 0.9 * grow);
    let op = 0.96;
    if (s.t < 0.7) op = 0.96 * grow;
    else if (s.t > s.dur - 1.5) op = 0.96 * Math.max(0, (s.dur - s.t) / 1.5);
    s.mat.opacity = op;
    const d = camera.position.distanceTo(s.pos);
    if (d < s.radius * grow) inside = Math.max(inside, op * (1 - d / (s.radius * grow + 0.01)) * 1.6);
    if (s.t >= s.dur) { scene.remove(s.group); G.smokes.splice(i, 1); }
  }
  $('smoke-overlay').style.opacity = Math.min(0.97, inside);
}

const raycaster = new THREE.Raycaster();
function solidMeshes() { return G.dynMeshes.length ? world.meshes.concat(G.dynMeshes) : world.meshes; }
function castMap(origin, dir, far) {
  raycaster.set(origin, dir); raycaster.far = far;
  const hits = raycaster.intersectObjects(solidMeshes(), false);
  return hits[0] || null;
}

function detonateFlash(pos) {
  // clarão visual
  const light = new THREE.PointLight(0xffffff, 40, 30, 2);
  light.position.copy(pos);
  scene.add(light);
  G.explosions.push({ light, t: 0.25, max: 0.25, kind: 'flash' });
  let ring = 0;
  if (G.me.alive && G.inMatch) {
    const eye = camera.position.clone();
    const to = pos.clone().sub(eye);
    const dist = to.length();
    if (dist < 45) {
      to.normalize();
      const blocked = castMap(eye, to, Math.max(0.01, dist - 0.3));
      if (!blocked) {
        const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd);
        const dot = fwd.dot(to);
        const facing = dot > 0.5 ? 1 : dot > 0 ? 0.7 : dot > -0.5 ? 0.3 : 0.08;
        const strength = facing * (1 - dist / 50);
        G.flashT = Math.max(G.flashT, 3.0 * strength);
        ring = strength;
      }
    }
  }
  audio.flashBang(pos, ring);
}

// Spike (modelo)
const spikeObj = new THREE.Group();
{
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.18, 10), new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.6, roughness: 0.4 }));
  base.position.y = 0.09;
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.32, 10), new THREE.MeshStandardMaterial({ color: 0xff2a3a, emissive: 0xff2a3a, emissiveIntensity: 1 }));
  core.position.y = 0.3;
  const top = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.2, 10), new THREE.MeshStandardMaterial({ color: 0x3a3f47, metalness: 0.7, roughness: 0.3 }));
  top.position.y = 0.55;
  spikeObj.add(base, core, top);
  spikeObj.userData.core = core;
  spikeObj.traverse(o => { if (o.isMesh) o.castShadow = true; });
  const l = new THREE.PointLight(0xff2a3a, 0, 6, 2); l.position.y = 0.6; spikeObj.add(l); spikeObj.userData.light = l;
  spikeObj.visible = false;
  scene.add(spikeObj);
}

function updateSpikeVisual() {
  const s = G.state && G.state.spike;
  if (!s || !s.pos || !['dropped', 'planted'].includes(s.state)) { spikeObj.visible = false; return; }
  spikeObj.visible = true;
  spikeObj.position.set(s.pos[0], s.pos[1], s.pos[2]);
  spikeObj.rotation.z = s.state === 'dropped' ? Math.PI / 2 : 0;
  if (s.state === 'dropped') spikeObj.position.y += 0.15;
}

function spawnExplosion(p) {
  const pos = new THREE.Vector3(p[0], p[1] + 1, p[2]);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9 }));
  ball.position.copy(pos);
  scene.add(ball);
  const light = new THREE.PointLight(0xff9040, 80, 60, 2);
  light.position.copy(pos);
  scene.add(light);
  G.explosions.push({ ball, light, t: 1.2, max: 1.2, kind: 'boom' });
  G.shake = 1.2;
}

function updateFx(dt) {
  for (const g of G.dropMeshes.values()) g.rotation.y += dt * 1.2;
  updateWalls(dt);
  for (let i = G.tracers.length - 1; i >= 0; i--) {
    const t = G.tracers[i]; t.t -= dt;
    t.obj.material.opacity = Math.max(0, t.t / 0.07) * 0.85;
    if (t.t <= 0) { scene.remove(t.obj); t.obj.geometry.dispose(); G.tracers.splice(i, 1); }
  }
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i]; p.t -= dt;
    p.vel.y -= 12 * dt;
    p.obj.position.addScaledVector(p.vel, dt);
    if (p.t <= 0) { scene.remove(p.obj); G.particles.splice(i, 1); }
  }
  for (let i = G.explosions.length - 1; i >= 0; i--) {
    const e = G.explosions[i]; e.t -= dt;
    const k = Math.max(0, e.t / e.max);
    if (e.light) e.light.intensity = (e.kind === 'boom' ? 80 : 40) * k;
    if (e.ball) { e.ball.scale.setScalar(1 + (1 - k) * RULES.explosionRadius); e.ball.material.opacity = 0.9 * k; }
    if (e.ring) { e.ring.scale.setScalar(Math.max(0.01, (1 - k) * e.radius)); e.ring.material.opacity = 0.8 * k; }
    if (e.t <= 0) { if (e.light) scene.remove(e.light); if (e.ball) scene.remove(e.ball); if (e.ring) scene.remove(e.ring); G.explosions.splice(i, 1); }
  }
  // spike piscando
  if (spikeObj.visible && G.state && G.state.spike.state === 'planted') {
    const blink = (Math.sin(now() * 12) > 0) ? 1 : 0.2;
    spikeObj.userData.core.material.emissiveIntensity = blink * 2;
    spikeObj.userData.light.intensity = blink * 3;
  } else if (spikeObj.visible) {
    spikeObj.userData.light.intensity = 0.6;
  }
}

function clearRoundFx() {
  for (const n of G.nades) scene.remove(n.mesh);
  for (const s of G.smokes) scene.remove(s.group);
  for (const d of G.decals) scene.remove(d);
  G.nades = []; G.smokes = []; G.decals = [];
  G.flashT = 0; G.dmgFlash = 0;
  while (G.walls.length) removeWall(G.walls[0]);
  G.furyUntil = 0; G.dashUntil = 0;
  G.reveals = [];
}

// ---------- Barreiras da fase de compra ----------
const barrierMat = makeBarrierMaterial();
const barrierObjs = BARRIER_RECTS.map(b => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0), barrierMat);
  m.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
  m.visible = false;
  m.renderOrder = 5;
  scene.add(m);
  return { mesh: m, coll: b };
});
function setBarriers(on) {
  if (on === G.barriersOn) return;
  G.barriersOn = on;
  for (const b of barrierObjs) {
    b.mesh.visible = on;
    const ci = DYNAMIC.indexOf(b.coll);
    if (on && ci < 0) DYNAMIC.push(b.coll);
    if (!on && ci >= 0) DYNAMIC.splice(ci, 1);
    const mi = G.dynMeshes.indexOf(b.mesh);
    if (on && mi < 0) G.dynMeshes.push(b.mesh);
    if (!on && mi >= 0) G.dynMeshes.splice(mi, 1);
  }
}

// ---------- Muro da Sentinela ----------
const wallMat = new THREE.MeshStandardMaterial({ color: 0x39d98a, emissive: 0x0f5a35, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.9 });
function spawnWall(pos, axis, dur, wid) {
  const len = 5, thick = 0.5, h = 3.2;
  const [x, y, z] = pos;
  const coll = axis === 'x'
    ? { x0: x - len / 2, x1: x + len / 2, z0: z - thick / 2, z1: z + thick / 2, y0: y - 0.2, y1: y + h, kind: 'wall' }
    : { x0: x - thick / 2, x1: x + thick / 2, z0: z - len / 2, z1: z + len / 2, y0: y - 0.2, y1: y + h, kind: 'wall' };
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(coll.x1 - coll.x0, coll.y1 - coll.y0, coll.z1 - coll.z0), wallMat);
  mesh.position.set(x, (coll.y0 + coll.y1) / 2, z);
  mesh.castShadow = true;
  mesh.scale.y = 0.05;
  scene.add(mesh);
  DYNAMIC.push(coll);
  G.dynMeshes.push(mesh);
  const w = { wid, mesh, coll, t: 0, dur };
  G.walls.push(w);
  // se o muro nascer em cima de mim, me empurra pra fora
  const me = G.me;
  if (me.alive && isBlocked(me.pos.x, me.pos.z, me.pos.y, STAND_H)) {
    for (let k = 0; k < 20 && isBlocked(me.pos.x, me.pos.z, me.pos.y, STAND_H); k++) {
      const dx = me.pos.x - x, dz = me.pos.z - z;
      if (axis === 'x') me.pos.z += (dz >= 0 ? 0.15 : -0.15); else me.pos.x += (dx >= 0 ? 0.15 : -0.15);
    }
  }
}
function removeWall(w) {
  scene.remove(w.mesh);
  const ci = DYNAMIC.indexOf(w.coll); if (ci >= 0) DYNAMIC.splice(ci, 1);
  const mi = G.dynMeshes.indexOf(w.mesh); if (mi >= 0) G.dynMeshes.splice(mi, 1);
  const i = G.walls.indexOf(w); if (i >= 0) G.walls.splice(i, 1);
}
function updateWalls(dt) {
  for (const w of [...G.walls]) {
    w.t += dt;
    w.mesh.scale.y = Math.min(1, 0.05 + w.t * 4);
    if (w.t > w.dur - 1) w.mesh.material.opacity = 0.9;
    if (w.t >= w.dur) removeWall(w);
  }
}

// ---------- Efeito visual do pulso/flecha (anel que se expande) ----------
function spawnPulseFx(pos, radius) {
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffb02e, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(pos[0], (pos[1] || 0) + 0.1, pos[2]);
  scene.add(ring);
  G.explosions.push({ ring, radius, t: 0.8, max: 0.8, kind: 'ring' });
}

// ---------- Minimapa ----------
const mm = { canvas: null, ctx: null, base: null, S: 220 };
function buildMinimapBase() {
  const S = mm.S, N = MAP_GRID.length, cs = S / N;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(20,26,32,0.9)'; ctx.fillRect(0, 0, S, S);
  for (let r = 0; r < N; r++) for (let col = 0; col < N; col++) {
    const ch = MAP_GRID[r][col];
    if (ch === '#') continue;
    ctx.fillStyle = ch === 'c' || ch === 'k' ? '#7a6548' : (ch >= '1' && ch <= '5') ? '#b9a27c' : '#d8c29a';
    ctx.fillRect(col * cs, r * cs, cs + 0.5, cs + 0.5);
  }
  const toMM = (x, z) => [(x + MAP_HALF) / (MAP_HALF * 2) * S, (z + MAP_HALF) / (MAP_HALF * 2) * S];
  for (const [k, col] of [['A', '#ff4655'], ['B', '#ffb13b']]) {
    const st = SITES[k]; const [x0, y0] = toMM(st.x0, st.z0); const [x1, y1] = toMM(st.x1, st.z1);
    ctx.fillStyle = col + '44'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = col; ctx.font = 'bold 22px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(k, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  mm.base = c; mm.toMM = toMM;
}
function drawMinimap() {
  if (!mm.canvas) { mm.canvas = $('minimap'); mm.ctx = mm.canvas.getContext('2d'); buildMinimapBase(); }
  const ctx = mm.ctx, toMM = mm.toMM, t = now();
  ctx.clearRect(0, 0, mm.S, mm.S);
  ctx.drawImage(mm.base, 0, 0);
  // pulsos de revelação
  for (const r of G.reveals) {
    if (t > r.until) continue;
    const [x, y] = toMM(r.x, r.z);
    ctx.strokeStyle = 'rgba(255,176,46,0.7)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, r.r / (MAP_HALF * 2) * mm.S, 0, Math.PI * 2); ctx.stroke();
  }
  G.reveals = G.reveals.filter(r => t < r.until);
  // spike
  const sp = G.state && G.state.spike;
  if (sp && sp.pos && (sp.state === 'planted' || (sp.state === 'dropped' && mySide() === 'ATK'))) {
    const [x, y] = toMM(sp.pos[0], sp.pos[2]);
    ctx.fillStyle = (sp.state === 'planted' && Math.sin(t * 10) > 0) ? '#ffffff' : '#ff2a3a';
    ctx.fillRect(x - 4, y - 4, 8, 8);
  }
  // jogadores
  for (const r of G.remotes.values()) {
    if (!r.alive) continue;
    const show = r.ally || isRevealed(r.pos);
    if (!show) continue;
    const [x, y] = toMM(r.pos.x, r.pos.z);
    ctx.fillStyle = r.ally ? '#35d0c4' : '#ff2a3a';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
    if (r.ally && r.id && G.state && G.state.players[r.id] && G.state.players[r.id].inv.spike) { ctx.strokeStyle = '#ff8a3d'; ctx.lineWidth = 2; ctx.stroke(); }
  }
  // eu (seta na direção que estou olhando)
  const me = G.me;
  const camPos = me.alive ? me.pos : camera.position;
  const yaw = me.alive ? me.yaw : camera.rotation.y;
  const [x, y] = toMM(camPos.x, camPos.z);
  ctx.save(); ctx.translate(x, y); ctx.rotate(-yaw);
  ctx.fillStyle = me.alive ? '#ffe45a' : '#aaaaaa';
  ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5, 5); ctx.lineTo(0, 2); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ---------- Armas no chão ----------
function syncDrops(drops) {
  drops = drops || {};
  for (const [id, m] of G.dropMeshes) {
    if (!drops[id]) { scene.remove(m); G.dropMeshes.delete(id); }
  }
  for (const id in drops) {
    if (G.dropMeshes.has(id)) continue;
    const d = drops[id];
    const g = new THREE.Group();
    const model = buildWeaponModel(d.w, d.skin);
    model.scale.setScalar(1.6);
    model.rotation.set(0, 0, Math.PI / 2);
    g.add(model);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.45, 24), new THREE.MeshBasicMaterial({ color: 0xffcf5a, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = -0.08;
    g.add(ring);
    g.position.set(d.pos[0], d.pos[1] + 0.12, d.pos[2]);
    g.userData = { id, w: d.w, pos: d.pos };
    scene.add(g);
    G.dropMeshes.set(id, g);
  }
}
function nearestDrop(maxDist = 2.2) {
  let best = null, bd = maxDist;
  for (const g of G.dropMeshes.values()) {
    const d = Math.hypot(g.position.x - G.me.pos.x, g.position.z - G.me.pos.z);
    if (d < bd && Math.abs(g.position.y - G.me.pos.y) < 1.6) { bd = d; best = g; }
  }
  return best;
}

// =====================================================================
// INTERFACE
// =====================================================================
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  if (id) $(id).classList.add('active');
}

function banner(title, sub = '', ms = 2500, cls = 'info') {
  const b = $('banner');
  b.className = cls;
  $('banner-title').textContent = title;
  $('banner-sub').textContent = sub;
  b.classList.remove('hidden');
  // reinicia animação
  b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  clearTimeout(G.bannerTimer);
  G.bannerTimer = setTimeout(() => b.classList.add('hidden'), ms);
}

let hitTimer = null;
function showHitmarker(head) {
  const h = $('hitmarker');
  h.classList.toggle('head', head);
  h.classList.add('show');
  clearTimeout(hitTimer);
  hitTimer = setTimeout(() => h.classList.remove('show'), 90);
}

const WEAPON_LABEL = id => (id === 'spike' ? 'SPIKE' : (WEAPONS[id] ? WEAPONS[id].name : id));
function addKillfeed(m) {
  const kf = $('killfeed');
  const div = document.createElement('div');
  div.className = 'kf' + (m.k === G.myId || m.v === G.myId ? ' mine' : '');
  const cls = id => { const p = G.state && G.state.players[id]; return p ? (sideOfTeam(p.team) === 'ATK' ? 'atk' : 'def') : ''; };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  div.innerHTML =
    (m.k ? `<span class="${cls(m.k)}">${esc(playerName(m.k))}</span>` : '') +
    `<span class="wpn">[${esc(WEAPON_LABEL(m.w))}]</span>` +
    (m.hs ? '<span class="hs">◉ HS</span>' : '') +
    `<span class="${cls(m.v)}">${esc(playerName(m.v))}</span>`;
  kf.prepend(div);
  while (kf.children.length > 6) kf.lastChild.remove();
  setTimeout(() => div.remove(), 6000);
}
function addFeedText(text) {
  const kf = $('killfeed');
  const div = document.createElement('div');
  div.className = 'kf';
  div.textContent = text;
  kf.prepend(div);
  setTimeout(() => div.remove(), 5000);
}

const textCache = {};
function setText(id, txt) {
  if (textCache[id] === txt) return;
  textCache[id] = txt;
  $(id).textContent = txt;
}
function fmtTime(t) {
  t = Math.max(0, Math.ceil(t));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}

function updateHUD() {
  const s = G.state;
  if (!s) return;
  const me = myPlayer();
  const team = myTeam();
  const enemyTeam = team === 'T1' ? 'T2' : 'T1';
  const side = mySide();

  setText('score-left', String(s.score[team] || 0));
  setText('score-right', String(s.score[enemyTeam] || 0));
  setText('lbl-left', side === 'ATK' ? 'VOCÊS · ATK' : 'VOCÊS · DEF');
  setText('lbl-right', side === 'ATK' ? 'INIMIGO · DEF' : 'INIMIGO · ATK');
  const phaseNames = { buy: 'FASE DE COMPRA', live: 'COMBATE', planted: 'SPIKE PLANTADA', end: 'FIM DO ROUND', over: 'FIM DE JOGO', lobby: 'LOBBY' };
  setText('phase-label', phaseNames[s.phase] || '');
  setText('round-timer', fmtTime(G.timerLocal));
  $('round-timer').classList.toggle('bomb', s.phase === 'planted');
  setText('round-info', `ROUND ${s.round} · VOCÊ É ${side === 'ATK' ? 'ATACANTE' : 'DEFENSOR'}` + (s.round <= RULES.halfAfter ? ` · TROCA APÓS ROUND ${RULES.halfAfter}` : ''));

  const hp = G.me.alive ? Math.max(0, Math.round(me ? Math.min(me.hp, G.me.hp) : G.me.hp)) : 0;
  setText('hud-hp', String(hp));
  $('bottom-left').querySelector('.hp').classList.toggle('low', hp <= 30);
  setText('hud-armor', String(G.me.alive ? (me ? Math.min(me.armor, G.me.armor) : G.me.armor) : 0));
  setText('hud-money', '$' + (me ? me.money : 0));

  const w = WEAPONS[G.weapon];
  if (w) {
    setText('hud-weapon', w.name);
    if (w.mag) {
      const a = G.ammo[G.weapon] || { mag: 0, reserve: 0 };
      setText('hud-mag', String(a.mag));
      setText('hud-reserve', String(a.reserve));
      $('hud-ammo').classList.toggle('empty', a.mag === 0);
    } else if (w.slot === 'util') {
      setText('hud-mag', String(Math.max(0, (G.inv[G.weapon] || 0) - G.pendingNades[G.weapon])));
      setText('hud-reserve', String(w.max));
    } else { setText('hud-mag', '∞'); setText('hud-reserve', '-'); }
  }
  const sm = Math.max(0, G.inv.smoke - G.pendingNades.smoke), fl = Math.max(0, G.inv.flash - G.pendingNades.flash);
  setText('hud-utils', `[4] Fumaça ×${sm}   [5] Flash ×${fl}`);
  $('hud-spike').classList.toggle('hidden', !(G.inv.spike && G.me.alive));

  // dicas
  let hint = '';
  if (G.me.alive) {
    const nd = nearestDrop();
    if (G.planting) hint = '';
    else if (canPlant()) hint = 'Segure F para plantar a Spike';
    else if (canDefuse()) hint = 'Segure F para desarmar a Spike';
    else if (nd) hint = `F para pegar: ${WEAPONS[nd.userData.w].name}`;
    else if (s.phase === 'buy') hint = 'FASE DE COMPRA — aperte B para abrir a loja · as barreiras caem no combate';
    else if (G.inv.spike && s.phase === 'live') hint = 'Leve a Spike até o Site A ou B';
  }
  setText('hint', hint);

  // habilidades
  const ag = agentOf(me ? me.agent : G.agent);
  setText('hud-agent', ag.name.toUpperCase());
  $('hud-agent').style.color = ag.color;
  const qLeft = Math.max(0, (G.inv.q || 0) - G.pendingQ);
  setText('ab-q-nm', ag.q.name);
  setText('ab-q-st', `×${qLeft}`);
  $('ab-q').classList.toggle('off', qLeft <= 0);
  setText('ab-e-nm', ag.e.name);
  setText('ab-e-st', G.eCdLocal > 0 ? Math.ceil(G.eCdLocal) + 's' : 'PRONTO');
  $('ab-e').classList.toggle('off', G.eCdLocal > 0);
  $('hud-abilities').classList.toggle('hidden', !G.me.alive);

  // barra de progresso
  const prog = $('progress');
  if (G.planting) {
    const dur = G.planting.kind === 'plant' ? RULES.plantTime : RULES.defuseTime;
    const p = clamp((now() - G.planting.start) / dur, 0, 1);
    prog.classList.remove('hidden');
    setText('progress-label', G.planting.kind === 'plant' ? 'PLANTANDO A SPIKE…' : 'DESARMANDO A SPIKE…');
    $('progress-fill').style.width = (p * 100).toFixed(1) + '%';
  } else prog.classList.add('hidden');

  // overlays
  $('damage-vignette').style.opacity = clamp(G.dmgFlash, 0, 1);
  $('fury-overlay').style.opacity = now() < G.furyUntil ? 0.8 : 0;
  $('heal-overlay').style.opacity = clamp(G.healFlash, 0, 1);
  $('flash-overlay').style.opacity = clamp(G.flashT / 1.0, 0, 1);
  $('scope-overlay').classList.toggle('hidden', !(G.scoped && G.me.alive));
  $('crosshair').style.display = (G.scoped || !G.me.alive) ? 'none' : '';
  $('click-to-play').classList.toggle('hidden', G.locked || G.paused || G.buyOpen || G.settingsOpen || G.endOpen || G.invOpen);
}

// ---------- Loja ----------
function renderBuy() {
  const me = myPlayer();
  const money = me ? me.money : 0;
  setText('buy-money', '$' + money);
  const grid = $('buy-grid');
  grid.innerHTML = '';
  const ag = agentOf(me ? me.agent : G.agent);
  {
    const col = document.createElement('div');
    col.className = 'buy-cat';
    col.innerHTML = `<h4>Habilidade (${ag.name})</h4>`;
    const btn = document.createElement('button');
    const have = G.inv.q || 0;
    btn.className = 'buy-item' + (have >= ag.q.max ? ' owned' : '') + (money < ag.q.price ? ' poor' : '');
    btn.innerHTML = `<span class="nm">[Q] ${ag.q.name} (${have}/${ag.q.max})</span><span class="pr">$${ag.q.price}</span><span class="ds">${ag.q.desc}</span>`;
    btn.addEventListener('click', () => G.net.sendToHost({ t: 'buy', item: 'ab_q' }));
    col.appendChild(btn);
    const info = document.createElement('div');
    info.className = 'buy-item';
    info.style.cursor = 'default';
    info.innerHTML = `<span class="nm">[E] ${ag.e.name}</span><span class="pr">GRÁTIS</span><span class="ds">${ag.e.desc} · recarga ${ag.e.cd}s</span>`;
    col.appendChild(info);
    grid.appendChild(col);
  }
  for (const cat of SHOP) {
    const col = document.createElement('div');
    col.className = 'buy-cat';
    col.innerHTML = `<h4>${cat.title}</h4>`;
    for (const id of cat.items) {
      const info = itemInfo(id);
      const btn = document.createElement('button');
      let owned = false;
      if (WEAPONS[id] && WEAPONS[id].slot === 'util') owned = (G.inv[id] || 0) >= WEAPONS[id].max;
      else if (WEAPONS[id]) owned = G.inv.primary === id || G.inv.secondary === id;
      else if (me) owned = me.armor >= info.value;
      btn.className = 'buy-item' + (owned ? ' owned' : '') + (money < info.price ? ' poor' : '');
      const extra = WEAPONS[id] && WEAPONS[id].slot === 'util' ? ` (${G.inv[id] || 0}/${WEAPONS[id].max})` : '';
      btn.innerHTML = `<span class="nm">${info.name}${extra}</span><span class="pr">$${info.price}</span><span class="ds">${info.desc || ''}</span>`;
      btn.addEventListener('click', () => G.net.sendToHost({ t: 'buy', item: id }));
      col.appendChild(btn);
    }
    grid.appendChild(col);
  }
}
function openBuy() {
  if (!G.me.alive) return;
  G.buyOpen = true;
  $('buy-status').textContent = G.state && G.state.phase !== 'buy' ? 'A loja só vende na fase de compra.' : '';
  renderBuy();
  $('buy-menu').classList.remove('hidden');
  G.mouseDown = false;
  if (document.pointerLockElement) document.exitPointerLock();
}
function closeBuy(relock = true) {
  if (!G.buyOpen) return;
  G.buyOpen = false;
  $('buy-menu').classList.add('hidden');
  if (relock && G.inMatch && !G.endOpen) lockPointer();
}
function toggleBuy() { if (G.buyOpen) closeBuy(); else openBuy(); }

// ---------- Placar ----------
function renderScoreboard(targetEl = null) {
  const s = G.state; if (!s) return '';
  const rows = side => {
    const team = s.sideOf.T1 === side ? 'T1' : 'T2';
    const list = Object.entries(s.players).filter(([, p]) => p.team === team).sort((a, b) => b[1].k - a[1].k);
    let h = '<tr><th>JOGADOR</th><th>K</th><th>D</th><th>$</th></tr>';
    for (const [id, p] of list) {
      const spike = p.inv.spike && mySide() === 'ATK' ? ' ◆' : '';
      const esc = String(p.name).replace(/[&<>]/g, '');
      h += `<tr class="${p.alive ? '' : 'dead'} ${id === G.myId ? 'me' : ''}"><td>${esc}${id === s.hostId ? ' ★' : ''}${spike}</td><td>${p.k}</td><td>${p.d}</td><td>${p.money}</td></tr>`;
    }
    return h;
  };
  if (targetEl) {
    targetEl.innerHTML = `<div class="sb-cols"><div class="sb-team atk"><h3>ATACANTES</h3><table>${rows('ATK')}</table></div><div class="sb-team def"><h3>DEFENSORES</h3><table>${rows('DEF')}</table></div></div>`;
    return;
  }
  $('sb-atk').innerHTML = rows('ATK');
  $('sb-def').innerHTML = rows('DEF');
  const atkT = s.sideOf.T1 === 'ATK' ? 'T1' : 'T2';
  const defT = atkT === 'T1' ? 'T2' : 'T1';
  $('sb-atk-title').textContent = `ATACANTES — ${s.score[atkT]}`;
  $('sb-def-title').textContent = `DEFENSORES — ${s.score[defT]}`;
  $('sb-title').textContent = `PLACAR · ROUND ${s.round}`;
}

// ---------- Lobby ----------
function renderLobby() {
  const atk = $('list-atk'), def = $('list-def');
  atk.innerHTML = ''; def.innerHTML = '';
  for (const p of G.lobbyPlayers) {
    const li = document.createElement('li');
    li.textContent = p.name;
    const ag = agentOf(p.agent);
    const at = document.createElement('span'); at.className = 'agent-tag'; at.textContent = ag.name; at.style.color = ag.color; li.appendChild(at);
    if (p.id === G.myId) { li.classList.add('me'); G.agent = p.agent; }
    if (p.id === G.hostId) { const t = document.createElement('span'); t.className = 'host-tag'; t.textContent = 'HOST'; li.appendChild(t); }
    (p.side === 'ATK' ? atk : def).appendChild(li);
  }
  setText('lobby-code', G.code || '-----');
  renderAgentCards();
  const isHost = G.myId && G.myId === G.hostId;
  $('btn-start').classList.toggle('hidden', !isHost);
  $('lobby-status').textContent = isHost
    ? `${G.lobbyPlayers.length} jogador(es) na sala. Mande o link pros amigos e clique em Iniciar.`
    : 'Aguardando o host iniciar a partida…';
}

function renderAgentCards() {
  const box = $('agent-cards');
  box.innerHTML = '';
  for (const id of AGENT_LIST) {
    const a = AGENTS[id];
    const b = document.createElement('button');
    b.className = 'agent-card' + (G.agent === id ? ' sel' : '');
    b.style.setProperty('--ac', a.color);
    b.innerHTML = `<span class="an">${a.name.toUpperCase()}</span><span class="ad">${a.desc}</span>` +
      `<span class="ab-line"><b>Q</b>${a.q.name} — ${a.q.desc} ($${a.q.price})</span>` +
      `<span class="ab-line"><b>E</b>${a.e.name} — ${a.e.desc} (recarga ${a.e.cd}s)</span>`;
    b.addEventListener('click', () => {
      G.agent = id;
      try { localStorage.setItem('taticofps_agent', id); } catch (_) { /* ignore */ }
      renderAgentCards();
      if (G.net) G.net.sendToHost({ t: 'agent', agent: id });
    });
    box.appendChild(b);
  }
}

function inviteLink() {
  return location.origin + location.pathname + '?sala=' + (G.code || '');
}
function copyInvite(statusEl) {
  const link = inviteLink();
  const done = () => { if (statusEl) statusEl.textContent = 'Link copiado! Cole no WhatsApp/Discord: ' + link; };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, () => window.prompt('Copie o link:', link));
  else window.prompt('Copie o link:', link);
}

// ---------- Configurações ----------
function openSettings() {
  G.settingsOpen = true;
  $('settings').classList.remove('hidden');
  for (const k of ['sens', 'volume', 'fov', 'chLen', 'chGap', 'chThick']) { $('s-' + k).value = settings[k]; $('v-' + k).textContent = settings[k]; }
  $('s-chColor').value = settings.chColor;
  $('s-quality').value = settings.quality;
  $('s-showFps').checked = settings.showFps;
  $('s-chDot').checked = settings.chDot;
  $('s-chOutline').checked = settings.chOutline;
  applySettings();
}
function closeSettings() {
  G.settingsOpen = false;
  $('settings').classList.add('hidden');
  saveSettings();
}
function bindSettings() {
  $('crosshair-preview').innerHTML = $('crosshair').innerHTML;
  for (const k of ['sens', 'volume', 'fov', 'chLen', 'chGap', 'chThick']) {
    $('s-' + k).addEventListener('input', e => { settings[k] = parseFloat(e.target.value); $('v-' + k).textContent = settings[k]; applySettings(); });
  }
  $('s-chColor').addEventListener('input', e => { settings.chColor = e.target.value; applySettings(); });
  $('s-quality').addEventListener('change', e => { settings.quality = e.target.value; applySettings(); });
  $('s-showFps').addEventListener('change', e => { settings.showFps = e.target.checked; applySettings(); });
  $('s-chDot').addEventListener('change', e => { settings.chDot = e.target.checked; applySettings(); });
  $('s-chOutline').addEventListener('change', e => { settings.chOutline = e.target.checked; applySettings(); });
  $('btn-close-settings').addEventListener('click', closeSettings);
}

function showPause(on) {
  G.paused = on;
  $('pause').classList.toggle('hidden', !on);
}

// =====================================================================
// CONEXÃO / FLUXO DE TELAS
// =====================================================================
const handlers = {
  onHostMessage: (from, msg) => { if (G.host) G.host.handle(from, msg); },
  onClientMessage: msg => onMessage(msg),
  onPeerLeave: id => { if (G.host) G.host.removePlayer(id); },
  onHostLost: () => {
    if (G.leaving) return;
    G.leaving = true;
    alert('A conexão com o host caiu (o host saiu ou a internet oscilou). Voltando ao menu.');
    location.href = location.pathname;
  },
};

function getName() {
  const n = $('inp-name').value.trim().slice(0, 16);
  if (!n) { $('menu-status').textContent = 'Digite um nickname primeiro.'; $('inp-name').focus(); return null; }
  try { localStorage.setItem('taticofps_name', n); } catch (_) { /* ignore */ }
  G.name = n;
  return n;
}

function setMenuBusy(b) { $('btn-create').disabled = b; $('btn-join').disabled = b; }

function createRoom() {
  const name = getName(); if (!name) return;
  audio.init();
  setMenuBusy(true);
  $('menu-status').textContent = 'Criando sala…';
  G.net = new Network(handlers);
  G.net.host(code => {
    G.code = code;
    G.myId = G.net.myId;
    G.hostId = G.myId;
    G.host = new HostGame(G.net);
    history.replaceState(null, '', location.pathname + '?sala=' + code);
    G.net.sendToHost({ t: 'hello', name, agent: G.agent, skins: G.skinInv.equipped });
  }, err => {
    setMenuBusy(false);
    $('menu-status').textContent = 'Erro ao criar sala: ' + (err.message || err.type || err);
  });
}

function joinRoom() {
  const name = getName(); if (!name) return;
  const code = $('inp-code').value.trim().toUpperCase();
  if (code.length !== 5) { $('menu-status').textContent = 'O código da sala tem 5 caracteres.'; return; }
  audio.init();
  setMenuBusy(true);
  $('menu-status').textContent = 'Conectando na sala ' + code + '…';
  G.net = new Network(handlers);
  G.net.join(code, () => {
    G.code = code;
    G.myId = G.net.myId;
    $('menu-status').textContent = 'Conectado! Entrando…';
    G.net.sendToHost({ t: 'hello', name, agent: G.agent, skins: G.skinInv.equipped });
  }, err => {
    setMenuBusy(false);
    $('menu-status').textContent = 'Erro: ' + (err.message || err.type || err);
  });
}

function enterLobby() {
  exitMatchView();
  showScreen('screen-lobby');
  renderLobby();
}

function enterMatch() {
  showScreen(null);
  G.inMatch = true;
  G.endOpen = false;
  $('match-end').classList.add('hidden');
  $('hud').classList.remove('hidden');
  G.me.alive = false;
  G.deadAt = now() - 10;
  lockPointer();
}

function exitMatchView() {
  G.inMatch = false;
  G.me.alive = false;
  G.planting = null;
  G.scoped = false;
  closeBuy(false);
  showPause(false);
  $('hud').classList.add('hidden');
  $('match-end').classList.add('hidden');
  $('scoreboard').classList.add('hidden');
  G.endOpen = false;
  clearRoundFx();
  setBarriers(false);
  syncDrops({});
  spikeObj.visible = false;
  for (const r of G.remotes.values()) { r.alive = false; r.group.visible = false; }
  if (document.pointerLockElement) document.exitPointerLock();
}

function lockPointer() {
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  try {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => { /* precisa de clique */ });
  } catch (_) { /* ignore */ }
}

// =====================================================================
// MENSAGENS DO HOST
// =====================================================================
function onMessage(m) {
  switch (m.t) {
    case 'welcome':
      G.myId = m.id; G.hostId = m.hostId;
      if (m.phase === 'lobby') enterLobby();
      break;
    case 'lobby':
      G.lobbyPlayers = m.players; G.hostId = m.hostId;
      if (!G.inMatch) { if (!$('screen-lobby').classList.contains('active')) enterLobby(); else renderLobby(); }
      break;
    case 'matchStart': enterMatch(); break;
    case 'toLobby': enterLobby(); break;
    case 'state': onState(m); break;
    case 'snap':
      for (const id in m.p) {
        if (id === G.myId) continue;
        const r = G.remotes.get(id);
        if (r) r.setTarget(m.p[id]);
      }
      break;
    case 'roundStart': onRoundStart(m); break;
    case 'phase':
      if (m.phase === 'live') {
        if (G.state) G.state.phase = 'live';
        G.timerLocal = RULES.roundTime;
        banner('COMBATE!', 'As barreiras caíram · Atacantes: plantem a Spike', 1600, 'warn');
        audio.combat();
        setBarriers(false);
        closeBuy();
      }
      break;
    case 'roundEnd': {
      const win = m.winner === myTeam();
      banner(win ? 'VITÓRIA' : 'DERROTA', m.reason, 4500, win ? 'win' : 'lose');
      audio.roundEnd(win);
      G.planting = null;
      if (win) addCases(1, 'round vencido');
      break;
    }
    case 'halftime': G.halftimePending = true; break;
    case 'matchEnd': onMatchEnd(m); break;
    case 'shot': onRemoteShot(m); break;
    case 'dmg':
      if (m.v === G.myId) {
        G.me.hp = m.hp; G.me.armor = m.armor; G.dmgFlash = 0.7; audio.hurt();
      }
      if (m.a === G.myId) { showHitmarker(m.zone === 'head'); audio.hit(m.zone === 'head'); }
      if (m.v !== G.myId) {
        const r = G.remotes.get(m.v);
        if (r) addImpact(r.pos.clone().add(new THREE.Vector3(0, m.zone === 'head' ? 1.7 : m.zone === 'legs' ? 0.5 : 1.2, 0)), null, true);
      }
      break;
    case 'kill': {
      addKillfeed(m);
      if (m.v === G.myId) onLocalDeath(m.k);
      if (m.k === G.myId && m.v !== G.myId) {
        audio.kill();
        G.skinInv.kills++;
        if (G.skinInv.kills % 3 === 0) addCases(1, '3 abates');
        else saveInventory(G.skinInv);
      }
      const r = G.remotes.get(m.v);
      if (r) r.die();
      break;
    }
    case 'buyOk': audio.buy(); $('buy-status').textContent = ''; break;
    case 'buyFail': audio.denied(); $('buy-status').textContent = m.reason; break;
    case 'act':
      if (m.id === G.myId) {
        if (!m.on) G.planting = null;
        else if (G.planting) G.planting.acked = true;
      }
      break;
    case 'planted':
      if (G.state) { G.state.phase = 'planted'; G.state.spike = { state: 'planted', pos: m.pos, site: m.site }; }
      G.timerLocal = RULES.bombTime;
      updateSpikeVisual();
      if (m.id === G.myId) G.planting = null;
      banner('SPIKE PLANTADA', 'Site ' + m.site + ' · explode em ' + RULES.bombTime + 's', 2500, 'warn');
      audio.planted();
      G.beepT = 0;
      break;
    case 'defused':
      if (m.id === G.myId) G.planting = null;
      if (G.state) G.state.spike.state = 'defused';
      audio.defused();
      updateSpikeVisual();
      break;
    case 'explode':
      if (G.state) G.state.spike.state = 'exploded';
      spawnExplosion(m.pos);
      audio.explosion(new THREE.Vector3(m.pos[0], m.pos[1], m.pos[2]));
      updateSpikeVisual();
      break;
    case 'spikePick':
      if (m.id === G.myId) banner('VOCÊ PEGOU A SPIKE', 'Leve até o Site A ou B', 1800, 'warn');
      break;
    case 'nade':
      spawnNade(m.k, m.o, m.v);
      audio.throwNade();
      break;
    case 'ab': onAbility(m); break;
    case 'gotWeapon':
      G.ammo[m.w] = { mag: m.mag, reserve: m.res };
      audio.pickup();
      break;
    case 'left':
      addFeedText(m.name + ' saiu da partida');
      break;
  }
}

function onState(s) {
  G.state = s;
  G.timerLocal = s.timer;
  const myT = myTeam();
  // cria/atualiza/remove jogadores remotos
  for (const id in s.players) {
    if (id === G.myId) continue;
    const p = s.players[id];
    let r = G.remotes.get(id);
    if (!r) { r = new RemotePlayer(id, p.name); G.remotes.set(id, r); }
    if (r.alive && !p.alive) r.die();
    r.setInfo(p.name, s.sideOf[p.team], p.team === myT, p.alive, p.agent);
  }
  for (const [id, r] of G.remotes) if (!s.players[id]) { r.dispose(); G.remotes.delete(id); }

  const me = s.players[G.myId];
  if (me) {
    G.me.hp = me.hp; G.me.armor = me.armor;
    G.agent = me.agent || G.agent;
    G.eCdLocal = me.eCd || 0;
    if (!me.alive && G.me.alive) onLocalDeath(null);
    syncInventory(me.inv);
  }
  setBarriers(s.phase === 'buy');
  syncDrops(s.drops);
  updateSpikeVisual();
  if (G.buyOpen) renderBuy();
  if (!$('scoreboard').classList.contains('hidden')) renderScoreboard();
}

function hasWeapon(id) {
  if (!id) return false;
  if (id === 'knife') return true;
  if (id === 'smoke' || id === 'flash') return (G.inv[id] || 0) - G.pendingNades[id] > 0;
  return G.inv.primary === id || G.inv.secondary === id;
}
function bestWeapon() { return G.inv.primary || G.inv.secondary || 'knife'; }
function ensureAmmo(id) {
  const w = WEAPONS[id];
  if (w && w.mag && !G.ammo[id]) G.ammo[id] = { mag: w.mag, reserve: w.reserve };
}

function syncInventory(inv) {
  G.inv = { ...inv };
  G.pendingNades = { smoke: 0, flash: 0 };
  G.pendingQ = 0;
  if (inv.primary !== G.lastPrimary) {
    G.lastPrimary = inv.primary;
    if (inv.primary) { delete G.ammo[inv.primary]; ensureAmmo(inv.primary); if (G.me.alive) equip(inv.primary); }
  }
  if (inv.secondary !== G.lastSecondary) {
    G.lastSecondary = inv.secondary;
    if (inv.secondary) { delete G.ammo[inv.secondary]; ensureAmmo(inv.secondary); if (G.me.alive && !inv.primary) equip(inv.secondary); }
  }
  if (G.me.alive && G.weapon && !hasWeapon(G.weapon)) equip(bestWeapon());
  if (G.me.alive && G.weapon && heldSkin(G.weapon) !== (vm.skin || null)) setViewModel(G.weapon, heldSkin(G.weapon));
}

// skin da arma que está na mão
function heldSkin(id) {
  if (!id) return null;
  if (id === 'knife') return G.skinInv.equipped.knife || null;
  if (id === G.inv.primary) return G.inv.pskin || null;
  if (id === G.inv.secondary) return G.inv.sskin || null;
  return null;
}

function onRoundStart(m) {
  clearRoundFx();
  G.planting = null;
  closeBuy(false);
  const sp = m.spawns[G.myId];
  if (sp) {
    const me = G.me;
    me.alive = true;
    me.pos.set(sp[0], sp[1], sp[2]);
    me.vel.set(0, 0, 0);
    me.yaw = sp[3]; me.pitch = 0; me.crouchT = 0; me.onGround = true;
    me.hp = 100;
    G.recoil.p = G.recoil.y = 0; G.shotsFired = 0;
    G.spectateId = null;
    G.ammo = {};
    if (G.inv.primary) ensureAmmo(G.inv.primary);
    if (G.inv.secondary) ensureAmmo(G.inv.secondary);
    G.weapon = null;
    equip(bestWeapon(), true);
  } else {
    G.me.alive = false;
  }
  for (const id in m.spawns) {
    const r = G.remotes.get(id);
    if (r) { const a = m.spawns[id]; r.teleport(a[0], a[1], a[2], a[3]); r.alive = true; r.deathT = -1; r.hiddenForSpec = false; }
  }
  G.timerLocal = RULES.buyTime;
  G.eCdLocal = 0;
  if (G.state) G.state.phase = 'buy';
  setBarriers(true);
  banner(G.halftimePending ? 'TROCA DE LADOS' : 'ROUND ' + m.round,
    (G.halftimePending ? 'Dinheiro resetado · ' : '') + 'Fase de compra — aperte B para abrir a loja', 2800, 'info');
  G.halftimePending = false;
  audio.roundStart();
}

function onLocalDeath() {
  if (!G.me.alive) return;
  G.me.alive = false;
  G.deadAt = now();
  G.planting = null;
  G.scoped = false;
  G.mouseDown = false;
  closeBuy(false);
  if (G.inMatch && !G.locked && !G.paused) lockPointer();
}

function onMatchEnd(m) {
  const win = m.winner === myTeam();
  const enemy = myTeam() === 'T1' ? 'T2' : 'T1';
  G.endOpen = true;
  $('end-title').textContent = win ? 'VITÓRIA' : 'DERROTA';
  $('end-title').className = win ? 'win' : 'lose';
  $('end-score').textContent = `${m.score[myTeam()]} × ${m.score[enemy]}`;
  renderScoreboard($('end-table'));
  const isHost = G.myId === G.hostId;
  $('btn-back-lobby').classList.toggle('hidden', !isHost);
  $('end-wait').classList.toggle('hidden', isHost);
  $('match-end').classList.remove('hidden');
  closeBuy(false);
  if (document.pointerLockElement) document.exitPointerLock();
  audio.roundEnd(win);
}

function onRemoteShot(m) {
  const o = new THREE.Vector3(m.o[0], m.o[1], m.o[2]);
  const d = new THREE.Vector3(m.d[0], m.d[1], m.d[2]).normalize();
  const w = WEAPONS[m.w];
  if (m.w === 'knife') { audio.knife(o); return; }
  audio.gunshot(w ? w.sound : 'pistol', o);
  const hit = castMap(o, d, 200);
  const end = hit ? hit.point : o.clone().addScaledVector(d, 200);
  addTracer(o.clone().addScaledVector(d, 0.7), end);
  if (hit) {
    const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
    addImpact(hit.point, n);
  }
}

// =====================================================================
// CONTROLES
// =====================================================================
function overlayOpen() { return G.buyOpen || G.settingsOpen || G.paused || G.endOpen || G.invOpen; }

document.addEventListener('keydown', e => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox') {
    if (e.key === 'Enter') {
      if (document.activeElement.id === 'inp-code') joinRoom();
      else if (document.activeElement.id === 'inp-name') ($('inp-code').value.trim() ? joinRoom() : createRoom());
    }
    return;
  }
  if (e.code === 'Escape') {
    if (G.settingsOpen) { closeSettings(); return; }
    if (G.invOpen) { closeInventory(); return; }
    if (G.buyOpen) { closeBuy(); return; }
  }
  G.keys[e.code] = true;
  if (!G.inMatch) return;
  if (['Tab', 'Space', 'ControlLeft', 'ControlRight', 'KeyB'].includes(e.code) || G.locked) e.preventDefault();
  if (e.code === 'Tab') { renderScoreboard(); $('scoreboard').classList.remove('hidden'); return; }
  if (e.repeat) return;
  switch (e.code) {
    case 'KeyB': if (!G.settingsOpen && !G.endOpen) toggleBuy(); break;
    case 'KeyR': startReload(); break;
    case 'Digit1': if (G.inv.primary) equip(G.inv.primary); break;
    case 'Digit2': if (G.inv.secondary) equip(G.inv.secondary); break;
    case 'Digit3': equip('knife'); break;
    case 'Digit4': if (hasWeapon('smoke')) equip('smoke'); break;
    case 'Digit5': if (hasWeapon('flash')) equip('flash'); break;
    case 'KeyQ': useAbility('q'); break;
    case 'KeyE': useAbility('e'); break;
    case 'KeyF': if (!tryStartAction()) tryPickup(); break;
    case 'KeyG': dropWeapon(); break;
  }
});

document.addEventListener('keyup', e => {
  G.keys[e.code] = false;
  if (e.code === 'Tab') $('scoreboard').classList.add('hidden');
  if (e.code === 'KeyF') stopAction();
});
window.addEventListener('blur', () => { G.keys = {}; G.mouseDown = false; stopAction(); $('scoreboard').classList.add('hidden'); });

renderer.domElement.addEventListener('mousedown', e => {
  if (!G.inMatch) return;
  audio.init();
  if (!G.locked) { if (!overlayOpen()) lockPointer(); return; }
  if (!G.me.alive) { if (e.button === 0) cycleSpectate(); return; }
  if (e.button === 0) G.mouseDown = true;
  if (e.button === 2) toggleScope();
});
document.addEventListener('mouseup', e => { if (e.button === 0) { G.mouseDown = false; G.triggerHeld = false; } });
document.addEventListener('contextmenu', e => { if (G.inMatch) e.preventDefault(); });
document.addEventListener('wheel', e => {
  if (!G.inMatch || !G.locked || !G.me.alive) return;
  const order = [G.inv.primary, G.inv.secondary, 'knife', hasWeapon('smoke') ? 'smoke' : null, hasWeapon('flash') ? 'flash' : null].filter(Boolean);
  let i = order.indexOf(G.weapon);
  i = (i + (e.deltaY > 0 ? 1 : -1) + order.length) % order.length;
  equip(order[i]);
}, { passive: true });

document.addEventListener('mousemove', e => {
  if (!G.locked || !G.inMatch || !G.me.alive) return;
  let s = 0.0022 * settings.sens;
  if (G.scoped && WEAPONS[G.weapon] && WEAPONS[G.weapon].zoomFov) s *= WEAPONS[G.weapon].zoomFov / settings.fov;
  G.me.yaw -= e.movementX * s;
  G.me.pitch = clamp(G.me.pitch - e.movementY * s, -1.5, 1.5);
});

document.addEventListener('pointerlockchange', () => {
  G.locked = document.pointerLockElement === renderer.domElement;
  if (!G.locked) {
    G.mouseDown = false; G.keys = {};
    stopAction();
    if (G.inMatch && !G.buyOpen && !G.settingsOpen && !G.endOpen && !G.invOpen) showPause(true);
  } else showPause(false);
});

window.addEventListener('beforeunload', e => {
  const inRoom = G.inMatch || $('screen-lobby').classList.contains('active');
  if (G.net && !G.leaving && inRoom) { e.preventDefault(); e.returnValue = ''; }
});

// =====================================================================
// JOGABILIDADE
// =====================================================================
const RUN_SPEED = 6.2, JUMP_V = 6.4, GRAVITY = 20;
const STAND_H = 1.8, CROUCH_H = 1.2, EYE_STAND = 1.62, EYE_CROUCH = 1.1;

function equip(id, silent = false) {
  if (!id || G.weapon === id) return;
  if (G.weapon) G.lastWeapon = G.weapon;
  G.weapon = id;
  G.drawUntil = now() + (id === 'knife' ? 0.25 : 0.45);
  G.reloadingUntil = 0;
  G.scoped = false;
  G.triggerHeld = G.mouseDown;
  ensureAmmo(id);
  setViewModel(id, heldSkin(id));
  if (!silent) audio.equip();
}

function startReload() {
  const w = WEAPONS[G.weapon];
  if (!w || !w.mag || !G.me.alive) return;
  const a = G.ammo[G.weapon];
  if (!a || a.mag >= w.mag || a.reserve <= 0 || G.reloadingUntil) return;
  G.reloadingUntil = now() + w.reload;
  G.reloadWeapon = G.weapon;
  G.scoped = false;
  audio.reload();
}

function toggleScope() {
  const w = WEAPONS[G.weapon];
  if (!w || !w.scope || now() < G.drawUntil || G.reloadingUntil) return;
  G.scoped = !G.scoped;
  audio.equip();
}

function canPlant() {
  const s = G.state;
  if (!s || s.phase !== 'live' || !G.me.alive || !G.inv.spike || mySide() !== 'ATK' || !G.me.onGround) return false;
  const p = G.me.pos;
  return inRect(SITES.A, p.x, p.z) || inRect(SITES.B, p.x, p.z);
}
function canDefuse() {
  const s = G.state;
  if (!s || s.phase !== 'planted' || !G.me.alive || mySide() !== 'DEF' || !s.spike || !s.spike.pos) return false;
  if (s.defusing && s.defusing.id !== G.myId) return false;
  const dx = G.me.pos.x - s.spike.pos[0], dz = G.me.pos.z - s.spike.pos[2];
  return Math.sqrt(dx * dx + dz * dz) < 2.0;
}
function tryStartAction() {
  if (G.planting || !G.me.alive) return false;
  if (canPlant()) { G.planting = { kind: 'plant', start: now() }; G.net.sendToHost({ t: 'plant', on: true }); }
  else if (canDefuse()) { G.planting = { kind: 'defuse', start: now() }; G.net.sendToHost({ t: 'defuse', on: true }); }
  if (G.planting) { G.me.vel.x = G.me.vel.z = 0; G.scoped = false; return true; }
  return false;
}

// ---------- pegar / largar armas ----------
function tryPickup() {
  if (!G.me.alive) return;
  const d = nearestDrop();
  if (!d) return;
  const slot = WEAPONS[d.userData.w].slot;
  const old = G.inv[slot];
  const a = old ? G.ammo[old] : null;
  G.net.sendToHost({ t: 'pickup', id: d.userData.id, mag: a ? a.mag : null, res: a ? a.reserve : null });
}
function dropWeapon() {
  if (!G.me.alive || G.planting) return;
  const w = G.weapon;
  if (!w || (w !== G.inv.primary && w !== G.inv.secondary)) return;
  const a = G.ammo[w];
  G.net.sendToHost({ t: 'drop', w, mag: a ? a.mag : null, res: a ? a.reserve : null });
  audio.equip();
}

// ---------- habilidades ----------
function flatForward() {
  const v = new THREE.Vector3(-Math.sin(G.me.yaw), 0, -Math.cos(G.me.yaw));
  return v.normalize();
}
function useAbility(slot) {
  const s = G.state;
  if (!s || !G.me.alive || G.planting || !['buy', 'live', 'planted', 'end'].includes(s.phase)) return;
  const ag = agentOf(G.agent);
  const def = ag[slot];
  const t = now();
  if (slot === 'q' && (G.inv.q || 0) - G.pendingQ <= 0) { audio.denied(); toast(`Sem cargas de ${def.name} — compre na loja (B)`); return; }
  if (slot === 'e' && G.eCdLocal > 0) { audio.denied(); return; }
  const msg = { t: 'ab', slot };
  const me = G.me;
  switch (def.id) {
    case 'dash': {
      const k = G.keys;
      const f = flatForward(), r = new THREE.Vector3(Math.cos(me.yaw), 0, -Math.sin(me.yaw));
      const d = new THREE.Vector3();
      if (k.KeyW) d.add(f); if (k.KeyS) d.sub(f); if (k.KeyD) d.add(r); if (k.KeyA) d.sub(r);
      if (d.lengthSq() < 0.01) d.copy(f);
      G.dashDir.copy(d.normalize());
      G.dashUntil = t + 0.2;
      audio.dash();
      break;
    }
    case 'fury':
      G.furyUntil = t + def.dur;
      audio.ability();
      break;
    case 'smokecast': {
      camera.getWorldDirection(_fwd);
      const hit = castMap(camera.position, _fwd, 45);
      const p = hit ? hit.point.clone().addScaledVector(_fwd, -0.6) : camera.position.clone().addScaledVector(_fwd, 45);
      p.y = groundHeight(p.x, p.z, p.y + 0.3, 0.5, 0.1);
      msg.pos = [r2(p.x), r2(p.y), r2(p.z)];
      break;
    }
    case 'flashcast':
    case 'arrow': {
      camera.getWorldDirection(_fwd);
      const far = def.id === 'arrow' ? 80 : 45;
      const hit = castMap(camera.position, _fwd, far);
      const p = hit ? hit.point.clone().addScaledVector(_fwd, -0.4) : camera.position.clone().addScaledVector(_fwd, far);
      if (def.id === 'flashcast') p.y = Math.max(p.y, groundHeight(p.x, p.z, p.y + 0.3, 0.5, 0.1) + 1.2);
      msg.pos = [r2(p.x), r2(p.y), r2(p.z)];
      break;
    }
    case 'pulse': break;
    case 'refill': {
      for (const id of [G.inv.primary, G.inv.secondary]) {
        const w = WEAPONS[id];
        if (w && w.mag) G.ammo[id] = { mag: w.mag, reserve: w.reserve };
      }
      G.reloadingUntil = 0;
      audio.reload();
      break;
    }
    case 'smokewall': {
      const f = flatForward();
      msg.o = [r2(me.pos.x), r2(me.pos.y), r2(me.pos.z)];
      msg.dir = [+f.x.toFixed(3), +f.z.toFixed(3)];
      break;
    }
    case 'heal':
      if (G.me.hp >= 100) { toast('Sua vida já está cheia'); return; }
      break;
    case 'wall': {
      const f = flatForward();
      const axis = Math.abs(f.z) >= Math.abs(f.x) ? 'x' : 'z';
      const sx = axis === 'z' ? Math.sign(f.x) : 0, sz = axis === 'x' ? Math.sign(f.z) : 0;
      msg.pos = [r2(me.pos.x + sx * 2.6), r2(me.pos.y), r2(me.pos.z + sz * 2.6)];
      msg.axis = axis;
      break;
    }
  }
  if (slot === 'q') G.pendingQ++; else G.eCdLocal = def.cd;
  G.net.sendToHost(msg);
}

function onAbility(m) {
  const mine = m.id === G.myId;
  const r = G.remotes.get(m.id);
  const pos = r ? r.pos : null;
  switch (m.kind) {
    case 'dash': if (!mine && pos) audio.dash(pos); break;
    case 'fury': if (!mine && pos) audio.ability(pos); break;
    case 'smokecast':
      setTimeout(() => spawnSmoke(new THREE.Vector3(m.pos[0], m.pos[1], m.pos[2])), 300);
      if (mine) audio.ability();
      break;
    case 'smokewall':
      for (let i = 0; i < 8; i++) {
        const x = m.o[0] + m.dir[0] * (2 + i * 2), z = m.o[2] + m.dir[1] * (2 + i * 2);
        const y = groundHeight(x, z, m.o[1] + 0.5, 0.6, 0.1);
        setTimeout(() => spawnSmoke(new THREE.Vector3(x, y, z), 0.55, m.dur), 120 * i);
      }
      audio.ability(mine ? null : pos);
      break;
    case 'heal':
      if (mine) { G.healFlash = 1; audio.heal(); }
      else if (pos) audio.ability(pos);
      break;
    case 'flashcast':
      audio.throwNade();
      setTimeout(() => detonateFlash(new THREE.Vector3(m.pos[0], m.pos[1], m.pos[2])), 450);
      break;
    case 'pulse':
    case 'arrow': {
      const t = now();
      if (m.team === myTeam()) G.reveals.push({ x: m.pos[0], z: m.pos[2], r: m.radius, until: t + m.dur, t0: t });
      if (m.kind === 'pulse') {
        spawnPulseFx(m.pos, m.radius);
        audio.ability(mine ? null : new THREE.Vector3(m.pos[0], m.pos[1], m.pos[2]));
      } else {
        const from = new THREE.Vector3(m.from[0], m.from[1] + 1.5, m.from[2]);
        addTracer(from, new THREE.Vector3(m.pos[0], m.pos[1], m.pos[2]));
        spawnPulseFx(m.pos, m.radius);
        audio.ability(new THREE.Vector3(m.pos[0], m.pos[1], m.pos[2]));
      }
      break;
    }
    case 'refill': if (!mine && pos) audio.reload(); break;
    case 'wall':
      spawnWall(m.pos, m.axis, m.dur, m.wid);
      audio.wallUp(new THREE.Vector3(m.pos[0], m.pos[1], m.pos[2]));
      break;
  }
}
function stopAction() {
  if (!G.planting) return;
  if (G.net) G.net.sendToHost({ t: G.planting.kind, on: false });
  G.planting = null;
}

function updateMovement(dt) {
  const me = G.me, k = G.keys, s = G.state;
  // na fase de compra dá pra andar dentro da base: as barreiras seguram todo mundo
  const frozen = !s || s.phase === 'over' || !!G.planting || G.endOpen;
  const t = now();
  const crouching = !!(k.ControlLeft || k.ControlRight || k.KeyC);
  me.crouchT = clamp(me.crouchT + (crouching ? 1 : -1) * dt * 8, 0, 1);
  const walking = !!(k.ShiftLeft || k.ShiftRight);

  let fx = 0, fz = 0;
  if (G.locked && !frozen) {
    if (k.KeyW) fz += 1;
    if (k.KeyS) fz -= 1;
    if (k.KeyA) fx -= 1;
    if (k.KeyD) fx += 1;
  }
  const sinY = Math.sin(me.yaw), cosY = Math.cos(me.yaw);
  // frente = (-sin, -cos) · direita = (cos, -sin)
  let wx = -sinY * fz + cosY * fx;
  let wz = -cosY * fz - sinY * fx;
  const len = Math.hypot(wx, wz);
  if (len > 0) { wx /= len; wz /= len; }
  const wdef = WEAPONS[G.weapon] || WEAPONS.classic;
  let speed = RUN_SPEED * (wdef.speed || 1);
  if (walking) speed *= 0.5;
  if (me.crouchT > 0.5) speed *= 0.4;
  if (G.scoped) speed *= 0.6;
  if (t < G.furyUntil) speed *= 1.25;
  if (frozen) speed = 0;

  if (t < G.dashUntil && !frozen) {
    me.vel.x = G.dashDir.x * 20;
    me.vel.z = G.dashDir.z * 20;
  } else {
    const accel = me.onGround ? 12 : 2;
    const f = Math.min(1, dt * accel);
    me.vel.x += (wx * speed - me.vel.x) * f;
    me.vel.z += (wz * speed - me.vel.z) * f;
  }

  if (k.Space && me.onGround && !frozen && G.locked) {
    me.vel.y = JUMP_V; me.onGround = false; audio.jump();
  }

  const height = me.crouchT > 0.5 ? CROUCH_H : STAND_H;
  // sub-passos: evita atravessar paredes finas em velocidade alta (investida)
  const steps = Math.max(1, Math.ceil(Math.hypot(me.vel.x, me.vel.z) * dt / 0.2));
  const sdt = dt / steps;
  for (let i = 0; i < steps; i++) {
    const nx = me.pos.x + me.vel.x * sdt;
    if (!isBlocked(nx, me.pos.z, me.pos.y, height, PLAYER_RADIUS)) me.pos.x = nx; else me.vel.x = 0;
    const nz = me.pos.z + me.vel.z * sdt;
    if (!isBlocked(me.pos.x, nz, me.pos.y, height, PLAYER_RADIUS)) me.pos.z = nz; else me.vel.z = 0;
  }

  me.vel.y -= GRAVITY * dt;
  let ny = me.pos.y + me.vel.y * dt;
  const g = groundHeight(me.pos.x, me.pos.z, me.pos.y, STEP_HEIGHT);
  const wasGround = me.onGround;
  if (ny <= g) {
    if (!wasGround && me.vel.y < -7) audio.land();
    ny = g; me.vel.y = 0; me.onGround = true;
  } else if (wasGround && me.vel.y <= 0 && me.pos.y - g <= STEP_HEIGHT + 0.05) {
    ny = g; me.vel.y = 0; me.onGround = true; // gruda no chão descendo rampa/degrau
  } else {
    me.onGround = false;
  }
  me.pos.y = ny;
  if (me.pos.y < -20) { me.pos.set(0, 0, 40); me.vel.set(0, 0, 0); }

  // passos (correndo faz barulho; Shift/agachado é silencioso)
  const hs = Math.hypot(me.vel.x, me.vel.z);
  if (me.onGround && hs > 3.6 && !walking && me.crouchT < 0.5) {
    G.stepT -= dt;
    if (G.stepT <= 0) { audio.footstep(null, 0.5); G.stepT = 0.36; }
  } else G.stepT = Math.min(G.stepT, 0.1);
}

function updateCamera() {
  const me = G.me;
  const eye = EYE_STAND + (EYE_CROUCH - EYE_STAND) * me.crouchT;
  const sh = G.shake > 0 ? (Math.random() - 0.5) * 0.05 * G.shake : 0;
  camera.position.set(me.pos.x, me.pos.y + eye, me.pos.z);
  camera.rotation.set(clamp(me.pitch + G.recoil.p, -1.55, 1.55) + sh, me.yaw + G.recoil.y + sh, 0);
  const w = WEAPONS[G.weapon];
  const fov = (G.scoped && w && w.zoomFov) ? w.zoomFov : settings.fov;
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
}

const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3();

function enemyHitboxes() {
  const list = [];
  for (const r of G.remotes.values()) if (r.alive && !r.ally) list.push(...r.hitboxes);
  return list;
}

function fireRay(dir, far) {
  raycaster.set(camera.position, dir); raycaster.far = far;
  const hits = raycaster.intersectObjects([...solidMeshes(), ...enemyHitboxes()], false);
  return hits[0] || null;
}

function updateWeapon(dt, t) {
  const w = WEAPONS[G.weapon];
  // fim do reload
  if (G.reloadingUntil && t >= G.reloadingUntil) {
    const rw = WEAPONS[G.reloadWeapon], a = G.ammo[G.reloadWeapon];
    if (rw && a) { const take = Math.min(rw.mag - a.mag, a.reserve); a.mag += take; a.reserve -= take; }
    G.reloadingUntil = 0;
  }
  // recuperação do recuo
  if (t - G.lastShot > (w && w.rate ? Math.min(0.25, w.rate * 1.3) : 0.2)) {
    const k = Math.exp(-dt * 7);
    G.recoil.p *= k; G.recoil.y *= k;
    if (t - G.lastShot > 0.4) G.shotsFired = 0;
  }
  if (!w) return;
  const canAct = G.locked && !G.planting && !G.buyOpen && t >= G.drawUntil;
  if (G.mouseDown && canAct) tryFire(t, w);
}

function tryFire(t, w) {
  if (t < G.nextFire) return;
  const me = G.me;
  camera.getWorldDirection(_fwd);

  // ---- granadas ----
  if (w.slot === 'util') {
    if (G.triggerHeld) return;
    G.triggerHeld = true;
    throwNade(w.id, t);
    return;
  }

  // ---- faca ----
  if (w.slot === 'melee') {
    G.nextFire = t + w.rate;
    vm.swing = 1;
    audio.knife(null);
    const hit = fireRay(_fwd, w.range);
    if (hit && hit.object.userData.pid && G.state && G.state.phase !== 'buy') {
      const tp = hit.object.userData;
      G.net.sendToHost({ t: 'hit', target: tp.pid, zone: tp.zone, w: 'knife', dist: r2(hit.distance) });
      addImpact(hit.point, null, true);
    } else if (hit) audio.impact(hit.point);
    G.net.sendToHost({ t: 'shot', o: [r2(camera.position.x), r2(camera.position.y), r2(camera.position.z)], d: [_fwd.x, _fwd.y, _fwd.z].map(v => +v.toFixed(3)), w: 'knife' });
    return;
  }

  // ---- armas de fogo ----
  if (!w.auto && G.triggerHeld) return;
  if (G.reloadingUntil) return;
  const a = G.ammo[G.weapon];
  if (!a) return;
  if (a.mag <= 0) {
    if (!G.triggerHeld) audio.empty();
    G.triggerHeld = true;
    startReload();
    return;
  }
  G.triggerHeld = true;
  a.mag--;
  G.nextFire = t + w.rate / (t < G.furyUntil ? 1.25 : 1);
  G.lastShot = t;
  G.shotsFired++;

  // imprecisão
  const hs = Math.hypot(me.vel.x, me.vel.z);
  const walking = G.keys.ShiftLeft || G.keys.ShiftRight || me.crouchT > 0.5;
  let s = w.scope ? (G.scoped ? w.scopedSpread : w.spread) : w.spread;
  let mf = clamp(hs / 6, 0, 1);
  if (walking) mf *= 0.5;
  if (hs < 0.4) mf = 0;
  s += w.moveSpread * mf;
  if (!me.onGround) s += w.airSpread;
  s += Math.min(w.maxSpray || 0, Math.max(0, G.shotsFired - 1) * (w.sprayGrow || 0));
  if (me.crouchT > 0.5 && me.onGround) s *= 0.75;

  _right.setFromMatrixColumn(camera.matrixWorld, 0);
  _up.setFromMatrixColumn(camera.matrixWorld, 1);
  const ang = Math.random() * Math.PI * 2, rad = s * Math.sqrt(Math.random());
  const dir = _fwd.clone().addScaledVector(_right, Math.cos(ang) * rad).addScaledVector(_up, Math.sin(ang) * rad).normalize();

  const hit = fireRay(dir, 250);
  const muzzle = camera.position.clone().addScaledVector(_fwd, 0.6).addScaledVector(_right, 0.13).addScaledVector(_up, -0.1);
  const end = hit ? hit.point : camera.position.clone().addScaledVector(dir, 250);
  addTracer(muzzle, end);
  if (hit) {
    const ud = hit.object.userData;
    if (ud && ud.pid) {
      if (G.state && G.state.phase !== 'buy') { // na fase de compra ninguém toma dano
        G.net.sendToHost({ t: 'hit', target: ud.pid, zone: ud.zone, w: G.weapon, dist: r2(hit.distance) });
        addImpact(hit.point, null, true);
      }
    } else {
      const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
      addImpact(hit.point, n);
      audio.impact(hit.point);
    }
  }
  G.net.sendToHost({
    t: 'shot',
    o: [r2(camera.position.x), r2(camera.position.y), r2(camera.position.z)],
    d: [dir.x, dir.y, dir.z].map(v => +v.toFixed(4)),
    w: G.weapon,
  });

  // recuo (aplicado DEPOIS do tiro: o 1º tiro é preciso)
  G.recoil.p = Math.min(0.3, G.recoil.p + w.recoil * (0.85 + Math.random() * 0.3));
  if (G.shotsFired > 3) G.recoil.y += (Math.random() - 0.5) * w.recoil * 1.3;
  G.recoil.y = clamp(G.recoil.y, -0.12, 0.12);

  vm.kick = 1;
  vm.flashT = 0.04;
  muzzleLight.intensity = 6;
  audio.gunshot(w.sound, null);

  if (a.mag === 0) setTimeout(() => { if (G.weapon === w.id) startReload(); }, w.rate * 1000);
}

function throwNade(kind, t) {
  if (!hasWeapon(kind)) return;
  camera.getWorldDirection(_fwd);
  const o = camera.position.clone().addScaledVector(_fwd, 0.5);
  const v = _fwd.clone().multiplyScalar(15).add(new THREE.Vector3(0, 2.5, 0)).addScaledVector(G.me.vel, 0.6);
  const oa = [r2(o.x), r2(o.y), r2(o.z)], va = [r2(v.x), r2(v.y), r2(v.z)];
  G.net.sendToHost({ t: 'nade', k: kind, o: oa, v: va });
  spawnNade(kind, oa, va);
  G.pendingNades[kind]++;
  audio.throwNade();
  G.nextFire = t + 0.6;
  vm.swing = 1;
  setTimeout(() => {
    if (G.weapon === kind && !hasWeapon(kind)) equip(hasWeapon(G.lastWeapon) && G.lastWeapon !== kind ? G.lastWeapon : bestWeapon());
  }, 350);
}

function updateViewModel(dt) {
  const me = G.me;
  vm.kick *= Math.exp(-dt * 16);
  vm.swing = Math.max(0, vm.swing - dt * 3.5);
  vm.drawAnim = Math.max(0, vm.drawAnim - dt * 3.5);
  const hs = Math.hypot(me.vel.x, me.vel.z);
  const moving = me.onGround ? clamp(hs / 6, 0, 1) : 0;
  vm.bobT += dt * (4 + hs * 1.4);
  let reloadP = 0;
  if (G.reloadingUntil) {
    const w = WEAPONS[G.reloadWeapon];
    const p = 1 - (G.reloadingUntil - now()) / w.reload;
    reloadP = Math.sin(clamp(p, 0, 1) * Math.PI);
  }
  const bx = Math.sin(vm.bobT) * 0.012 * moving;
  const by = Math.abs(Math.cos(vm.bobT)) * 0.014 * moving;
  vm.group.position.set(0.22 + bx, -0.22 + by - vm.drawAnim * 0.25 - reloadP * 0.1 - me.crouchT * 0.01, -0.42 + vm.kick * 0.07);
  vm.group.rotation.set(vm.kick * 0.1 - reloadP * 0.5 + vm.drawAnim * -0.6, vm.swing * 0.9, reloadP * 0.4 - vm.swing * 0.4);
  vm.flashT -= dt;
  vmFlash.visible = vm.flashT > 0;
  muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 120);
}

function cycleSpectate() {
  const list = spectateList();
  if (!list.length) return;
  const i = list.findIndex(r => r.id === G.spectateId);
  G.spectateId = list[(i + 1) % list.length].id;
}
function spectateList() {
  // só dá pra assistir aliados (assistir inimigo entregava a posição deles)
  return [...G.remotes.values()].filter(r => r.alive && r.ally);
}

function updateSpectate(t) {
  for (const r of G.remotes.values()) r.hiddenForSpec = false;
  const info = $('spectate-info');
  const me = G.me;
  const sinceDeath = t - G.deadAt;
  if (sinceDeath < 1.8) {
    camera.position.set(me.pos.x, me.pos.y + 1.0 + Math.min(1.8, sinceDeath * 1.2), me.pos.z);
    camera.rotation.set(-0.35 - sinceDeath * 0.15, me.yaw, 0);
    info.classList.add('hidden');
    return;
  }
  const list = spectateList();
  if (!list.length) {
    camera.position.set(me.pos.x, me.pos.y + 4, me.pos.z);
    camera.rotation.set(-0.6, me.yaw + t * 0.1, 0);
    info.textContent = 'Nenhum aliado vivo para observar';
    info.classList.remove('hidden');
    return;
  }
  let r = list.find(x => x.id === G.spectateId);
  if (!r) { r = list[0]; G.spectateId = r.id; }
  r.hiddenForSpec = true;
  camera.position.set(r.pos.x, r.pos.y + (r.crouch > 0.5 ? EYE_CROUCH : EYE_STAND), r.pos.z);
  camera.rotation.set(r.pitch, r.yaw, 0);
  if (camera.fov !== settings.fov) { camera.fov = settings.fov; camera.updateProjectionMatrix(); }
  info.textContent = `OBSERVANDO: ${r.name} · clique para trocar`;
  info.classList.remove('hidden');
}

function updateAction(t) {
  if (!G.planting) return;
  const ok = G.planting.kind === 'plant' ? (G.state && G.state.phase === 'live') : (G.state && G.state.phase === 'planted');
  if (!ok || !G.keys.KeyF) { stopAction(); return; }
  const dur = G.planting.kind === 'plant' ? RULES.plantTime : RULES.defuseTime;
  // o host ainda não confirmou (posição chegou atrasada)? tenta de novo
  if (!G.planting.acked && t - G.planting.start > 0.4) {
    if (G.planting.retried) { G.planting = null; return; }
    G.planting.retried = true;
    G.planting.start = t;
    G.net.sendToHost({ t: G.planting.kind, on: true });
  }
  if (t - G.planting.start > dur + 1.5) { stopAction(); return; }
  if (t - (G.lastTickSound || 0) > 0.5) { audio.plantTick(); G.lastTickSound = t; }
}

function sendPos(t) {
  if (t - G.lastPosSend < 0.05) return;
  G.lastPosSend = t;
  const me = G.me;
  const hs = Math.hypot(me.vel.x, me.vel.z);
  const walking = G.keys.ShiftLeft || G.keys.ShiftRight || me.crouchT > 0.5;
  const mv = me.onGround && hs > 3.6 && !walking ? 2 : hs > 0.5 ? 1 : 0;
  G.net.sendToHost({
    t: 'pos', p: [r2(me.pos.x), r2(me.pos.y), r2(me.pos.z)],
    y: +me.yaw.toFixed(3), pi: +me.pitch.toFixed(3), c: me.crouchT > 0.5 ? 1 : 0, w: G.weapon, s: heldSkin(G.weapon), mv,
  });
}

function updateSpikeBeeps(dt) {
  const s = G.state;
  if (!s || s.phase !== 'planted' || !s.spike || s.spike.state !== 'planted' || !s.spike.pos) return;
  G.beepT -= dt;
  if (G.beepT <= 0) {
    const tl = G.timerLocal;
    audio.beep({ x: s.spike.pos[0], y: s.spike.pos[1], z: s.spike.pos[2] }, tl < 10);
    G.beepT = tl > 20 ? 1 : tl > 10 ? 0.5 : tl > 5 ? 0.25 : 0.12;
  }
}

function updateGame(dt) {
  const t = now();
  if (G.state && !['lobby', 'over'].includes(G.state.phase)) G.timerLocal = Math.max(0, G.timerLocal - dt);

  if (G.me.alive) {
    for (const r of G.remotes.values()) r.hiddenForSpec = false;
    $('spectate-info').classList.add('hidden');
    updateMovement(dt);
    updateCamera();
    updateWeapon(dt, t);
    updateAction(t);
    updateViewModel(dt);
    sendPos(t);
  } else {
    updateSpectate(t);
  }

  for (const r of G.remotes.values()) r.update(dt);
  updateNades(dt);
  updateSmokes(dt);
  updateSpikeBeeps(dt);

  G.dmgFlash = Math.max(0, G.dmgFlash - dt * 1.5);
  G.healFlash = Math.max(0, G.healFlash - dt * 1.2);
  G.eCdLocal = Math.max(0, G.eCdLocal - dt);
  G.flashT = Math.max(0, G.flashT - dt);
  G.shake = Math.max(0, G.shake - dt);
  audio.setListener(camera.position.x, camera.position.y, camera.position.z, camera.rotation.y);
  updateHUD();
  G.mmT -= dt;
  if (G.mmT <= 0) { G.mmT = 1 / 20; drawMinimap(); }
}

// Câmera girando em volta do mapa no menu
function updateMenuCamera(t) {
  const a = t * 0.08;
  camera.position.set(Math.sin(a) * 72, 52, Math.cos(a) * 72);
  camera.lookAt(0, 0, -4);
  if (camera.fov !== settings.fov) { camera.fov = settings.fov; camera.updateProjectionMatrix(); }
}

// =====================================================================
// LOOP PRINCIPAL
// =====================================================================
let lastFrame = performance.now();
function frame() {
  requestAnimationFrame(frame);
  const tms = performance.now();
  const dt = Math.min(0.05, (tms - lastFrame) / 1000);
  lastFrame = tms;

  if (G.inMatch) updateGame(dt);
  else updateMenuCamera(tms / 1000);
  updateFx(dt);

  // sombras no Médio: atualiza a cada 2 quadros (mais FPS)
  G.frameN++;
  if (!renderer.shadowMap.autoUpdate && renderer.shadowMap.enabled && G.frameN % 2 === 0) renderer.shadowMap.needsUpdate = true;
  // contador de FPS
  G.fpsFrames++; G.fpsT += dt;
  if (G.fpsT >= 0.5) {
    if (settings.showFps) setText('fps-counter', Math.round(G.fpsFrames / G.fpsT) + ' FPS');
    G.fpsFrames = 0; G.fpsT = 0;
  }

  renderer.clear();
  renderer.render(scene, camera);
  if (G.inMatch && G.me.alive && !G.scoped && vm.model) {
    renderer.clearDepth();
    renderer.render(vmScene, vmCamera);
  }
}


// =====================================================================
// CAIXAS & SKINS
// =====================================================================
let toastTimer = null;
function toast(text, ms = 2500) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function addCases(n, reason) {
  G.skinInv.cases += n;
  saveInventory(G.skinInv);
  toast(`🎁 +${n} caixa (${reason}) — abra em Caixas & Skins`);
}

function skinTileHTML(sk) {
  const rc = RARITIES[sk.rarity].color;
  return `<div class="skin-tile" style="--rc:${rc}"><div class="sw" style="background:${skinCss(sk.id)}"></div><div class="lb">${skinLabel(sk.id)}</div></div>`;
}

function renderInventory() {
  const inv = G.skinInv;
  $('inv-cases').textContent = `Caixas: ${inv.cases}`;
  $('btn-open-case').disabled = inv.cases <= 0 || G.caseSpinning;
  const grid = $('inv-grid');
  grid.innerHTML = '';
  if (!inv.owned.length) { grid.innerHTML = '<p class="tiny">Você ainda não tem skins. Abra uma caixa!</p>'; return; }
  const order = Object.keys(RARITIES);
  const owned = [...inv.owned].sort((a, b) => order.indexOf(SKIN_BY_ID[b].rarity) - order.indexOf(SKIN_BY_ID[a].rarity));
  for (const id of owned) {
    const sk = SKIN_BY_ID[id];
    const eq = inv.equipped[sk.w] === id;
    const div = document.createElement('div');
    div.className = 'inv-item' + (eq ? ' eq' : '');
    div.style.setProperty('--rc', RARITIES[sk.rarity].color);
    div.innerHTML = `<div class="sw" style="background:${skinCss(id)}"></div><div class="lb">${skinLabel(id)}</div><div class="rr">${RARITIES[sk.rarity].name}</div>`;
    const b = document.createElement('button');
    b.className = 'btn small' + (eq ? ' primary' : '');
    b.textContent = eq ? 'Equipada ✓' : 'Equipar';
    b.addEventListener('click', () => {
      if (inv.equipped[sk.w] === id) delete inv.equipped[sk.w]; else inv.equipped[sk.w] = id;
      saveInventory(inv);
      if (G.net) G.net.sendToHost({ t: 'skins', skins: inv.equipped });
      if (G.me.alive && G.weapon === 'knife') setViewModel('knife', heldSkin('knife'));
      renderInventory();
    });
    div.appendChild(b);
    grid.appendChild(div);
  }
}

function openInventory() {
  G.invOpen = true;
  $('inventory').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  renderInventory();
}
function closeInventory() {
  if (G.caseSpinning) return;
  G.invOpen = false;
  $('inventory').classList.add('hidden');
}

function openCase() {
  const inv = G.skinInv;
  if (G.caseSpinning || inv.cases <= 0) return;
  audio.init();
  G.caseSpinning = true;
  inv.cases--;
  const win = rollSkin();
  const dupe = inv.owned.includes(win.id);
  if (!dupe) inv.owned.push(win.id);
  saveInventory(inv);
  renderInventory();
  $('case-result').textContent = '';

  const reel = $('reel');
  const WIN_AT = 38, TILE = 128;
  let html = '';
  for (let i = 0; i < 46; i++) html += skinTileHTML(i === WIN_AT ? win : rollSkin());
  reel.innerHTML = html;
  reel.style.transition = 'none';
  reel.style.transform = 'translateX(0px)';
  void reel.offsetWidth;
  const W = $('reel-window').clientWidth;
  const offset = WIN_AT * TILE + 60 - W / 2 + (Math.random() - 0.5) * 80;
  reel.style.transition = 'transform 5s cubic-bezier(0.08, 0.62, 0.12, 1)';
  reel.style.transform = `translateX(${-offset}px)`;

  // "tic tic tic" desacelerando
  let delay = 40;
  let elapsed = 0;
  const tick = () => {
    if (elapsed > 4800) return;
    audio.caseTick();
    delay *= 1.09;
    elapsed += delay;
    setTimeout(tick, delay);
  };
  tick();

  setTimeout(() => {
    G.caseSpinning = false;
    const r = RARITIES[win.rarity];
    const el = $('case-result');
    el.innerHTML = `<span style="color:${r.color}">${r.name.toUpperCase()}</span> — ${skinLabel(win.id)}${dupe ? ' <span class="tiny">(repetida)</span>' : ''}`;
    audio.caseReveal(['epica', 'lendaria', 'ouro'].includes(win.rarity));
    renderInventory();
  }, 5200);
}

// =====================================================================
// INICIALIZAÇÃO
// =====================================================================
function init() {
  bindSettings();
  applySettings();

  try { $('inp-name').value = localStorage.getItem('taticofps_name') || ''; } catch (_) { /* ignore */ }
  try { const a = localStorage.getItem('taticofps_agent'); if (AGENTS[a]) G.agent = a; } catch (_) { /* ignore */ }
  $('btn-inventory-menu').addEventListener('click', openInventory);
  $('btn-inventory-lobby').addEventListener('click', openInventory);
  $('btn-inventory-pause').addEventListener('click', openInventory);
  $('btn-close-inv').addEventListener('click', closeInventory);
  $('btn-open-case').addEventListener('click', openCase);
  const sala = new URLSearchParams(location.search).get('sala');
  if (sala) {
    $('inp-code').value = sala.toUpperCase().slice(0, 5);
    $('menu-status').textContent = `Você foi convidado para a sala ${sala.toUpperCase()}. Digite seu nome e clique em Entrar.`;
  }

  $('btn-create').addEventListener('click', createRoom);
  $('btn-join').addEventListener('click', joinRoom);
  $('btn-settings-menu').addEventListener('click', openSettings);
  $('btn-settings-pause').addEventListener('click', openSettings);
  $('btn-copy-link').addEventListener('click', () => copyInvite($('lobby-status')));
  $('btn-copy-link2').addEventListener('click', () => copyInvite(null));
  $('btn-join-atk').addEventListener('click', () => G.net && G.net.sendToHost({ t: 'team', side: 'ATK' }));
  $('btn-join-def').addEventListener('click', () => G.net && G.net.sendToHost({ t: 'team', side: 'DEF' }));
  $('btn-start').addEventListener('click', () => { audio.init(); G.net.sendToHost({ t: 'start' }); });
  $('btn-resume').addEventListener('click', () => { showPause(false); lockPointer(); });
  $('btn-leave').addEventListener('click', () => {
    if (!confirm(G.host ? 'Você é o HOST. Se sair, a partida acaba para todos. Sair mesmo?' : 'Sair da partida?')) return;
    G.leaving = true;
    if (G.net) G.net.close();
    location.href = location.pathname;
  });
  $('btn-close-buy').addEventListener('click', () => closeBuy());
  $('btn-back-lobby').addEventListener('click', () => G.net.sendToHost({ t: 'toLobby' }));

  if (sala) $('inp-name').focus();
  frame();
}

init();
