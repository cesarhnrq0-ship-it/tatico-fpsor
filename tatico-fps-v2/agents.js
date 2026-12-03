// =====================================================================
// agents.js — Classes/Agentes e suas habilidades (Q e E)
//
// Q = habilidade COMPRADA na loja (cargas; perde ao morrer)
// E = habilidade ASSINATURA com tempo de recarga (grátis, recarrega a cada round)
// =====================================================================

export const AGENTS = {
  duelista: {
    id: 'duelista', name: 'Duelista', color: '#ff5a5f',
    desc: 'Agressivo: entra no bomb com velocidade.',
    q: { id: 'dash', name: 'Investida', price: 150, max: 2, desc: 'Avanço rápido na direção que você anda' },
    e: { id: 'fury', name: 'Adrenalina', cd: 35, dur: 6, desc: '+25% de velocidade e cadência de tiro por 6s' },
  },
  controlador: {
    id: 'controlador', name: 'Controlador', color: '#9b7bff',
    desc: 'Corta a visão do inimigo com fumaças.',
    q: { id: 'smokecast', name: 'Nuvem', price: 100, max: 2, desc: 'Fumaça no ponto que você mira (até 45 m)' },
    e: { id: 'smokewall', name: 'Cortina', cd: 45, dur: 14, desc: 'Parede de fumaça de 16 m para frente' },
  },
  sentinela: {
    id: 'sentinela', name: 'Sentinela', color: '#39d98a',
    desc: 'Segura o site e sobrevive mais.',
    q: { id: 'heal', name: 'Cura', price: 200, max: 1, desc: 'Recupera 60 de vida em 3s' },
    e: { id: 'wall', name: 'Barreira', cd: 40, dur: 12, desc: 'Ergue um muro sólido (bloqueia tiros) por 12s' },
  },
};

export const AGENT_LIST = ['duelista', 'controlador', 'sentinela'];

export function agentOf(id) { return AGENTS[id] || AGENTS.duelista; }
