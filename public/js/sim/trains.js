// Train movement, dwell and boarding. Dwell grows with passenger flow, which is
// what makes overloaded lines bunch and fall apart instead of degrading neatly.

import { S, inService, lineCycleMin, lineHeadway, lineMinSep, lineTurnaround } from './state.js';
import { RIDE } from '../core/routing.js';
import { charge, complete, place, qLen, qPop, ONBOARD } from './passengers.js';

const RUN = 0, DWELL = 1, HELD = 2;
export const TRAIN_STATE = { RUN, DWELL, HELD };

function segTime(line, seg) {
  return line.segMin[seg] / Math.max(0.05, line.speedFactor);
}

function stopDwell(line) { return line.stock.dwellBase + 0.12; }

/** Phase (minutes into a full round trip) -> physical position. */
function posFromPhase(line, phase) {
  const n = line.stops.length;
  const cyc = lineCycleMin(line);
  phase = ((phase % cyc) + cyc) % cyc;
  const dw = stopDwell(line);
  let half = 0;
  for (let i = 0; i < n - 1; i++) half += segTime(line, i) + dw;

  if (phase < half) {
    let acc = 0;
    for (let i = 0; i < n - 1; i++) {
      const st = segTime(line, i);
      if (phase < acc + st) return { dir: 0, stop: i, pos: (phase - acc) / st, state: RUN, dwellLeft: 0 };
      acc += st;
      if (phase < acc + dw) return { dir: 0, stop: i + 1, pos: 0, state: DWELL, dwellLeft: acc + dw - phase };
      acc += dw;
    }
    return { dir: 1, stop: n - 1, pos: 0, state: DWELL, dwellLeft: 0.2 };
  }
  phase -= half;
  const turn = lineTurnaround(line);
  if (phase < turn) {
    return { dir: 1, stop: n - 1, pos: 0, state: DWELL, dwellLeft: turn - phase };
  }
  phase -= turn;
  if (phase < half) {
    let acc = 0;
    for (let i = n - 1; i > 0; i--) {
      const st = segTime(line, i - 1);
      if (phase < acc + st) return { dir: 1, stop: i, pos: (phase - acc) / st, state: RUN, dwellLeft: 0 };
      acc += st;
      if (phase < acc + dw) return { dir: 1, stop: i - 1, pos: 0, state: DWELL, dwellLeft: acc + dw - phase };
      acc += dw;
    }
  }
  return { dir: 0, stop: 0, pos: 0, state: DWELL, dwellLeft: 0.3 };
}

function makeTrain(line, phase) {
  const p = posFromPhase(line, phase);
  return {
    id: line.id + '-' + (line.nextTrainId++),
    li: line.li, cars: line.svc.cars,
    dir: p.dir, stop: p.stop, pos: p.pos, state: p.state, dwellLeft: p.dwellLeft,
    onboard: [], withdraw: false, lastFlow: 0, load: 0,
    // Whether this is a reserve pulled out of the yard on top of the roster.
    extra: false, extraLeft: 0, berth: -1,
  };
}

/**
 * How often the yard puts another train onto the line: at the service headway,
 * not as fast as the throat could physically manage. A yard sits at one point on
 * the line, so trains released back to back leave in a convoy and stay in one —
 * the model's regulation holds trains that are too close but has no way to fill
 * a gap, so a bad initial spacing survives the entire day.
 */
function releaseGap(line) {
  const hw = lineHeadway(line);
  return Math.max(lineMinSep(line) * 0.6, isFinite(hw) ? hw : 1);
}

/**
 * Minutes before the first passenger train that pull-out begins. Releasing a
 * full roster at headway spacing takes one round trip by definition — the last
 * train out leaves as the first one comes back — so the yard starts a cycle and
 * a little ahead of opening. Every line's window falls after midnight closing,
 * the earliest being Linha 7 at about 01:51.
 */
export function pulloutLead(line) {
  return lineCycleMin(line) + 10;
}

