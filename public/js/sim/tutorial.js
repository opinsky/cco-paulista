// Tutorial mode. You start with Linha 1-Azul on its own and earn the rest of
// the network one objective at a time, so each mechanic arrives with a reason
// to care about it rather than all at once.

import { S, log, lineHeadway, refreshRoutes } from './state.js';

const START_LINE = 'L1';

/** Each stage: what to do, how it is checked, and what it opens up. */
const STAGES = [
  {
    id: 'run',
    title: 'Coloque a Linha 1-Azul em operação',
    text: 'Use o controle "Trens em circulação" na aba Operação. Mais trens em '
        + 'circulação significam um intervalo menor entre eles — e um intervalo '
        + 'menor significa menos gente parada na plataforma.',
    goal: 'Transportar 250 mil passageiros em um dia',
    progress: () => Math.min(1, S.finance.today.pax / 250_000),
    done: () => S.finance.today.pax >= 250_000,
    reward: 'A Linha 1 está rodando. Agora o que importa é o intervalo entre trens: '
          + 'é ele que decide quanto tempo alguém fica parado na plataforma.',
  },
  {
    id: 'headway',
    title: 'Regule o intervalo',
    text: 'O intervalo é o ciclo completo da linha dividido pelo número de trens. '
        + 'A Linha 1 tem sinalização para no mínimo 63 segundos entre trens: '
        + 'acrescentar composições além disso não aumenta a capacidade.',
    goal: 'Intervalo abaixo de 2,5 min com espera média abaixo de 4 min',
    progress: () => {
      const l = line();
      const hw = lineHeadway(l);
      const okHw = isFinite(hw) && hw < 2.5 ? 0.5 : 0;
      const okWait = (S.ops.avgWait ?? 99) < 4 ? 0.5 : 0;
      return okHw + okWait;
    },
    done: () => {
      const hw = lineHeadway(line());
      return isFinite(hw) && hw < 2.5 && (S.ops.avgWait ?? 99) < 4;
    },
    unlock: ['L3'],
    reward: 'A Linha 3-Vermelha entra na sua concessão. Ela cruza a Linha 1 na Sé — '
          + 'a partir de agora seus passageiros fazem baldeação.',
  },
  {
    id: 'transfer',
    title: 'Opere uma baldeação',
    text: 'Sé e Luz passam a concentrar transferências. Passageiros escolhem a rota '
        + 'somando tempo de viagem, caminhada e espera — se uma plataforma lota, '
        + 'parte deles procura outro caminho.',
    goal: 'Transportar 900 mil passageiros em um dia',
    progress: () => Math.min(1, S.finance.today.pax / 900_000),
    done: () => S.finance.today.pax >= 900_000,
    unlock: ['L2', 'L4'],
    reward: 'Linhas 2-Verde e 4-Amarela liberadas. A malha do centro expandido está '
          + 'completa e a Paulista entra no jogo.',
  },
  {
    id: 'money',
    title: 'Feche as contas',
    text: 'A tarifa é sua principal alavanca de receita, e a demanda tem elasticidade '
        + 'de −0,32: subir 10% a tarifa afasta cerca de 3% dos passageiros. Cortar '
        + 'serviço no fim de semana é a economia mais fácil.',
    goal: 'Um dia com superávit operacional',
    progress: () => {
      const h = S.finance.history;
      return h.length && h[h.length - 1].result > 0 ? 1 : 0;
    },
    done: () => {
      const h = S.finance.history;
      return h.length > 0 && h[h.length - 1].result > 0;
    },
    unlock: ['L5', 'L15'],
    reward: 'Linhas 5-Lilás e 15-Prata liberadas.',
  },
  {
    id: 'quality',
    title: 'Sustente a qualidade',
    text: 'A satisfação responde a espera, lotação, pontualidade, desistências e '
        + 'tarifa. Ela move a demanda no longo prazo e o seu capital político.',
    goal: 'Satisfação acima de 75 com pontualidade acima de 92%',
    progress: () => Math.min(1, (S.ops.satisfaction / 75) * 0.5 + (S.ops.punctuality / 92) * 0.5),
    done: () => S.ops.satisfaction > 75 && S.ops.punctuality > 92,
    unlock: ['L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13'],
    reward: 'Toda a malha da CPTM e da ViaMobilidade é incorporada. A rede está '
          + 'completa — o resto é com você.',
  },
];

function line(id = START_LINE) {
  return S.net.lines.find((l) => l.id === id);
}

export function startTutorial() {
  S.mode = 'tutorial';
  for (const l of S.net.lines) {
    const open = l.id === START_LINE;
    l.locked = !open;
    l.svc.active = open;
    if (!open) l.svc.trains = 0;
  }
  // A single line needs a much smaller balance sheet than the whole network.
  S.finance.cash = 150_000_000;
  S.tutorial = { stage: 0, done: false, justUnlocked: null, seen: {} };
  refreshRoutes();
  log('info', 'Modo tutorial: você começa apenas com a Linha 1-Azul.');
}

export function currentStage() {
  const t = S.tutorial;
  if (!t || t.done) return null;
  return STAGES[t.stage] || null;
}

export function stageCount() { return STAGES.length; }

function unlock(ids) {
  const names = [];
  for (const id of ids) {
    const l = line(id);
    if (!l) continue;
    l.locked = false;
    l.svc.active = true;
    l.svc.trains = Math.round(l.fleet * 0.7);
    names.push(`Linha ${l.num}-${l.name}`);
  }
  S.routeDirty = true;
  return names;
}

/** Called once a second or so; advances the tutorial when a goal is met. */
export function checkTutorial() {
  const t = S.tutorial;
  if (!t || t.done) return;
  const stage = STAGES[t.stage];
  if (!stage || !stage.done()) return;

  let names = [];
  if (stage.unlock) names = unlock(stage.unlock);
  log('info', `Objetivo concluído: ${stage.title}.`
    + (names.length ? ` ${names.join(' e ')} liberada(s).` : ''));

  t.justUnlocked = {
    title: stage.title,
    reward: stage.reward || 'Objetivo concluído.',
    lines: names,
  };
  t.stage++;
  if (t.stage >= STAGES.length) {
    t.done = true;
    log('info', 'Tutorial concluído. A rede inteira está sob sua responsabilidade.');
  }
}

export function dismissUnlock() {
  if (S.tutorial) S.tutorial.justUnlocked = null;
}
