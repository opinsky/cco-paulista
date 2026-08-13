// Tactical dispatching: the moves a controller makes on a railway that is
// already running, as opposed to the service programming that decides what runs
// at all. Three tools, which are the three a real CCO reaches for —
//
//   segurar   hold a train at a platform to open the gap ahead of it
//   retornar  short-turn a train so it fills a hole in the other direction
//   reserva   call a train out of the yard for a peak or an event
//
// and the thing they exist to fight: bunching. Two trains running nose to tail
// carry the same people as one and leave a hole behind them, which is where the
// platform crowd comes from. The model already produces it; this makes it
// visible and gives the player something to do about it.

import { S, lineHeadway, lineCycleMin, log } from './state.js';
import { progressMin, buildProgressCache, releaseFromDepot, SHUNT_MIN, TRAIN_STATE } from './trains.js';

/** A pair closer together than this share of the headway is a bunch. */
const BUNCH_RATIO = 0.45;

/** How long a reserve train stays out before returning to the yard, in minutes. */
export const RESERVE_MIN = 90;

/** The longest a single hold may last, in minutes. */
export const HOLD_MAX = 2.5;

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

const dirBuf = [[], []];

/**
 * Flag every train that is running tight on the one ahead. The trailing train
 * of each pair is the one to hold: dropping it back restores the spacing to the
 * train in front and lets it pick up the crowd that the leader could not.
 */
export function detectBunching(line) {
  for (const t of line.trains) { t.bunched = false; t.holdCandidate = false; }
  line.bunches = 0;
  if (line.locked || line.trains.length < 2) return 0;
  // A suspended or severed line stacks its trains up by definition. That is the
  // incident talking, not the timetable, and holding trains will not fix it.
  if (line.speedFactor < 0.05 || line.blocked.size) return 0;

  const target = lineHeadway(line);
  if (!isFinite(target) || target <= 0) return 0;
  const tol = target * BUNCH_RATIO;

  buildProgressCache(line);
  dirBuf[0].length = 0; dirBuf[1].length = 0;
  for (const t of line.trains) {
    if (t.dead || t.withdraw) continue;
    const p = progressMin(line, t);
    // Trains still sitting at the terminus they will depart from are on layover,
    // not nose to tail: several of them share a progress of zero by construction.
    if (p < 0.01 && t.state !== TRAIN_STATE.RUN) continue;
    t.prog = p;
    dirBuf[t.dir].push(t);
  }

  let pairs = 0;
  for (const arr of dirBuf) {
    if (arr.length < 2) continue;
    arr.sort((a, b) => a.prog - b.prog);
    pairs += arr.length - 1;
    for (let i = 1; i < arr.length; i++) {
      const gap = arr[i].prog - arr[i - 1].prog;
      if (gap >= tol) continue;
      const f = arr[i - 1];
      arr[i].bunched = true;          // the leader, running late and full
      f.bunched = true;               // the follower, caught up behind it
      f.holdCandidate = true;
      f.bunchGap = gap;
      // How long it is worth holding this one. A hold spends the gap behind the
      // train to buy the gap in front of it, so the useful amount is half the
      // difference — hold longer than that and you have simply moved the bunch
      // one train back, which is what makes naive holding counterproductive on
      // a line with no slack.
      const behind = i >= 2 ? f.prog - arr[i - 2].prog : Infinity;
      const want = isFinite(behind) ? (behind - gap) / 2 : target - gap;
      f.holdSuggest = Math.max(0, Math.min(HOLD_MAX, want));
      line.bunches++;
    }
  }
  // A couple of tight pairs is a regulation problem and holding fixes it. Half
  // the line running as one platoon is a capacity problem, and holding trains
  // only rearranges it — the two deserve different words.
  line.bunchShare = pairs > 0 ? line.bunches / pairs : 0;
  line.saturated = line.bunchShare >= 0.35;
  return line.bunches;
}

/** Gap in minutes to the train ahead, for the train card. */
export function gapAhead(line, train) {
  buildProgressCache(line);
  const p = progressMin(line, train);
  let best = Infinity;
  for (const t of line.trains) {
    if (t === train || t.dir !== train.dir || t.dead) continue;
    const d = progressMin(line, t) - p;
    if (d > 0 && d < best) best = d;
  }
  return best;
}