/** Whether the yard should have stock out on the line at all right now. */
export function pulloutActive(line, t) {
  if (line.locked || !line.svc.active) return false;
  const h = t / 60;
  const start = line.svc.first - pulloutLead(line) / 60;
  // Guard the wrap in case a player programmes a first train early enough that
  // pull-out would begin before midnight.
  if (start < 0) return h < line.svc.last || h >= 24 + start;
  return h >= start && h < line.svc.last;
}

/**
 * Which way a train faces as it leaves the yard. From a yard at the end of the
 * line there is only one answer; from one partway along it, stock fans out both
 * ways, so the throat alternates.
 */
function depotDir(line) {
  const d = line.depot;
  if (d.stop === 0) return 0;
  if (d.stop === line.stops.length - 1) return 1;
  d.alt = 1 - (d.alt || 0);
  return d.alt;
}

/** What `depotDir` will return next, without consuming the alternation. */
function nextDepotDir(line) {
  const d = line.depot;
  if (d.stop === 0) return 0;
  if (d.stop === line.stops.length - 1) return 1;
  return 1 - (d.alt || 0);
}

/** Minutes a train spends shunting between a yard road and the station. */
export const SHUNT_MIN = 2;

/** The lowest stabling road not already spoken for. */
function freeSlot(line) {
  const used = new Set(line.depot.slots);
  for (const m of line.depot.moving) if (m.dir === 'in') used.add(m.slot);
  let i = 0;
  while (used.has(i)) i++;
  return i;
}

/** Stand a train on a road — a delivery from the lessor, or the day's end. */
export function parkTrain(line) {
  line.depot.slots.push(freeSlot(line));
}

/**
 * How many stops a train still has to run before it reaches its own yard,
 * without turning round first. A train heading away from the yard has to go to
 * the far end and come back, so it counts as much further off.
 */
function stopsToDepot(line, t) {
  const d = line.depot.stop, n = line.stops.length;
  // Strictly ahead of it, not level with it. A train standing at the yard's own
  // station has already berthed there and turned; it is on its way out, and its
  // next arrival is a whole lap away. Reading that as "zero stops to go" made it
  // look like the best candidate every time, so a cut in the target picked the
  // train that had just left and nothing reached the yard for a full cycle.
  if (t.dir === 0) {
    if (d > t.stop) return d - t.stop;
    return (n - 1 - t.stop) + (n - 1 - d);        // out to the end, then back
  }
  if (d < t.stop) return t.stop - d;
  return t.stop + d;
}

/** Take a train off a road and off the books, for a return to the lessor. */
export function unparkTrain(line) {
  if (line.depot.slots.length === 0) return false;
  line.depot.slots.pop();
  return true;
}

/**
 * Start one train moving out of the yard. It leaves its road at once but does
 * not reach the platform for SHUNT_MIN minutes, so it is visibly out in the
 * throat rather than appearing at the buffer stop. Every release is delayed by
 * the same amount, so the headway spacing the pull-out depends on is preserved.
 */
export function releaseFromDepot(line, now, { extra = false, minutes = 0, slot: want = null } = {}) {
  const d = line.depot;
  if (!d || d.slots.length === 0) return null;
  let slot;
  if (want == null) {
    slot = d.slots.pop();
  } else {
    // A specific train, picked off its road by the dispatcher.
    const i = d.slots.indexOf(want);
    if (i < 0) return null;
    d.slots.splice(i, 1);
    slot = want;
  }
  const move = { dir: 'out', slot, t: 0, cars: line.svc.cars, load: 0, extra, minutes };
  d.moving.push(move);
  d.lastRelease = now;
  return move;
}

/** A train that has reached its own yard leaves the line and heads for a road. */
function beginStabling(line, train) {
  line.depot.moving.push({
    dir: 'in', slot: freeSlot(line), t: 0, cars: train.cars, load: train.load,
  });
}

