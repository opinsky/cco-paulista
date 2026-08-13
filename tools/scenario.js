#!/usr/bin/env node
// Plays the game the way a competent dispatcher would, to check the levers work
// and that the network can actually be run at a surplus.
//   node tools/scenario.js [days]

import { S, initState } from '../public/js/sim/state.js';
import { rebuildMatrices } from '../public/js/sim/demand.js';
import { step, startDay } from '../public/js/sim/engine.js';
import { resolvePending, negotiate } from '../public/js/sim/events.js';

const DAYS = Number(process.argv[2]) || 60;
initState();
rebuildMatrices();
S.agentScaleLive = S.fidelity;
S.speed = 4;

// --- the "management" -------------------------------------------------------
S.fare.base = 6.60;                        // ~27% above the reference fare
for (const l of S.net.lines) {
  l.svc.trains = l.fleetOwned;             // everything out at peak
  if (l.stock.maxCars > l.svc.cars && l.kind !== 'monorail') l.svc.cars++;
}
startDay();

let strikes = 0, incidents = 0, weekendMode = null;
const startDayIdx = S.day;

while (S.day - startDayIdx < DAYS) {
  if (S.pending) {
    // Pay to clear disruptions quickly rather than let them fester.
    resolvePending(Math.min(1, S.pending.spec.options.length - 1));
    incidents++;
  }
  if (S.strikeNotice && !S.strikeNotice.negotiated) { negotiate('full'); strikes++; }

  // Weekend and late-evening service cuts: the biggest single saving.
  const dow = S.today.dow;
  const weekend = dow === 0 || dow === 6;
  const mode = weekend ? (dow === 0 ? 'sun' : 'sat') : 'week';
  if (mode !== weekendMode) {
    weekendMode = mode;
    for (const l of S.net.lines) {
      const f = mode === 'sun' ? 0.42 : mode === 'sat' ? 0.60 : 1.0;
      l.svc.trains = Math.max(2, Math.round(l.fleetOwned * f));
    }
    S.routeDirty = true;
  }
  step(0.35);
}

const h = S.finance.history;
const avg = (f, from = 0) => h.slice(from).reduce((a, r) => a + f(r), 0) / (h.length - from);
const brl = (v) => (v < 0 ? '-' : ' ') + 'R$ ' + (Math.abs(v) / 1e6).toFixed(2) + ' mi';
const last30 = Math.max(0, h.length - 30);

console.log(`\nCenário "operador competente" — ${h.length} dias`);
console.log(`  tarifa ..................... R$ ${S.fare.base.toFixed(2)}`);
console.log(`  passageiros/dia ............ ${Math.round(avg((r) => r.pax)).toLocaleString('en-US')}`);
console.log(`  resultado médio/dia ........ ${brl(avg((r) => r.result))}`);
console.log(`  resultado últimos 30 dias .. ${brl(avg((r) => r.result, last30))}`);
console.log(`  caixa final ................ ${brl(S.finance.cash)}`);
console.log(`  satisfação ................. ${avg((r) => r.satisfaction).toFixed(0)}`);
console.log(`  pontualidade ............... ${avg((r) => r.punctuality).toFixed(1)}%`);
console.log(`  espera média ............... ${avg((r) => r.avgWait).toFixed(2)} min`);
console.log(`  índice salarial ............ ${(S.ops.wageIndex * 100).toFixed(1)}%`);
console.log(`  tensão sindical ............ ${S.ops.unionAnger.toFixed(0)}/100`);
console.log(`  acordos sindicais .......... ${strikes}`);
console.log(`  ocorrências ................ ${incidents}`);
console.log(`  fim de jogo ................ ${S.gameOver || 'não'}\n`);