/** Called on a timer by the clock; keeps the flags and the alert list current. */
export function scanBunching() {
  const alerts = [];
  for (const line of S.net.lines) {
    const n = detectBunching(line);
    if (n > 0) alerts.push({ li: line.li, n, saturated: line.saturated });
    // One notice per outbreak, not one per scan: the ticker is not a siren.
    if (n > 0 && !line.bunchNoted) {
      line.bunchNoted = true;
      log('warn', line.saturated
        ? `Linha ${line.num}-${line.name} saturada: ${n} pares de trens rodando colados. `
          + 'Falta capacidade — reserva do pátio, mais carros ou mais composições.'
        : `Comboio na Linha ${line.num}-${line.name}: ${n} par${n > 1 ? 'es' : ''} `
          + 'de trens rodando colado, deixando um buraco atrás.');
    } else if (n === 0) {
      line.bunchNoted = false;
    }
  }
  alerts.sort((a, b) => b.n - a.n);
  S.bunchAlerts = alerts;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Hold a train. If it is between stations the order takes effect at the next
 * platform — you cannot stop a train in a tunnel and keep the doors open.
 */
export function holdTrain(line, train, mins) {
  train.hold = Math.min(HOLD_MAX, (train.hold || 0) + mins);
  return true;
}

export function releaseTrain(line, train) {
  train.hold = 0;
  if (train.state === TRAIN_STATE.DWELL && train.dwellLeft <= 0) train.state = TRAIN_STATE.RUN;
}

/**
 * Short-turn: the train reverses at the next station it reaches instead of
 * running to the terminus. Its passengers are put back on the platform to
 * re-plan, which is the price — you are buying a train in the other direction
 * with the trip everyone on board was already making.
 */
export function shortTurn(line, train) {
  const next = train.stop + (train.dir === 0 ? 1 : -1);
  if (next <= 0 || next >= line.stops.length - 1) {
    return { ok: false, msg: 'O trem já está chegando ao terminal.' };
  }
  train.turnAt = next;
  return { ok: true, at: line.stops[next].name };
}

export function cancelTurn(line, train) { train.turnAt = -1; }

/**
 * Trains physically in the yard and not still owed to the programmed roster —
 * during the morning pull-out the booked service has first claim on them.
 */
export function reserveCount(line) {
  if (!line.depot) return 0;
  let staying = 0;
  for (const t of line.trains) if (!t.extra && !t.withdraw) staying++;
  const owed = Math.max(0, line.svc.trains - staying);
  return Math.max(0, line.depot.held - owed);
}

/**
 * Call a reserve out of the yard. It enters at the yard's own station, runs for
 * RESERVE_MIN minutes on top of the programmed roster and then goes home, so it
 * is a tool for a peak or a match, not a way around the trains slider. The
 * callout is charged as crew overtime.
 */
export function injectReserve(line) {
  if (line.locked) return { ok: false, msg: 'Linha bloqueada.' };
  if (!line.svc.active || line.svc.trains === 0) {
    return { ok: false, msg: 'A linha não está em operação.' };
  }
  if (reserveCount(line) <= 0) {
    return { ok: false, msg: 'Sem composições de reserva no pátio. Arrende mais frota.' };
  }

  const fee = line.stock.leasePerCarDay * line.svc.cars * 2;
  const move = releaseFromDepot(line, S.t, { extra: true, minutes: RESERVE_MIN });
  if (!move) return { ok: false, msg: 'Sem composições de reserva no pátio.' };

  S.finance.cash -= fee;
  S.finance.today.crew += fee;
  log('info', `Linha ${line.num}: reserva saindo do ${line.depot.name}, `
    + `entra em ${line.stops[line.depot.stop].name} em ${SHUNT_MIN} min e roda `
    + `${RESERVE_MIN} min (${Math.round(fee / 1000)} mil de convocação).`);
  return { ok: true, move };
}

/**
 * Order one specific stabled train onto the line, by clicking it in its yard.
 * This is a permanent addition to the service, not a surge: if the target is
 * already met it is raised by one, so the train stays out and the slider tells
 * the truth about what you have asked for. The temporary version — ninety
 * minutes and a callout to pay — is the Reserva button.
 */
export function dispatchStabled(line, slot) {
  if (line.locked) return { ok: false, msg: 'Linha bloqueada.' };
  if (!line.svc.active) return { ok: false, msg: 'A linha não está em operação.' };
  if (!line.depot || !line.depot.slots.includes(slot)) {
    return { ok: false, msg: 'Essa composição já está saindo do pátio.' };
  }
  let staying = 0;
  for (const t of line.trains) if (!t.extra && !t.withdraw) staying++;

  let raised = false;
  if (staying >= line.svc.trains) {
    if (line.svc.trains >= line.fleetOwned) {
      return { ok: false, msg: 'A meta já é a frota inteira.' };
    }
    line.svc.trains++;
    raised = true;
    S.routeDirty = true;
  }

  const move = releaseFromDepot(line, S.t, { slot });
  if (!move) {
    if (raised) line.svc.trains--;
    return { ok: false, msg: 'Composição indisponível.' };
  }
  log('info', `Linha ${line.num}: composição despachada do ${line.depot.name}, entra em `
    + `${line.stops[line.depot.stop].name} em ${SHUNT_MIN} min.`
    + (raised ? ` Meta em circulação agora ${line.svc.trains}.` : ''));
  return { ok: true, move, raised };
}

/**
 * Regulação automática: hold the trailing train of every bunched pair on the
 * line at once. Picking trains off the map one at a time is the expert path;
 * this is the same move at 60×, where you cannot click a moving dot.
 */
// There is deliberately no "regulate the line" button. The railway already
// regulates itself: `handleStop` lengthens the dwell of any train departing
// less than 0.62 of a headway behind the one in front, at every stop, on every
// line. Holding trains on top of that is pure added dwell — measured over the
// 08:00 peak on Linha 3 it raised the average bunch count from 2.9 to 3.8 and
// left more passengers behind, whether the hold was fixed or headway-equalising.
// What the model does reward against a bunched, saturated line is capacity,
// which is why the alert offers a reserve train instead.

/** How many trains on this line are currently under a dispatcher order. */
export function orderCount(line) {
  let n = 0;
  for (const t of line.trains) if (t.hold > 0 || t.turnAt >= 0) n++;
  return n;
}
