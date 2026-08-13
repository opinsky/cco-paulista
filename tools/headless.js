#!/usr/bin/env node
// Runs the simulation without a browser so the model can be checked and tuned.
//   node tools/headless.js [days] [--quiet]

import { S, initState } from '../public/js/sim/state.js';
import { rebuildMatrices } from '../public/js/sim/demand.js';
import { step, startDay } from '../public/js/sim/engine.js';
import { stats } from '../public/js/sim/passengers.js';
import { resolvePending } from '../public/js/sim/events.js';

const DAYS = Number(process.argv[2]) || 5;
const quiet = process.argv.includes('--quiet');

const brl = (v) => (v < 0 ? '-' : ' ') + 'R$ ' + (Math.abs(v) / 1e6).toFixed(2).padStart(7) + ' mi';
const n = (v) => Math.round(v).toLocaleString('en-US').padStart(11);

const t0 = Date.now();
initState();
rebuildMatrices();
S.agentScaleLive = S.fidelity;
S.speed = 4;              // full-fidelity sampling (1 agent = 20 passengers)
startDay();

console.log(`\nRede: ${S.net.stations.length} estações, ${S.net.lines.length} linhas, ` +
  `${S.graph.nodes.length} nós de roteamento.`);
console.log(`Frota inicial: ${S.net.lines.reduce((a, l) => a + l.svc.trains, 0)} trens em circulação.\n`);

let peakAlive = 0, incidents = 0;
const DT = 0.35;
const startDayIdx = S.day;

const wantDiag = process.argv.includes('--diag');
let diagDone = false;

while (S.day - startDayIdx < DAYS) {
  if (S.pending) { resolvePending(0); incidents++; }
  step(DT);
  if (stats.alive > peakAlive) peakAlive = stats.alive;
  if (wantDiag && !diagDone && S.day - startDayIdx === DAYS - 1 && S.t >= 20 * 60) {
    diagDone = true;
    printDiag();
  }

  if (!quiet && S.t < DT && S.finance.history.length) {
    const r = S.finance.history[S.finance.history.length - 1];
    console.log(
      `${r.date.toLocaleDateString('en-CA')} ${['dom','seg','ter','qua','qui','sex','sáb'][r.date.getDay()]}` +
      ` | pax ${n(r.pax)} | rec ${brl(r.revenue)} | cst ${brl(-r.cost)} | res ${brl(r.result)}` +
      ` | espera ${r.avgWait.toFixed(1)}min | ocup ${(r.avgCrowd * 100).toFixed(0)}%` +
      ` | pont ${r.punctuality.toFixed(0)}% | sat ${r.satisfaction.toFixed(0)}` +
      ` | deix ${n(r.denied)} | ${r.weather}`);
  }
}

const h = S.finance.history;
const avg = (f) => h.reduce((a, r) => a + f(r), 0) / h.length;
console.log(`\nMédias em ${h.length} dias`);
console.log(`  passageiros/dia .......... ${n(avg((r) => r.pax))}`);
console.log(`  receita/dia .............. ${brl(avg((r) => r.revenue))}`);
console.log(`     tarifária ............. ${brl(avg((r) => r.farebox))}`);
console.log(`     subsídio .............. ${brl(avg((r) => r.subsidy))}`);
console.log(`  custo/dia ................ ${brl(-avg((r) => r.cost))}`);
console.log(`     energia ............... ${brl(-avg((r) => r.energy))}`);
console.log(`     manutenção ............ ${brl(-avg((r) => r.maint))}`);
console.log(`     pessoal ............... ${brl(-avg((r) => r.crew))}`);
console.log(`     estações .............. ${brl(-avg((r) => r.stationOpex))}`);
console.log(`     arrendamento .......... ${brl(-avg((r) => r.lease))}`);
console.log(`     administrativo ........ ${brl(-avg((r) => r.admin))}`);
console.log(`  resultado/dia ............ ${brl(avg((r) => r.result))}`);
console.log(`  caixa final .............. ${brl(S.finance.cash)}`);
console.log(`  espera média ............. ${avg((r) => r.avgWait).toFixed(2)} min`);
console.log(`  ocupação média ........... ${(avg((r) => r.avgCrowd) * 100).toFixed(0)}%`);
console.log(`  carros·km/dia ............ ${n(avg((r) => r.carKm))}`);
console.log(`\nAgentes: pico ${peakAlive.toLocaleString('en-US')} vivos, ` +
  `${stats.spawned.toLocaleString('en-US')} criados, ` +
  `${((stats.abandoned / Math.max(1, stats.spawned)) * 100).toFixed(1)}% desistiram.`);
console.log(`Ocorrências resolvidas: ${incidents}`);

function printDiag() {
  console.log('\nPor linha — corte às 20:00');
  console.log('  linha              trens  int(min)  ocup méd  ocup pico   embarques      deixados');
  for (const l of S.net.lines) {
    const load = l.stats.loadN ? l.stats.loadSum / l.stats.loadN : 0;
    const cyc = (2 * (l.segMin.reduce((a, b) => a + b, 0) + (l.stops.length - 2) * (l.stock.dwellBase + 0.12)) + 2 * l.turnaroundMin);
    console.log(`  ${(l.num + '-' + l.name).padEnd(16)} ${String(l.svc.trains).padStart(6)}` +
      `  ${(cyc / l.svc.trains).toFixed(1).padStart(7)}  ${(load * 100).toFixed(0).padStart(7)}%` +
      `  ${(l.stats.loadPeak * 100).toFixed(0).padStart(8)}%  ${n(l.stats.boardings)}  ${n(l.stats.denied)}`);
  }
  const worst = [...S.net.stations].sort((a, b) => b.abandoned - a.abandoned).slice(0, 12);
  console.log('\nEstações com mais desistências hoje');
  for (const s of worst) {
    console.log(`  ${s.name.padEnd(38)} ${n(s.abandoned)} desistências · ${n(s.boarded)} embarques` +
      ` · ${n(s.waiting * S.agentScaleLive)} na fila agora`);
  }
}
console.log(`Tempo real: ${((Date.now() - t0) / 1000).toFixed(1)}s para ${DAYS} dias simulados.\n`);
