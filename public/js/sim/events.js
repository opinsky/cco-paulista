// Everything that makes a day different from the last one: matches, shows,
// holidays, weather damage, equipment failures and the union.

import { S, log, dateOf } from './state.js';
import { VENUES, FLOOD_SEGMENTS } from '../data/network.js';
import { makeDayWeather } from './weather.js';

const HOLIDAYS = {
  '0-1': 'Confraternização Universal', '0-25': 'Aniversário de São Paulo',
  '3-21': 'Tiradentes', '4-1': 'Dia do Trabalho', '8-7': 'Independência',
  '9-12': 'Nossa Senhora Aparecida', '10-2': 'Finados', '10-15': 'Proclamação da República',
  '10-20': 'Consciência Negra', '11-25': 'Natal',
};

const CLUB_HOME = ['Corinthians', 'Palmeiras', 'São Paulo', 'Portuguesa'];

export function absNow() { return S.day * 1440 + S.t; }

function addEvent(ev) {
  ev.id = 'E' + Math.random().toString(36).slice(2, 8);
  S.activeEvents.push(ev);
  return ev;
}

// ---------------------------------------------------------------------------
// Daily planning
// ---------------------------------------------------------------------------

export function planDay() {
  const date = dateOf(S.day);
  const dow = date.getDay();
  const rng = S.rng;
  const key = date.getMonth() + '-' + date.getDate();
  const holidayName = HOLIDAYS[key] || null;

  S.today = {
    date, dow, holiday: !!holidayName, holidayName,
    weather: makeDayWeather(date, rng),
    matches: [], shows: [],
  };

  // With events switched off the calendar still turns — the date, the holidays
  // and the weather are facts about the day, not incidents — but nothing is
  // scheduled into the network and nothing goes wrong on it.
  if (!S.eventsOn) return;

  // Football. Midweek rounds on Wednesday/Thursday, the bulk at the weekend.
  const nMatches = dow === 0 || dow === 6 ? (rng.chance(0.75) ? 1 + rng.int(2) : 0)
    : dow === 3 || dow === 4 ? (rng.chance(0.5) ? 1 : 0)
      : rng.chance(0.12) ? 1 : 0;
  const usedVenues = new Set();
  for (let i = 0; i < nMatches; i++) {
    const club = rng.pick(CLUB_HOME);
    const venueName = club === 'Corinthians' ? 'Neo Química Arena'
      : club === 'Palmeiras' ? 'Allianz Parque'
        : club === 'São Paulo' ? 'MorumBIS' : 'Canindé';
    if (usedVenues.has(venueName)) continue;
    usedVenues.add(venueName);
    const v = VENUES[venueName];
    const kickoff = dow === 0 || dow === 6 ? rng.pick([11, 16, 16, 18.5, 18.5, 20.5])
      : rng.pick([19.5, 20, 21.5]);
    const big = rng.chance(0.25);
    const attendance = Math.round(v.capacity * (big ? rng.range(0.88, 1.0) : rng.range(0.45, 0.85)));
    S.today.matches.push({
      venueName, venue: v, club, kickoff, attendance,
      railShare: rng.range(0.42, 0.68),
      opponent: rng.pick(['Santos', 'Flamengo', 'Grêmio', 'Internacional', 'Cruzeiro',
        'Atlético-MG', 'Bahia', 'Fluminense', 'Botafogo', 'Vasco', 'Red Bull Bragantino']),
    });
  }

  // Concerts, festivals, race weekends.
  if (rng.chance(dow === 5 || dow === 6 ? 0.35 : 0.10)) {
    const venueName = rng.pick(['Allianz Parque', 'Anhembi', 'Autódromo de Interlagos']);
    const v = VENUES[venueName];
    S.today.shows.push({
      venueName, venue: v,
      start: rng.range(17, 21),
      attendance: Math.round(v.capacity * rng.range(0.5, 0.95)),
      railShare: rng.range(0.45, 0.7),
      name: rng.pick(['Show internacional', 'Festival', 'Turnê nacional', 'Etapa de automobilismo']),
    });
  }

  if (holidayName) log('info', `Feriado: ${holidayName} — demanda reduzida.`);
  for (const m of S.today.matches) {
    log('event', `${m.club} × ${m.opponent} às ${fmtHour(m.kickoff)} — ${m.venueName} (${m.attendance.toLocaleString('pt-BR')} pessoas).`);
  }
  for (const s of S.today.shows) {
    log('event', `${s.name} no ${s.venueName} às ${fmtHour(s.start)} (${s.attendance.toLocaleString('pt-BR')} pessoas).`);
  }

  rollStrike();
}

