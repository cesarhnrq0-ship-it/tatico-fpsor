// =====================================================================
// weapons.js — Arsenal, loja, cálculo de dano e modelos 3D procedurais
// =====================================================================
import * as THREE from 'three';
import { getSkinMaterial } from './skins.js';

// Multiplicadores por região do corpo
export const ZONE_MULT = { head: 4, body: 1, legs: 0.75 };

// Spread em radianos. recoil = chute vertical por tiro (radianos).
export const WEAPONS = {
  knife: {
    id: 'knife', name: 'Faca', slot: 'melee', price: 0, damage: 50, rate: 0.45, range: 2.7,
    auto: true, speed: 1.3, desc: 'Corpo a corpo · você corre 30% mais rápido',
  },
  classic: {
    id: 'classic', name: 'Pistola Inicial', slot: 'secondary', price: 0, damage: 26, rate: 0.16, auto: false,
    mag: 12, reserve: 36, reload: 1.75, spread: 0.006, moveSpread: 0.035, airSpread: 0.12,
    recoil: 0.018, sprayGrow: 0.003, maxSpray: 0.03, falloff: [30, 0.85], speed: 1.0, sound: 'pistol',
    desc: 'Grátis · semi-automática',
  },
  sheriff: {
    id: 'sheriff', name: 'Pistola Pesada', slot: 'secondary', price: 800, damage: 55, rate: 0.42, auto: false,
    mag: 6, reserve: 24, reload: 2.25, spread: 0.003, moveSpread: 0.07, airSpread: 0.15,
    recoil: 0.06, sprayGrow: 0.01, maxSpray: 0.04, falloff: [30, 0.9], speed: 1.0, sound: 'heavy',
    desc: 'Dano alto na cabeça (220)',
  },
  spectre: {
    id: 'spectre', name: 'Submetralhadora', slot: 'primary', price: 1600, damage: 22, rate: 0.075, auto: true,
    mag: 30, reserve: 90, reload: 2.25, spread: 0.01, moveSpread: 0.022, airSpread: 0.1,
    recoil: 0.007, sprayGrow: 0.0015, maxSpray: 0.04, falloff: [20, 0.8], speed: 1.0, sound: 'smg',
    desc: 'Alta cadência · boa em movimento',
  },
  vandal: {
    id: 'vandal', name: 'Rifle Tático', slot: 'primary', price: 2900, damage: 40, rate: 0.1, auto: true,
    mag: 25, reserve: 50, reload: 2.5, spread: 0.0025, moveSpread: 0.07, airSpread: 0.2,
    recoil: 0.017, sprayGrow: 0.0025, maxSpray: 0.05, falloff: null, speed: 0.93, sound: 'rifle',
    desc: '1 tiro na cabeça mata · recuo forte',
  },
  phantom: {
    id: 'phantom', name: 'Rifle Preciso', slot: 'primary', price: 2900, damage: 39, rate: 0.09, auto: true,
    mag: 30, reserve: 60, reload: 2.5, spread: 0.0025, moveSpread: 0.06, airSpread: 0.2,
    recoil: 0.011, sprayGrow: 0.0018, maxSpray: 0.035, falloff: [30, 0.8], speed: 0.93, sound: 'rifle2',
    desc: 'Mais rápido e controlado',
  },
  operator: {
    id: 'operator', name: 'Sniper', slot: 'primary', price: 4700, damage: 150, rate: 1.5, auto: false,
    mag: 5, reserve: 10, reload: 3.7, spread: 0.09, scopedSpread: 0.0004, moveSpread: 0.12, airSpread: 0.25,
    recoil: 0.09, sprayGrow: 0, maxSpray: 0, falloff: null, speed: 0.78, scope: true, zoomFov: 22, sound: 'sniper',
    desc: 'Zoom no botão direito · mata com 1 tiro no corpo',
  },
  smoke: { id: 'smoke', name: 'Fumaça', slot: 'util', price: 200, max: 2, desc: 'Bloqueia visão por 15s' },
  flash: { id: 'flash', name: 'Flashbang', slot: 'util', price: 250, max: 2, desc: 'Cega quem olhar' },
};