/** What a completed pull-out becomes: a train in service at the yard station. */
function arriveFromYard(line, move, now) {
  const train = {
    id: line.id + (move.extra ? '-R' : '-') + (line.nextTrainId++),
    li: line.li, cars: move.cars,
    dir: depotDir(line), stop: line.depot.stop, pos: 0, state: DWELL, dwellLeft: 0.2,
    onboard: [], withdraw: false, lastFlow: 0, load: 0,
    extra: move.extra, extraLeft: move.minutes,
  };
  line.trains.push(train);
  handleStop(line, train, now);
  return train;
}

/** Advance everything shunting in the yard throat. */
function stepYard(line, dt, now, occ) {
  const d = line.depot;
  for (let i = d.moving.length - 1; i >= 0; i--) {
    const m = d.moving[i];
    m.t += dt / SHUNT_MIN;
    if (m.t < 1) continue;
    m.t = 1;
    if (m.dir === 'in') { d.moving.splice(i, 1); d.slots.push(m.slot); continue; }
    // The platform it is booked into may still be occupied. Wait on the lead
    // rather than materialising on top of whatever is standing there.
    const key = platformKey(line, d.stop, nextDepotDir(line));
    if (occ[key] >= platformCap(line, d.stop)) continue;
    occ[key]++;
    d.moving.splice(i, 1);
    arriveFromYard(line, m, now);
  }
}

/** Take every train off the line and stable it. Stock is never destroyed. */
export function stableAll(line) {
  const d = line.depot;
  if (!d) { line.trains.length = 0; return; }
  const n = line.trains.length + d.moving.length;
  line.trains.length = 0;
  d.moving.length = 0;
  for (let i = 0; i < n; i++) d.slots.push(freeSlot(line));
  d.lastRelease = -999;
}

/**
 * Whether the yard throat is clear to send another train. The clock is minutes
 * into the current day and wraps at midnight, so the elapsed time since the last
 * release goes negative across the roll — which would otherwise hold the gate
 * shut until the clock caught back up, and the line would open with no trains.
 */
function throatClear(line, now) {
  const since = now - line.depot.lastRelease;
  return since < 0 || since >= releaseGap(line);
}

/**
 * Cumulative running time to each stop, in each direction. Rebuilt once per
 * scan rather than cached against speedFactor, which drifts every tick with the
 * weather — this way `progressMin` is a lookup instead of a walk of the line.
 */
export function buildProgressCache(line) {
  const n = line.stops.length;
  if (!line.cumF || line.cumF.length !== n) {
    line.cumF = new Float64Array(n);
    line.cumB = new Float64Array(n);
  }
  const dw = stopDwell(line);
  line.cumF[0] = 0;
  for (let i = 1; i < n; i++) line.cumF[i] = line.cumF[i - 1] + segTime(line, i - 1) + dw;
  line.cumB[n - 1] = 0;
  for (let i = n - 2; i >= 0; i--) line.cumB[i] = line.cumB[i + 1] + segTime(line, i) + dw;
}

/**
 * How far along its current run a train is, in minutes. Trains heading the same
 * way sort by this, so the gap between two of them is directly comparable to the
 * line's headway — which is what makes bunching measurable. Requires a current
 * `buildProgressCache(line)`.
 */
export function progressMin(line, t) {
  if (t.dir === 0) {
    let acc = line.cumF[t.stop];
    if (t.state === RUN && t.stop < line.segMin.length) acc += segTime(line, t.stop) * t.pos;
    return acc;
  }
  let acc = line.cumB[t.stop];
  if (t.state === RUN && t.stop > 0) acc += segTime(line, t.stop - 1) * t.pos;
  return acc;
}

export function capacityAgents(train, line) {
  return (train.cars * line.stock.carCap) / S.agentScaleLive;
}

/**
 * Fill a line's whole roster at once, evenly spaced. Used only for the handover
 * on day zero, where the player inherits a railway that is already running
 * rather than an empty one an hour before the first train.
 */
