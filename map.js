// =====================================================================
// map.js — Mapa "Deserto" (layout inspirado na Dust 2) + colisão
//
// O mapa é desenhado numa grade de 48x48 células de 2 m (96 x 96 m).
// Tudo começa sólido e as áreas jogáveis são "escavadas".
// Norte = -Z (topo do radar). Base T (Atacantes) ao sul, Base CT ao norte.
//
//   ┌────────────────────────────────────────────┐
//   │  BOMBSITE B      │CT MEIO│ BASE CT  BOMBSITE A │
//   │  (noroeste)  portas B  │        A curto   │
//   │                  │portas │ catwalk   LONG A    │
//   │  túnel superior  │ MEIO  │ (alto)    (leste)   │
//   │  ← túnel inferior→       │       portas do long│
//   │  saída túneis   BASE T (sul)     fora do long  │
//   └────────────────────────────────────────────┘
// =====================================================================
import * as THREE from 'three';

export const PLAYER_RADIUS = 0.35;
export const STEP_HEIGHT = 0.45;

const CELL = 2;
const N = 48;
export const MAP_HALF = (N * CELL) / 2; // 48 m

// ---------------------------------------------------------------------
// Desenho do mapa na grade
//  '#' parede · '.' chão · '1'..'5' plataforma/escada (altura n*0.4 m)
//  'c' caixa baixa (1.2 m, dá pra subir pulando) · 'k' caixa alta (2.2 m)
//  '!' barreira da fase de compra (some quando o combate começa)
// ---------------------------------------------------------------------
const grid = [];
for (let r = 0; r < N; r++) grid.push(new Array(N).fill('#'));
function carve(c0, r0, c1, r1, ch = '.') {
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    if (r > 0 && r < N - 1 && c > 0 && c < N - 1) grid[r][c] = ch;
  }
}
function put(c, r, ch) { grid[r][c] = ch; }

// ---- áreas abertas ----
carve(15, 38, 32, 46);   // base T
carve(22, 34, 24, 37);   // saída da base T para o meio
carve(21, 14, 25, 33);   // meio
carve(6, 38, 14, 42);    // saída dos túneis
carve(6, 16, 8, 37);     // túnel superior
carve(5, 13, 9, 15);     // saída do túnel no B
carve(9, 24, 20, 25);    // túnel inferior (liga túneis ao meio)
carve(2, 2, 15, 12);     // bombsite B
carve(14, 6, 18, 9);     // portas do B (CT meio → B)
carve(19, 6, 27, 13);    // CT meio
carve(27, 2, 33, 7);     // base CT
carve(33, 38, 44, 44);   // fora do long
carve(40, 34, 43, 37);   // corredor das portas do long
carve(41, 32, 42, 33);   // portas do long (gargalo)
carve(37, 14, 45, 31);   // long A
carve(34, 2, 45, 13);    // bombsite A
carve(30, 8, 35, 13);    // A curto (sai na frente do site A)

// ---- portas do meio (fecham parte do corredor) ----
for (const c of [21, 22, 25]) { put(c, 14, '#'); put(c, 15, '#'); }

// ---- catwalk (passarela alta do meio até o A curto) ----
carve(26, 20, 29, 22);   // escada subindo a partir do meio
for (let r = 20; r <= 22; r++) { put(26, r, '1'); put(27, r, '2'); put(28, r, '3'); put(29, r, '4'); }
carve(30, 16, 32, 22, '4');   // passarela a 1,6 m
for (let c = 30; c <= 32; c++) { put(c, 15, '3'); put(c, 14, '2'); put(c, 13, '1'); }

// ---- zonas (em células) ----
const Z = {
  T: [20, 41, 27, 45],
  C: [28, 3, 32, 6],
  A: [38, 3, 44, 10],
  B: [3, 3, 11, 9],
};

// ---- barreiras da fase de compra ----
for (let c = 22; c <= 24; c++) put(c, 37, '!');            // T → meio
for (let r = 38; r <= 42; r++) put(15, r, '!');            // T → túneis
for (let r = 38; r <= 44; r++) put(32, r, '!');            // T → long
put(27, 6, '!'); put(27, 7, '!');                          // CT → CT meio
for (let c = 28; c <= 33; c++) put(c, 7, '!');             // CT → A curto
for (let r = 2; r <= 6; r++) put(33, r, '!');              // CT → site A

