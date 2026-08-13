// Individual passenger agents. Each one has a real origin, destination and
// route, and makes its own transfer decisions. They are never drawn on the map —
// they show up as platform crowds, train loads and money.

import { S } from './state.js';
import { firstHop, ARRIVE, WALK } from '../core/routing.js';
import { waitEstFor, lineCapacityPerHour } from './state.js';

export const QUEUED = 0, ONBOARD = 1, WALKING = 2, FREE = 3;

const PATIENCE_MIN = 26, PATIENCE_MAX = 68;

const pool = [];
const free = [];
export const walkers = [];
// `alive` counts agents; `people` counts the passengers they stand for.
export const stats = { alive: 0, spawned: 0, completed: 0, abandoned: 0, people: 0 };

function obtain() {
  if (free.length) return pool[free.pop()];
  const p = {
    id: pool.length, o: 0, d: 0, st: 0, state: FREE,
    tSpawn: 0, tQueue: 0, li: -1, dir: 0, qi: -1,
    transfers: 0, paid: false, lastOp: '', walkUntil: 0, ride: 0,
  };
  pool.push(p);
  return p;
}

function release(p) {
  p.state = FREE;
  free.push(p.id);
  stats.alive--; stats.people -= p.w;
}

function queueFor(st, li) {
  const s = S.net.stations[st];
  const qi = s.lines.indexOf(li);
  return qi < 0 ? null : { s, qi };
}

// Head-pointer FIFO helpers: boarding pops thousands of agents per stop, so
// Array#shift on the raw array would dominate the frame.
export function qLen(q) { return q.a.length - q.h; }
/** Real people waiting in this queue, not agents. */
export function qPeople(q) { return q.w; }
export function qPeek(q) { return q.a[q.h]; }
export function qPop(q) {
  const p = q.a[q.h];
  q.w -= p.w;
  q.a[q.h++] = undefined;
  if (q.h > 64 && q.h * 2 > q.a.length) { q.a = q.a.slice(q.h); q.h = 0; }
  return p;
}

// How long it will actually take to get on: the headway wait, plus the time
// needed to clear the queue already standing on that platform. People can see
// a packed platform and pick a different line, which is what spreads load away
// from the worst interchanges.
function accessCost(li, dir, stIdx) {
  const line = S.net.lines[li];
  const base = waitEstFor(line);
  if (!(base < Infinity)) return Infinity;
  const s = S.net.stations[stIdx];
  const qi = s.lines.indexOf(li);
  if (qi < 0) return Infinity;
  const q = s.q[qi][dir];
  const ahead = q.w;
  if (ahead < 1) return base;
  const perMin = lineCapacityPerHour(line) / 60;
  return base + (perMin > 0 ? Math.min(45, ahead / perMin) : 45);
}

/** Put a passenger on the right platform, or finish/abandon the trip. */
export function place(p, now) {
  const st = p.st;
  if (st === p.d) return complete(p, now);
  const hop = firstHop(S.net, S.graph, S.tables, st, p.d, accessCost);
  if (!hop || hop.kind === ARRIVE) {
    if (!hop) return abandon(p, now, true);
    return complete(p, now);
  }
  if (hop.kind === WALK) {
    p.state = WALKING;
    p.walkUntil = now + hop.mins;
    p.nextSt = hop.toSt;
    walkers.push(p);
    return;
  }
  const q = queueFor(st, hop.li);
  if (!q) return abandon(p, now, true);
  p.state = QUEUED;
  p.li = hop.li;
  p.dir = hop.dir;
  p.qi = q.qi;
  p.tQueue = now;
  const queue = q.s.q[q.qi][hop.dir];
  queue.a.push(p);
  queue.w += p.w;
  q.s.waiting++;
}

export function spawn(o, d, now) {
  if (o === d) return;
  const p = obtain();
  p.o = o; p.d = d; p.st = o;
  p.tSpawn = now; p.transfers = 0; p.paid = false; p.lastOp = ''; p.denied = false;
  p.w = sampleWeight();
  p.patience = PATIENCE_MIN + S.rng() * (PATIENCE_MAX - PATIENCE_MIN);
  stats.alive++; stats.spawned++; stats.people += p.w;
  place(p, now);
}

/**
 * How many real people this agent stands for. The mean is exactly the sampling
 * scale, so every total is unbiased and the calibration is untouched, but an
 * individual agent is a group of a different size — which is what real groups
 * are. With one fixed weight for everybody, a platform count could only ever be
 * a multiple of twenty and moved in visible jumps of twenty; the numbers looked
 * quantised because they were.
 */
