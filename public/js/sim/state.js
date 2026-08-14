// Central game state. One mutable singleton; every subsystem reads and writes it.

import { buildNetwork, FOOT_LINKS, DEPOTS } from '../data/network.js';
import { buildGraph, computeRoutes } from '../core/routing.js';
import { makeRng } from '../core/rng.js';
import { resetPool } from './passengers.js';

export const SPEEDS = [
  { label: '❚❚', mult: 0 },
  { label: '1×', mult: 1 },
  { label: '5×', mult: 5 },
  { label: '20×', mult: 20 },
  { label: '60×', mult: 60 },
  { label: '180×', mult: 180 },
  { label: '600×', mult: 600 },
];

export const START_DATE = new Date(2026, 2, 2); // Monday, 2 March 2026

export const TREND_STEP = 2;    // sim minutes between topbar trend samples
export const TREND_KEEP = 240;  // ~8 h of history behind the topbar sparklines

export const S = {
  net: null, graph: null, tables: null, rng: null,
  t: 4 * 60,          // minutes into the current day
  day: 0,             // days since start
  speed: 1,
  routeDirty: false,
  agentScale: 20,     // real passengers represented by one simulated agent
  fidelity: 20,       // player-facing base value for agentScale

  fare: {
    base: 5.20,        // single ride, R$
    integration: 0.00, // surcharge to transfer Metrô <-> CPTM
    subsidyPerPax: 1.15,
    yieldFactor: 0.70, // discounts, passes, free rides
  },

  finance: {
    cash: 320_000_000,
    today: null,
    history: [],       // one record per completed day
    monthLabel: '',
  },

  ops: {
    satisfaction: 72,
    punctuality: 100,
    crowdIndex: 0,
    reputation: 60,    // political capital: gates fare rises and subsidy talks
    wageIndex: 1.0,    // relative pay level; low pay raises strike risk
    unionAnger: 12,    // 0..100
  },

  // Matches, shows, breakdowns and the union. Off by default: the engine is the
  // thing under the microscope, and a signal failure in the middle of a run
  // makes it much harder to see what the engine is doing.
  eventsOn: false,

  weather: null,
  activeEvents: [],
  calendar: [],        // upcoming scheduled events
  bunchAlerts: [],     // lines currently running trains nose to tail
  log: [],
  pending: null,       // incident awaiting a dispatcher decision
  paused: false,
  gameOver: null,

  // Rolling samples behind the topbar sparklines.
  trend: { sat: [], wait: [], waiting: [], pax: [] },
};

/**
 * The hour the whole open network is running. Metrô opens at 04:40 and CPTM at
 * 04:00, so a clock that starts at a fixed 04:00 hands the player up to an hour
 * of a network that is mostly still in the depot. The first day therefore starts
 * when the last line to open opens — in tutorial mode, when Linha 1-Azul does.
 */
export function serviceOpenHour() {
  let h = 0;
  for (const line of S.net.lines) {
    if (line.locked || !line.svc.active || line.svc.trains === 0) continue;
    h = Math.max(h, line.svc.first);
  }
  return h > 0 ? Math.min(6, h) : 4;
}

/** Put the clock at the moment service opens. Day 0 only. */
export function alignToServiceStart() {
  S.t = serviceOpenHour() * 60;
}

export function pushTrend() {
  const tr = S.trend;
  tr.sat.push(S.ops.satisfaction);
  tr.wait.push(S.ops.hasWaitData ? S.ops.avgWait : 0);
  tr.waiting.push(S.live?.waiting || 0);
  tr.pax.push(S.finance.today?.pax || 0);
  for (const k of Object.keys(tr)) {
    if (tr[k].length > TREND_KEEP) tr[k].shift();
  }
}

export function blankDay() {
  return {
    farebox: 0, nonfare: 0, subsidy: 0,
    energy: 0, crew: 0, maint: 0, stationOpex: 0, lease: 0, admin: 0, penalties: 0,
    pax: 0, boardings: 0, transfers: 0, abandoned: 0, unreachable: 0, denied: 0,
    carKm: 0, trainHours: 0, paxMin: 0, waitMin: 0, waitSamples: 0,
    crowdSum: 0, crowdSamples: 0,
    onTime: 0, offTime: 0,
  };
}

/**
 * Signalling. A line can be resignalled once, to moving-block CBTC with
 * automatic turnback. That buys two things at once, and it needs both: a
 * shorter minimum separation at each platform, and a faster reverse at the
 * terminus. Cutting only the separation would achieve almost nothing, because
 * on the busy lines it is the terminus that binds first — two terminal roads at
 * three and a half minutes to turn a train cap the line near a two-minute
 * headway long before 63-second block signalling does.
 */
export const CBTC_GAIN = 0.8;          // both figures fall by a fifth
export const CBTC_PER_KM = 6_000_000;  // R$ of capital per route-kilometre

export function cbtcCost(line) {
  return Math.round(CBTC_PER_KM * line.lengthKm);
}
export function lineMinSep(line) {
  return line.stock.minSep * (line.cbtc ? CBTC_GAIN : 1);
}
export function lineTurnaround(line) {
  return line.turnaroundMin * (line.cbtc ? CBTC_GAIN : 1);
}

