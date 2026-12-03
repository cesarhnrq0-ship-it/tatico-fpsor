// =====================================================================
// map.js — Mapa tático procedural + colisão (caixas AABB e rampas)
// Coordenadas: X = leste/oeste, Z = norte(-)/sul(+). Altura = Y.
// Base Atacante ao SUL (z+), Base Defensora ao NORTE (z-).
// =====================================================================
import * as THREE from 'three';

export const PLAYER_RADIUS = 0.35;
export const STEP_HEIGHT = 0.45;

// Zonas de plantio dos Bombsites
export const SITES = {
  A: { x0: -36, x1: -22, z0: -34, z1: -18, label: 'A' },
  B: { x0: 22, x1: 36, z0: -34, z1: -18, label: 'B' },
};

// Áreas de spawn. yaw = direção inicial do olhar (0 = olhando para o norte / -Z)
export const SPAWN_ZONES = {
  ATK: { x0: -8, x1: 8, z0: 31, z1: 37, yaw: 0 },
  DEF: { x0: -8, x1: 8, z0: -37, z1: -32, yaw: Math.PI },
};

export function inRect(r, x, z) {
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}

// [x0, x1, z0, z1, y0, y1, tipo]
const B = [
  // ---- paredes externas ----
  [-42, -40, -42, 42, 0, 8, 'outer'],
  [40, 42, -42, 42, 0, 8, 'outer'],
  [-42, 42, -42, -40, 0, 8, 'outer'],
  [-42, 42, 40, 42, 0, 8, 'outer'],

  // ---- prédios que formam as 3 rotas (A Main | Meio | B Main) ----
  [-22, -8, -6, 24, 0, 7, 'wall'],     // prédio entre A Main e Meio
  [8, 22, -6, 24, 0, 7, 'wall'],       // prédio entre Meio e B Main
  [-40, -32, -4, 24, 0, 7, 'wall'],    // lateral A Main (corredor x -32..-22)
  [32, 40, -4, 24, 0, 7, 'wall'],      // lateral B Main (corredor x 22..32)
  [26, 32, 6, 12, 0, 7, 'wall'],       // gargalo no B Main

  // ---- conexões (A Link / B Link) entre os sites e o pátio do meio ----
  [-16, -8, -18, -6, 0, 7, 'wall'],
  [-16, -8, -30, -22, 0, 7, 'wall'],
  [8, 16, -18, -6, 0, 7, 'wall'],
  [8, 16, -30, -22, 0, 7, 'wall'],

  // ---- arcos de entrada dos sites ----
  [-40, -31, -13, -12, 0, 7, 'wall'],
  [31, 40, -13, -12, 0, 7, 'wall'],

  // ---- meio: parede com porta e plataforma ("Top Mid") ----
  [-8, -3, 8, 9, 0, 3.2, 'wall2'],
  [1, 8, 8, 9, 0, 3.2, 'wall2'],
  [3, 8, -2, 4, 0, 1.5, 'plat'],

  // ---- plataforma "Heaven" no A e plataforma no B ----
  [-40, -34, -40, -32, 0, 2.4, 'plat'],
  [34, 40, -40, -30, 0, 1.6, 'plat'],

  // ---- muro baixo na base defensora ----
  [-4, 4, -30, -29, 0, 1.1, 'low'],

  // ---- caixas (cover) ----
  // Site A
  [-30, -28, -28, -26, 0, 1.6, 'crate'],
  [-29.6, -28.4, -27.6, -26.4, 1.6, 2.8, 'crate'],
  [-25, -23, -22, -20, 0, 1.2, 'crate'],
  [-36, -34, -22, -20, 0, 1.6, 'crate'],
  [-20, -18, -30, -28, 0, 1.2, 'crate'],
  // A Main / entrada A
  [-28, -26, 10, 12, 0, 1.2, 'crate'],
  [-31, -29.5, 0, 1.5, 0, 1.6, 'crate'],
  [-24, -22, -10, -8, 0, 1.6, 'crate'],
  // Meio
  [-6, -4, 16, 18, 0, 1.6, 'crate'],
  [4, 6, 14, 16, 0, 1.2, 'crate'],
  [-7, -5, -12, -10, 0, 1.6, 'crate'],
  [3, 5, -16, -14, 0, 1.2, 'crate'],
  [-2, 0, -24, -22, 0, 1.6, 'crate'],
  // B Main
  [23, 25, 16, 18, 0, 1.6, 'crate'],
  [29, 31, -2, 0, 0, 1.2, 'crate'],
  // Site B
  [26, 28, -26, -24, 0, 1.6, 'crate'],
  [26.3, 27.7, -25.7, -24.3, 1.6, 2.8, 'crate'],
  [31, 33, -20, -18, 0, 1.2, 'crate'],
  [22, 24, -32, -30, 0, 1.6, 'crate'],
  [18, 20, -15, -13, 0, 1.2, 'crate'],
  // Bases
  [-12, -10, 26, 28, 0, 1.6, 'crate'],
  [10, 12, 26, 28, 0, 1.6, 'crate'],
  [-26, -24, 30, 32, 0, 1.6, 'crate'],
  [24, 26, 30, 32, 0, 1.6, 'crate'],
  [-14, -12, -38, -36, 0, 1.6, 'crate'],
  [12, 14, -36, -34, 0, 1.6, 'crate'],
];