export function distributeTrains(line) {
  stableAll(line);
  const n = Math.min(line.svc.trains, line.depot ? line.depot.held : line.svc.trains);
  if (!n) return;
  const cyc = lineCycleMin(line);
  for (let i = 0; i < n; i++) line.trains.push(makeTrain(line, (i * cyc) / n));
  if (line.depot) line.depot.slots.splice(0, n);
  // Seeded stock standing at a terminus needs a road assigned, or two of them
  // share one and are drawn on the same spot until the first turns.
  for (const t of line.trains) {
    if (isTerminusStop(line, t.stop)) t.berth = pickBerth(line, t.stop, t);
  }
  if (line.lastArrival) { line.lastArrival.fill(-999); line.lastDeparture.fill(-999); }
}

function dumpTrain(train, now) {
  for (const p of train.onboard) {
    p.st = S.net.lines[train.li].stops[train.stop].idx;
    place(p, now);
  }
  train.onboard.length = 0;
}

function terminusReached(line, train) {
  return (train.dir === 0 && train.stop === line.stops.length - 1) ||
         (train.dir === 1 && train.stop === 0);
}

/**
 * Which platform slot a train occupies. Ordinary stations have one per
 * direction; a terminus has a single track that both directions share, and a
 * train arriving there flips direction as it berths. Keying a terminus by
 * direction therefore hides the train already standing in it from the one
 * coming in behind, and the two end up on the same spot.
 */
function platformKey(line, stop, dir) {
  return isTerminusStop(line, stop) ? stop * 2 : stop * 2 + dir;
}

function isTerminusStop(line, stop) {
  return stop === 0 || stop === line.stops.length - 1;
}

/**
 * How many trains a platform holds. One per direction at an ordinary station;
 * two at a terminus, which is what real terminal layouts provide and what the
 * timetable assumes — turning a train takes 3.5 min against a headway of about
 * 2.2, so a single terminal road could not absorb the service and every line
 * would gridlock at its ends.
 */
function platformCap(line, stop) {
  return isTerminusStop(line, stop) ? 2 : 1;
}

/**
 * How far short of an occupied platform a train stands. At least a decent slice
 * of the segment however short it is, so the waiting train and the one at the
 * platform never draw on top of each other.
 */
function platformStandoff(line, seg) {
  return Math.min(0.35, Math.max(0.12, 0.22 / Math.max(0.25, line.segKm[seg])));
}

/** The separation two trains keep on the open track, as a share of a segment. */
function segGap(line, seg) {
  return Math.min(0.3, 0.22 / Math.max(0.25, line.segKm[seg]));
}

/** How many trains a segment holds at that separation. */
function segCapacity(line, seg) {
  return Math.max(1, Math.floor(1 / segGap(line, seg)));
}

/** How many trains are actually out on each segment, by (stop, direction). */
function markSegments(line) {
  const n = line.stops.length * 2;
  const c = line.segCount && line.segCount.length === n
    ? line.segCount : (line.segCount = new Int16Array(n));
  c.fill(0);
  for (const t of line.trains) {
    if (t.dead || t.pos <= 0.02) continue;      // still standing at a platform
    c[t.stop * 2 + t.dir]++;
  }
  return c;
}

/** Cumulative kilometres from the first stop, built once per line. */
function cumKm(line) {
  if (line.cumKmArr) return line.cumKmArr;
  const a = new Float64Array(line.stops.length);
  for (let i = 1; i < a.length; i++) a[i] = a[i - 1] + line.segKm[i - 1];
  return (line.cumKmArr = a);
}

/** Where a train is along its own direction of travel, in kilometres. */
function trackKm(line, t, cum) {
  const total = cum[cum.length - 1];
  if (t.dir === 0) {
    const seg = Math.min(t.stop, line.segKm.length - 1);
    return cum[t.stop] + (t.stop <= line.segKm.length - 1 ? t.pos * line.segKm[seg] : 0);
  }
  const seg = t.stop - 1;
  return (total - cum[t.stop]) + (seg >= 0 ? t.pos * line.segKm[seg] : 0);
}

/** Metres of separation two trains keep, expressed in kilometres. */
const MIN_SEP_KM = 0.2;