// ---- coberturas ----
const crates = [
  // site A
  ['k', 40, 6], ['k', 41, 6], ['c', 42, 6], ['k', 44, 3], ['c', 36, 11], ['c', 43, 11], ['c', 38, 4],
  // long A e fora do long
  ['k', 43, 20], ['c', 39, 26], ['k', 44, 29], ['c', 36, 41], ['k', 43, 43],
  // meio e CT meio
  ['c', 24, 23], ['k', 21, 30], ['c', 21, 18], ['c', 20, 9], ['k', 26, 12],
  // site B
  ['k', 6, 5], ['k', 7, 5], ['c', 10, 8], ['c', 3, 11], ['k', 13, 3], ['k', 13, 11],
  // túneis e bases
  ['c', 7, 30], ['c', 17, 40], ['c', 30, 41], ['c', 32, 2],
];
for (const [ch, c, r] of crates) put(c, r, ch);

export const MAP_GRID = grid.map(row => row.join(''));

// ---------------------------------------------------------------------
// Conversão da grade para coordenadas do mundo
// ---------------------------------------------------------------------
const cx = c => -MAP_HALF + c * CELL;
const rz = r => -MAP_HALF + r * CELL;
const rect = ([c0, r0, c1, r1]) => ({ x0: cx(c0), x1: cx(c1 + 1), z0: rz(r0), z1: rz(r1 + 1) });

export const SITES = {
  A: { ...rect(Z.A), label: 'A' },
  B: { ...rect(Z.B), label: 'B' },
};
export const SPAWN_ZONES = {
  ATK: { ...rect(Z.T), yaw: 0 },        // olhando para o norte
  DEF: { ...rect(Z.C), yaw: Math.PI },  // olhando para o sul
};

export function inRect(r, x, z) {
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}

// Junta células iguais em retângulos (menos caixas = mais rápido)
function mergeRects(pred) {
  const used = grid.map(row => row.map(() => false));
  const out = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (used[r][c] || !pred(grid[r][c])) continue;
      const ch = grid[r][c];
      let c1 = c;
      while (c1 + 1 < N && !used[r][c1 + 1] && grid[r][c1 + 1] === ch) c1++;
      let r1 = r;
      outer: while (r1 + 1 < N) {
        for (let k = c; k <= c1; k++) if (used[r1 + 1][k] || grid[r1 + 1][k] !== ch) break outer;
        r1++;
      }
      for (let rr = r; rr <= r1; rr++) for (let k = c; k <= c1; k++) used[rr][k] = true;
      out.push({ ch, c0: c, r0: r, c1, r1 });
    }
  }
  return out;
}

const COLL = [];
for (const m of mergeRects(ch => ch === '#')) {
  const outer = m.c0 === 0 || m.r0 === 0 || m.c1 === N - 1 || m.r1 === N - 1;
  COLL.push({ ...rect([m.c0, m.r0, m.c1, m.r1]), y0: 0, y1: outer ? 9 : 7, kind: outer ? 'outer' : 'wall' });
}
for (const m of mergeRects(ch => ch >= '1' && ch <= '5')) {
  COLL.push({ ...rect([m.c0, m.r0, m.c1, m.r1]), y0: 0, y1: (+m.ch) * 0.4, kind: 'plat' });
}
for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
  const ch = grid[r][c];
  if (ch === 'c' || ch === 'k') {
    const inset = 0.15;
    COLL.push({ x0: cx(c) + inset, x1: cx(c + 1) - inset, z0: rz(r) + inset, z1: rz(r + 1) - inset, y0: 0, y1: ch === 'c' ? 1.2 : 2.2, kind: 'crate' });
  }
}
export const COLLIDERS = COLL;

// Barreiras (ativas só na fase de compra)
export const BARRIER_RECTS = mergeRects(ch => ch === '!').map(m => ({ ...rect([m.c0, m.r0, m.c1, m.r1]), y0: 0, y1: 7, kind: 'barrier' }));

// Colisores dinâmicos (barreiras ativas, muros da Sentinela...). main.js gerencia.
export const DYNAMIC = [];

export const RAMPS = []; // (sem rampas: as escadas usam degraus de 0,4 m)

export function rampHeight(r, x, z) {
  const v = r.axis === 'x' ? x : z;
  const t = Math.max(0, Math.min(1, (v - r.a0) / (r.a1 - r.a0)));
  return r.h0 + (r.h1 - r.h0) * t;
}

function eachCollider(fn) {
  for (const b of COLLIDERS) if (fn(b)) return true;
  for (const b of DYNAMIC) if (fn(b)) return true;
  return false;
}

// Altura do chão sob (x,z) considerando o que dá pra "subir" a partir de feetY
export function groundHeight(x, z, feetY, step = STEP_HEIGHT, r = PLAYER_RADIUS * 0.9) {
  let h = 0;
  eachCollider(b => {
    if (x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1 && b.y1 <= feetY + step && b.y1 > h) h = b.y1;
    return false;
  });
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
  if (Math.abs(x) > MAP_HALF - r || Math.abs(z) > MAP_HALF - r) return true;
  if (eachCollider(b => x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1 && b.y1 > feetY + step && b.y0 < feetY + height)) return true;
  for (const rp of RAMPS) {
    if (x >= rp.x0 && x <= rp.x1 && z >= rp.z0 && z <= rp.z1 && rampHeight(rp, x, z) > feetY + step) return true;
  }
  return false;
}