export const ARMOR = {
  armor_light: { id: 'armor_light', name: 'Colete Leve', price: 400, value: 25, desc: '+25 de colete' },
  armor_heavy: { id: 'armor_heavy', name: 'Colete Pesado', price: 1000, value: 50, desc: '+50 de colete' },
};

export const SHOP = [
  { title: 'Pistolas', items: ['sheriff'] },
  { title: 'Submetralhadora', items: ['spectre'] },
  { title: 'Rifles', items: ['vandal', 'phantom'] },
  { title: 'Sniper', items: ['operator'] },
  { title: 'Equipamento', items: ['armor_light', 'armor_heavy', 'smoke', 'flash'] },
];

export function itemInfo(id) {
  return WEAPONS[id] || ARMOR[id] || null;
}

export function computeDamage(weaponId, zone, dist) {
  const w = WEAPONS[weaponId];
  if (!w || !w.damage) return 0;
  let d = w.damage * (ZONE_MULT[zone] || 1);
  if (w.falloff && dist > w.falloff[0]) d *= w.falloff[1];
  return Math.round(d);
}

// Aplica dano considerando colete (colete absorve 66% até acabar)
export function applyArmor(hp, armor, dmg) {
  let absorbed = 0;
  if (armor > 0) {
    absorbed = Math.min(armor, Math.floor(dmg * 0.66));
    armor -= absorbed;
  }
  hp -= (dmg - absorbed);
  return { hp, armor };
}

// ---------------------------------------------------------------------
// Modelos 3D procedurais das armas (usados na mão do jogador e nos outros)
// ---------------------------------------------------------------------
const matCache = {};
function mat(color, metal = 0.5, rough = 0.5) {
  const k = color + '_' + metal + '_' + rough;
  if (!matCache[k]) matCache[k] = new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough });
  return matCache[k];
}
function part(g, w, h, d, x, y, z, color, metal, rough) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, metal, rough));
  m.position.set(x, y, z);
  // partes claras/coloridas recebem a skin; cabos e canos escuros ficam iguais
  const lum = (((color >> 16) & 255) * 0.3 + ((color >> 8) & 255) * 0.59 + (color & 255) * 0.11) / 255;
  m.userData.skin = lum > 0.16;
  g.add(m);
  return m;
}