/**
 * Two trains may not stand on the same point of the same track. Measured along
 * the whole direction of travel rather than segment by segment: a queue for a
 * busy station straddles the station behind it, and comparing only within a
 * segment left the train just arriving and the one just departed free to draw
 * on top of each other across the platform between them.
 *
 * A follower that cannot be given its clearance inside its own segment is
 * clamped to the platform it is standing at, which is exactly the behaviour
 * wanted: it waits there until the one ahead has moved on.
 */
function enforceSpacing(line) {
  const cum = cumKm(line);
  const groups = line.spaceGroups || (line.spaceGroups = new Map());
  groups.clear();
  let reclaimed = 0;
  for (const t of line.trains) {
    if (t.dead) continue;
    let a = groups.get(t.dir);
    if (!a) groups.set(t.dir, a = []);
    a.push(t);
  }
  for (const [, arr] of groups) {
    if (arr.length < 2) continue;
    for (const t of arr) t.km = trackKm(line, t, cum);
    arr.sort((a, b) => b.km - a.km);
    for (let i = 1; i < arr.length; i++) {
      const t = arr[i];
      const want = arr[i - 1].km - MIN_SEP_KM;
      if (t.km <= want) continue;
      const seg = t.dir === 0 ? Math.min(t.stop, line.segKm.length - 1) : t.stop - 1;
      const len = seg >= 0 && seg < line.segKm.length ? line.segKm[seg] : 0;
      if (len <= 0) continue;
      const to = Math.max(0, Math.min(t.pos, t.pos - (t.km - want) / len));
      reclaimed += (t.pos - to) * len * t.cars;
      t.pos = to;
      t.km = trackKm(line, t, cum);
    }
  }
  return reclaimed;
}

/** Recompute which platforms are physically occupied right now. */
function markOccupancy(line) {
  const occ = line.occ && line.occ.length === line.stops.length * 2
    ? line.occ : (line.occ = new Int8Array(line.stops.length * 2));
  occ.fill(0);
  for (const t of line.trains) {
    if (t.dead) continue;
    // A platform is not free the instant a train starts rolling: it is free once
    // that train is a separation clear of it. Releasing at the first millimetre
    // let the next train berth while the last one was still half a coach out,
    // which drew as two trains in the same place.
    const seg = t.dir === 0 ? t.stop : t.stop - 1;
    const len = seg >= 0 && seg < line.segKm.length ? line.segKm[seg] : 0;
    if (t.pos * len > MIN_SEP_KM) continue;
    occ[platformKey(line, t.stop, t.dir)]++;
  }
  return occ;
}

/**
 * Which of a terminus's two roads a train berths on. It keeps the side it
 * arrived on where that is free, so an arriving train and one already turned
 * and waiting to depart stand on different tracks instead of on top of each
 * other — the flip of `dir` on arrival is a change of role, not of position.
 */
function pickBerth(line, stop, train) {
  const taken = [false, false];
  for (const t of line.trains) {
    if (t === train || t.dead || t.stop !== stop || t.pos > 0.02) continue;
    if (t.berth === 0 || t.berth === 1) taken[t.berth] = true;
  }
  // Berth on the road it will leave from, not the one it came in on. Keeping
  // the arrival road clear is the whole point: otherwise the next train down
  // that road runs straight over the one standing there.
  const want = 1 - train.dir;
  if (!taken[want]) return want;
  return taken[1 - want] ? want : 1 - want;
}

/**
 * Fill whatever room the train has from the platform queue in its direction.
 * Split out of the stop routine because a train held at a platform keeps its
 * doors open and keeps loading — which is most of the point of holding it.
 */
