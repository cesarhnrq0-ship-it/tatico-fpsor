// =====================================================================
// main.js — Cliente: renderização, controles FPS, HUD, menus e efeitos
// =====================================================================
import * as THREE from 'three';
import { buildMap, SITES, inRect, groundHeight, isBlocked, PLAYER_RADIUS, STEP_HEIGHT } from './map.js';
import { WEAPONS, SHOP, itemInfo, buildWeaponModel } from './weapons.js';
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
const DEFAULTS = { sens: 1.0, volume: 0.6, fov: 78, chColor: '#00ff88', chLen: 6, chGap: 4, chThick: 2, chDot: false, chOutline: true };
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
}

// =====================================================================
// RENDERIZAÇÃO
// =====================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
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

function setViewModel(id) {
  if (vm.model) vm.group.remove(vm.model);
  vm.model = buildWeaponModel(id);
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
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 34px Arial';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(name, 128, 32);
  ctx.fillStyle = color; ctx.fillText(name, 128, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.6, 0.4, 1);
  s.renderOrder = 999;
  return s;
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
  }

  setInfo(name, side, ally, alive) {
    if (side !== this.side || ally !== this.ally || name !== this.name || !this.tag) {
      this.side = side; this.ally = ally; this.name = name;
      this.mat.color.setHex(SIDE_COLORS[side] || 0x888888);
      if (this.tag) { this.group.remove(this.tag); this.tag.material.map.dispose(); }
      this.tag = makeNameSprite(name, ally ? '#9fffe9' : '#ff8a8a');
      this.tag.position.y = 2.25;
      this.tag.visible = ally;
      this.group.add(this.tag);
    }
    this.alive = alive;
  }

  setWeapon(id) {
    if (id === this.weapon) return;
    this.weapon = id;
    this.gunHolder.clear();
    if (id && WEAPONS[id]) { const m = buildWeaponModel(id); m.scale.setScalar(1.25); this.gunHolder.add(m); }
  }

  teleport(x, y, z, yaw) {
    this.pos.set(x, y, z); this.tpos.set(x, y, z); this.yaw = this.tyaw = yaw;
  }

  setTarget(a) {
    this.tpos.set(a[0], a[1], a[2]);
    this.tyaw = a[3]; this.pitch = a[4] || 0; this.tcrouch = a[5] ? 1 : 0;
    this.setWeapon(a[6]); this.mv = a[7] || 0;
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

function spawnSmoke(pos) {
  const mat = new THREE.MeshLambertMaterial({ color: 0xb8bec4, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  const group = new THREE.Group();
  const offsets = [[0, 1.6, 0], [1.4, 1.3, 0.5], [-1.3, 1.4, -0.6], [0.4, 1.2, 1.5], [-0.5, 1.3, -1.5], [0.8, 2.8, -0.3], [-0.7, 2.7, 0.6], [0, 3.6, 0], [1.2, 1.0, -1.2]];
  for (const o of offsets) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(2.0 + Math.random() * 0.5, 16, 12), mat);
    s.position.set(o[0], o[1] - 0.6, o[2]);
    group.add(s);
  }
  group.position.copy(pos);
  group.position.y = Math.max(0, pos.y - 0.08);
  group.scale.setScalar(0.1);
  scene.add(group);
  G.smokes.push({ group, mat, t: 0, dur: 15, pos: group.position.clone().add(new THREE.Vector3(0, 1.6, 0)), radius: 3.6 });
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
function castMap(origin, dir, far) {
  raycaster.set(origin, dir); raycaster.far = far;
  const hits = raycaster.intersectObjects(world.meshes, false);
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
    if (e.t <= 0) { if (e.light) scene.remove(e.light); if (e.ball) scene.remove(e.ball); G.explosions.splice(i, 1); }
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
    if (s.phase === 'buy') hint = 'FASE DE COMPRA — aperte B para abrir a loja';
    else if (G.planting) hint = '';
    else if (canPlant()) hint = 'Segure E para plantar a Spike';
    else if (canDefuse()) hint = 'Segure E para desarmar a Spike';
    else if (G.inv.spike && s.phase === 'live') hint = 'Leve a Spike até o Site A ou B';
  }
  setText('hint', hint);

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
  $('flash-overlay').style.opacity = clamp(G.flashT / 1.0, 0, 1);
  $('scope-overlay').classList.toggle('hidden', !(G.scoped && G.me.alive));
  $('crosshair').style.display = (G.scoped || !G.me.alive) ? 'none' : '';
  $('click-to-play').classList.toggle('hidden', G.locked || G.paused || G.buyOpen || G.settingsOpen || G.endOpen);
}

// ---------- Loja ----------
function renderBuy() {
  const me = myPlayer();
  const money = me ? me.money : 0;
  setText('buy-money', '$' + money);
  const grid = $('buy-grid');
  grid.innerHTML = '';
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
    if (p.id === G.myId) li.classList.add('me');
    if (p.id === G.hostId) { const t = document.createElement('span'); t.className = 'host-tag'; t.textContent = 'HOST'; li.appendChild(t); }
    (p.side === 'ATK' ? atk : def).appendChild(li);
  }
  setText('lobby-code', G.code || '-----');
  const isHost = G.myId && G.myId === G.hostId;
  $('btn-start').classList.toggle('hidden', !isHost);
  $('lobby-status').textContent = isHost
    ? `${G.lobbyPlayers.length} jogador(es) na sala. Mande o link pros amigos e clique em Iniciar.`
    : 'Aguardando o host iniciar a partida…';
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
    G.net.sendToHost({ t: 'hello', name });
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
    G.net.sendToHost({ t: 'hello', name });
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
        banner('COMBATE!', 'Atacantes: plantem a Spike · Defensores: segurem os sites', 1600, 'warn');
        audio.combat();
        closeBuy();
      }
      break;
    case 'roundEnd': {
      const win = m.winner === myTeam();
      banner(win ? 'VITÓRIA' : 'DERROTA', m.reason, 4500, win ? 'win' : 'lose');
      audio.roundEnd(win);
      G.planting = null;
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
      if (m.k === G.myId && m.v !== G.myId) audio.kill();
      const r = G.remotes.get(m.v);
      if (r) r.alive = false;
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
    r.setInfo(p.name, s.sideOf[p.team], p.team === myT, p.alive);
  }
  for (const [id, r] of G.remotes) if (!s.players[id]) { r.dispose(); G.remotes.delete(id); }

  const me = s.players[G.myId];
  if (me) {
    G.me.hp = me.hp; G.me.armor = me.armor;
    if (!me.alive && G.me.alive) onLocalDeath(null);
    syncInventory(me.inv);
  }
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
  if (inv.primary !== G.lastPrimary) {
    G.lastPrimary = inv.primary;
    if (inv.primary) { delete G.ammo[inv.primary]; ensureAmmo(inv.primary); if (G.me.alive) equip(inv.primary); }
  }
  if (inv.secondary !== G.lastSecondary) {
    G.lastSecondary = inv.secondary;
    if (inv.secondary) { delete G.ammo[inv.secondary]; ensureAmmo(inv.secondary); if (G.me.alive && !inv.primary) equip(inv.secondary); }
  }
  if (G.me.alive && G.weapon && !hasWeapon(G.weapon)) equip(bestWeapon());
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
    if (r) { const a = m.spawns[id]; r.teleport(a[0], a[1], a[2], a[3]); r.alive = true; r.hiddenForSpec = false; }
  }
  G.timerLocal = RULES.buyTime;
  if (G.state) G.state.phase = 'buy';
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
function overlayOpen() { return G.buyOpen || G.settingsOpen || G.paused || G.endOpen; }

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
    case 'KeyQ': if (hasWeapon(G.lastWeapon)) equip(G.lastWeapon); break;
    case 'KeyE': tryStartAction(); break;
  }
});