export const COLLIDERS = B.map(b => ({ x0: b[0], x1: b[1], z0: b[2], z1: b[3], y0: b[4], y1: b[5], kind: b[6] }));

// Rampas: altura varia linearmente de h0 (em a0) até h1 (em a1) ao longo do eixo.
export const RAMPS = [
  { x0: -34, x1: -28, z0: -38, z1: -34, axis: 'x', a0: -28, a1: -34, h0: 0, h1: 2.4 }, // sobe pro Heaven A
  { x0: 34, x1: 38, z0: -30, z1: -24, axis: 'z', a0: -24, a1: -30, h0: 0, h1: 1.6 },   // sobe plataforma B
  { x0: -1, x1: 3, z0: -2, z1: 1.5, axis: 'x', a0: -1, a1: 3, h0: 0, h1: 1.5 },          // sobe Top Mid
];

export function rampHeight(r, x, z) {
  const v = r.axis === 'x' ? x : z;
  let t = (v - r.a0) / (r.a1 - r.a0);
  t = Math.max(0, Math.min(1, t));
  return r.h0 + (r.h1 - r.h0) * t;
}

// Altura do chão sob (x,z) considerando o que dá pra "subir" a partir de feetY
export function groundHeight(x, z, feetY, step = STEP_HEIGHT, r = PLAYER_RADIUS * 0.9) {
  let h = 0;
  for (const b of COLLIDERS) {
    if (x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) {
      if (b.y1 <= feetY + step && b.y1 > h) h = b.y1;
    }
  }
  for (const rp of RAMPS) {
    if (x >= rp.x0 && x <= rp.x1 && z >= rp.z0 && z <= rp.z1) {
      const rh = rampHeight(rp, x, z);
      if (rh <= feetY + step && rh > h) h = rh;
    }
  }
  return h;
}

// Verdadeiro se um cilindro (x,z,raio) entre feetY e feetY+height colide com algo
export function isBlocked(x, z, feetY, height, r = PLAYER_RADIUS, step = STEP_HEIGHT) {
  if (x < -40 + r || x > 40 - r || z < -40 + r || z > 40 - r) return true;
  for (const b of COLLIDERS) {
    if (x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1 &&
        b.y1 > feetY + step && b.y0 < feetY + height) return true;
  }
  for (const rp of RAMPS) {
    if (x >= rp.x0 && x <= rp.x1 && z >= rp.z0 && z <= rp.z1) {
      if (rampHeight(rp, x, z) > feetY + step) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------
// Texturas procedurais (canvas)
// ---------------------------------------------------------------------
function canvasTex(size, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}

function noiseFill(ctx, s, base, variance, count = 4000) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < count; i++) {
    const v = (Math.random() - 0.5) * variance;
    ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
    ctx.fillRect(Math.random() * s, Math.random() * s, 2 + Math.random() * 3, 2 + Math.random() * 3);
  }
}

function makeTextures() {
  const floor = canvasTex(256, (ctx, s) => {
    noiseFill(ctx, s, '#8d8577', 0.18, 3000);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, s, s);
    ctx.beginPath(); ctx.moveTo(s / 2, 0); ctx.lineTo(s / 2, s); ctx.moveTo(0, s / 2); ctx.lineTo(s, s / 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.12)'; ctx.lineWidth = 2; ctx.stroke();
  });
  const wall = canvasTex(256, (ctx, s) => {
    noiseFill(ctx, s, '#cdbb9a', 0.15, 2500);
    ctx.strokeStyle = 'rgba(80,60,40,0.35)'; ctx.lineWidth = 2;
    for (let y = 0; y < s; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y); ctx.stroke();
      const off = (y / 32) % 2 ? 32 : 0;
      for (let x = off; x < s; x += 64) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke(); }
    }
  });
  const wall2 = canvasTex(256, (ctx, s) => {
    noiseFill(ctx, s, '#9ea7ad', 0.14, 2000);
    ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(0, s - 20, s, 20);
  });
  const outer = canvasTex(256, (ctx, s) => {
    noiseFill(ctx, s, '#a8957a', 0.2, 3000);
    ctx.fillStyle = 'rgba(60,40,20,0.25)'; ctx.fillRect(0, s * 0.85, s, s * 0.15);
  });
  const crate = canvasTex(128, (ctx, s) => {
    noiseFill(ctx, s, '#9a6b3c', 0.2, 900);
    ctx.strokeStyle = '#5a3a1c'; ctx.lineWidth = 10; ctx.strokeRect(5, 5, s - 10, s - 10);
    ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(8, 8); ctx.lineTo(s - 8, s - 8); ctx.stroke();
  }, false);
  const metal = canvasTex(128, (ctx, s) => {
    noiseFill(ctx, s, '#5d6873', 0.12, 800);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for (let i = 0; i < s; i += 16) for (let j = (i / 16) % 2 * 8; j < s; j += 16) ctx.fillRect(j, i, 4, 4);
  });
  const low = canvasTex(128, (ctx, s) => {
    noiseFill(ctx, s, '#4d7a8c', 0.15, 800);
    ctx.fillStyle = '#e8c93a'; for (let x = -s; x < s * 2; x += 32) { ctx.save(); ctx.translate(x, 0); ctx.rotate(0.6); ctx.fillRect(0, 0, 12, s * 2); ctx.restore(); }
  });
  return { floor, wall, wall2, outer, crate, metal, low };
}