// Retorna um Group apontando para -Z. userData.muzzle = posição da boca do cano.
export function buildWeaponModel(id, skinId = null) {
  const g = new THREE.Group();
  let muzzle = new THREE.Vector3(0, 0, -0.4);
  switch (id) {
    case 'knife': {
      part(g, 0.035, 0.05, 0.14, 0, 0, 0.02, 0x222222, 0.2, 0.8);           // cabo
      part(g, 0.06, 0.07, 0.02, 0, 0, -0.06, 0x444444, 0.8, 0.3);           // guarda
      const blade = part(g, 0.012, 0.05, 0.24, 0, 0.005, -0.19, 0xd8dde3, 0.95, 0.15);
      blade.rotation.x = -0.05;
      muzzle.set(0, 0, -0.3);
      break;
    }
    case 'classic': {
      part(g, 0.045, 0.06, 0.2, 0, 0.02, -0.06, 0x3a3f47, 0.6, 0.4);
      part(g, 0.04, 0.11, 0.05, 0, -0.05, 0.01, 0x22252a, 0.2, 0.8);
      part(g, 0.02, 0.02, 0.03, 0, 0.0, -0.17, 0x111111, 0.8, 0.3);
      muzzle.set(0, 0.02, -0.18);
      break;
    }
    case 'sheriff': {
      part(g, 0.05, 0.07, 0.26, 0, 0.025, -0.09, 0x8a8f96, 0.9, 0.25);
      part(g, 0.06, 0.06, 0.07, 0, 0.01, 0.0, 0x5a5e64, 0.8, 0.3);       // tambor
      part(g, 0.045, 0.12, 0.05, 0, -0.06, 0.04, 0x5b3a22, 0.1, 0.8);     // cabo madeira
      muzzle.set(0, 0.025, -0.23);
      break;
    }
    case 'spectre': {
      part(g, 0.06, 0.08, 0.36, 0, 0.02, -0.1, 0x2d3238, 0.6, 0.45);
      part(g, 0.025, 0.025, 0.14, 0, 0.03, -0.34, 0x15171a, 0.8, 0.3);
      part(g, 0.04, 0.16, 0.05, 0, -0.09, -0.12, 0x1b1d20, 0.3, 0.7);     // pente
      part(g, 0.04, 0.1, 0.05, 0, -0.06, 0.04, 0x1b1d20, 0.3, 0.7);       // empunhadura
      part(g, 0.03, 0.04, 0.14, 0, 0.01, 0.14, 0x2d3238, 0.5, 0.5);       // coronha
      muzzle.set(0, 0.03, -0.42);
      break;
    }
    case 'vandal': {
      part(g, 0.06, 0.09, 0.46, 0, 0.02, -0.12, 0x6b4b2a, 0.1, 0.75);     // corpo madeira/escuro
      part(g, 0.065, 0.06, 0.3, 0, 0.065, -0.08, 0x2a2c30, 0.7, 0.35);    // tampa
      part(g, 0.025, 0.025, 0.22, 0, 0.04, -0.46, 0x111214, 0.8, 0.3);    // cano
      const mag = part(g, 0.045, 0.2, 0.07, 0, -0.11, -0.14, 0x2a2c30, 0.6, 0.4);
      mag.rotation.x = 0.35;
      part(g, 0.04, 0.11, 0.05, 0, -0.07, 0.04, 0x1d1e21, 0.3, 0.7);
      part(g, 0.05, 0.09, 0.2, 0, 0.0, 0.2, 0x6b4b2a, 0.1, 0.75);         // coronha
      muzzle.set(0, 0.04, -0.57);
      break;
    }
    case 'phantom': {
      part(g, 0.06, 0.085, 0.44, 0, 0.02, -0.1, 0x30363d, 0.7, 0.35);
      part(g, 0.04, 0.04, 0.24, 0, 0.035, -0.42, 0x1a1c1f, 0.6, 0.4);     // supressor
      part(g, 0.045, 0.17, 0.06, 0, -0.1, -0.12, 0x1a1c1f, 0.5, 0.5);
      part(g, 0.04, 0.11, 0.05, 0, -0.07, 0.04, 0x1a1c1f, 0.3, 0.7);
      part(g, 0.05, 0.08, 0.2, 0, 0.0, 0.2, 0x30363d, 0.6, 0.4);
      part(g, 0.03, 0.03, 0.08, 0, 0.09, -0.05, 0x55c2ff, 0.3, 0.3);      // mira holográfica
      muzzle.set(0, 0.035, -0.55);
      break;
    }
    case 'operator': {
      part(g, 0.065, 0.09, 0.6, 0, 0.02, -0.15, 0x3c4a3a, 0.4, 0.6);
      part(g, 0.028, 0.028, 0.35, 0, 0.04, -0.6, 0x15171a, 0.8, 0.3);
      const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.28, 12), mat(0x111214, 0.8, 0.3));
      scope.rotation.x = Math.PI / 2; scope.position.set(0, 0.11, -0.1); g.add(scope);
      part(g, 0.045, 0.12, 0.08, 0, -0.08, -0.1, 0x1d1e21, 0.4, 0.6);
      part(g, 0.06, 0.11, 0.24, 0, -0.01, 0.25, 0x3c4a3a, 0.4, 0.6);
      muzzle.set(0, 0.04, -0.78);
      break;
    }
    case 'smoke':
    case 'flash': {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 12),
        mat(id === 'smoke' ? 0x7a8a6a : 0xd9d9d9, 0.4, 0.5));
      g.add(body);
      part(g, 0.03, 0.03, 0.03, 0, 0.075, 0, 0x333333, 0.8, 0.3);
      muzzle.set(0, 0, -0.1);
      break;
    }
    default:
      part(g, 0.05, 0.05, 0.3, 0, 0, -0.1, 0x777777, 0.5, 0.5);
  }
  const skinMat = skinId ? getSkinMaterial(skinId) : null;
  g.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    if (skinMat && o.userData.skin) o.material = skinMat;
  });
  g.userData.muzzle = muzzle;
  return g;
}
