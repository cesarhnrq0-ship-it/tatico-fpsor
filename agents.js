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
  iniciador: {
    id: 'iniciador', name: 'Iniciador', color: '#ffb02e',
    desc: 'Abre o caminho: cega e revela inimigos.',
    q: { id: 'flashcast', name: 'Clarão Guiado', price: 200, max: 2, desc: 'Flash que explode no ponto que você mira' },
    e: { id: 'pulse', name: 'Pulso Radar', cd: 40, dur: 4, radius: 25, desc: 'Revela inimigos a 25 m por 4s (no minimapa e através das paredes)' },
  },
  rastreador: {
    id: 'rastreador', name: 'Rastreador', color: '#4fc3ff',
    desc: 'Caçador: encontra e persegue alvos.',
    q: { id: 'arrow', name: 'Flecha Sônica', price: 150, max: 2, desc: 'Flecha que revela inimigos a 12 m de onde cair por 4s' },
    e: { id: 'refill', name: 'Munição Extra', cd: 45, desc: 'Recarrega na hora e enche toda a munição reserva' },
  },
};

export const AGENT_LIST = ['duelista', 'controlador', 'sentinela', 'iniciador', 'rastreador'];

export function agentOf(id) { return AGENTS[id] || AGENTS.duelista; }
