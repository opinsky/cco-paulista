// The dispatcher's dock: service programming, fares, the P&L and the day's
// events. Structure is built once; only values are rewritten on refresh, so the
// sliders keep focus while the simulation runs underneath.

import { S, lineHeadway, lineCapacityPerHour, lineCycleMin, lineMinSep, cbtcCost, log, dateOf } from '../sim/state.js';
import { totals } from '../sim/economy.js';
import { negotiate, resolvePending, DECISION_SECONDS } from '../sim/events.js';
import { money, brl, n0, n1, pct, clock, hourLabel, dateLabel, loadColor, waitColor, waitLabel, WAIT_STATUS } from './format.js';
import { currentStage, stageCount, dismissUnlock } from '../sim/tutorial.js';
import {
  holdTrain, releaseTrain, shortTurn, cancelTurn, injectReserve, reserveCount,
  dispatchStabled, gapAhead, RESERVE_MIN, HOLD_MAX,
} from '../sim/dispatch.js';
import { TRAIN_STATE, parkTrain, unparkTrain } from '../sim/trains.js';
import { resultBars, lineSeries, miniBar, CHART } from './charts.js';

let map = null;
const cards = [];
let els = {};
let hoverBar = -1;

export function initPanels(mapRef) {
  map = mapRef;
  els = {
    ops: document.getElementById('panel-ops'),
    fares: document.getElementById('panel-fares'),
    fin: document.getElementById('panel-fin'),
    events: document.getElementById('panel-events'),
    legend: document.getElementById('legend'),
    station: document.getElementById('station-card'),
    train: document.getElementById('train-card'),
    alerts: document.getElementById('alerts'),
    ticker: document.getElementById('ticker'),
    modal: document.getElementById('modal'),
    tutorial: document.getElementById('tutorial-card'),
    unlock: document.getElementById('unlock-toast'),
  };
  buildOps();
  buildFares();
  buildLegend();
  buildTrainCard();
  bindAlerts();
}

/**
 * Which of the two networks a line belongs to. The operator alone does not say
 * it — ViaMobilidade runs metro lines (4 and 5) and suburban ones (8 and 9) —
 * so this keys off the rolling stock, where the monorail counts as metro.
 *
 * These are plain lettered badges, not the operators' actual marks: reproducing
 * a real company's logo in a public repo is not ours to do, and a wayfinding
 * letter reads better at fourteen pixels anyway.
 */
