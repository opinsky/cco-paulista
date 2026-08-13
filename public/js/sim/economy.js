// The P&L. Revenue is farebox + non-fare + public subsidy; costs are energy,
// crew, maintenance, station operations, rolling-stock leasing and overhead.
// The default settings sit close to break-even on purpose.

import { S, blankDay, dateOf, log } from './state.js';

export const RATES = {
  energyPerCarKm: { metro: 2.30, cptm: 2.60, monorail: 1.85 },
  maintPerCarKm: { metro: 3.10, cptm: 3.40, monorail: 2.60 },
  crewPerTrainHour: 1600,     // drivers, controllers, security, allocated
  stationPerDay: 16_000,
  adminPerDay: 3_200_000,
  nonfarePerBoarding: 0.55,   // retail, advertising, naming rights
};

const prev = { fare: 0, pax: 0, boardings: 0 };

let openCache = { key: '', n: 0 };
function countOpenStations() {
  const key = S.net.lines.map((l) => (l.locked ? '0' : '1')).join('');
  if (key === openCache.key) return openCache.n;
  let n = 0;
  for (const s of S.net.stations) {
    if (s.lines.some((li) => !S.net.lines[li].locked)) n++;
  }
  openCache = { key, n };
  return n;
}

export function resetAccruals() {
  prev.fare = 0; prev.pax = 0; prev.boardings = 0;
  for (const l of S.net.lines) { l.dayCarKm = 0; l.dayTrainH = 0; l.prevCarKm = 0; l.prevTrainH = 0; }
}

export function tick(dt) {
  const f = S.finance.today;
  const w = S.ops.wageIndex;

  let energy = 0, maint = 0, crew = 0;
  for (const line of S.net.lines) {
    const dKm = (line.dayCarKm || 0) - (line.prevCarKm || 0);
    const dH = (line.dayTrainH || 0) - (line.prevTrainH || 0);
    line.prevCarKm = line.dayCarKm || 0;
    line.prevTrainH = line.dayTrainH || 0;
    energy += dKm * RATES.energyPerCarKm[line.kind];
    maint += dKm * RATES.maintPerCarKm[line.kind];
    crew += dH * RATES.crewPerTrainHour * w;
  }

  // Locked lines (tutorial mode) are not yours yet: no rolling stock to lease,
  // no stations to staff, and a proportionally smaller head office.
  const frac = dt / 1440;
  const openStations = countOpenStations();
  const share = openStations / S.net.stations.length;
  const stationOpex = openStations * RATES.stationPerDay * Math.pow(w, 0.6) * frac;
  const admin = RATES.adminPerDay * Math.pow(w, 0.35) * (0.10 + 0.90 * share) * frac;
  let lease = 0;
  for (const line of S.net.lines) {
    if (line.locked) continue;
    lease += line.fleetOwned * line.svc.cars * line.stock.leasePerCarDay * frac;
  }

  f.energy += energy; f.maint += maint; f.crew += crew;
  f.stationOpex += stationOpex; f.admin += admin; f.lease += lease;

  const dFare = f.farebox - prev.fare;
  const dPax = f.pax - prev.pax;
  const dBoard = f.boardings - prev.boardings;
  prev.fare = f.farebox; prev.pax = f.pax; prev.boardings = f.boardings;

  const nonfare = dBoard * RATES.nonfarePerBoarding;
  const subsidy = dPax * S.fare.subsidyPerPax;
  f.nonfare += nonfare; f.subsidy += subsidy;

  S.finance.cash += dFare + nonfare + subsidy - energy - maint - crew - stationOpex - admin - lease;
}

export function totals(d) {
  const revenue = d.farebox + d.nonfare + d.subsidy;
  const cost = d.energy + d.maint + d.crew + d.stationOpex + d.admin + d.lease + d.penalties;
  return { revenue, cost, result: revenue - cost };
}

/** Regulator penalties for a bad day, then roll the books over. */
export function closeDay() {
  const f = S.finance.today;
  const deniedRatio = f.boardings > 0 ? f.denied / (f.boardings + f.denied) : 0;
  const punctual = f.onTime + f.offTime > 0 ? f.onTime / (f.onTime + f.offTime) : 1;
  let fine = 0;
  if (deniedRatio > 0.12) fine += (deniedRatio - 0.12) * 22_000_000;
  if (punctual < 0.88) fine += (0.88 - punctual) * 14_000_000;
  if (fine > 0) {
    f.penalties += fine;
    S.finance.cash -= fine;
    log('warn', `Multa regulatória de ${(fine / 1e6).toFixed(1)} mi por desempenho abaixo do contrato.`);
  }

  const t = totals(f);
  const rec = {
    day: S.day, date: dateOf(S.day),
    ...f, ...t,
    punctuality: punctual * 100,
    satisfaction: S.ops.satisfaction,
    avgWait: f.waitSamples > 0 ? f.waitMin / f.waitSamples : 0,
    avgCrowd: f.crowdSamples > 0 ? f.crowdSum / f.crowdSamples : 0,
    cash: S.finance.cash,
    weather: S.today?.weather?.baseCode,
  };
  S.finance.history.push(rec);
  if (S.finance.history.length > 400) S.finance.history.shift();

  S.finance.today = blankDay();
  resetAccruals();
  return rec;
}

/** Long-run reputation: riders remember waits, crowding and reliability. */
export function updateSatisfaction(dt) {
  const f = S.finance.today;
  const wait = f.waitSamples > 0 ? f.waitMin / f.waitSamples : 4;
  const crowd = f.crowdSamples > 0 ? f.crowdSum / f.crowdSamples : 0.5;
  const punctual = f.onTime + f.offTime > 0 ? f.onTime / (f.onTime + f.offTime) : 1;

  const givenUp = f.pax + f.abandoned > 0 ? f.abandoned / (f.pax + f.abandoned) : 0;

  // Target score the current service quality deserves, itemised so the meter
  // can show which of the five things riders are actually unhappy about.
  const parts = {
    wait: Math.max(0, wait - 3.5) * 4.2,
    crowd: Math.max(0, crowd - 0.72) * 85,
    punctual: (1 - punctual) * 55,
    givenUp: givenUp * 90,
    fare: Math.max(0, S.fare.base - 5.2) * 3.4,
  };
  let target = 100 - parts.wait - parts.crowd - parts.punctual - parts.givenUp - parts.fare;
  target = Math.max(0, Math.min(100, target));
  S.ops.breakdown = parts;
  S.ops.avgWait = wait;

  const k = 1 - Math.exp(-dt / 900);   // ~15 sim-hour time constant
  S.ops.satisfaction += (target - S.ops.satisfaction) * k;
  S.ops.punctuality = punctual * 100;
  S.ops.crowdIndex = crowd;
  // Distinguish "nobody has boarded yet today" from "the wait is genuinely 4 min".
  S.ops.hasWaitData = f.waitSamples > 0;
  S.ops.reputation += ((S.ops.satisfaction - 50) / 50 * 20 + 50 - S.ops.reputation) * (1 - Math.exp(-dt / 4000));
}