function boardAt(line, train, stop, now) {
  const nextSeg = train.dir === 0 ? train.stop : train.stop - 1;
  if (nextSeg < 0 || nextSeg >= line.segMin.length || line.blocked.has(nextSeg)) return 0;
  if (train.withdraw) return 0;
  // Stock pulled out ahead of the first passenger train runs empty into place.
  if (!inService(line, S.t)) return 0;
  // Returns real people boarded, not agents: the two differ because each agent
  // carries its own headcount.

  const on = train.onboard;
  const qi = stop.lines.indexOf(line.li);
  const q = stop.q[qi][train.dir];
  let space = Math.floor(capacityAgents(train, line) - on.length);
  let onCount = 0, onPeople = 0;
  while (space > 0 && qLen(q) > 0) {
    const p = qPop(q);
    stop.waiting--;
    p.state = ONBOARD;
    p.li = line.li;
    const f = S.finance.today;
    f.waitMin += (now - p.tQueue) * p.w;
    f.waitSamples += p.w;
    charge(p, line);
    on.push(p);
    space--; onCount++; onPeople += p.w;
  }
  // Only a genuinely full train leaves people behind, and each passenger is
  // counted once no matter how many full trains pass them.
  if (space <= 0) {
    const n = qLen(q);
    for (let i = 0; i < n; i++) {
      const p = q.a[q.h + i];
      if (p.denied) continue;
      p.denied = true;
      line.stats.denied += p.w;
      S.finance.today.denied += p.w;
    }
  }
  stop.boarded += onPeople;
  line.stats.boardings += onPeople;
  return onPeople;
}

function handleStop(line, train, now) {
  const stop = line.stops[train.stop];
  const node = line.nodeIds[train.stop];
  const atTerminus = terminusReached(line, train);
  const isTerminus = atTerminus;

  // --- alighting -----------------------------------------------------------
  let off = 0, offPeople = 0;
  const on = train.onboard;
  for (let i = on.length - 1; i >= 0; i--) {
    const p = on[i];
    let leave = isTerminus;
    if (!leave) {
      if (p.d === stop.idx) leave = true;
      else {
        const t = S.tables[p.d];
        leave = !(t.via[node] === RIDE && t.dir[node] === train.dir);
      }
    }
    if (leave) {
      on[i] = on[on.length - 1];
      on.pop();
      off++; offPeople += p.w;
      if (p.d === stop.idx) complete(p, now);
      else { p.st = stop.idx; place(p, now); }
    }
  }

  // A terminus turns here: flip now so the train boards for its next run.
  // Brás, Luz and Barra Funda are terminals for some lines and interchanges for
  // others, so skipping boarding at terminals would strand real transfers.
  train.berth = isTerminusStop(line, train.stop) ? pickBerth(line, train.stop, train) : -1;
  if (isTerminus) train.dir = 1 - train.dir;

  // --- boarding ------------------------------------------------------------
  const onPeople = boardAt(line, train, stop, now);
  stop.alighted += offPeople;

  // --- dwell ---------------------------------------------------------------
  const flow = onPeople + offPeople;
  const doors = train.cars * 4;
  train.lastFlow = flow;
  let dwell = stopDwell(line) + (flow / doors) * 0.022;
  if (isTerminus) dwell += lineTurnaround(line);

  // Headway regulation: a train running tight on the one ahead is held back so
  // the pair does not bunch into a platoon and leave a gap behind them.
  const key = platformKey(line, train.stop, train.dir);
  const target = lineHeadway(line);
  if (!isTerminus && isFinite(target) && line.lastDeparture) {
    const gap = now - line.lastDeparture[key];
    const floor = target * 0.62;
    if (gap < floor) dwell += Math.min(1.6, floor - gap);
  }
  train.dwellLeft = Math.min(7, dwell);
  train.state = DWELL;
  if (line.lastDeparture) line.lastDeparture[key] = now + train.dwellLeft;

  // Load factor + headway regularity, for the satisfaction model.
  const cap = capacityAgents(train, line);
  train.load = cap > 0 ? on.length / cap : 0;
  const f = S.finance.today;
  f.crowdSum += train.load; f.crowdSamples++;
  line.stats.loadSum += train.load; line.stats.loadN++;
  if (train.load > line.stats.loadPeak) line.stats.loadPeak = train.load;

  const gap = now - line.lastArrival[key];
  if (line.lastArrival[key] > -900 && isFinite(target)) {
    if (gap > target * 1.75 + 1.5) f.offTime++; else f.onTime++;
  }
  line.lastArrival[key] = now;

  // A train coming off service runs to its own yard and is put away there. It
  // is not retired at whatever terminus it happens to reach, and it is never
  // simply deleted — the fleet is a fixed number of physical trains.
  if (train.withdraw && train.stop === line.depot.stop) train.dead = true;
}

