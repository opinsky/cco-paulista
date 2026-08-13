// The clock. Turns real milliseconds into simulated minutes and drives every
// subsystem in a fixed order.

import { S, SPEEDS, refreshRoutes, pushTrend, TREND_STEP } from './state.js';
import { weatherAt } from './weather.js';
import * as demand from './demand.js';
import * as pax from './passengers.js';
import { stepLine, stableAll } from './trains.js';
import * as events from './events.js';
import * as econ from './economy.js';
import * as tutorial from './tutorial.js';
import { scanBunching } from './dispatch.js';

const MAX_STEP = 0.35;      // sim minutes per physics substep
const MAX_FRAME = 4;        // sim minutes consumed by a single frame
const BUNCH_STEP = 1;       // sim minutes between bunching scans

let sweepAcc = 0, routeAcc = 0, matrixAcc = 0, trendAcc = 0, bunchAcc = 0, surgeCarry = new Map();

export function speedMult() { return SPEEDS[S.speed].mult; }

function liveScale() {
  const m = speedMult();
  const boost = m >= 600 ? 4 : m >= 180 ? 2 : 1;
  return S.fidelity * boost;
}

export function startDay() {
  sweepAcc = 0; routeAcc = 0; matrixAcc = 0; bunchAcc = 0;
  events.planDay();
  events.startDayEffects();
  econ.resetAccruals();
  S.bunchAlerts = [];
  for (const line of S.net.lines) {
    line.stats = { boardings: 0, loadPeak: 0, loadSum: 0, loadN: 0, denied: 0 };
    // Anything still out at the roll of the day is stabled rather than deleted,
    // so the fleet each morning is the fleet you actually own.
    stableAll(line);
    line.bunches = 0;
    line.bunchNoted = false;
    if (line.lastArrival) { line.lastArrival.fill(-999); line.lastDeparture.fill(-999); }
  }
  for (const s of S.net.stations) { s.boarded = 0; s.alighted = 0; s.abandoned = 0; }
}

export function step(dt) {
  S.agentScaleLive = liveScale();
  const hour = S.t / 60;
  const weather = weatherAt(S.today.weather, hour);
  S.weather = weather;

  events.computeLineFactors(weather);

  routeAcc += dt;
  if (S.routeDirty && routeAcc > 0.8) {
    refreshRoutes();
    routeAcc = 0;
    matrixAcc = 999;
  }
  matrixAcc += dt;
  if (matrixAcc > 45) { demand.rebuildMatrices(); matrixAcc = 0; }

  // ---- demand ------------------------------------------------------------
  const eventMult = S.strikeToday ? 0.55 : 1;
  const rate = demand.currentRate(hour, S.today.dow, {
    holiday: S.today.holiday,
    weatherMult: weather.demandMult,
    eventMult,
  });
  const agents = S.rng.poisson((rate * dt) / S.agentScaleLive);
  demand.spawnBase(agents, hour, S.t);

  for (const s of events.surgeAgents(hour, dt)) {
    const key = s.st + (s.toward ? 'i' : 'o');
    const carried = (surgeCarry.get(key) || 0) + s.count / S.agentScaleLive;
    const n = Math.floor(carried);
    surgeCarry.set(key, carried - n);
    if (n > 0) {
      if (s.toward) demand.spawnToward(s.st, n, S.t);
      else demand.spawnAwayFrom(s.st, n, S.t);
    }
  }

  // ---- movement ----------------------------------------------------------
  pax.stepWalkers(S.t);
  for (const line of S.net.lines) stepLine(line, dt, S.t);

  sweepAcc += dt;
  if (sweepAcc >= 1) { pax.sweepQueues(S.t); sweepAcc = 0; }
  bunchAcc += dt;
  if (bunchAcc >= BUNCH_STEP) { scanBunching(); bunchAcc = 0; }
  pax.sampleStations(S.t, dt);
  if (S.tutorial) tutorial.checkTutorial();

  // ---- money & mood ------------------------------------------------------
  econ.tick(dt);
  econ.updateSatisfaction(dt);

  trendAcc += dt;
  if (trendAcc >= TREND_STEP) { pushTrend(); trendAcc = 0; }

  events.rollIncidents(dt, weather);
  events.autoResolveIfLate();

  // ---- clock -------------------------------------------------------------
  const prevHour = S.t / 60;
  S.t += dt;
  if (prevHour < 3 && S.t / 60 >= 3) pax.clearAll();   // network closed overnight
  if (S.t >= 1440) {
    S.t -= 1440;
    econ.closeDay();
    S.day++;
    events.updateUnion();
    startDay();
    // No bankruptcy while the tutorial is still teaching.
    const shielded = S.tutorial && !S.tutorial.done;
    if (shielded) {
      /* keep going */
    } else if (S.finance.cash < -400_000_000) {
      S.gameOver = 'A concessão foi rescindida: caixa negativo insustentável.';
      S.speed = 0;
    } else if (S.ops.satisfaction < 12) {
      S.gameOver = 'Intervenção do governo estadual: satisfação do usuário em colapso.';
      S.speed = 0;
    }
  }
}

/** Called once per animation frame. */
export function advance(realMs) {
  if (S.gameOver) return;
  // An open incident holds the clock until the dispatcher decides — or until
  // the real-time deadline applies the standard procedure for them.
  if (S.pending) { events.autoResolveIfLate(); return; }
  const mult = speedMult();
  if (!mult) return;
  let remaining = Math.min(MAX_FRAME, (realMs / 1000) * mult / 60);
  let guard = 0;
  while (remaining > 1e-6 && guard++ < 64) {
    const dt = Math.min(MAX_STEP, remaining);
    step(dt);
    remaining -= dt;
  }
}