export function lineCycleMin(line) {
  const n = line.stops.length;
  let run = 0;
  for (let i = 0; i < line.segMin.length; i++) run += line.segMin[i];
  const dwell = (n - 2) * (line.stock.dwellBase + 0.12);
  return 2 * (run / Math.max(0.35, line.speedFactor) + dwell) + 2 * lineTurnaround(line);
}

export function lineHeadway(line) {
  const t = line.svc.trains;
  if (!t) return Infinity;
  return lineCycleMin(line) / t;
}

export function lineCapacityPerHour(line) {
  const h = lineHeadway(line);
  if (!isFinite(h) || h <= 0) return 0;
  return (60 / h) * line.svc.cars * line.stock.carCap;
}

export function inService(line, t) {
  if (line.locked) return false;
  const h = t / 60;
  return line.svc.active && h >= line.svc.first && h < line.svc.last;
}

export function waitEstFor(line) {
  if (line.locked || !line.svc.active || line.svc.trains === 0 || line.speedFactor <= 0.05) return Infinity;
  const h = lineHeadway(line);
  if (!isFinite(h)) return Infinity;
  // Riders plan on roughly half a headway plus a reliability buffer.
  return Math.min(28, h / 2 + 0.8);
}

export function refreshRoutes() {
  const { net, graph } = S;
  S.tables = computeRoutes(net, graph, {
    segMin: (li, seg) => {
      const line = net.lines[li];
      if (line.locked || !line.svc.active || line.svc.trains === 0) return Infinity;
      if (line.blocked.has(seg)) return Infinity;
      return line.segMin[seg] / Math.max(0.2, line.speedFactor);
    },
    waitEst: (li) => waitEstFor(net.lines[li]),
  });
  S.routeDirty = false;
}

export function initState(seed = 20260302) {
  resetPool();
  S.rng = makeRng(seed);
  S.net = buildNetwork();
  S.graph = buildGraph(S.net, FOOT_LINKS);

  // A full reset, so a second call really does start a new campaign.
  S.t = 4 * 60;   // replaced by alignToServiceStart() once the roster exists
  S.day = 0;
  S.speed = 0;
  S.routeDirty = false;
  S.agentScaleLive = S.fidelity;
  S.fare = { base: 5.20, integration: 0, subsidyPerPax: 1.15, yieldFactor: 0.70 };
  S.finance = { cash: 320_000_000, today: blankDay(), history: [], monthLabel: '' };
  S.ops = {
    satisfaction: 72, punctuality: 100, crowdIndex: 0,
    reputation: 60, wageIndex: 1.0, unionAnger: 12,
  };
  S.weather = null;
  S.activeEvents = [];
  if (S.eventsOn === undefined) S.eventsOn = false;
  S.bunchAlerts = [];
  S.log = [];
  S.pending = null;
  S.gameOver = null;
  S.today = null;
  S.strikeNotice = null;
  S.strikeToday = null;
  S.mode = 'full';
  S.tutorial = null;
  S.coverage = 1;      // share of latent demand the open network can serve
  S.trend = { sat: [], wait: [], waiting: [], pax: [] };

  for (const line of S.net.lines) {
    line.svc = {
      active: true,
      trains: Math.round(line.fleet * 0.88),
      cars: line.cars,
      first: line.firstTrain,
      last: line.lastTrain,
    };
    line.fleetOwned = line.fleet;
    // The whole fleet starts stabled. From here on `depot.held + line.trains.length`
    // is always `fleetOwned`: stock is conserved, and every train in service got
    // there by leaving the yard.
    const d = DEPOTS[line.id];
    let dStop = d ? line.stops.findIndex((s) => s.name === d.station) : -1;
    if (dStop < 0) dStop = 0;
    // `slots` are the stabling roads a train is actually standing on and
    // `moving` the ones shunting between the yard and the station, so a train is
    // somewhere real at every moment. `held` reads the first of those, and is a
    // getter rather than a counter so the two can never drift apart.
    const depot = {
      name: d ? d.name : `Pátio ${line.num}`,
      stop: dStop,
      slots: Array.from({ length: line.fleetOwned }, (_, i) => i),
      moving: [],
      lastRelease: -999,
    };
    Object.defineProperty(depot, 'held', {
      get() { return this.slots.length; }, enumerable: true,
    });
    line.depot = depot;
    line.locked = false;
    line.seeded = false;
    line.cbtc = false;
    line.speedFactor = 1;
    line.blocked = new Set();
    line.trains = [];
    line.nextTrainId = 1;
    line.stats = { boardings: 0, loadPeak: 0, loadSum: 0, loadN: 0, denied: 0 };
    line.notice = null;
    line.bunches = 0;
    line.bunchNoted = false;
  }

  alignToServiceStart();
  refreshRoutes();
  return S;
}

export function dateOf(day) {
  const d = new Date(START_DATE.getTime());
  d.setDate(d.getDate() + day);
  return d;
}

export function log(kind, text) {
  S.log.unshift({ kind, text, day: S.day, t: S.t });
  if (S.log.length > 220) S.log.length = 220;
}
