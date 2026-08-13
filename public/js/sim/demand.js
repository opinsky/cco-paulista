// Demand generation: a gravity model over the real station weights, shaped by
// time of day, day of week, weather, fare and how much people trust the system.

import { S } from './state.js';
import { spawn } from './passengers.js';
import { computeRoutes } from '../core/routing.js';

const BASE_WEEKDAY_TRIPS = 6_200_000;   // Metrô ≈ 4,0 mi + CPTM ≈ 2,2 mi por dia útil
const FARE_REFERENCE = 5.20;
const FARE_ELASTICITY = -0.32;
const BETA = 21;                        // minutes; trip-length decay

// Share of the day's trips starting in each hour.
const PROFILE_WEEK = [0.002, 0.001, 0.001, 0.002, 0.010, 0.045, 0.085, 0.105, 0.095, 0.060,
  0.042, 0.040, 0.045, 0.042, 0.040, 0.045, 0.060, 0.095, 0.100, 0.065, 0.040, 0.028, 0.018, 0.010];
const PROFILE_SAT = [0.004, 0.003, 0.002, 0.002, 0.008, 0.020, 0.035, 0.050, 0.060, 0.070,
  0.075, 0.078, 0.075, 0.070, 0.065, 0.060, 0.058, 0.055, 0.050, 0.045, 0.038, 0.030, 0.024, 0.015];
const PROFILE_SUN = [0.006, 0.004, 0.003, 0.002, 0.006, 0.014, 0.022, 0.032, 0.045, 0.060,
  0.070, 0.078, 0.080, 0.076, 0.072, 0.068, 0.064, 0.060, 0.055, 0.048, 0.040, 0.032, 0.026, 0.017];

export const HOME_WORK = 0, WORK_HOME = 1, OTHER = 2;

const M = [null, null, null];  // per regime: { originCdf, destCdf: [Float32Array] }
let popCdf = null;             // residence-weighted origin sampler (for events)
let attrCdf = null;            // job/attraction-weighted sampler

function norm(p) {
  const s = p.reduce((a, b) => a + b, 0);
  return p.map((v) => v / s);
}
const PW = norm(PROFILE_WEEK), PS = norm(PROFILE_SAT), PU = norm(PROFILE_SUN);

function cdfFrom(weights) {
  const c = new Float32Array(weights.length);
  let acc = 0;
  for (let i = 0; i < weights.length; i++) { acc += weights[i]; c[i] = acc; }
  if (acc > 0) for (let i = 0; i < c.length; i++) c[i] /= acc;
  return c;
}

function pick(cdf, r) {
  let lo = 0, hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cdf[mid] < r) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Best travel-time impedance between two stations under the current routes. */
function impedance(o, d) {
  const t = S.tables[d];
  let best = Infinity;
  for (const n of S.net.stations[o].nodes) if (t.dist[n] < best) best = t.dist[n];
  return best;
}

// Latent demand for the complete network, used as the denominator for coverage.
// Computed once against a hypothetical fully-open network so that closing lines
// (a strike, or tutorial mode running only Linha 1) reduces the trips that get
// generated instead of dumping the whole city onto what is left.
let referenceWeight = null;

function totalGravityWeight(tables) {
  const st = S.net.stations;
  let total = 0;
  for (let o = 0; o < st.length; o++) {
    const push = (st[o].attr + st[o].prod) * 0.5;
    for (let d = 0; d < st.length; d++) {
      if (d === o) continue;
      const t = tables[d];
      let imp = Infinity;
      for (const nd of st[o].nodes) if (t.dist[nd] < imp) imp = t.dist[nd];
      if (!(imp < Infinity)) continue;
      total += push * Math.pow((st[d].attr + st[d].prod) * 0.5, 0.85) * Math.exp(-imp / BETA);
    }
  }
  return total;
}

function calibrateReference() {
  const full = computeRoutes(S.net, S.graph, {
    segMin: (li, seg) => S.net.lines[li].segMin[seg],
    waitEst: () => 2.5,
  });
  referenceWeight = totalGravityWeight(full);
}