function sampleWeight() {
  const k = S.agentScaleLive;
  const m = Math.round(k / 2);
  return m > 0 ? k - m + S.rng.int(2 * m + 1) : k;
}

// All finance and ridership counters are kept in REAL passengers, summed over
// the weight each agent carries.
export function complete(p, now) {
  const k = p.w;
  const dur = now - p.tSpawn;
  const f = S.finance.today;
  f.pax += k;
  f.paxMin += dur * k;
  stats.completed++;
  release(p);
}

export function abandon(p, now, unreachable = false) {
  const f = S.finance.today;
  // The reputation cost of people giving up is charged once a day, from the
  // abandonment ratio, rather than per agent — see economy.updateSatisfaction.
  f.abandoned += p.w;
  if (unreachable) f.unreachable += p.w;
  stats.abandoned++;
  release(p);
}

/** Charge the gate fare on first boarding, plus any interchange surcharge. */
export function charge(p, line) {
  const k = p.w;
  const f = S.finance.today;
  const op = line.kind === 'cptm' ? 'cptm' : 'metro';
  if (!p.paid) {
    p.paid = true;
    f.farebox += S.fare.base * S.fare.yieldFactor * k;
    f.boardings += k;
  } else {
    f.transfers += k;
    if (S.fare.integration > 0 && p.lastOp && p.lastOp !== op) {
      f.farebox += S.fare.integration * S.fare.yieldFactor * k;
    }
  }
  p.lastOp = op;
}

/** Advance passengers walking between platforms / linked stations. */
export function stepWalkers(now) {
  for (let i = walkers.length - 1; i >= 0; i--) {
    const p = walkers[i];
    if (now >= p.walkUntil) {
      walkers[i] = walkers[walkers.length - 1];
      walkers.pop();
      p.st = p.nextSt;
      place(p, now);
    }
  }
}

/** Drop people who have waited past their patience. Oldest sit at the head. */
export function sweepQueues(now) {
  const stations = S.net.stations;
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    for (let li = 0; li < s.q.length; li++) {
      for (let d = 0; d < 2; d++) {
        const q = s.q[li][d];
        let removed = 0;
        while (qLen(q) && now - qPeek(q).tQueue > qPeek(q).patience) {
          abandon(qPop(q), now);
          removed++;
          s.abandoned++;
        }
        if (removed) s.waiting -= removed;
      }
    }
  }
}

/**
 * Refresh the per-station live figures the map draws: how many people are on
 * the platforms and how long the person at the front of the worst queue has
 * been standing there. Also re-derives `waiting` from the queues themselves, so
 * the displayed crowd can never drift from the simulation.
 */
let sampleAcc = 1e9;

export function sampleStations(now, dt = 0) {
  // Walking every queued agent is the only way to get the real mean — the
  // head-of-queue age overstates it by about a factor of two — but it is only
  // worth doing a few times a simulated minute.
  sampleAcc += dt;
  if (sampleAcc < 0.2) return;
  sampleAcc = 0;

  const stations = S.net.stations;
  let worstAll = 0, totalAll = 0, weighted = 0, peopleAll = 0;
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    let n = 0, worst = 0, sum = 0, people = 0;
    for (let li = 0; li < s.q.length; li++) {
      for (let d = 0; d < 2; d++) {
        const q = s.q[li][d];
        const arr = q.a;
        people += q.w;
        for (let j = q.h; j < arr.length; j++) {
          const age = now - arr[j].tQueue;
          sum += age;
          n++;
          if (age > worst) worst = age;
        }
      }
    }
    s.waiting = n;
    s.people = people;
    s.headWait = worst;                       // longest anyone here has waited
    s.wait = n > 0 ? sum / n : 0;             // what the typical person here has waited
    totalAll += n;
    peopleAll += people;
    weighted += sum;
    if (worst > worstAll) worstAll = worst;
  }
  S.live = {
    waiting: peopleAll,
    worstWait: worstAll,
    nowWait: totalAll > 0 ? weighted / totalAll : 0,
  };
}

export function clearAll() {
  for (const s of S.net.stations) {
    for (const q of s.q) { q[0].a = []; q[0].h = 0; q[1].a = []; q[1].h = 0; }
    s.waiting = 0;
  }
  walkers.length = 0;
  for (const p of pool) if (p.state !== FREE) release(p);
}

export function poolSize() { return pool.length; }

/** Drop every agent and forget the pool — used when a new campaign starts. */
export function resetPool() {
  pool.length = 0;
  free.length = 0;
  walkers.length = 0;
  stats.alive = 0; stats.spawned = 0; stats.completed = 0; stats.abandoned = 0; stats.people = 0;
}