// ---------------------------------------------------------------------
// Texturas procedurais (canvas)
// ---------------------------------------------------------------------
function canvasTex(size, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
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
    noiseFill(ctx, s, '#c8a676', 0.16, 3500);
    ctx.strokeStyle = 'rgba(90,60,30,0.18)'; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(Math.random() * s, Math.random() * s); ctx.lineTo(Math.random() * s, Math.random() * s); ctx.stroke(); }
  });
  const wall = canvasTex(256, (ctx, s) => {
    noiseFill(ctx, s, '#dcc39a', 0.14, 2500);
    ctx.strokeStyle = 'rgba(110,80,45,0.3)'; ctx.lineWidth = 2;
    for (let y = 0; y < s; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y); ctx.stroke();
      const off = (y / 32) % 2 ? 32 : 0;
      for (let x = off; x < s; x += 64) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke(); }
    }
    ctx.fillStyle = 'rgba(120,85,40,0.25)'; ctx.fillRect(0, s - 18, s, 18);
  });
  const outer = canvasTex(256, (ctx, s) => {
    noiseFill(ctx, s, '#c9ab7f', 0.18, 3000);
    ctx.fillStyle = 'rgba(90,60,30,0.25)'; ctx.fillRect(0, s * 0.86, s, s * 0.14);
  });
  const crate = canvasTex(128, (ctx, s) => {
    noiseFill(ctx, s, '#a27546', 0.2, 900);
    ctx.strokeStyle = '#5c3b1c'; ctx.lineWidth = 10; ctx.strokeRect(5, 5, s - 10, s - 10);
    ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(8, 8); ctx.lineTo(s - 8, s - 8); ctx.stroke();
  }, false);
  const stone = canvasTex(128, (ctx, s) => {
    noiseFill(ctx, s, '#b79d77', 0.14, 900);
    ctx.strokeStyle = 'rgba(80,55,30,0.35)'; ctx.lineWidth = 2;
    for (let i = 0; i <= s; i += 32) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(s, i); ctx.moveTo(i, 0); ctx.lineTo(i, s); ctx.stroke(); }
  });
  return { floor, wall, outer, crate, stone };
}

function textPlane(text, w, h, color, bg = null, fontScale = 0.8) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = Math.max(32, Math.round(512 * h / w));
  const ctx = c.getContext('2d');
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
  ctx.fillStyle = color;
  ctx.font = `900 ${Math.round(c.height * fontScale)}px Arial`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2 + c.height * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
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