function ensureTimetables(line) {
  const n = line.stops.length * 2;
  if (!line.lastArrival || line.lastArrival.length !== n) {
    line.lastArrival = new Float64Array(n).fill(-999);
    line.lastDeparture = new Float64Array(n).fill(-999);
  }
}

export function stepLine(line, dt, now) {
  ensureTimetables(line);
  stepYard(line, dt, now, markOccupancy(line));
  const running = inService(line, S.t);
  // Stock may be out on the line from an hour before the first passenger train
  // until the last one, which is the window the yard works in.
  const staffing = pulloutActive(line, S.t);
  const desired = staffing ? line.svc.trains : 0;

  // Roster management. Reserves called out by the dispatcher sit outside the
  // programmed roster, so they are not counted here and not withdrawn on sight.
  // `staying` deliberately excludes trains already coming off service: counting
  // those would stop the cut early, and then each one that reached the yard
  // would drop the line under target and pull a fresh train out behind it.
  let staying = 0;
  for (const t of line.trains) if (!t.extra && !t.withdraw) staying++;

  if (running && line.trains.length === 0 && desired > 0 && S.day === 0 && !line.seeded) {
    // The handover: day zero starts in the middle of the service day.
    distributeTrains(line);
    line.seeded = true;
  } else if (staying < desired) {
    // Raising the target while trains are still on their way home is a change
    // of mind: put one of them back to work rather than send it to the yard and
    // pull another out behind it.
    const back = line.trains.find((t) => !t.extra && t.withdraw);
    if (back) back.withdraw = false;
    else if (throatClear(line, now)) releaseFromDepot(line, now);
  } else if (staying > desired) {
    // Come off one at a time, at the same interval they went out on. Cutting
    // the target used to condemn the whole surplus in a single tick, so a third
    // of a line would peel off for the yard at once and the service fell off a
    // cliff; taking them one per headway means the interval widens gradually
    // and roughly every other train at a terminus turns and carries on.
    if (throatClear(line, now)) {
      // Take the one already closest to the yard. A train comes off service the
      // moment it is marked, so choosing the nearest keeps the empty run home
      // to a few stops instead of half a lap, and it staggers on its own: the
      // next nearest is further away, so the service thins out gradually rather
      // than losing a block of trains at once.
      let pick = null, best = Infinity;
      for (const t of line.trains) {
        if (t.extra || t.withdraw) continue;
        const d = stopsToDepot(line, t);
        if (d < best) { best = d; pick = t; }
      }
      if (pick) {
        pick.withdraw = true;
        line.depot.lastRelease = now;
      }
    }
  }
  if (!staffing && line.trains.length) {
    for (const t of line.trains) if (!t.withdraw) t.withdraw = true;
  }

  const suspended = line.speedFactor < 0.05;
  const occ = markOccupancy(line);
  const segCount = markSegments(line);
  let carKm = 0;

  for (let i = line.trains.length - 1; i >= 0; i--) {
    const train = line.trains[i];
    if (train.dead) {
      dumpTrain(train, now);
      beginStabling(line, train);        // into the throat, not out of existence
      line.trains[i] = line.trains[line.trains.length - 1];
      line.trains.pop();
      continue;
    }
    // A reserve goes back to the yard when its callout runs out; it finishes the
    // run it is on rather than vanishing under its passengers.
    if (train.extra && !train.withdraw) {
      train.extraLeft -= dt;
      if (train.extraLeft <= 0) train.withdraw = true;
    }

    if (suspended) { train.state = HELD; continue; }

    if (train.state === DWELL) {
      train.dwellLeft -= dt;
      if (train.dwellLeft > 0) continue;
      // Block signalling on the way out, which is where it belongs. A train
      // holds its platform until there is room in the section ahead, so a queue
      // for a busy station backs up through the stations behind it — trains
      // waiting their turn at a platform, as they do in reality. Without this
      // they all left on time and got squeezed into the one section, nose to
      // tail, which read as a pile-up rather than a queue.
      const ahead = train.dir === 0 ? train.stop : train.stop - 1;
      if (ahead >= 0 && ahead < line.segMin.length) {
        const key = train.stop * 2 + train.dir;
        if (segCount[key] >= segCapacity(line, ahead)) {
          train.dwellLeft = 0;
          continue;                       // stay berthed, ready to go
        }
        segCount[key]++;                  // it is taking a slot in that section
      }
      train.state = RUN;
      continue;
    }

    const seg = train.dir === 0 ? train.stop : train.stop - 1;
    if (seg < 0 || seg >= line.segMin.length) {
      // Facing the buffer stop with no track ahead. Turn it round; leaving it to
      // sit there blocks the terminus and every train behind it backs up.
      train.dir = 1 - train.dir;
      train.state = DWELL;
      train.dwellLeft = Math.max(0.25, lineTurnaround(line) * 0.5);
      continue;
    }

    if (line.blocked.has(seg)) {
      // Cannot go on: hold, and after a few minutes let people out to re-plan.
      train.state = HELD;
      train.heldFor = (train.heldFor || 0) + dt;
      if (train.heldFor > 3 && train.onboard.length) dumpTrain(train, now);
      continue;
    }
    train.heldFor = 0;
    if (train.state === HELD) train.state = RUN;

    const st = segTime(line, seg);
    const before = train.pos;
    train.pos += dt / st;
    carKm += Math.min(1, train.pos - before) * line.segKm[seg] * train.cars;

    // Block signalling, plus the platform itself: a train may not berth where
    // another is still standing, and it must stop far enough short to be seen
    // waiting. The standoff is checked all the way up the approach, not only on
    // arrival — testing it at pos >= 1 let a train close to within a pixel of
    // the one at the platform before being pushed back, which is what made them
    // look like they were sitting on top of each other.
    const nextStop = train.stop + (train.dir === 0 ? 1 : -1);
    const key = platformKey(line, nextStop, train.dir);
    const blocked = occ[key] >= platformCap(line, nextStop)
      || now - line.lastArrival[key] < lineMinSep(line);
    const back = platformStandoff(line, seg);

    if (blocked && train.pos > 1 - back) {
      const to = 1 - back;
      carKm -= (train.pos - to) * line.segKm[seg] * train.cars;
      train.pos = to;
      train.state = HELD;
      continue;
    }
    if (train.pos >= 1) {
      train.pos = 0;
      train.stop = nextStop;
      occ[key]++;
      handleStop(line, train, now);
    }
  }

  carKm -= enforceSpacing(line);

  const f = S.finance.today;
  const trainH = (line.trains.length * dt) / 60;
  f.carKm += carKm;
  f.trainHours += trainH;
  line.dayCarKm = (line.dayCarKm || 0) + carKm;
  line.dayTrainH = (line.dayTrainH || 0) + trainH;
}

/**
 * Where a train sits in map coordinates. `pos` is its real position on the
 * segment whatever its state: a train held short of a busy platform, or stopped
 * by a blockage, is out on the track and not back at the station it left. Only a
 * train actually standing at a platform has pos 0, so dwelling needs no special
 * case — and treating every non-running train as being at pos 0 drew whole
 * queues of held trains stacked on one point.
 */
export function trainXY(line, train) {
  const a = line.stops[train.stop];
  const bIdx = train.dir === 0 ? train.stop + 1 : train.stop - 1;
  const b = line.stops[Math.max(0, Math.min(line.stops.length - 1, bIdx))];
  const t = train.pos;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
