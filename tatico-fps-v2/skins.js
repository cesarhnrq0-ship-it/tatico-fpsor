// =====================================================================
// skins.js — Caixas de skin, catálogo de skins e materiais procedurais
// (cosmético: fica salvo no navegador de cada jogador)
// =====================================================================
import * as THREE from 'three';

export const RARITIES = {
  comum:    { name: 'Comum',    color: '#4b69ff', weight: 62 },
  rara:     { name: 'Rara',     color: '#8847ff', weight: 24 },
  epica:    { name: 'Épica',    color: '#d32ce6', weight: 10 },
  lendaria: { name: 'Lendária', color: '#eb4b4b', weight: 3.5 },
  ouro:     { name: 'Ouro',     color: '#e4ae39', weight: 0.5 },
};

// pat: solid | camo | stripes | gradient | neon | carbon | galaxy | gold
export const SKINS = [
  { id: 'classic_areia',     w: 'classic',  name: 'Areia',          rarity: 'comum',    pat: 'camo',     c1: '#c9a66b', c2: '#8a6a3a' },
  { id: 'classic_oceano',    w: 'classic',  name: 'Oceano',         rarity: 'rara',     pat: 'gradient', c1: '#0aa1dd', c2: '#003b73' },
  { id: 'sheriff_cobre',     w: 'sheriff',  name: 'Cobre',          rarity: 'comum',    pat: 'solid',    c1: '#b5651d', c2: '#6e3b10' },
  { id: 'sheriff_dragao',    w: 'sheriff',  name: 'Dragão',         rarity: 'epica',    pat: 'gradient', c1: '#ff2a2a', c2: '#ffb000', glow: true },
  { id: 'spectre_urbano',    w: 'spectre',  name: 'Urbano',         rarity: 'comum',    pat: 'camo',     c1: '#6b7280', c2: '#2f343b' },
  { id: 'spectre_toxico',    w: 'spectre',  name: 'Tóxico',         rarity: 'rara',     pat: 'neon',     c1: '#39ff14', c2: '#0b1a0b', glow: true },
  { id: 'vandal_selva',      w: 'vandal',   name: 'Selva',          rarity: 'comum',    pat: 'camo',     c1: '#4d6b3c', c2: '#2b3b22' },
  { id: 'vandal_carbono',    w: 'vandal',   name: 'Carbono',        rarity: 'rara',     pat: 'carbon',   c1: '#2a2a2a', c2: '#444444' },
  { id: 'vandal_neon',       w: 'vandal',   name: 'Neon Noturno',   rarity: 'epica',    pat: 'neon',     c1: '#ff00d4', c2: '#120018', glow: true },
  { id: 'vandal_brasa',      w: 'vandal',   name: 'Brasa',          rarity: 'lendaria', pat: 'gradient', c1: '#ff3d00', c2: '#ffd000', glow: true },
  { id: 'phantom_artico',    w: 'phantom',  name: 'Ártico',         rarity: 'comum',    pat: 'camo',     c1: '#e6edf2', c2: '#9fb2c2' },
  { id: 'phantom_tigre',     w: 'phantom',  name: 'Tigre',          rarity: 'rara',     pat: 'stripes',  c1: '#ff8c00', c2: '#111111' },
  { id: 'phantom_galaxia',   w: 'phantom',  name: 'Galáxia',        rarity: 'lendaria', pat: 'galaxy',   c1: '#2a0a5e', c2: '#00e5ff', glow: true },
  { id: 'operator_deserto',  w: 'operator', name: 'Deserto',        rarity: 'comum',    pat: 'camo',     c1: '#d2b48c', c2: '#8b6b45' },
  { id: 'operator_relampago',w: 'operator', name: 'Relâmpago',      rarity: 'epica',    pat: 'stripes',  c1: '#ffe600', c2: '#1a1a1a', glow: true },
  { id: 'knife_carbono',     w: 'knife',    name: 'Carbono',        rarity: 'rara',     pat: 'carbon',   c1: '#1d1d1d', c2: '#3c3c3c' },
  { id: 'knife_rubi',        w: 'knife',    name: 'Rubi',           rarity: 'lendaria', pat: 'gradient', c1: '#b0001e', c2: '#ff4d6d', glow: true },
  { id: 'knife_ouro',        w: 'knife',    name: 'Dourada',        rarity: 'ouro',     pat: 'gold',     c1: '#ffd700', c2: '#b8860b', glow: true },
];

export const SKIN_BY_ID = Object.fromEntries(SKINS.map(s => [s.id, s]));
export const WEAPON_NAMES_SHORT = { classic: 'Pistola', sheriff: 'Pistola Pesada', spectre: 'SMG', vandal: 'Rifle Tático', phantom: 'Rifle Preciso', operator: 'Sniper', knife: 'Faca' };

export function skinLabel(id) {
  const s = SKIN_BY_ID[id];
  return s ? `${WEAPON_NAMES_SHORT[s.w] || s.w} | ${s.name}` : '';
}