// Material da barreira (translúcido, estilo Valorant)
export function makeBarrierMaterial(color = 0x4fd2ff) {
  const tex = canvasTex(128, (ctx, s) => {
    ctx.fillStyle = 'rgba(80,200,255,0.25)'; ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(160,240,255,0.9)'; ctx.lineWidth = 3;
    for (let i = -s; i < s * 2; i += 24) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + s, s); ctx.stroke(); }
  });
  tex.repeat.set(2, 3);
  return new THREE.MeshBasicMaterial({ color, map: tex, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
}

// ---------------------------------------------------------------------
// Construção da cena
// ---------------------------------------------------------------------
export function buildMap(scene) {
  const tex = makeTextures();
  const meshes = [];

  scene.background = new THREE.Color(0x9fc6e4);
  scene.fog = new THREE.Fog(0xe2cfa8, 80, 210);

  // céu com degradê + sol (cúpula)
  const skyTex = canvasTex(256, (ctx, sz) => {
    const g = ctx.createLinearGradient(0, 0, 0, sz);
    g.addColorStop(0, '#3f7fc4'); g.addColorStop(0.45, '#8fc0e8'); g.addColorStop(0.62, '#f3dcb0'); g.addColorStop(1, '#e6c48e');
    ctx.fillStyle = g; ctx.fillRect(0, 0, sz, sz);
    const sunG = ctx.createRadialGradient(sz * 0.7, sz * 0.3, 2, sz * 0.7, sz * 0.3, 40);
    sunG.addColorStop(0, 'rgba(255,250,230,1)'); sunG.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = sunG; ctx.fillRect(0, 0, sz, sz);
  }, false);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 12),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  scene.add(sky);

  scene.add(new THREE.HemisphereLight(0xfff3dc, 0x7a5a36, 1.0));
  const sun = new THREE.DirectionalLight(0xffe4b8, 2.3);
  sun.position.set(35, 70, 25);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -56; sc.right = 56; sc.top = 56; sc.bottom = -56; sc.near = 10; sc.far = 170;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const floorTex = tex.floor.clone(); floorTex.needsUpdate = true; floorTex.repeat.set(32, 32);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(MAP_HALF * 2 + 4, MAP_HALF * 2 + 4),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  meshes.push(floor);

  const crateMat = new THREE.MeshStandardMaterial({ map: tex.crate, roughness: 0.85 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xc2a477, roughness: 0.9 });
  for (const b of COLLIDERS) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0, d = b.z1 - b.z0;
    let material;
    if (b.kind === 'crate') material = crateMat;
    else {
      const base = b.kind === 'outer' ? tex.outer : b.kind === 'plat' ? tex.stone : tex.wall;
      const t = base.clone(); t.needsUpdate = true;
      t.repeat.set(Math.max(1, Math.max(w, d) / 4), Math.max(1, h / 4));
      material = new THREE.MeshStandardMaterial({ map: t, roughness: 0.92 });
    }
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    m.position.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
    m.castShadow = b.kind !== 'outer';
    m.receiveShadow = true;
    m.updateMatrix(); m.matrixAutoUpdate = false; // estático: economiza CPU
    scene.add(m);
    meshes.push(m);
    // acabamento no topo das paredes (só visual)
    if (b.kind === 'wall' || b.kind === 'outer') {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.35, d + 0.3), capMat);
      cap.position.set(m.position.x, b.y1 + 0.17, m.position.z);
      cap.updateMatrix(); cap.matrixAutoUpdate = false;
      scene.add(cap);
    }
  }

  // barris decorativos nos cantos
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x8a3b26, roughness: 0.6, metalness: 0.3 });
  const barrelGeo = new THREE.CylinderGeometry(0.35, 0.35, 1.0, 12);
  for (const [c, r] of [[16.15, 38.2], [31.85, 46.8], [2.2, 2.2], [45.8, 13.8], [6.2, 16.2], [27.2, 2.2], [44.8, 31.8]]) {
    const bm = new THREE.Mesh(barrelGeo, barrelMat);
    bm.position.set(cx(c), 0.5, rz(r)); bm.castShadow = true;
    bm.updateMatrix(); bm.matrixAutoUpdate = false;
    scene.add(bm);
  }

  // Portas azuis decorativas (portas do long e do meio)
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x2f6fa8, roughness: 0.7 });
  const door = (x, z, w, d, ry) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 3.2, d), doorMat);
    m.position.set(x, 1.6, z); m.rotation.y = ry; m.castShadow = true; scene.add(m);
  };
  door(cx(41) - 0.06, rz(32) + 1.0, 0.1, 1.8, 0);
  door(cx(43) + 0.06, rz(32) + 1.0, 0.1, 1.8, 0);
  door(cx(23) - 0.06, rz(14) + 1.0, 0.1, 1.8, 0);
  door(cx(25) + 0.06, rz(14) + 1.0, 0.1, 1.8, 0);

  // Marcações
  scene.add(siteDecal(SITES.A, '#ff4655'));
  scene.add(siteDecal(SITES.B, '#ffb13b'));
  const label = (txt, c, r, y = 0.025, w = 8) => {
    const p = textPlane(txt, w, 1.6, 'rgba(255,255,255,0.75)', null, 0.7);
    p.rotation.x = -Math.PI / 2;
    p.position.set(cx(c), y, rz(r));
    scene.add(p);
  };
  label('MEIO', 23.5, 27);
  label('LONG A', 41.5, 22);
  label('CATWALK', 31.5, 18.5, 1.63, 5);
  label('TÚNEIS', 7.5, 28, 0.025, 6);
  label('PORTAS DO LONG', 42, 35.5, 0.025, 7);
  label('PORTAS B', 16.5, 8, 0.025, 6);
  label('CT MEIO', 23.5, 10);
  label('A CURTO', 33, 10.5, 0.025, 6);
  const spawnLabel = (zone, color, txt, flip) => {
    const w = zone.x1 - zone.x0, d = zone.z1 - zone.z0;
    const m = textPlane(txt, w, d, color, color + '18', 0.25);
    m.rotation.x = -Math.PI / 2;
    if (flip) m.rotation.z = Math.PI;
    m.position.set((zone.x0 + zone.x1) / 2, 0.02, (zone.z0 + zone.z1) / 2);
    scene.add(m);
  };
  spawnLabel(SPAWN_ZONES.ATK, '#ff6b4a', 'BASE ATACANTE', false);
  spawnLabel(SPAWN_ZONES.DEF, '#35d0c4', 'BASE DEFENSORA', true);

  return { meshes, sun };
}