function fmtHour(h) {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

// ---------------------------------------------------------------------------
// Event-driven demand surges
// ---------------------------------------------------------------------------

function bell(x, mu, sd) { return Math.exp(-0.5 * Math.pow((x - mu) / sd, 2)); }

export function surgeAgents(hour, dtMin) {
  const out = [];
  const push = (stations, count, toward) => {
    if (count <= 0) return;
    const per = count / stations.length;
    for (const name of stations) {
      const st = S.net.byName.get(name);
      if (st) out.push({ st: st.idx, count: per, toward });
    }
  };
  const items = [...(S.today.matches || []).map((m) => ({ ...m, t0: m.kickoff })),
    ...(S.today.shows || []).map((s) => ({ ...s, t0: s.start }))];
  for (const it of items) {
    const riders = it.attendance * it.railShare;
    // Arrivals cluster in the ninety minutes before; exits dump out at once.
    const inW = bell(hour, it.t0 - 0.9, 0.55);
    const outW = bell(hour, it.t0 + 2.3, 0.42);
    push(it.venue.stations, riders * inW * (dtMin / 60) / 1.38, true);
    push(it.venue.stations, riders * outW * (dtMin / 60) / 1.05, false);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

const INCIDENTS = [
  {
    type: 'signal', icon: '⚠', title: 'Falha na sinalização',
    weight: 22, mins: [18, 55], speed: 0.55,
    text: (l) => `Sinalização intermitente na ${l.label}. Trens em marcha reduzida.`,
    options: [
      { label: 'Marcha visual', desc: 'Segurança máxima, velocidade baixa', speed: 0.45, mins: 1.0, cost: 0, sat: -0.4 },
      { label: 'Acionar equipe técnica', desc: 'R$ 90 mil, resolve mais rápido', speed: 0.7, mins: 0.55, cost: 90_000, sat: -0.15 },
    ],
  },
  {
    type: 'train', icon: '🛠', title: 'Trem avariado',
    weight: 18, mins: [12, 40], speed: 0.6, removesTrain: true,
    text: (l) => `Composição avariada na ${l.label}. Frota reduzida em 1 trem.`,
    options: [
      { label: 'Rebocar até o pátio', desc: 'Bloqueia a via por mais tempo', speed: 0.5, mins: 1.0, cost: 25_000, sat: -0.35 },
      { label: 'Manobra de emergência', desc: 'R$ 140 mil, libera a via rápido', speed: 0.8, mins: 0.45, cost: 140_000, sat: -0.1 },
    ],
  },
  {
    type: 'trespass', icon: '🚷', title: 'Pessoa na via',
    weight: 14, mins: [10, 28], block: true,
    text: (l) => `Pessoa na via na ${l.label}. Circulação interrompida no trecho.`,
    options: [
      { label: 'Interromper e resgatar', desc: 'Procedimento padrão', mins: 1.0, cost: 0, sat: -0.3 },
      { label: 'Acionar resgate prioritário', desc: 'R$ 60 mil', mins: 0.6, cost: 60_000, sat: -0.12 },
    ],
  },
  {
    type: 'power', icon: '⚡', title: 'Falha de energia',
    weight: 9, mins: [15, 45], speed: 0.0,
    text: (l) => `Queda de alimentação na ${l.label}. Linha paralisada.`,
    options: [
      { label: 'Aguardar restabelecimento', desc: 'Sem custo', mins: 1.0, cost: 0, sat: -0.7 },
      { label: 'Gerador + evacuação assistida', desc: 'R$ 220 mil', mins: 0.5, cost: 220_000, sat: -0.25 },
    ],
  },
  {
    type: 'door', icon: '🚪', title: 'Falha de porta',
    weight: 20, mins: [8, 20], speed: 0.8,
    text: (l) => `Porta travada em composição da ${l.label}. Paradas prolongadas.`,
    options: [
      { label: 'Isolar o carro', desc: 'Capacidade levemente reduzida', speed: 0.85, mins: 1.0, cost: 5_000, sat: -0.08 },
      { label: 'Retirar composição', desc: 'R$ 40 mil, 1 trem a menos', speed: 1.0, mins: 0.5, cost: 40_000, sat: -0.15, removesTrain: true },
    ],
  },
  {
    type: 'medical', icon: '➕', title: 'Atendimento médico',
    weight: 16, mins: [6, 15], speed: 0.85,
    text: (l) => `Passageiro passa mal na ${l.label}. Trem retido na estação.`,
    options: [
      { label: 'Atender na plataforma', desc: 'Padrão', mins: 1.0, cost: 0, sat: -0.1 },
      { label: 'Equipe médica avançada', desc: 'R$ 20 mil', mins: 0.55, cost: 20_000, sat: 0.05 },
    ],
  },
];

function pickLine(rng, filter) {
  const cand = S.net.lines.filter((l) => l.svc.active && l.trains.length > 0 && (!filter || filter(l)));
  if (!cand.length) return null;
  // Busier lines break more often.
  let total = 0;
  for (const l of cand) total += l.trains.length;
  let r = rng() * total;
  for (const l of cand) { r -= l.trains.length; if (r <= 0) return l; }
  return cand[cand.length - 1];
}

function maintenanceRisk(line) {
  // Running a fleet flat out with old stock costs you reliability.
  const util = line.svc.trains / Math.max(1, line.fleetOwned);
  const crowd = line.stats.loadN ? line.stats.loadSum / line.stats.loadN : 0.5;
  return 0.55 + 0.9 * util + 0.5 * Math.max(0, crowd - 0.8);
}

export function rollIncidents(dtMin, weather) {
  if (!S.eventsOn) return;
  const rng = S.rng;
  const hour = S.t / 60;
  if (hour < 5 || hour > 23.5) return;
  // About 5–9 disruptions on a normal day network-wide.
  const baseRate = 7 / (18 * 60);
  const rate = baseRate * dtMin * weather.failMult * (1 + (100 - S.ops.satisfaction) / 400);
  if (!rng.chance(Math.min(0.4, rate))) return;

  // Storms mean flooding, and flooding hits the same low-lying stretches.
  if (weather.storm && rng.chance(0.35)) return floodEvent();

  const spec = weightedPick(rng, INCIDENTS);
  const line = pickLine(rng, () => true);
  if (!line) return;
  const mins = rng.range(spec.mins[0], spec.mins[1]) * maintenanceRisk(line);
  const seg = spec.block ? rng.int(Math.max(1, line.segMin.length)) : -1;

  const inc = {
    kind: 'incident', spec, lineIdx: line.li, seg, icon: spec.icon,
    title: spec.title, text: spec.text({ label: `Linha ${line.num}-${line.name}` }),
    baseMins: mins, opened: absNow(), openedReal: Date.now(),
  };
  S.pending = inc;
}

function weightedPick(rng, arr) {
  let t = 0;
  for (const a of arr) t += a.weight;
  let r = rng() * t;
  for (const a of arr) { r -= a.weight; if (r <= 0) return a; }
  return arr[0];
}

function floodEvent() {
  const rng = S.rng;
  const pickSeg = rng.pick(FLOOD_SEGMENTS);
  const line = S.net.lines.find((l) => l.id === pickSeg[0]);
  if (!line) return;
  const i = line.stations.indexOf(pickSeg[1]);
  if (i < 0 || i >= line.segMin.length) return;
  S.pending = {
    kind: 'incident', lineIdx: line.li, seg: i, icon: '🌊',
    title: 'Alagamento na via',
    text: `Água acumulada entre ${pickSeg[1]} e ${pickSeg[2]} na Linha ${line.num}-${line.name}.`,
    baseMins: rng.range(35, 110),
    opened: absNow(), openedReal: Date.now(),
    spec: {
      type: 'flood', block: true,
      options: [
        { label: 'Suspender o trecho', desc: 'Aguardar a água baixar', mins: 1.0, cost: 0, sat: -0.6 },
        { label: 'Bombeamento emergencial', desc: 'R$ 300 mil', mins: 0.5, cost: 300_000, sat: -0.2 },
        { label: 'Operação PAESE (ônibus)', desc: 'R$ 480 mil, mantém o fluxo', mins: 0.8, cost: 480_000, sat: 0.1, paese: true },
      ],
    },
  };
}

export function resolvePending(optionIndex) {
  const inc = S.pending;
  if (!inc) return;
  S.pending = null;
  const opt = inc.spec.options[optionIndex] || inc.spec.options[0];
  const line = S.net.lines[inc.lineIdx];
  const mins = inc.baseMins * (opt.mins ?? 1);

  if (opt.cost) {
    S.finance.cash -= opt.cost;
    S.finance.today.penalties += opt.cost;
  }
  S.ops.satisfaction = Math.max(0, Math.min(100, S.ops.satisfaction + (opt.sat || 0) * 3));

  const ev = addEvent({
    kind: 'incident', icon: inc.icon, title: inc.title,
    label: `Linha ${line.num}-${line.name}`, lineIdx: line.li,
    text: inc.text + ' — ' + opt.label,
    until: absNow() + mins,
    speedMult: opt.speed !== undefined ? opt.speed : (inc.spec.speed !== undefined ? inc.spec.speed : 1),
    blockSeg: (inc.spec.block && !opt.paese) ? inc.seg : -1,
  });
  if (inc.spec.removesTrain || opt.removesTrain) {
    line.svc.trains = Math.max(0, line.svc.trains - 1);
    line.fleetSick = (line.fleetSick || 0) + 1;
    ev.restoreTrain = true;
  }
  log('alert', `${inc.icon} ${inc.title} — Linha ${line.num}-${line.name} (${Math.round(mins)} min): ${opt.label}.`);
  S.routeDirty = true;
}

export const DECISION_SECONDS = 30;

/**
 * The clock is held while an incident is open, so the deadline has to be in
 * real seconds — otherwise it could never expire.
 */
export function autoResolveIfLate() {
  const p = S.pending;
  if (p && Date.now() - p.openedReal > DECISION_SECONDS * 1000) {
    log('warn', `${p.title}: nenhuma decisão tomada — procedimento padrão aplicado.`);
    resolvePending(0);
  }
}

// ---------------------------------------------------------------------------
// Labour relations
// ---------------------------------------------------------------------------

export function updateUnion() {
  if (!S.eventsOn) return;
  const o = S.ops;
  // Inflation erodes real wages every day you do not grant a rise. Doing
  // nothing is the cheap option — it is also what eventually buys you a strike.
  o.wageIndex *= 0.9986;
  const utilisation = avgUtilisation();
  let drift = (1.0 - o.wageIndex) * 40 + Math.max(0, utilisation - 0.85) * 22 - 1.2;
  if (o.satisfaction < 45) drift += 1.5;
  o.unionAnger = Math.max(0, Math.min(100, o.unionAnger + drift));
}

function avgUtilisation() {
  let a = 0, n = 0;
  for (const l of S.net.lines) { a += l.svc.trains / Math.max(1, l.fleetOwned); n++; }
  return n ? a / n : 0;
}

function rollStrike() {
  const o = S.ops;
  if (S.strikeNotice || S.strikeToday) return;
  if (o.unionAnger > 62 && S.rng.chance((o.unionAnger - 62) / 90)) {
    const lead = 2 + S.rng.int(3);
    S.strikeNotice = {
      day: S.day + lead,
      demand: Math.round((0.04 + S.rng() * 0.07) * 100) / 100,
      severity: o.unionAnger > 82 ? 'total' : 'parcial',
    };
    log('strike', `Sindicato anuncia paralisação ${S.strikeNotice.severity} para ${dateOf(S.strikeNotice.day).toLocaleDateString('pt-BR')}. Reivindicação: +${(S.strikeNotice.demand * 100).toFixed(0)}% salarial.`);
  }
}

export function negotiate(accept) {
  const n = S.strikeNotice;
  if (!n) return;
  if (accept === 'full') {
    S.ops.wageIndex += n.demand;
    S.ops.unionAnger = Math.max(0, S.ops.unionAnger - 45);
    S.strikeNotice = null;
    log('info', `Acordo fechado: reajuste de ${(n.demand * 100).toFixed(0)}%. Paralisação cancelada.`);
  } else if (accept === 'half') {
    S.ops.wageIndex += n.demand / 2;
    S.ops.unionAnger = Math.max(0, S.ops.unionAnger - 18);
    if (S.rng.chance(0.45)) {
      S.strikeNotice = null;
      log('info', 'Contraproposta aceita. Paralisação cancelada.');
    } else {
      log('warn', 'Contraproposta recusada. Paralisação mantida.');
      n.negotiated = true;
    }
  } else {
    S.ops.unionAnger = Math.min(100, S.ops.unionAnger + 12);
    log('warn', 'Proposta recusada pela empresa. Paralisação mantida.');
    n.negotiated = true;
  }
}

export function startDayEffects() {
  S.strikeToday = null;
  if (S.strikeNotice && S.strikeNotice.day === S.day) {
    const sev = S.strikeNotice.severity;
    S.strikeToday = { severity: sev, factor: sev === 'total' ? 0.0 : 0.45 };
    log('strike', `PARALISAÇÃO ${sev.toUpperCase()} hoje. Operação ${sev === 'total' ? 'suspensa' : 'reduzida'}.`);
    S.ops.satisfaction -= sev === 'total' ? 9 : 4;
    S.strikeNotice = null;
  }
}

/** Fold weather, incidents and strikes into each line's speed and blockages. */
export function computeLineFactors(weather) {
  const now = absNow();
  for (const line of S.net.lines) {
    line.speedFactor = weather.speedMult;
    line.blocked.clear();
    line.disrupted = null;
  }
  for (let i = S.activeEvents.length - 1; i >= 0; i--) {
    const ev = S.activeEvents[i];
    if (now >= ev.until) {
      if (ev.restoreTrain) {
        const l = S.net.lines[ev.lineIdx];
        l.svc.trains = Math.min(l.fleetOwned, l.svc.trains + 1);
        l.fleetSick = Math.max(0, (l.fleetSick || 1) - 1);
      }
      S.activeEvents.splice(i, 1);
      S.routeDirty = true;
      continue;
    }
    const line = S.net.lines[ev.lineIdx];
    if (!line) continue;
    line.speedFactor *= ev.speedMult ?? 1;
    if (ev.blockSeg >= 0) line.blocked.add(ev.blockSeg);
    line.disrupted = ev;
  }
  if (S.strikeToday) {
    for (const line of S.net.lines) line.speedFactor *= S.strikeToday.factor;
  }
}