// ---------- sorteio ----------
export function rollSkin() {
  const entries = Object.entries(RARITIES);
  const total = entries.reduce((a, [, r]) => a + r.weight, 0);
  let x = Math.random() * total;
  let rarity = 'comum';
  for (const [k, r] of entries) { if ((x -= r.weight) <= 0) { rarity = k; break; } }
  const pool = SKINS.filter(s => s.rarity === rarity);
  return pool[Math.floor(Math.random() * pool.length)];
}
export function randomSkinForReel() {
  return rollSkin();
}

// ---------- inventário salvo no navegador ----------
const IKEY = 'taticofps_inventory';
export function loadInventory() {
  let inv = null;
  try { inv = JSON.parse(localStorage.getItem(IKEY) || 'null'); } catch (_) { /* ignore */ }
  if (!inv || typeof inv !== 'object') inv = { cases: 3, owned: [], equipped: {}, kills: 0 };
  inv.cases = Math.max(0, inv.cases | 0);
  inv.owned = Array.isArray(inv.owned) ? inv.owned.filter(id => SKIN_BY_ID[id]) : [];
  inv.equipped = inv.equipped && typeof inv.equipped === 'object' ? inv.equipped : {};
  inv.kills = inv.kills | 0;
  return inv;
}
export function saveInventory(inv) {
  try { localStorage.setItem(IKEY, JSON.stringify(inv)); } catch (_) { /* ignore */ }
}

// ---------- materiais ----------
const matCache = {};
function drawPattern(ctx, s, sk) {
  const { pat, c1, c2 } = sk;
  if (pat === 'solid') { ctx.fillStyle = c1; ctx.fillRect(0, 0, s, s); }
  else if (pat === 'camo') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = c2;
    for (let i = 0; i < 26; i++) { ctx.beginPath(); ctx.ellipse(Math.random() * s, Math.random() * s, 6 + Math.random() * 16, 4 + Math.random() * 10, Math.random() * 3, 0, Math.PI * 2); ctx.fill(); }
  } else if (pat === 'stripes') {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = c2;
    for (let i = -s; i < s * 2; i += 22) { ctx.save(); ctx.translate(i, 0); ctx.rotate(0.5); ctx.fillRect(0, -s, 9, s * 3); ctx.restore(); }
  } else if (pat === 'gradient' || pat === 'gold') {
    const g = ctx.createLinearGradient(0, 0, s, s);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    if (pat === 'gold') { ctx.fillStyle = 'rgba(255,255,255,0.35)'; for (let i = 0; i < 6; i++) ctx.fillRect(0, i * 22, s, 3); }
  } else if (pat === 'neon') {
    ctx.fillStyle = c2; ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = c1; ctx.lineWidth = 3;
    for (let i = 0; i < s; i += 16) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(s, i + 8); ctx.stroke(); }
  } else if (pat === 'carbon') {
    for (let y = 0; y < s; y += 8) for (let x = 0; x < s; x += 8) {
      ctx.fillStyle = ((x + y) / 8) % 2 ? c1 : c2; ctx.fillRect(x, y, 8, 8);
    }
  } else if (pat === 'galaxy') {
    const g = ctx.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s * 0.8);
    g.addColorStop(0, c2); g.addColorStop(1, c1);
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 60; i++) ctx.fillRect(Math.random() * s, Math.random() * s, 1.5, 1.5);
  }
}

export function getSkinMaterial(skinId) {
  const sk = SKIN_BY_ID[skinId];
  if (!sk) return null;
  if (matCache[skinId]) return matCache[skinId];
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  drawPattern(c.getContext('2d'), 128, sk);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const metal = sk.pat === 'gold' ? 1 : sk.pat === 'carbon' ? 0.3 : 0.45;
  const m = new THREE.MeshStandardMaterial({
    map: t, metalness: metal, roughness: sk.pat === 'gold' ? 0.2 : 0.45,
    emissive: sk.glow ? new THREE.Color(sk.c1) : new THREE.Color(0x000000),
    emissiveIntensity: sk.glow ? 0.35 : 0,
  });
  matCache[skinId] = m;
  return m;
}

// CSS de prévia para os cards
export function skinCss(id) {
  const s = SKIN_BY_ID[id];
  if (!s) return '#333';
  if (s.pat === 'stripes') return `repeating-linear-gradient(60deg, ${s.c1} 0 10px, ${s.c2} 10px 16px)`;
  if (s.pat === 'carbon') return `repeating-conic-gradient(${s.c1} 0 25%, ${s.c2} 0 50%) 0 0/10px 10px`;
  if (s.pat === 'camo') return `radial-gradient(circle at 30% 40%, ${s.c2} 0 18%, transparent 19%), radial-gradient(circle at 70% 70%, ${s.c2} 0 15%, transparent 16%), ${s.c1}`;
  if (s.pat === 'galaxy') return `radial-gradient(circle, ${s.c2}, ${s.c1})`;
  return `linear-gradient(135deg, ${s.c1}, ${s.c2})`;
}