function textPlane(text, w, h, color, bg = null, fontScale = 0.8) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = Math.round(512 * h / w);
  const ctx = c.getContext('2d');
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
  ctx.fillStyle = color;
  ctx.font = `900 ${Math.round(c.height * fontScale)}px Arial`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2 + c.height * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  return m;
}

function siteDecal(site, color) {
  const w = site.x1 - site.x0, d = site.z1 - site.z0;
  const c = document.createElement('canvas');
  c.width = 512; c.height = Math.round(512 * d / w);
  const ctx = c.getContext('2d');
  ctx.fillStyle = color + '22'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = color; ctx.lineWidth = 12; ctx.setLineDash([40, 20]);
  ctx.strokeRect(8, 8, c.width - 16, c.height - 16);
  ctx.setLineDash([]);
  ctx.fillStyle = color + 'aa';
  ctx.font = `900 ${Math.round(c.height * 0.6)}px Arial`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(site.label, c.width / 2, c.height / 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.rotation.x = -Math.PI / 2;
  m.position.set((site.x0 + site.x1) / 2, 0.03, (site.z0 + site.z1) / 2);
  return m;
}

// ---------------------------------------------------------------------
// Construção da cena
// ---------------------------------------------------------------------
export function buildMap(scene) {
  const tex = makeTextures();
  const meshes = [];  // meshes sólidos usados para raycast (tiros, visão)

  scene.background = new THREE.Color(0x87b5d9);
  scene.fog = new THREE.Fog(0x9fc0da, 60, 160);

  // Luzes
  const hemi = new THREE.HemisphereLight(0xdfefff, 0x5a4a3a, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.0);
  sun.position.set(30, 60, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -48; sc.right = 48; sc.top = 48; sc.bottom = -48; sc.near = 10; sc.far = 140;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  // Chão
  const floorTex = tex.floor.clone(); floorTex.needsUpdate = true; floorTex.repeat.set(28, 28);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(84, 84),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  meshes.push(floor);

  // Caixas / paredes
  const texFor = { outer: tex.outer, wall: tex.wall, wall2: tex.wall2, crate: tex.crate, plat: tex.metal, low: tex.low };
  for (const b of COLLIDERS) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0, d = b.z1 - b.z0;
    const base = texFor[b.kind] || tex.wall;
    let material;
    if (b.kind === 'crate') {
      material = new THREE.MeshStandardMaterial({ map: base, roughness: 0.85 });
    } else {
      const t = base.clone(); t.needsUpdate = true;
      t.repeat.set(Math.max(1, Math.max(w, d) / 4), Math.max(1, h / 4));
      material = new THREE.MeshStandardMaterial({ map: t, roughness: b.kind === 'plat' ? 0.5 : 0.9, metalness: b.kind === 'plat' ? 0.4 : 0 });
    }
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    m.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
    m.castShadow = b.kind !== 'outer';
    m.receiveShadow = true;
    scene.add(m);
    meshes.push(m);
  }

  // Rampas (malha inclinada)
  const rampMat = new THREE.MeshStandardMaterial({ map: tex.metal, roughness: 0.6, metalness: 0.3 });
  for (const r of RAMPS) {
    const len = Math.abs(r.a1 - r.a0);
    const width = r.axis === 'x' ? (r.z1 - r.z0) : (r.x1 - r.x0);
    const rise = r.h1 - r.h0;
    const slope = Math.sqrt(len * len + rise * rise);
    const geo = new THREE.BoxGeometry(r.axis === 'x' ? slope : width, 0.12, r.axis === 'x' ? width : slope);
    const m = new THREE.Mesh(geo, rampMat);
    m.position.set((r.x0 + r.x1) / 2, (r.h0 + r.h1) / 2 - 0.05, (r.z0 + r.z1) / 2);
    const ang = Math.atan2(rise, len);
    if (r.axis === 'x') m.rotation.z = (r.a1 > r.a0 ? 1 : -1) * ang;
    else m.rotation.x = (r.a1 > r.a0 ? -1 : 1) * ang;
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    meshes.push(m);
    // laterais da rampa (visual)
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x4a5560, roughness: 0.8 });
    const sideGeo = new THREE.BoxGeometry(r.axis === 'x' ? len : 0.1, rise * 0.5, r.axis === 'x' ? 0.1 : len);
    for (const s of [0, 1]) {
      const sm = new THREE.Mesh(sideGeo, sideMat);
      if (r.axis === 'x') sm.position.set((r.x0 + r.x1) / 2, rise * 0.25, s ? r.z1 - 0.05 : r.z0 + 0.05);
      else sm.position.set(s ? r.x1 - 0.05 : r.x0 + 0.05, rise * 0.25, (r.z0 + r.z1) / 2);
      scene.add(sm);
    }
  }

  // Marcações dos Bombsites (chão + letras grandes nas paredes)
  scene.add(siteDecal(SITES.A, '#ff4655'));
  scene.add(siteDecal(SITES.B, '#ffb13b'));

  const letterA = textPlane('A', 5, 5, '#ff4655');
  letterA.position.set(-16.02, 3.5, -26); letterA.rotation.y = -Math.PI / 2; scene.add(letterA);
  const letterA2 = textPlane('A', 4, 4, '#ff4655');
  letterA2.position.set(-30, 4, -39.98); scene.add(letterA2);
  const letterB = textPlane('B', 5, 5, '#ffb13b');
  letterB.position.set(16.02, 3.5, -26); letterB.rotation.y = Math.PI / 2; scene.add(letterB);
  const letterB2 = textPlane('B', 4, 4, '#ffb13b');
  letterB2.position.set(28, 4, -39.98); scene.add(letterB2);

  // Placas de rotas (callouts)
  const signs = [
    ['← A MAIN', -18.5, 3.2, 24.02, 0],
    ['MEIO →', -11.5, 3.2, 24.02, 0],
    ['← MEIO', 11.5, 3.2, 24.02, 0],
    ['B MAIN →', 18.5, 3.2, 24.02, 0],
    ['SITE A →', -7.98, 3.2, -12, Math.PI / 2],
    ['← SITE B', 7.98, 3.2, -12, -Math.PI / 2],
  ];
  for (const [txt, x, y, z, ry] of signs) {
    const p = textPlane(txt, 6, 1.2, '#ffffff', 'rgba(20,30,40,0.75)', 0.6);
    p.position.set(x, y, z); p.rotation.y = ry; scene.add(p);
  }

  // Pisos das bases
  const spawnDecal = (zone, color, label) => {
    const w = zone.x1 - zone.x0 + 6, d = zone.z1 - zone.z0 + 4;
    const m = textPlane(label, w, d, color, color + '18', 0.25);
    m.rotation.x = -Math.PI / 2;
    if (zone === SPAWN_ZONES.DEF) m.rotation.z = Math.PI;
    m.position.set((zone.x0 + zone.x1) / 2, 0.02, (zone.z0 + zone.z1) / 2);
    scene.add(m);
  };
  spawnDecal(SPAWN_ZONES.ATK, '#ff6b4a', 'BASE ATACANTE');
  spawnDecal(SPAWN_ZONES.DEF, '#35d0c4', 'BASE DEFENSORA');

  return { meshes, sun };
}