function systemBadge(line) {
  const cptm = line.kind === 'cptm';
  return `<span class="sys ${cptm ? 'sys-cptm' : 'sys-metro'}" title="${
    cptm ? 'CPTM · trens metropolitanos' : 'Metrô · rede metroviária'}">${cptm ? 'C' : 'M'}</span>`;
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

function buildOps() {
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `<p class="hint">Programe a operação de cada linha. O intervalo entre trens
    é a razão entre o ciclo completo e o número de composições em circulação.</p>`;

  for (const line of S.net.lines) {
    const card = document.createElement('article');
    card.className = 'card line-card';
    card.style.setProperty('--line', line.color);
    card.innerHTML = `
      <header class="lc-head">
        <span class="chip">${line.num}</span>
        <div class="lc-title">
          <strong>Linha ${line.num}-${line.name}</strong>
          <span class="muted">${systemBadge(line)}${line.operator} · ${line.stops.length} estações · ${n1(line.lengthKm)} km</span>
        </div>
        <span class="status" data-f="status">Normal</span>
      </header>
      <div class="lc-metrics">
        <div><b data-f="hw">—</b><span>intervalo</span></div>
        <div><b data-f="wait">—</b><span>espera</span></div>
        <div><b data-f="pax">—</b><span>embarques</span></div>
        <div><b data-f="left">—</b><span>deixados</span></div>
      </div>
      <div class="lc-load">
        <canvas data-f="loadbar"></canvas>
        <span data-f="loadtxt" class="muted">—</span>
      </div>
      <div class="lc-controls">
        <label class="ctl svc" title="A bola é a meta de composições em serviço; a barra preenchida é quanto já está de fato em circulação. Mexer a meta não muda a linha na hora — sai ou se recolhe um trem a cada intervalo, e a barra corre atrás.">
          <span>Trens em circulação <em data-f="hwHint"></em></span>
          <input type="range" data-f="trains" min="0" max="${line.fleetOwned}" value="${line.svc.trains}">
          <output data-f="trainsOut"></output>
        </label>
      </div>
      <details class="lc-more">
        <summary>Frota, horários e sinalização</summary>
        <p class="lc-depot" data-f="depot">—</p>
        <div class="ctl-row">
          <div class="stepper" title="Composições arrendadas para esta linha. O arrendamento é cobrado por todas elas, todos os dias, rodando ou paradas no pátio.">
            <span>Frota</span>
            <button data-act="fleet-" aria-label="devolver trem">−</button>
            <output data-f="fleet">${line.fleetOwned}</output>
            <button data-act="fleet+" aria-label="arrendar trem">+</button>
          </div>
          <div class="stepper" title="Carros por composição. Mais carros aumentam a capacidade sem mexer no intervalo; custam arrendamento por carro e energia por carro·km.">
            <span>Carros/trem</span>
            <button data-act="cars-" aria-label="menos carros">−</button>
            <output data-f="cars">${line.svc.cars}</output>
            <button data-act="cars+" aria-label="mais carros">+</button>
          </div>
        </div>
        <div class="ctl-row times">
          <label><span>1º trem</span><select data-f="first">${opts(FIRST_OPTS, line.svc.first)}</select></label>
          <label><span>Último</span><select data-f="last">${opts(LAST_OPTS, line.svc.last)}</select></label>
          <label class="switch"><input type="checkbox" data-f="active" ${line.svc.active ? 'checked' : ''}><span>Operando</span></label>
        </div>
        <div class="lc-dispatch">
          <button class="btn tiny" data-act="reserve" data-f="resBtn">Reserva</button>
          <button class="btn tiny" data-act="cbtc" data-f="cbtcBtn">Sinalização</button>
        </div>
        <p class="hint" data-f="cbtcHint"></p>
      </details>`;
    wrap.appendChild(card);

    const f = (k) => card.querySelector(`[data-f="${k}"]`);
    const refs = {
      card, line,
      status: f('status'), hw: f('hw'), wait: f('wait'), pax: f('pax'), left: f('left'),
      loadbar: f('loadbar'), loadtxt: f('loadtxt'),
      trains: f('trains'), trainsOut: f('trainsOut'), cars: f('cars'), fleet: f('fleet'),
      first: f('first'), last: f('last'), active: f('active'),
      resBtn: f('resBtn'), depot: f('depot'),
      cbtcBtn: f('cbtcBtn'), cbtcHint: f('cbtcHint'), hwHint: f('hwHint'),
    };
    cards.push(refs);

    refs.trains.addEventListener('input', () => {
      line.svc.trains = +refs.trains.value;
      paintService(refs);
      S.routeDirty = true;
    });
    refs.first.addEventListener('change', () => { line.svc.first = +refs.first.value; });
    refs.last.addEventListener('change', () => { line.svc.last = +refs.last.value; });
    refs.active.addEventListener('change', () => { line.svc.active = refs.active.checked; S.routeDirty = true; });

    card.addEventListener('click', (e) => {
      const act = e.target.dataset?.act;
      if (act) {
        e.stopPropagation();
        applyStep(line, act, refs);
        return;
      }
      // Working the folded controls should not also re-aim the map.
      if (e.target.closest('.lc-more')) return;
      map.focusLine = map.focusLine === line.li ? null : line.li;
      for (const c of cards) c.card.classList.toggle('focused', map.focusLine === c.line.li);
    });
  }
  els.ops.appendChild(wrap);
}

function applyStep(line, act, refs) {
  const st = line.stock;
  if (act === 'reserve') {
    const r = injectReserve(line);
    if (!r.ok) log('warn', `Linha ${line.num}: ${r.msg}`);
    return;
  }
  if (act === 'cbtc') {
    if (line.cbtc) return;
    const cost = cbtcCost(line);
    if (S.finance.cash - cost < -200_000_000) {
      log('warn', `Linha ${line.num}: caixa insuficiente para resinalizar (${money(cost)}).`);
      return;
    }
    S.finance.cash -= cost;
    line.cbtc = true;
    S.routeDirty = true;
    log('info', `Linha ${line.num}: sinalização CBTC contratada por ${money(cost)}. `
      + 'Separação mínima e tempo de manobra no terminal caem 20%, então a mesma '
      + 'frota roda com intervalo menor.');
    return;
  }
  if (act === 'cars+' && line.svc.cars < st.maxCars) line.svc.cars++;
  if (act === 'cars-' && line.svc.cars > st.minCars) line.svc.cars--;
  if (act === 'fleet+') {
    const fee = st.leasePerCarDay * line.svc.cars * 30;   // mobilisation: a month up front
    S.finance.cash -= fee;
    line.fleetOwned++;
    parkTrain(line);                         // it is delivered to the yard
    log('info', `Linha ${line.num}: +1 composição arrendada, entregue no `
      + `${line.depot.name} (${money(fee)} de mobilização).`);
  }
  if (act === 'fleet-') {
    // You can only hand back a train that is actually standing in the yard.
    if (line.fleetOwned <= 1) return;
    if (!unparkTrain(line)) {
      log('warn', `Linha ${line.num}: nenhuma composição parada no pátio. Reduza os trens `
        + 'em circulação e espere o recolhimento antes de devolver uma.');
      return;
    }
    line.fleetOwned--;
    line.svc.trains = Math.min(line.svc.trains, line.fleetOwned);
    log('info', `Linha ${line.num}: 1 composição devolvida ao arrendador a partir do ${line.depot.name}.`);
  }
  refs.cars.textContent = line.svc.cars;
  refs.fleet.textContent = line.fleetOwned;
  refs.trains.max = line.fleetOwned;
  refs.trains.value = line.svc.trains;
  refs.trainsOut.textContent = line.svc.trains;
  S.routeDirty = true;
}

// The service day runs past midnight, so hours are plain numbers rather than
// <input type="time">, which cannot represent 24:30.
const FIRST_OPTS = [4, 4.5, 4.67, 5, 5.5, 6, 7];
const LAST_OPTS = [21, 22, 23, 23.5, 24, 24.5, 25];
const toTime = (h) => String(Math.floor(h) % 24).padStart(2, '0') + ':' +
  String(Math.round((h % 1) * 60)).padStart(2, '0');
const opts = (list, sel) => list.map((h) =>
  `<option value="${h}"${Math.abs(h - sel) < 0.02 ? ' selected' : ''}>${toTime(h)}</option>`).join('');

/**
 * What the typical person waiting on this line is experiencing right now:
 * head-of-queue wait weighted by how many people are behind them. Weighting
 * matters — otherwise one stranded queue at a quiet station sets the number.
 */
function lineWait(line) {
  let num = 0, den = 0;
  for (const s of line.stops) {
    const n = s.people || 0;
    if (n <= 0) continue;
    num += (s.wait || 0) * n;
    den += n;
  }
  return den > 0 ? num / den : 0;
}

function updateOps() {
  for (const c of cards) {
    const line = c.line;
    c.card.classList.toggle('locked', !!line.locked);
    if (line.locked) {
      c.status.textContent = 'Bloqueada';
      c.status.className = 'status off';
      c.hw.textContent = '—';
      c.wait.textContent = '—';
      c.pax.textContent = '—';
      c.left.textContent = '—';
      c.loadtxt.textContent = 'Concluir objetivos do tutorial para liberar';
      miniBar(c.loadbar, 0, '#2a3442');
      c.resBtn.disabled = true;
      c.cbtcBtn.disabled = true;
      c.depot.textContent = '';
      c.cbtcHint.textContent = '';
      c.hwHint.textContent = '';
      c.trainsOut.textContent = '';
      continue;
    }
    const hw = lineHeadway(line);
    c.hw.textContent = isFinite(hw) ? n1(hw) + ' min' : '—';
    const w = lineWait(line);
    c.wait.textContent = n1(w) + ' min';
    c.wait.style.color = w >= 4 ? waitColor(w) : '';
    c.pax.textContent = n0(line.stats.boardings);
    c.left.textContent = n0(line.stats.denied);
    const load = line.stats.loadN ? line.stats.loadSum / line.stats.loadN : 0;
    miniBar(c.loadbar, load, loadColor(load));
    c.loadtxt.textContent = `ocupação média ${pct(load)} · ${n0(lineCapacityPerHour(line))} lug/hora`
      + ` · ciclo ${n1(lineCycleMin(line))} min`;

    const bunches = line.bunches || 0;
    let status = 'Normal', cls = 'ok';
    if (!line.svc.active || line.svc.trains === 0) { status = 'Fora de operação'; cls = 'off'; }
    else if (line.speedFactor < 0.05) { status = 'Paralisada'; cls = 'bad'; }
    else if (line.blocked.size) { status = 'Trecho interrompido'; cls = 'bad'; }
    else if (line.speedFactor < 0.9) { status = 'Velocidade reduzida'; cls = 'warn'; }
    else if (line.saturated) { status = 'Saturada'; cls = 'bad'; }
    else if (bunches > 0) { status = `Comboio ×${bunches}`; cls = 'bad'; }
    else if (load > 0.95) { status = 'Superlotação'; cls = 'warn'; }
    c.status.textContent = status;
    c.status.className = 'status ' + cls;
    c.card.classList.toggle('bunched', bunches > 0);

    // The headway is the thing the target implies, so it is shown on the slider.
    c.hwHint.textContent = isFinite(hw) ? `· intervalo ${n1(hw)} min` : '';

    // Target against reality. They differ whenever the yard is still catching
    // up — pulling out after a raise, or putting away after a cut — and that
    // gap is the whole reason the meter is here.
    const target = line.svc.trains;
    paintService(c);

    // The yard button and the map both move the target, so the slider has to
    // follow the state rather than only drive it — except while it is being
    // dragged, which would fight the pointer.
    if (document.activeElement !== c.trains && +c.trains.value !== target) {
      c.trains.value = target;
    }
    if (+c.trains.max !== line.fleetOwned) c.trains.max = line.fleetOwned;

    if (line.cbtc) {
      c.cbtcBtn.disabled = true;
      c.cbtcBtn.textContent = 'CBTC instalado';
      c.cbtcHint.textContent = `Separação mínima ${Math.round(lineMinSep(line) * 60)} s `
        + '· manobra 20% mais rápida no terminal.';
    } else {
      c.cbtcBtn.disabled = false;
      c.cbtcBtn.textContent = `CBTC · ${money(cbtcCost(line))}`;
      c.cbtcHint.textContent = `Corta 20% da separação mínima (hoje `
        + `${Math.round(lineMinSep(line) * 60)} s) e do tempo de manobra no terminal. `
        + 'Levanta o teto de capacidade da linha e desafoga os trens parados na '
        + 'fila do terminal — é o limite que a frota sozinha não vence.';
    }

    const reserves = reserveCount(line);
    const running = line.svc.active && line.svc.trains > 0;
    const d = line.depot;
    c.depot.textContent = `${d.name} · ${d.held} de ${line.fleetOwned} composições recolhidas`
      + ` · ${line.stops[d.stop].name}`;
    c.resBtn.disabled = !running || reserves <= 0;
    c.resBtn.textContent = `Chamar reserva do pátio (${reserves})`;
    c.resBtn.title = reserves > 0
      ? `Coloca 1 composição a mais em circulação por ${RESERVE_MIN} min, além da `
        + `programação. Convocação de ${money(line.stock.leasePerCarDay * line.svc.cars * 2)}.`
      : 'Nenhuma composição sobrando no pátio — arrende mais frota.';
  }
}

// ---------------------------------------------------------------------------
// Fares
// ---------------------------------------------------------------------------

function buildFares() {
  els.fares.innerHTML = `
    <div class="stack">
      <p class="hint">A tarifa é sua principal alavanca de receita — e a mais sensível.
        A elasticidade da demanda é de aproximadamente −0,32.</p>
      <article class="card">
        <h3>Tarifa única</h3>
        <div class="big" id="fare-value">R$ 5,20</div>
        <input type="range" id="fare-slider" min="200" max="1200" step="10" value="520">
        <div class="scale"><span>R$ 2,00</span><span>R$ 12,00</span></div>
        <dl class="kv">
          <div><dt>Receita média por passageiro</dt><dd id="fare-yield">—</dd></div>
          <div><dt>Demanda projetada vs. hoje</dt><dd id="fare-demand">—</dd></div>
          <div><dt>Receita tarifária projetada/dia</dt><dd id="fare-rev">—</dd></div>
        </dl>
      </article>
      <article class="card">
        <h3>Integração Metrô ↔ CPTM</h3>
        <div class="big" id="int-value">R$ 0,00</div>
        <input type="range" id="int-slider" min="0" max="400" step="10" value="0">
        <div class="scale"><span>gratuita</span><span>R$ 4,00</span></div>
        <p class="hint">Cobrar pela integração aumenta a receita por viagem, mas empurra
          passageiros de baldeação para fora do sistema.</p>
      </article>
      <article class="card">
        <h3>Subsídio público</h3>
        <dl class="kv">
          <div><dt>Por passageiro transportado</dt><dd id="sub-value">—</dd></div>
          <div><dt>Capital político</dt><dd id="sub-rep">—</dd></div>
        </dl>
        <button class="btn" id="sub-negotiate">Renegociar contrato com o Estado</button>
        <p class="hint" id="sub-hint">Depende da sua reputação. Uma negociação malsucedida custa capital político.</p>
      </article>
      <article class="card">
        <h3>Fidelidade da simulação</h3>
        <label class="ctl">
          <span>1 agente representa</span>
          <input type="range" id="fid-slider" min="5" max="60" step="5" value="${S.fidelity}">
          <output id="fid-out">${S.fidelity}</output>
        </label>
        <p class="hint">Cada agente simulado carrega uma origem, um destino e um itinerário
          próprios. Valores menores são mais precisos e mais pesados; em velocidades altas
          a amostragem é afrouxada automaticamente.</p>
      </article>
    </div>`;

  const fs = document.getElementById('fare-slider');
  fs.addEventListener('input', () => { S.fare.base = +fs.value / 100; });
  const is = document.getElementById('int-slider');
  is.addEventListener('input', () => { S.fare.integration = +is.value / 100; });
  const fd = document.getElementById('fid-slider');
  fd.addEventListener('input', () => {
    S.fidelity = +fd.value;
    document.getElementById('fid-out').textContent = S.fidelity;
  });
  document.getElementById('sub-negotiate').addEventListener('click', doNegotiateSubsidy);
}

let lastNegotiation = -99;
function doNegotiateSubsidy() {
  if (S.day - lastNegotiation < 30) {
    log('warn', 'O Estado só reabre a discussão do subsídio a cada 30 dias.');
    return;
  }
  lastNegotiation = S.day;
  const rep = S.ops.reputation;
  const roll = S.rng() * 100;
  if (roll < rep) {
    const gain = 0.05 + S.rng() * 0.25;
    S.fare.subsidyPerPax += gain;
    S.ops.reputation -= 6;
    log('info', `Subsídio reajustado para ${brl(S.fare.subsidyPerPax)} por passageiro.`);
  } else {
    S.ops.reputation -= 12;
    S.fare.subsidyPerPax = Math.max(0, S.fare.subsidyPerPax - 0.05);
    log('warn', 'Negociação frustrada. O Estado cobrou eficiência antes de mais recursos.');
  }
}

function updateFares() {
  document.getElementById('fare-value').textContent = brl(S.fare.base);
  document.getElementById('int-value').textContent = brl(S.fare.integration);
  const fs = document.getElementById('fare-slider');
  if (document.activeElement !== fs) fs.value = Math.round(S.fare.base * 100);
  document.getElementById('fare-yield').textContent = brl(S.fare.base * S.fare.yieldFactor);

  const ratio = Math.pow(Math.max(0.5, S.fare.base / 5.2), -0.32);
  document.getElementById('fare-demand').textContent = (ratio >= 1 ? '+' : '') + pct(ratio - 1, 1);
  // Project against the last completed day, not the partial one in progress.
  const pax = S.finance.history.length
    ? S.finance.history[S.finance.history.length - 1].pax
    : 6_100_000;
  document.getElementById('fare-rev').textContent = money(pax * S.fare.base * S.fare.yieldFactor);
  document.getElementById('sub-value').textContent = brl(S.fare.subsidyPerPax);
  document.getElementById('sub-rep').textContent = Math.round(S.ops.reputation) + ' / 100';
}

// ---------------------------------------------------------------------------
// Finance
// ---------------------------------------------------------------------------

function updateFinance() {
  const d = S.finance.today;
  const t = totals(d);
  const hist = S.finance.history;
  const last30 = hist.slice(-30);

  els.fin.innerHTML = `
    <div class="stack">
      ${satisfactionCard()}
      <article class="card">
        <h3>Resultado do dia <span class="muted">${dateLabel(dateOf(S.day))} · ${clock(S.t)}</span></h3>
        <table class="pl">
          <tbody>
            ${row('Receita tarifária', d.farebox)}
            ${row('Receitas acessórias', d.nonfare)}
            ${row('Subsídio público', d.subsidy)}
            ${rowTotal('Receita total', t.revenue)}
            ${row('Energia de tração', -d.energy)}
            ${row('Manutenção de frota', -d.maint)}
            ${row('Pessoal de operação', -d.crew)}
            ${row('Operação de estações', -d.stationOpex)}
            ${row('Arrendamento de material rodante', -d.lease)}
            ${row('Administrativo e overhead', -d.admin)}
            ${row('Ocorrências e multas', -d.penalties)}
            ${rowTotal('Custo total', -t.cost)}
            ${rowTotal(t.result >= 0 ? 'Superávit operacional' : 'Déficit operacional', t.result, true)}
          </tbody>
        </table>
      </article>

      <article class="card">
        <h3>Resultado diário <span class="muted">últimos ${last30.length} dias</span></h3>
        <canvas class="chart" id="chart-pl" height="86"></canvas>
        <div class="chart-legend">
          <span><i style="background:${CHART.positive}"></i>superávit</span>
          <span><i style="background:${CHART.negative}"></i>déficit</span>
        </div>
      </article>

      <article class="card">
        <h3>Caixa</h3>
        <div class="big ${S.finance.cash < 0 ? 'neg' : ''}">${money(S.finance.cash)}</div>
        <canvas class="chart" id="chart-cash" height="70"></canvas>
      </article>

      <article class="card">
        <h3>Passageiros transportados por dia</h3>
        <div class="big">${n0(d.pax)}<span class="unit"> hoje</span></div>
        <canvas class="chart" id="chart-pax" height="70"></canvas>
      </article>

      <article class="card">
        <h3>Indicadores</h3>
        <dl class="kv">
          <div><dt>Espera média na plataforma</dt><dd>${n1(d.waitSamples ? d.waitMin / d.waitSamples : 0)} min</dd></div>
          <div><dt>Ocupação média dos trens</dt><dd>${pct(d.crowdSamples ? d.crowdSum / d.crowdSamples : 0)}</dd></div>
          <div><dt>Pontualidade</dt><dd>${n1(S.ops.punctuality)}%</dd></div>
          <div><dt>Passageiros deixados em plataforma</dt><dd>${n0(d.denied)}</dd></div>
          <div><dt>Viagens abandonadas</dt><dd>${n0(d.abandoned)}</dd></div>
          <div><dt>Carros·km rodados</dt><dd>${n0(d.carKm)}</dd></div>
          <div><dt>Custo por passageiro</dt><dd>${d.pax > 0 ? brl(t.cost / d.pax) : '—'}</dd></div>
          <div><dt>Cobertura tarifária</dt><dd>${t.cost > 0 ? pct(d.farebox / t.cost) : '—'}</dd></div>
        </dl>
      </article>

      ${monthTable()}
    </div>`;

  const cPl = document.getElementById('chart-pl');
  resultBars(cPl, last30.map((r) => r.result), hoverBar);
  cPl.onmousemove = (e) => {
    const r = cPl.getBoundingClientRect();
    hoverBar = Math.floor(((e.clientX - r.left) / r.width) * Math.max(1, last30.length));
    const rec = last30[hoverBar];
    cPl.title = rec ? `${dateLabel(rec.date)} — ${money(rec.result)}` : '';
    resultBars(cPl, last30.map((x) => x.result), hoverBar);
  };
  cPl.onmouseleave = () => { hoverBar = -1; resultBars(cPl, last30.map((x) => x.result), -1); };

  lineSeries(document.getElementById('chart-cash'),
    hist.length ? hist.slice(-60).map((r) => r.cash) : [S.finance.cash], CHART.cash);
  lineSeries(document.getElementById('chart-pax'),
    hist.length ? hist.slice(-60).map((r) => r.pax) : [d.pax], CHART.ridership, { zeroBase: true });
}

/**
 * The satisfaction meter, itemised. Riders start at 100 and deduct points for
 * each thing you are doing to them, so the card doubles as a to-do list.
 */
function satisfactionCard() {
  const sat = S.ops.satisfaction;
  const b = S.ops.breakdown || { wait: 0, crowd: 0, punctual: 0, givenUp: 0, fare: 0 };
  const mood = sat >= 75 ? 'Aprovada' : sat >= 55 ? 'Aceitável' : sat >= 35 ? 'Insatisfeita' : 'Revoltada';
  const tone = sat >= 75 ? 'pos' : sat >= 45 ? '' : 'neg';
  const items = [
    ['Espera na plataforma', b.wait],
    ['Lotação dos trens', b.crowd],
    ['Pontualidade', b.punctual],
    ['Desistências de viagem', b.givenUp],
    ['Preço da tarifa', b.fare],
  ].sort((x, y) => y[1] - x[1]);
  const worst = Math.max(1, items[0][1]);

  return `<article class="card sat-card">
      <h3>Satisfação do usuário <span class="muted">${mood}</span></h3>
      <div class="sat-head">
        <div class="big ${tone}">${Math.round(sat)}<span class="unit">/100</span></div>
        <div class="sat-gauge">
          <div class="sat-track"><i style="width:${Math.max(0, Math.min(100, sat))}%"></i></div>
          <div class="sat-scale"><span>revoltada</span><span>aprovada</span></div>
        </div>
      </div>
      <p class="hint">Cada usuário parte de 100 e desconta pontos pelo que a operação
        faz com ele. Os maiores descontos são onde você mais ganha melhorando.</p>
      <ul class="sat-list">
        ${items.map(([label, v]) => `
          <li>
            <span>${label}</span>
            <i class="sat-bar"><b style="width:${Math.min(100, (v / worst) * 100)}%"></b></i>
            <em>−${v.toFixed(1)}</em>
          </li>`).join('')}
      </ul>
    </article>`;
}

function row(label, v) {
  return `<tr><td>${label}</td><td class="${v < 0 ? 'neg' : ''}">${money(v)}</td></tr>`;
}
function rowTotal(label, v, strong = false) {
  return `<tr class="total ${strong ? 'strong' : ''}"><td>${label}</td><td class="${v < 0 ? 'neg' : 'pos'}">${money(v)}</td></tr>`;
}

function monthTable() {
  const hist = S.finance.history;
  if (!hist.length) return '';
  const by = new Map();
  for (const r of hist) {
    const k = r.date.toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
    const m = by.get(k) || { revenue: 0, cost: 0, result: 0, pax: 0, days: 0 };
    m.revenue += r.revenue; m.cost += r.cost; m.result += r.result; m.pax += r.pax; m.days++;
    by.set(k, m);
  }
  const rows = [...by.entries()].slice(-6).map(([k, m]) =>
    `<tr><td>${k}</td><td>${money(m.revenue)}</td><td class="neg">${money(-m.cost)}</td>
     <td class="${m.result < 0 ? 'neg' : 'pos'}">${money(m.result)}</td></tr>`).join('');
  return `<article class="card">
      <h3>Fechamento mensal</h3>
      <table class="pl months">
        <thead><tr><th>Mês</th><th>Receita</th><th>Custo</th><th>Resultado</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </article>`;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

function updateEvents() {
  const T = S.today;
  const w = S.weather || {};
  const strike = S.strikeNotice;

  const matches = (T.matches || []).map((m) => `
    <li><span class="ev-time">${hourLabel(m.kickoff)}</span>
      <div><strong>${m.club} × ${m.opponent}</strong>
      <span class="muted">${m.venueName} · ${n0(m.attendance)} pessoas · ${pct(m.railShare)} de trilhos</span></div></li>`).join('');
  const shows = (T.shows || []).map((s) => `
    <li><span class="ev-time">${hourLabel(s.start)}</span>
      <div><strong>${s.name}</strong>
      <span class="muted">${s.venueName} · ${n0(s.attendance)} pessoas</span></div></li>`).join('');

  const active = S.activeEvents.map((e) => {
    const line = S.net.lines[e.lineIdx];
    const left = Math.max(0, e.until - (S.day * 1440 + S.t));
    return `<li class="alert"><span class="ev-time">${e.icon}</span>
      <div><strong>${e.title}</strong>
      <span class="muted" style="color:${line.color}">Linha ${line.num}-${line.name}</span>
      <span class="muted">restam ${Math.ceil(left)} min</span></div></li>`;
  }).join('') || '<li class="muted pad">Nenhuma ocorrência ativa.</li>';

  els.events.innerHTML = `
    <div class="stack">
      <article class="card weather">
        <h3>Condições de hoje</h3>
        <div class="wx">
          <span class="wx-icon">${w.icon || '—'}</span>
          <div>
            <strong>${w.label || '—'} · ${n1(w.temp || 0)} °C</strong>
            <span class="muted">demanda ${w.demandMult >= 1 ? '+' : ''}${pct((w.demandMult || 1) - 1, 0)} ·
              velocidade ${pct((w.speedMult || 1) - 1, 0)} ·
              risco de falha ×${n1(w.failMult || 1)}</span>
          </div>
        </div>
        ${T.holiday ? `<p class="tag">Feriado: ${T.holidayName}</p>` : ''}
        ${S.strikeToday ? `<p class="tag bad">Paralisação ${S.strikeToday.severity} em curso</p>` : ''}
      </article>

      <article class="card">
        <h3>Agenda</h3>
        <ul class="ev-list">${matches + shows || '<li class="muted pad">Dia sem grandes eventos.</li>'}</ul>
      </article>

      <article class="card">
        <h3>Ocorrências ativas</h3>
        <ul class="ev-list">${active}</ul>
      </article>

      <article class="card">
        <h3>Relações sindicais</h3>
        <div class="meter"><i style="width:${S.ops.unionAnger}%; background:${S.ops.unionAnger > 60 ? CHART.negative : CHART.ridership}"></i></div>
        <dl class="kv">
          <div><dt>Tensão sindical</dt><dd>${Math.round(S.ops.unionAnger)} / 100</dd></div>
          <div><dt>Índice salarial</dt><dd>${n1(S.ops.wageIndex * 100)}%</dd></div>
        </dl>
        ${strike ? `
          <p class="tag bad">Paralisação ${strike.severity} marcada para
            ${dateOf(strike.day).toLocaleDateString('pt-BR')} — reivindicação de
            +${(strike.demand * 100).toFixed(0)}%.</p>
          <div class="btn-row">
            <button class="btn" data-neg="full">Aceitar integral</button>
            <button class="btn ghost" data-neg="half">Contraproposta 50%</button>
            <button class="btn ghost" data-neg="none">Recusar</button>
          </div>` : '<p class="hint">Sem paralisações anunciadas. Salários acima da inflação reduzem a tensão.</p>'}
      </article>

      <article class="card">
        <h3>Diário de operação</h3>
        <ul class="log">
          ${S.log.slice(0, 40).map((l) => `<li class="l-${l.kind}"><span>${clock(l.t)}</span>${l.text}</li>`).join('')}
        </ul>
      </article>
    </div>`;

  els.events.querySelectorAll('[data-neg]').forEach((b) => {
    b.addEventListener('click', () => { negotiate(b.dataset.neg); updateEvents(); });
  });
}

// ---------------------------------------------------------------------------
// Legend, station card, incident modal
// ---------------------------------------------------------------------------

function buildLegend() {
  els.legend.innerHTML = `<div class="lg-row">${S.net.lines.map((l) =>
    `<button class="lg" data-li="${l.li}"><i style="background:${l.color}"></i>${l.num}</button>`).join('')}</div>`
    + `<div class="lg-row lg-keys">
         <span class="lg-note">nome da estação
           ${WAIT_STATUS.slice(1).map((s) => `<i style="background:${s.color}" title="${s.label}"></i>`).join('')}
           <em>fila de 4–10 · 10+ min</em></span>
         <span class="lg-note">carga do trem
           <i style="background:${loadColor(0.2)}"></i><i style="background:${loadColor(0.7)}"></i><i style="background:${loadColor(1.1)}"></i>
           <em>vazio · cheio · lotado</em></span>
         <span class="lg-note">trem
           <i class="lg-dot lg-run" title="em movimento"></i>
           <i class="lg-dot lg-berth" title="parado em estação"></i>
           <i class="lg-dot lg-yard" title="recolhido no pátio"></i>
           <em>rodando · na estação · no pátio</em></span>
         <span class="lg-note">nome mais claro = mais gente na plataforma</span>
       </div>`;
  els.legend.addEventListener('click', (e) => {
    const b = e.target.closest('.lg');
    if (!b) return;
    const li = +b.dataset.li;
    map.focusLine = map.focusLine === li ? null : li;
    els.legend.querySelectorAll('.lg').forEach((x) => x.classList.toggle('on', +x.dataset.li === map.focusLine));
  });
}

/** Yards stabling at this station, if any — several lines can share one. */
function depotNote(st) {
  const here = S.net.lines.filter((l) => !l.locked && l.depot && l.stops[l.depot.stop].idx === st.idx);
  if (!here.length) return '';
  const rows = here.map((l) => `<li><i style="background:${l.color}"></i>${systemBadge(l)}
      <span>${l.depot.name}</span><b>${l.depot.held}/${l.fleetOwned}</b></li>`).join('');
  return `<p class="muted small st-depot">Pátio · composições recolhidas</p>
    <ul class="st-lines">${rows}</ul>`;
}

export function showStation(st) {
  if (!st) { els.station.classList.remove('show'); return; }
  els.train.classList.remove('show');
  const lines = st.lines.map((li) => {
    const l = S.net.lines[li];
    const qi = st.lines.indexOf(li);
    const q = st.q[qi];
    const waiting = q[0].w + q[1].w;
    return `<li><i style="background:${l.color}"></i>${systemBadge(l)}
      <span>Linha ${l.num}-${l.name}${l.locked ? ' 🔒' : ''}</span>
      <b>${n0(waiting)}</b></li>`;
  }).join('');
  const hw = st.wait || 0;
  els.station.innerHTML = `
    <button class="close" aria-label="fechar">×</button>
    <h4>${st.name}</h4>
    <p class="muted">${st.lines.length > 1 ? 'Estação de integração' : 'Estação'} ·
      ${n0(st.boarded)} embarques hoje · ${n0(st.alighted)} desembarques</p>
    <div class="st-gauges">
      <div>
        <b style="color:${hw >= 4 ? waitColor(hw) : ''}">${n1(hw)} min</b>
        <span>espera · ${waitLabel(hw)}</span>
      </div>
      <div>
        <b>${n0(st.people || 0)}</b>
        <span>na plataforma</span>
      </div>
    </div>
    <ul class="st-lines">${lines}</ul>
    ${depotNote(st)}
    <p class="muted small">${n0(st.abandoned)} desistências hoje</p>`;
  els.station.classList.add('show');
  els.station.querySelector('.close').onclick = () => {
    els.station.classList.remove('show');
    map.selected = null;
  };
}

// ---------------------------------------------------------------------------
// The dispatch card: what you do to one train, right now
// ---------------------------------------------------------------------------

/**
 * Built once and only refilled, because the train it describes keeps moving:
 * rebuilding the markup under the pointer would make the buttons unclickable.
 */
function buildTrainCard() {
  els.train.innerHTML = `
    <button class="close" aria-label="fechar">×</button>
    <h4 data-f="title">—</h4>
    <p class="muted" data-f="sub">—</p>
    <div class="st-gauges">
      <div><b data-f="load">—</b><span>ocupação</span></div>
      <div><b data-f="gap">—</b><span>intervalo à frente</span></div>
    </div>
    <p class="tc-flag" data-f="flag"></p>
    <div class="tc-acts">
      <button class="btn tiny" data-a="hold30">Segurar 30 s</button>
      <button class="btn tiny" data-a="hold60">+60 s</button>
      <button class="btn tiny" data-a="release">Liberar</button>
      <button class="btn tiny wide" data-a="turn">Retornar na próxima</button>
    </div>
    <p class="hint" data-f="hint"></p>`;

  els.train.querySelector('.close').onclick = () => closeTrainCard();
  els.train.addEventListener('click', (e) => {
    const a = e.target.dataset?.a;
    if (!a) return;
    const cur = map.currentTrain();
    if (!cur) { closeTrainCard(); return; }
    const { line, train } = cur;
    if (a === 'hold30') holdTrain(line, train, 0.5);
    if (a === 'hold60') holdTrain(line, train, 1);
    if (a === 'release') { releaseTrain(line, train); cancelTurn(line, train); }
    if (a === 'turn') {
      const r = train.turnAt >= 0 ? (cancelTurn(line, train), { ok: true, cancelled: true })
                                  : shortTurn(line, train);
      if (!r.ok) log('warn', `${train.id}: ${r.msg}`);
      else if (!r.cancelled) log('info', `${train.id}: ordem de retorno em ${r.at}.`);
    }
    updateTrainCard();
  });
}

export function showTrain(line, train) {
  els.station.classList.remove('show');
  els.train.classList.add('show');
  updateTrainCard();
}

export function closeTrainCard() {
  els.train.classList.remove('show');
  map.selectedTrain = null;
}

/** Clicking a train standing in a yard orders it onto the line. */
export function dispatchFromYard(line, slot) {
  const r = dispatchStabled(line, slot);
  if (!r.ok) log('warn', `Linha ${line.num}: ${r.msg}`);
}

/** Keyboard equivalents, so a selected train can be worked without the mouse. */
export function holdSelected() {
  const cur = map.currentTrain();
  if (!cur) return;
  holdTrain(cur.line, cur.train, 0.5);
  updateTrainCard();
}

export function turnSelected() {
  const cur = map.currentTrain();
  if (!cur) return;
  if (cur.train.turnAt >= 0) { cancelTurn(cur.line, cur.train); }
  else {
    const r = shortTurn(cur.line, cur.train);
    if (!r.ok) log('warn', `${cur.train.id}: ${r.msg}`);
    else log('info', `${cur.train.id}: ordem de retorno em ${r.at}.`);
  }
  updateTrainCard();
}

/** Trains actually working the line, against the target asked for. */
function serviceCounts(line) {
  let staying = 0;
  for (const t of line.trains) if (!t.extra && !t.withdraw) staying++;
  return { staying, target: line.svc.trains };
}

/** Paint the target on the thumb and the real service into the track. */
function paintService(refs) {
  const { staying, target } = serviceCounts(refs.line);
  const max = Math.max(1, refs.line.fleetOwned);
  refs.trains.style.setProperty('--actual', `${(staying / max) * 100}%`);
  refs.trains.classList.toggle('lagging', staying !== target);
  refs.trainsOut.textContent = `${staying}/${target}`;
}

/** Refreshed every frame — a train card that lags its train is worse than none. */
export function updateTrainCard() {
  if (!els.train.classList.contains('show')) return;
  const cur = map.currentTrain();
  if (!cur) { closeTrainCard(); return; }
  const { line, train } = cur;
  const f = (k) => els.train.querySelector(`[data-f="${k}"]`);

  els.train.style.setProperty('--line', line.color);
  const dest = line.stops[train.dir === 0 ? line.stops.length - 1 : 0].name;
  f('title').textContent = `${train.id} → ${dest}`;

  const at = line.stops[train.stop];
  const moving = train.state === TRAIN_STATE.RUN;
  f('sub').textContent = `Linha ${line.num}-${line.name} · ${train.cars} carros · `
    + (moving ? `a caminho de ${at.name}` : `parado em ${at.name}`);

  f('load').textContent = pct(train.load);
  f('load').style.color = loadColor(train.load);

  const gap = gapAhead(line, train);
  const hw = lineHeadway(line);
  f('gap').textContent = isFinite(gap) ? n1(gap) + ' min' : '—';
  // Red when the train ahead is close enough that this one is running its
  // shadow; that is the state the hold button exists to fix.
  f('gap').style.color = isFinite(gap) && isFinite(hw) && gap < hw * 0.45 ? '#DB4F4A'
    : isFinite(gap) && isFinite(hw) && gap > hw * 1.8 ? '#C9A227' : '';

  const flag = f('flag');
  const notes = [];
  if (train.bunched) {
    notes.push(train.holdCandidate
      ? '⚠ comboio — este é o de trás, colado no da frente'
      : '⚠ comboio — há um trem colado atrás deste');
  }
  if (train.hold > 0) notes.push(`⏸ segurado por mais ${n1(train.hold)} min`);
  if (train.turnAt >= 0) notes.push(`↩ retorna em ${line.stops[train.turnAt].name}`);
  if (train.extra) notes.push(`reserva · recolhe em ${Math.max(0, Math.round(train.extraLeft))} min`);
  if (train.withdraw) notes.push('recolhendo ao pátio ao fim da viagem');
  flag.textContent = notes.join(' · ');
  flag.className = 'tc-flag' + (train.bunched ? ' bad' : notes.length ? ' on' : '');

  const holdMaxed = train.hold >= HOLD_MAX - 1e-6;
  els.train.querySelector('[data-a="hold30"]').disabled = holdMaxed;
  els.train.querySelector('[data-a="hold60"]').disabled = holdMaxed;
  els.train.querySelector('[data-a="release"]').disabled = !(train.hold > 0 || train.turnAt >= 0);
  const turnBtn = els.train.querySelector('[data-a="turn"]');
  turnBtn.textContent = train.turnAt >= 0 ? 'Cancelar retorno' : 'Retornar na próxima';

  // Honest about the hold: the line already regulates its own headways at every
  // stop, so a hold is dwell on top of that. It buys spacing and costs
  // throughput — useful before a surge, not as a cure for a bunch.
  f('hint').textContent = train.turnAt >= 0
    ? 'Todos a bordo descem no ponto de retorno e refazem a rota.'
    : `Segurar mantém as portas abertas e o trem segue embarcando, mas custa `
      + `capacidade: a linha já regula o intervalo sozinha a cada parada. `
      + `Máximo de ${n1(HOLD_MAX)} min.`;
}

// ---------------------------------------------------------------------------
// The alert strip: what needs a dispatcher right now
// ---------------------------------------------------------------------------

let alertSig = '';

function updateAlerts() {
  const list = (S.bunchAlerts || []).slice(0, 4);
  const sig = list.map((a) => a.li + ':' + a.n + (a.saturated ? 's' : '')).join('|');
  if (sig === alertSig) return;
  alertSig = sig;
  if (!list.length) { els.alerts.classList.remove('show'); els.alerts.innerHTML = ''; return; }
  els.alerts.innerHTML = list.map((a) => {
    const l = S.net.lines[a.li];
    // Saying "hold the trailing train" to someone whose line is one long platoon
    // is bad advice; that line needs trains or cars, not regulation.
    const what = a.saturated
      ? `saturada · ${a.n} pares colados — falta capacidade`
      : `${a.n} par${a.n > 1 ? 'es' : ''} de trens colados`;
    // The offered action is a reserve, not a hold: this railway already
    // regulates its own headways, and capacity is what actually moves the needle.
    const res = reserveCount(l);
    return `<div class="alert${a.saturated ? ' sat' : ''}" style="--line:${l.color}" data-li="${a.li}">
        <i></i>
        <span><b>Linha ${l.num}-${l.name}</b>${what}</span>
        <button class="btn tiny" data-res="${a.li}" ${res ? '' : 'disabled'}
          title="${res ? `Chama 1 reserva do pátio por ${RESERVE_MIN} min` : 'Sem reserva no pátio'}"
        >Reserva${res ? ` (${res})` : ''}</button>
      </div>`;
  }).join('');
  els.alerts.classList.add('show');
}

function bindAlerts() {
  els.alerts.addEventListener('click', (e) => {
    const res = e.target.dataset?.res;
    if (res != null) {
      e.stopPropagation();
      const line = S.net.lines[+res];
      const r = injectReserve(line);
      if (!r.ok) log('warn', `Linha ${line.num}: ${r.msg}`);
      alertSig = '';                      // reserve count changed; force a repaint
      return;
    }
    const row = e.target.closest('[data-li]');
    if (row) {
      const li = +row.dataset.li;
      map.focusLine = map.focusLine === li ? null : li;
      for (const c of cards) c.card.classList.toggle('focused', map.focusLine === c.line.li);
    }
  });
}

export function renderModal() {
  const p = S.pending;
  if (!p) { els.modal.classList.remove('show'); els.modal.innerHTML = ''; return; }
  if (els.modal.dataset.id === p.title + p.opened) return;
  els.modal.dataset.id = p.title + p.opened;
  const line = S.net.lines[p.lineIdx];
  els.modal.innerHTML = `
    <div class="modal-card" style="--line:${line.color}">
      <div class="modal-head"><span class="modal-icon">${p.icon}</span>
        <div><h3>${p.title}</h3><span class="muted">Linha ${line.num}-${line.name} · ${clock(S.t)}</span></div></div>
      <p>${p.text}</p>
      <p class="hint">Estimativa inicial: ${Math.round(p.baseMins)} minutos de impacto.
        A simulação está pausada aguardando sua decisão — sem resposta, o
        procedimento padrão é aplicado.</p>
      <div class="countdown"><i style="animation-duration:${DECISION_SECONDS}s"></i></div>
      <div class="modal-opts">
        ${p.spec.options.map((o, i) => `
          <button class="opt" data-i="${i}">
            <strong>${o.label}</strong>
            <span class="muted">${o.desc}</span>
          </button>`).join('')}
      </div>
    </div>`;
  els.modal.classList.add('show');
  els.modal.querySelectorAll('.opt').forEach((b) => {
    b.addEventListener('click', () => {
      resolvePending(+b.dataset.i);
      els.modal.dataset.id = '';
      renderModal();
    });
  });
}

/** The persistent objective card, shown over the map in tutorial mode. */
export function renderTutorial() {
  const t = S.tutorial;
  const card = els.tutorial;
  const toast = els.unlock;
  if (!t) { card.classList.remove('show'); toast.classList.remove('show'); return; }

  if (t.justUnlocked) {
    const u = t.justUnlocked;
    if (toast.dataset.k !== u.title) {
      toast.dataset.k = u.title;
      toast.innerHTML = `
        <div class="unlock-inner">
          <span class="unlock-kicker">Objetivo concluído</span>
          <strong>${u.title}</strong>
          <p>${u.reward}</p>
          ${u.lines.length ? `<div class="unlock-lines">${u.lines.map((n) => {
            const l = S.net.lines.find((x) => `Linha ${x.num}-${x.name}` === n);
            return `<span class="chip" style="background:${l ? l.color : '#666'}">${l ? l.num : ''}</span>`;
          }).join('')}</div>` : ''}
          <button class="btn" id="unlock-ok">Continuar</button>
        </div>`;
      toast.classList.add('show');
      toast.querySelector('#unlock-ok').onclick = () => {
        dismissUnlock();
        toast.classList.remove('show');
        toast.dataset.k = '';
      };
    }
  }

  const stage = currentStage();
  if (!stage) {
    if (card.dataset.k !== 'done') {
      card.dataset.k = 'done';
      card.innerHTML = `<div class="tut-head"><span class="tut-step">✓</span>
          <strong>Tutorial concluído</strong></div>
        <p>A rede inteira está sob sua responsabilidade.</p>`;
    }
    card.classList.add('show');
    return;
  }

  const prog = Math.max(0, Math.min(1, stage.progress()));
  const key = stage.id + Math.round(prog * 100);
  if (card.dataset.k !== key) {
    card.dataset.k = key;
    card.innerHTML = `
      <div class="tut-head">
        <span class="tut-step">${S.tutorial.stage + 1}/${stageCount()}</span>
        <strong>${stage.title}</strong>
      </div>
      <p>${stage.text}</p>
      <div class="tut-goal">
        <span>${stage.goal}</span>
        <div class="meter"><i style="width:${prog * 100}%; background:var(--accent)"></i></div>
      </div>`;
  }
  card.classList.add('show');
}

export function renderGameOver() {
  if (!S.gameOver) return;
  els.modal.innerHTML = `<div class="modal-card">
      <div class="modal-head"><span class="modal-icon">⛔</span>
        <div><h3>Fim de jogo</h3><span class="muted">${dateLabel(dateOf(S.day))}</span></div></div>
      <p>${S.gameOver}</p>
      <div class="modal-opts"><button class="opt" onclick="location.reload()"><strong>Recomeçar</strong></button></div>
    </div>`;
  els.modal.classList.add('show');
}

// ---------------------------------------------------------------------------

let activeTab = 'ops';
export function setTab(name) {
  activeTab = name;
  for (const k of ['ops', 'fares', 'fin', 'events']) {
    els[k].classList.toggle('active', k === name);
    document.querySelector(`[data-tab="${k}"]`)?.classList.toggle('active', k === name);
  }
  updatePanels(true);
}

export function updatePanels(force = false) {
  updateOps();
  updateAlerts();
  if (activeTab === 'fares') updateFares();
  if (activeTab === 'fin') updateFinance();
  if (activeTab === 'events') updateEvents();
  const l = S.log[0];
  els.ticker.innerHTML = l
    ? `<span class="t-${l.kind}">${clock(l.t)}</span> ${l.text}`
    : '<span class="muted">Operação normal em toda a rede.</span>';
}