/** Rebuild the origin/destination samplers. Called after routes change. */
export function rebuildMatrices() {
  const st = S.net.stations;
  const n = st.length;
  popCdf = cdfFrom(st.map((s) => s.prod));
  attrCdf = cdfFrom(st.map((s) => s.attr));

  if (referenceWeight === null) calibrateReference();
  S.coverage = Math.max(0, Math.min(1, totalGravityWeight(S.tables) / referenceWeight));

  for (const regime of [HOME_WORK, WORK_HOME, OTHER]) {
    const originW = new Float64Array(n);
    const destCdf = new Array(n);
    for (let o = 0; o < n; o++) {
      const w = new Float64Array(n);
      let sum = 0;
      for (let d = 0; d < n; d++) {
        if (d === o) continue;
        const imp = impedance(o, d);
        if (!(imp < Infinity)) continue;
        const pullBase = regime === HOME_WORK ? st[d].attr
          : regime === WORK_HOME ? st[d].prod
            : (st[d].attr + st[d].prod) * 0.5;
        // Sub-linear pull: employment is concentrated, but not as sharply as a
        // raw weight implies, and over-concentrating it makes the evening peak
        // board from half a dozen stations.
        const v = Math.pow(pullBase, 0.85) * Math.exp(-imp / BETA);
        w[d] = v; sum += v;
      }
      destCdf[o] = cdfFrom(Array.from(w));
      const push = regime === HOME_WORK ? st[o].prod
        : regime === WORK_HOME ? st[o].attr
          : (st[o].attr + st[o].prod) * 0.5;
      originW[o] = sum > 0 ? push : 0;
    }
    M[regime] = { originCdf: cdfFrom(Array.from(originW)), destCdf };
  }
}

function profileFor(dow) {
  if (dow === 6) return PS;
  if (dow === 0) return PU;
  return PW;
}

export function dayVolumeFactor(dow, holiday) {
  if (holiday) return 0.44;
  if (dow === 6) return 0.55;
  if (dow === 0) return 0.36;
  if (dow === 5) return 1.02;   // Friday runs a touch heavier
  return 1.0;
}

/** Mix of trip purposes at a given hour — commuters out, commuters back, everything else. */
export function regimeShares(hour) {
  const amPeak = Math.exp(-Math.pow((hour - 7.3) / 1.9, 2));
  const pmPeak = Math.exp(-Math.pow((hour - 18.0) / 2.1, 2));
  const hw = 0.10 + 0.72 * amPeak;
  const wh = 0.10 + 0.72 * pmPeak;
  const other = Math.max(0.08, 1 - hw - wh);
  const t = hw + wh + other;
  return [hw / t, wh / t, other / t];
}

/** Trips per minute across the whole network, right now. */
export function currentRate(hour, dow, ctx) {
  const prof = profileFor(dow)[Math.min(23, Math.max(0, Math.floor(hour)))];
  const daily = BASE_WEEKDAY_TRIPS * dayVolumeFactor(dow, ctx.holiday);
  const fareMult = Math.pow(Math.max(0.5, S.fare.base / FARE_REFERENCE), FARE_ELASTICITY);
  const trustMult = 0.86 + 0.28 * (S.ops.satisfaction / 100);
  return (daily * prof / 60) * fareMult * trustMult * ctx.weatherMult * ctx.eventMult * (S.coverage ?? 1);
}

export function spawnBase(agents, hour, now) {
  const shares = regimeShares(hour);
  const rng = S.rng;
  for (let i = 0; i < agents; i++) {
    const r = rng();
    const regime = r < shares[0] ? HOME_WORK : r < shares[0] + shares[1] ? WORK_HOME : OTHER;
    const m = M[regime];
    const o = pick(m.originCdf, rng());
    const d = pick(m.destCdf[o], rng());
    if (o !== d) spawn(o, d, now);
  }
}

/** Event traffic: one end of the trip is pinned to a venue station. */
export function spawnToward(destSt, agents, now) {
  for (let i = 0; i < agents; i++) {
    const o = pick(popCdf, S.rng());
    if (o !== destSt) spawn(o, destSt, now);
  }
}

export function spawnAwayFrom(origSt, agents, now) {
  for (let i = 0; i < agents; i++) {
    const d = pick(S.rng() < 0.75 ? popCdf : attrCdf, S.rng());
    if (d !== origSt) spawn(origSt, d, now);
  }
}
