// =====================================================================
// network.js — Rede P2P (PeerJS/WebRTC) + lógica autoritativa do HOST
//
// Arquitetura: topologia em estrela. Quem cria a sala é o HOST: ele roda
// as regras (rounds, economia, dano, spike) e retransmite tudo. Os outros
// jogadores (clientes) conectam direto no host via WebRTC. O servidor
// público gratuito do PeerJS só é usado para "apresentar" os navegadores
// (sinalização); depois disso o tráfego vai direto de PC para PC.
// =====================================================================
import { WEAPONS, ARMOR, computeDamage, applyArmor } from './weapons.js';
import { SITES, SPAWN_ZONES, inRect } from './map.js';

const PREFIX = 'taticofps-br-v1-';
const getPeer = () => window.Peer || (window.peerjs && window.peerjs.Peer);

// Servidores STUN (gratuitos). Se algum amigo não conseguir conectar
// (rede muito restrita / NAT simétrico), adicione um servidor TURN aqui.
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

export const RULES = {
  buyTime: 15, roundTime: 105, bombTime: 40, plantTime: 4, defuseTime: 7, endTime: 6,
  winRounds: 7, halfAfter: 6,
  startMoney: 800, maxMoney: 9000, killReward: 200, winReward: 3000,
  lossBase: 1900, lossStep: 500, lossMax: 2900, plantReward: 300, defuseReward: 300,
  explosionRadius: 15,
};

// ---------------------------------------------------------------------
// Transporte
// ---------------------------------------------------------------------
export class Network {
  constructor(handlers) {
    this.h = handlers;          // { onHostMessage(from,msg), onClientMessage(msg), onPeerLeave(id), onHostLost() }
    this.peer = null;
    this.isHost = false;
    this.conns = new Map();     // (host) id -> DataConnection
    this.hostConn = null;       // (cliente) conexão com o host
    this.myId = null;
    this.code = null;
  }

  static genCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  _peerOpts() { return { debug: 1, config: { iceServers: ICE_SERVERS } }; }

  host(onReady, onError, attempt = 0) {
    const Peer = getPeer();
    if (!Peer) { onError(new Error('PeerJS não carregou (verifique a internet).')); return; }
    const code = Network.genCode();
    const peer = new Peer(PREFIX + code, this._peerOpts());
    this.peer = peer;
    peer.on('open', id => {
      this.isHost = true;
      this.myId = id;
      this.code = code;
      onReady(code);
    });
    peer.on('connection', conn => {
      conn.on('open', () => { this.conns.set(conn.peer, conn); });
      conn.on('data', d => this.h.onHostMessage(conn.peer, d));
      const drop = () => {
        if (this.conns.has(conn.peer)) { this.conns.delete(conn.peer); this.h.onPeerLeave(conn.peer); }
      };
      conn.on('close', drop);
      conn.on('error', drop);
    });
    peer.on('error', e => {
      if (e.type === 'unavailable-id' && attempt < 5) { peer.destroy(); this.host(onReady, onError, attempt + 1); return; }
      if (!this.isHost) onError(e);
      else console.warn('[peer host]', e);
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (_) { /* ignore */ } });
  }