document.addEventListener('keyup', e => {
  G.keys[e.code] = false;
  if (e.code === 'Tab') $('scoreboard').classList.add('hidden');
  if (e.code === 'KeyE') stopAction();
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
    if (G.inMatch && !G.buyOpen && !G.settingsOpen && !G.endOpen) showPause(true);
  } else showPause(false);
});

window.addEventListener('beforeunload', e => {
  if (G.net && !G.leaving) { e.preventDefault(); e.returnValue = ''; }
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
  setViewModel(id);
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
  if (G.planting || !G.me.alive) return;
  if (canPlant()) { G.planting = { kind: 'plant', start: now() }; G.net.sendToHost({ t: 'plant', on: true }); }
  else if (canDefuse()) { G.planting = { kind: 'defuse', start: now() }; G.net.sendToHost({ t: 'defuse', on: true }); }
  if (G.planting) { G.me.vel.x = G.me.vel.z = 0; G.scoped = false; }
}
function stopAction() {
  if (!G.planting) return;
  if (G.net) G.net.sendToHost({ t: G.planting.kind, on: false });
  G.planting = null;
}

function updateMovement(dt) {
  const me = G.me, k = G.keys, s = G.state;
  const frozen = !s || s.phase === 'buy' || s.phase === 'over' || !!G.planting || G.endOpen;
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
  if (frozen) speed = 0;

  const accel = me.onGround ? 12 : 2;
  const f = Math.min(1, dt * accel);
  me.vel.x += (wx * speed - me.vel.x) * f;
  me.vel.z += (wz * speed - me.vel.z) * f;

  if (k.Space && me.onGround && !frozen && G.locked) {
    me.vel.y = JUMP_V; me.onGround = false; audio.jump();
  }

  const height = me.crouchT > 0.5 ? CROUCH_H : STAND_H;
  const nx = me.pos.x + me.vel.x * dt;
  if (!isBlocked(nx, me.pos.z, me.pos.y, height, PLAYER_RADIUS)) me.pos.x = nx; else me.vel.x = 0;
  const nz = me.pos.z + me.vel.z * dt;
  if (!isBlocked(me.pos.x, nz, me.pos.y, height, PLAYER_RADIUS)) me.pos.z = nz; else me.vel.z = 0;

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
  if (me.pos.y < -20) { me.pos.set(0, 0, 34); me.vel.set(0, 0, 0); }

  // passos (correndo faz barulho; Shift/agachado é silencioso)
  const hs = Math.hypot(me.vel.x, me.vel.z);
  if (me.onGround && hs > 3.6) {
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
  const hits = raycaster.intersectObjects([...world.meshes, ...enemyHitboxes()], false);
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
    if (hit && hit.object.userData.pid) {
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
  G.nextFire = t + w.rate;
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
      G.net.sendToHost({ t: 'hit', target: ud.pid, zone: ud.zone, w: G.weapon, dist: r2(hit.distance) });
      addImpact(hit.point, null, true);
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
  return [...G.remotes.values()].filter(r => r.alive).sort((a, b) => (b.ally ? 1 : 0) - (a.ally ? 1 : 0));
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
    info.textContent = 'Nenhum jogador vivo para observar';
    info.classList.remove('hidden');
    return;
  }
  let r = list.find(x => x.id === G.spectateId);
  if (!r) { r = list[0]; G.spectateId = r.id; }
  r.hiddenForSpec = true;
  camera.position.set(r.pos.x, r.pos.y + (r.crouch > 0.5 ? EYE_CROUCH : EYE_STAND), r.pos.z);
  camera.rotation.set(r.pitch, r.yaw, 0);
  if (camera.fov !== settings.fov) { camera.fov = settings.fov; camera.updateProjectionMatrix(); }
  info.textContent = `OBSERVANDO: ${r.name}${r.ally ? '' : ' (inimigo)'} · clique para trocar`;
  info.classList.remove('hidden');
}

function updateAction(t) {
  if (!G.planting) return;
  const ok = G.planting.kind === 'plant' ? (G.state && G.state.phase === 'live') : (G.state && G.state.phase === 'planted');
  if (!ok || !G.keys.KeyE) { stopAction(); return; }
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
    y: +me.yaw.toFixed(3), pi: +me.pitch.toFixed(3), c: me.crouchT > 0.5 ? 1 : 0, w: G.weapon, mv,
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
  G.flashT = Math.max(0, G.flashT - dt);
  G.shake = Math.max(0, G.shake - dt);
  audio.setListener(camera.position.x, camera.position.y, camera.position.z, camera.rotation.y);
  updateHUD();
}

// Câmera girando em volta do mapa no menu
function updateMenuCamera(t) {
  const a = t * 0.08;
  camera.position.set(Math.sin(a) * 58, 38, Math.cos(a) * 58);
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

  renderer.clear();
  renderer.render(scene, camera);
  if (G.inMatch && G.me.alive && !G.scoped && vm.model) {
    renderer.clearDepth();
    renderer.render(vmScene, vmCamera);
  }
}

// =====================================================================
// INICIALIZAÇÃO
// =====================================================================
function init() {
  bindSettings();
  applySettings();

  try { $('inp-name').value = localStorage.getItem('taticofps_name') || ''; } catch (_) { /* ignore */ }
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