  join(code, onReady, onError) {
    const Peer = getPeer();
    if (!Peer) { onError(new Error('PeerJS não carregou (verifique a internet).')); return; }
    code = code.trim().toUpperCase();
    this.code = code;
    const peer = new Peer(this._peerOpts());
    this.peer = peer;
    let done = false;
    const timer = setTimeout(() => {
      if (!done) { done = true; onError(new Error('Tempo esgotado. Confira o código e se o host está online.')); }
    }, 15000);
    peer.on('open', id => {
      this.myId = id;
      const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => {
        if (done) return;
        done = true; clearTimeout(timer);
        this.hostConn = conn;
        onReady();
      });
      conn.on('data', d => this.h.onClientMessage(d));
      conn.on('close', () => this.h.onHostLost());
      conn.on('error', () => this.h.onHostLost());
    });
    peer.on('error', e => {
      if (done && e.type !== 'peer-unavailable') { console.warn('[peer]', e); return; }
      if (!done) {
        done = true; clearTimeout(timer);
        onError(e.type === 'peer-unavailable' ? new Error('Sala não encontrada. Confira o código.') : e);
      }
    });
  }

  // Cliente → Host (o próprio host também usa isso, com entrega local)
  sendToHost(msg) {
    if (this.isHost) { const me = this.myId; queueMicrotask(() => this.h.onHostMessage(me, msg)); }
    else if (this.hostConn && this.hostConn.open) this.hostConn.send(msg);
  }

  // Host → um jogador
  sendTo(id, msg) {
    if (id === this.myId) { queueMicrotask(() => this.h.onClientMessage(msg)); return; }
    const c = this.conns.get(id);
    if (c && c.open) c.send(msg);
  }

  // Host → todos
  broadcast(msg, exceptId = null) {
    for (const [id, c] of this.conns) if (id !== exceptId && c.open) c.send(msg);
    if (this.myId !== exceptId) queueMicrotask(() => this.h.onClientMessage(msg));
  }

  close() {
    try { this.peer && this.peer.destroy(); } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------
// Lógica do jogo (roda SOMENTE no host)
// ---------------------------------------------------------------------
export class HostGame {
  constructor(net) {
    this.net = net;
    this.hostId = net.myId;
    this.players = {};
    this.phase = 'lobby';
    this.round = 0;
    this.timer = 0;
    this.score = { T1: 0, T2: 0 };
    this.sideOf = { T1: 'ATK', T2: 'DEF' };
    this.lossStreak = { T1: 0, T2: 0 };
    this.spike = { state: 'none', pos: null, carrier: null, site: null };
    this.planting = null;
    this.defusing = null;
    this.lastHit = {};
    this.stateT = 0;
    this.snapT = 0;
    this.matchWinner = null;
    this.lastTick = performance.now();
    this.interval = setInterval(() => this.tick(), 50);
  }

  // ---------- utilidades ----------
  teamOfSide(side) { return this.sideOf.T1 === side ? 'T1' : 'T2'; }
  sideOfPlayer(p) { return this.sideOf[p.team]; }
  list() { return Object.values(this.players); }
  smallerTeam() {
    const c = { T1: 0, T2: 0 };
    this.list().forEach(p => c[p.team]++);
    return c.T1 <= c.T2 ? 'T1' : 'T2';
  }
  dist(a, b) { const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2]; return Math.sqrt(dx * dx + dy * dy + dz * dz); }

  freshInv() { return { primary: null, secondary: 'classic', smoke: 0, flash: 0, spike: false }; }

  addPlayer(id, name) {
    if (this.players[id]) return;
    this.players[id] = {
      id, name: (name || 'Jogador').slice(0, 16), team: this.smallerTeam(),
      hp: 100, armor: 0, money: RULES.startMoney, alive: false, inv: this.freshInv(),
      k: 0, d: 0, pos: [0, 0, 0], yaw: 0, pitch: 0, crouch: 0, weapon: 'classic', mv: 0,
    };
  }

  removePlayer(id) {
    const p = this.players[id];
    if (!p) return;
    if (p.inv.spike && p.alive) this.dropSpike(p);
    if (this.planting && this.planting.id === id) this.planting = null;
    if (this.defusing && this.defusing.id === id) this.defusing = null;
    delete this.players[id];
    this.net.broadcast({ t: 'left', id, name: p.name });
    if (this.phase === 'lobby') this.broadcastLobby();
    else { this.pushState(); this.checkElimination(); }
  }

  // ---------- mensagens ----------
  handle(id, m) {
    if (!m || typeof m !== 'object') return;
    const p = this.players[id];
    switch (m.t) {
      case 'hello': {
        this.addPlayer(id, m.name);
        this.net.sendTo(id, { t: 'welcome', id, hostId: this.hostId, phase: this.phase });
        if (this.phase === 'lobby') this.broadcastLobby();
        else { this.net.sendTo(id, { t: 'matchStart' }); this.pushState(); }
        break;
      }
      case 'team': {
        if (!p || this.phase !== 'lobby') return;
        p.team = this.teamOfSide(m.side === 'DEF' ? 'DEF' : 'ATK');
        this.broadcastLobby();
        break;
      }
      case 'start': {
        if (id !== this.hostId || this.phase !== 'lobby') return;
        this.startMatch();
        break;
      }
      case 'toLobby': {
        if (id !== this.hostId) return;
        this.backToLobby();
        break;
      }
      case 'pos': {
        if (!p || !p.alive || !Array.isArray(m.p)) return;
        p.pos = m.p; p.yaw = m.y; p.pitch = m.pi; p.crouch = m.c; p.weapon = m.w; p.mv = m.mv;
        break;
      }
      case 'shot': {
        if (!p || !p.alive) return;
        this.net.broadcast({ t: 'shot', id, o: m.o, d: m.d, w: m.w }, id);
        break;
      }
      case 'hit': this.applyHit(id, m); break;
      case 'buy': this.buy(id, m.item); break;
      case 'plant': this.plantReq(id, m.on); break;
      case 'defuse': this.defuseReq(id, m.on); break;
      case 'nade': {
        if (!p || !p.alive) return;
        const k = m.k === 'flash' ? 'flash' : 'smoke';
        if (p.inv[k] <= 0) return;
        p.inv[k]--;
        this.net.broadcast({ t: 'nade', id, k, o: m.o, v: m.v }, id);
        this.pushState();
        break;
      }
    }
  }

  broadcastLobby() {
    const players = this.list().map(p => ({ id: p.id, name: p.name, side: this.sideOf[p.team] }));
    this.net.broadcast({ t: 'lobby', players, hostId: this.hostId });
  }

  // ---------- partida ----------
  startMatch() {
    this.round = 0;
    this.score = { T1: 0, T2: 0 };
    this.sideOf = { T1: 'ATK', T2: 'DEF' };
    this.lossStreak = { T1: 0, T2: 0 };
    this.matchWinner = null;
    for (const p of this.list()) {
      p.money = RULES.startMoney; p.k = 0; p.d = 0; p.armor = 0; p.inv = this.freshInv(); p.alive = false;
    }
    this.net.broadcast({ t: 'matchStart' });
    this.startRound();
  }

  backToLobby() {
    this.phase = 'lobby';
    this.planting = this.defusing = null;
    this.spike = { state: 'none', pos: null, carrier: null, site: null };
    for (const p of this.list()) p.alive = false;
    this.net.broadcast({ t: 'toLobby' });
    this.broadcastLobby();
  }

  startRound() {
    this.round++;
    this.phase = 'buy';
    this.timer = RULES.buyTime;
    this.planting = this.defusing = null;
    this.spike = { state: 'none', pos: null, carrier: null, site: null };

    const spawns = {};
    for (const side of ['ATK', 'DEF']) {
      const team = this.teamOfSide(side);
      const zone = SPAWN_ZONES[side];
      const members = this.list().filter(p => p.team === team);
      members.forEach((p, i) => {
        const n = members.length;
        const x = zone.x0 + (zone.x1 - zone.x0) * ((i + 0.5) / n) + (Math.random() - 0.5) * 0.6;
        const z = zone.z0 + Math.random() * (zone.z1 - zone.z0);
        if (!p.alive) { p.armor = 0; }        // quem morreu perdeu o colete
        p.alive = true; p.hp = 100;
        p.inv.spike = false;
        if (!p.inv.secondary) p.inv.secondary = 'classic';
        p.pos = [x, 0, z]; p.yaw = zone.yaw;
        spawns[p.id] = [+x.toFixed(2), 0, +z.toFixed(2), zone.yaw];
      });
    }
    // Spike para um atacante aleatório
    const atk = this.list().filter(p => this.sideOfPlayer(p) === 'ATK');
    if (atk.length) {
      const c = atk[Math.floor(Math.random() * atk.length)];
      c.inv.spike = true;
      this.spike = { state: 'carried', pos: null, carrier: c.id, site: null };
    }
    this.pushState();
    this.net.broadcast({ t: 'roundStart', round: this.round, spawns });
  }

  endRound(winTeam, reason) {
    if (this.phase === 'end' || this.phase === 'over') return;
    this.phase = 'end';
    this.timer = RULES.endTime;
    this.planting = this.defusing = null;
    const loseTeam = winTeam === 'T1' ? 'T2' : 'T1';
    this.score[winTeam]++;
    const lossBonus = Math.min(RULES.lossMax, RULES.lossBase + RULES.lossStep * this.lossStreak[loseTeam]);
    this.lossStreak[loseTeam]++;
    this.lossStreak[winTeam] = 0;
    for (const p of this.list()) {
      p.money = Math.min(RULES.maxMoney, p.money + (p.team === winTeam ? RULES.winReward : lossBonus));
    }
    if (this.score[winTeam] >= RULES.winRounds) this.matchWinner = winTeam;
    this.net.broadcast({ t: 'roundEnd', winner: winTeam, winnerSide: this.sideOf[winTeam], reason, score: this.score });
    this.pushState();
  }

  halftime() {
    this.sideOf = { T1: this.sideOf.T2, T2: this.sideOf.T1 };
    this.lossStreak = { T1: 0, T2: 0 };
    for (const p of this.list()) {
      p.money = RULES.startMoney; p.armor = 0; p.inv = this.freshInv(); p.alive = false;
    }
    this.net.broadcast({ t: 'halftime' });
  }

  // ---------- combate ----------
  applyHit(id, m) {
    const a = this.players[id], v = this.players[m.target];
    if (!a || !v || !a.alive || !v.alive) return;
    if (!['live', 'planted', 'end'].includes(this.phase)) return;
    if (a.team === v.team) return; // sem fogo amigo
    const w = WEAPONS[m.w];
    if (!w || !w.damage) return;
    const owns = m.w === 'knife' || a.inv.primary === m.w || a.inv.secondary === m.w;
    if (!owns) return;
    const zone = ['head', 'body', 'legs'].includes(m.zone) ? m.zone : 'body';
    const dist = this.dist(a.pos, v.pos);
    if (w.slot === 'melee' && dist > w.range + 2.5) return;
    if (dist > 260) return;
    const now = performance.now();
    const key = id + ':' + m.w;
    if (this.lastHit[key] && now - this.lastHit[key] < w.rate * 1000 * 0.3) return;
    this.lastHit[key] = now;

    const dmg = computeDamage(m.w, zone, dist);
    const r = applyArmor(v.hp, v.armor, dmg);
    v.hp = Math.max(0, r.hp); v.armor = r.armor;
    this.net.broadcast({ t: 'dmg', a: id, v: v.id, amount: dmg, zone, hp: v.hp, armor: v.armor, from: a.pos });
    if (v.hp <= 0) this.kill(v, a, m.w, zone === 'head');
    else this.pushState();
  }

  kill(victim, killer, weapon, headshot, skipCheck = false) {
    if (!victim.alive) return;
    victim.alive = false;
    victim.hp = 0;
    victim.d++;
    if (victim.inv.spike) this.dropSpike(victim);
    victim.inv = this.freshInv();
    victim.armor = 0;
    if (this.planting && this.planting.id === victim.id) this.planting = null;
    if (this.defusing && this.defusing.id === victim.id) this.defusing = null;
    if (killer && killer !== victim) {
      killer.k++;
      killer.money = Math.min(RULES.maxMoney, killer.money + RULES.killReward);
    }
    this.net.broadcast({ t: 'kill', k: killer ? killer.id : null, v: victim.id, w: weapon, hs: !!headshot });
    this.pushState();
    if (!skipCheck) this.checkElimination();
  }

  dropSpike(p) {
    p.inv.spike = false;
    this.spike = { state: 'dropped', pos: [p.pos[0], Math.max(0, p.pos[1]), p.pos[2]], carrier: null, site: null };
  }

  checkElimination() {
    if (!['live', 'planted'].includes(this.phase)) return;
    const atkT = this.teamOfSide('ATK'), defT = this.teamOfSide('DEF');
    const all = this.list();
    const atkTotal = all.filter(p => p.team === atkT).length;
    const defTotal = all.filter(p => p.team === defT).length;
    const atkAlive = all.filter(p => p.team === atkT && p.alive).length;
    const defAlive = all.filter(p => p.team === defT && p.alive).length;
    if (defTotal > 0 && defAlive === 0) { this.endRound(atkT, 'Defensores eliminados'); return; }
    if (this.phase === 'live' && atkTotal > 0 && atkAlive === 0) { this.endRound(defT, 'Atacantes eliminados'); }
  }

  // ---------- economia ----------
  buy(id, item) {
    const p = this.players[id];
    const fail = reason => this.net.sendTo(id, { t: 'buyFail', reason });
    if (!p) return;
    if (this.phase !== 'buy') return fail('Só dá pra comprar na fase de compra.');
    if (!p.alive) return fail('Você está morto.');
    const w = WEAPONS[item], ar = ARMOR[item];
    if (ar) {
      if (p.armor >= ar.value) return fail('Você já tem esse colete.');
      if (p.money < ar.price) return fail('Dinheiro insuficiente.');
      p.money -= ar.price; p.armor = ar.value;
    } else if (w && w.slot === 'util') {
      if (p.inv[item] >= w.max) return fail('Limite atingido.');
      if (p.money < w.price) return fail('Dinheiro insuficiente.');
      p.money -= w.price; p.inv[item]++;
    } else if (w && (w.slot === 'primary' || w.slot === 'secondary')) {
      if (p.inv[w.slot] === item) return fail('Você já tem essa arma.');
      if (p.money < w.price) return fail('Dinheiro insuficiente.');
      p.money -= w.price; p.inv[w.slot] = item;
    } else return fail('Item inválido.');
    this.net.sendTo(id, { t: 'buyOk', item });
    this.pushState();
  }

  // ---------- spike ----------
  plantReq(id, on) {
    const p = this.players[id];
    if (!p) return;
    if (!on) { if (this.planting && this.planting.id === id) { this.planting = null; this.net.broadcast({ t: 'act', id, kind: 'plant', on: false }); } return; }
    if (this.phase !== 'live' || !p.alive || !p.inv.spike || this.sideOfPlayer(p) !== 'ATK') return;
    const site = inRect(SITES.A, p.pos[0], p.pos[2]) ? 'A' : inRect(SITES.B, p.pos[0], p.pos[2]) ? 'B' : null;
    if (!site) return;
    this.planting = { id, t: 0, pos: p.pos.slice(), site };
    this.net.broadcast({ t: 'act', id, kind: 'plant', on: true });
  }

  defuseReq(id, on) {
    const p = this.players[id];
    if (!p) return;
    if (!on) { if (this.defusing && this.defusing.id === id) { this.defusing = null; this.net.broadcast({ t: 'act', id, kind: 'defuse', on: false }); } return; }
    if (this.phase !== 'planted' || !p.alive || this.sideOfPlayer(p) !== 'DEF' || this.defusing) return;
    if (this.dist(p.pos, this.spike.pos) > 2.2) return;
    this.defusing = { id, t: 0, pos: p.pos.slice() };
    this.net.broadcast({ t: 'act', id, kind: 'defuse', on: true });
  }

  // ---------- loop ----------
  tick() {
    const now = performance.now();
    const dt = Math.min(0.25, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (this.phase === 'lobby') return;

    if (this.phase !== 'over') this.timer -= dt;

    if (this.phase === 'buy' && this.timer <= 0) {
      this.phase = 'live';
      this.timer = RULES.roundTime;
      this.net.broadcast({ t: 'phase', phase: 'live' });
      this.pushState();
    } else if (this.phase === 'live' && this.timer <= 0) {
      this.endRound(this.teamOfSide('DEF'), 'Tempo esgotado');
    } else if (this.phase === 'planted' && this.timer <= 0) {
      this.explode();
    } else if (this.phase === 'end' && this.timer <= 0) {
      if (this.matchWinner) {
        this.phase = 'over';
        this.net.broadcast({ t: 'matchEnd', winner: this.matchWinner, score: this.score });
        this.pushState();
      } else {
        if (this.round === RULES.halfAfter) this.halftime();
        this.startRound();
      }
    }

    // Progresso de plantar
    if (this.planting) {
      const p = this.players[this.planting.id];
      if (!p || !p.alive || this.phase !== 'live' || this.dist2d(p.pos, this.planting.pos) > 0.8) {
        this.planting = null;
        if (p) this.net.broadcast({ t: 'act', id: p.id, kind: 'plant', on: false });
      } else {
        this.planting.t += dt;
        if (this.planting.t >= RULES.plantTime) this.completePlant(p);
      }
    }
    // Progresso de desarmar
    if (this.defusing) {
      const p = this.players[this.defusing.id];
      if (!p || !p.alive || this.phase !== 'planted' || this.dist2d(p.pos, this.defusing.pos) > 0.8) {
        this.defusing = null;
        if (p) this.net.broadcast({ t: 'act', id: p.id, kind: 'defuse', on: false });
      } else {
        this.defusing.t += dt;
        if (this.defusing.t >= RULES.defuseTime) {
          p.money = Math.min(RULES.maxMoney, p.money + RULES.defuseReward);
          this.spike.state = 'defused';
          this.net.broadcast({ t: 'defused', id: p.id });
          this.endRound(this.teamOfSide('DEF'), 'Spike desarmada');
        }
      }
    }

    // Pegar spike do chão
    if (this.spike.state === 'dropped' && (this.phase === 'live' || this.phase === 'buy')) {
      for (const p of this.list()) {
        if (p.alive && this.sideOfPlayer(p) === 'ATK' && this.dist2d(p.pos, this.spike.pos) < 1.6 && Math.abs(p.pos[1] - this.spike.pos[1]) < 1.5) {
          p.inv.spike = true;
          this.spike = { state: 'carried', pos: null, carrier: p.id, site: null };
          this.net.broadcast({ t: 'spikePick', id: p.id });
          this.pushState();
          break;
        }
      }
    }

    // Snapshots de posição (20/s) e estado (4/s)
    this.snapT += dt;
    if (this.snapT >= 0.05) {
      this.snapT = 0;
      const ps = {};
      for (const p of this.list()) {
        if (!p.alive) continue;
        ps[p.id] = [p.pos[0], p.pos[1], p.pos[2], p.yaw, p.pitch, p.crouch, p.weapon, p.mv];
      }
      this.net.broadcast({ t: 'snap', p: ps });
    }
    this.stateT += dt;
    if (this.stateT >= 0.25) this.pushState();
  }

  dist2d(a, b) { const dx = a[0] - b[0], dz = a[2] - b[2]; return Math.sqrt(dx * dx + dz * dz); }

  completePlant(p) {
    const site = this.planting.site;
    this.planting = null;
    p.inv.spike = false;
    this.spike = { state: 'planted', pos: [p.pos[0], p.pos[1], p.pos[2]], carrier: null, site };
    this.phase = 'planted';
    this.timer = RULES.bombTime;
    for (const q of this.list()) if (this.sideOfPlayer(q) === 'ATK') q.money = Math.min(RULES.maxMoney, q.money + RULES.plantReward);
    this.net.broadcast({ t: 'planted', id: p.id, pos: this.spike.pos, site });
    this.pushState();
  }

  explode() {
    const pos = this.spike.pos;
    this.spike.state = 'exploded';
    this.net.broadcast({ t: 'explode', pos });
    for (const p of this.list()) {
      if (p.alive && this.dist(p.pos, pos) < RULES.explosionRadius) this.kill(p, null, 'spike', false, true);
    }
    this.endRound(this.teamOfSide('ATK'), 'Spike detonada');
  }

  pushState() {
    this.stateT = 0;
    const players = {};
    for (const p of this.list()) {
      players[p.id] = { name: p.name, team: p.team, hp: p.hp, armor: p.armor, money: p.money, alive: p.alive, inv: p.inv, k: p.k, d: p.d };
    }
    this.net.broadcast({
      t: 'state', phase: this.phase, timer: Math.max(0, this.timer), round: this.round,
      score: this.score, sideOf: this.sideOf, players, hostId: this.hostId,
      spike: this.spike,
      planting: this.planting ? { id: this.planting.id, prog: this.planting.t / RULES.plantTime } : null,
      defusing: this.defusing ? { id: this.defusing.id, prog: this.defusing.t / RULES.defuseTime } : null,
    });
  }
}
