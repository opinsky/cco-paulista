import { S, SPEEDS, initState, dateOf, alignToServiceStart, pushTrend } from './sim/state.js';
import { rebuildMatrices } from './sim/demand.js';
import { advance, startDay } from './sim/engine.js';
import { startTutorial } from './sim/tutorial.js';
import { stats as paxStats } from './sim/passengers.js';
import { totals } from './sim/economy.js';
import { NetworkMap } from './ui/map.js';
import * as panels from './ui/panels.js';
import { sparkline, CHART } from './ui/charts.js';
import { money, n0, n1, clock, dateLabel, waitColor } from './ui/format.js';

initState();
rebuildMatrices();
S.agentScaleLive = S.fidelity;
S.speed = 0;                     // held until the briefing is dismissed
startDay();
pushTrend();                     // one sample, so the HUD charts start alive

const canvas = document.getElementById('map');
const map = new NetworkMap(canvas);
map.fit();
map.onSelect = (hit) => {
  if (hit && hit.kind === 'train') panels.showTrain(hit.line, hit.train);
  else if (hit && hit.kind === 'yard') panels.dispatchFromYard(hit.line, hit.slot);
  else panels.showStation(hit ? hit.st : null);
};

panels.initPanels(map);
panels.setTab('ops');

// --- speed control ----------------------------------------------------------
const speedBar = document.getElementById('speeds');
speedBar.innerHTML = SPEEDS.map((s, i) =>
  `<button data-s="${i}" class="${i === S.speed ? 'active' : ''}">${s.label}</button>`).join('');
speedBar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) setSpeed(+b.dataset.s);
});
function setSpeed(i) {
  S.speed = Math.max(0, Math.min(SPEEDS.length - 1, i));
  speedBar.querySelectorAll('button').forEach((b, j) => b.classList.toggle('active', j === S.speed));
}
let lastRunning = 4;

document.querySelectorAll('#tabs button').forEach((b) => {
  b.addEventListener('click', () => panels.setTab(b.dataset.tab));
});
document.getElementById('btn-fit').onclick = () => map.fit(60, true);
document.getElementById('btn-all').onclick = () => map.fit(40, false);
document.getElementById('btn-zoom-in').onclick = () => map.zoomBy(1.35);
document.getElementById('btn-zoom-out').onclick = () => map.zoomBy(1 / 1.35);

for (const [id, key] of [['lay-wait', 'wait'], ['lay-crowd', 'crowd'], ['lay-tags', 'trainTags']]) {
  const el = document.getElementById(id);
  el.checked = map.layers[key];
  el.addEventListener('change', () => { map.layers[key] = el.checked; });
}

function begin(tutorialMode) {
  if (tutorialMode) {
    startTutorial();
    document.body.classList.add('tutorial-on');
    rebuildMatrices();
    // With only Linha 1-Azul open, the day starts when Linha 1-Azul does.
    alignToServiceStart();
    startDay();
    map.fit(60, true);
  }
  document.getElementById('intro').classList.remove('show');
  setSpeed(4);                   // 60× — one simulated day in about 24 minutes
}
document.getElementById('intro-start').onclick = () => begin(false);
document.getElementById('intro-tutorial').onclick = () => begin(true);

window.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (S.speed === 0) setSpeed(lastRunning); else { lastRunning = S.speed; setSpeed(0); }
  } else if (e.key >= '1' && e.key <= '6') {
    setSpeed(+e.key);
  } else if (e.key === 'f' || e.key === 'F') {
    map.fit(60, true);
  } else if (e.key === 'a' || e.key === 'A') {
    map.fit(40, false);
  } else if (e.key === '+' || e.key === '=') {
    map.zoomBy(1.35);
  } else if (e.key === '-' || e.key === '_') {
    map.zoomBy(1 / 1.35);
  } else if (e.key === 'h' || e.key === 'H') {
    panels.holdSelected();
  } else if (e.key === 't' || e.key === 'T') {
    panels.turnSelected();
  } else if (e.key === 'Escape') {
    panels.closeTrainCard();
  }
});

window.addEventListener('resize', () => map.resize());

// --- HUD --------------------------------------------------------------------
const hud = {
  clock: document.getElementById('hud-clock'),
  date: document.getElementById('hud-date'),
  weather: document.getElementById('hud-weather'),
  cash: document.getElementById('kpi-cash'),
  result: document.getElementById('kpi-result'),
  pax: document.getElementById('kpi-pax'),
  paxSpark: document.getElementById('pax-spark'),
  sat: document.getElementById('kpi-sat'),
  satSpark: document.getElementById('sat-spark'),
  wait: document.getElementById('kpi-wait'),
  waitSpark: document.getElementById('wait-spark'),
  waiting: document.getElementById('kpi-waiting'),
  crowdSpark: document.getElementById('crowd-spark'),
  punct: document.getElementById('kpi-punct'),
  live: document.getElementById('kpi-live'),
};

function updateHud() {
  hud.clock.textContent = clock(S.t);
  hud.date.textContent = dateLabel(dateOf(S.day));
  const w = S.weather;
  if (w) {
    hud.weather.innerHTML =
      `<span class="wx-icon">${w.icon}</span><div><strong>${n1(w.temp)} °C</strong><span>${w.label}</span></div>`;
  }
  const t = totals(S.finance.today);
  hud.cash.textContent = money(S.finance.cash);
  hud.cash.className = S.finance.cash < 0 ? 'neg' : '';
  hud.result.textContent = money(t.result, true);
  hud.result.className = t.result < 0 ? 'neg' : 'pos';
  hud.pax.textContent = n0(S.finance.today.pax);

  const sat = S.ops.satisfaction;
  hud.sat.textContent = Math.round(sat);
  hud.sat.className = sat < 40 ? 'neg' : sat > 70 ? 'pos' : '';

  // Network-wide waiting: how long, and how many.
  const hasWait = S.ops.hasWaitData;
  const wait = hasWait ? S.ops.avgWait : 0;
  hud.wait.textContent = hasWait ? n1(wait) + ' min' : '—';
  hud.wait.style.color = hasWait && wait >= 2 ? waitColor(wait) : '';

  const waiting = S.live?.waiting ?? 0;
  hud.waiting.textContent = n0(waiting);

  // The last eight simulated hours of each, so the topbar shows the direction
  // things are moving in and not just where they stand.
  const tr = S.trend;
  const satTone = sat >= 70 ? CHART.positive : sat >= 45 ? CHART.ridership : CHART.negative;
  sparkline(hud.paxSpark, tr.pax, CHART.ridership, { floor: 50_000 });
  sparkline(hud.satSpark, tr.sat, satTone, { span: 20, bounds: [0, 100] });
  sparkline(hud.waitSpark, tr.wait, waitColor(wait), { floor: 6 });
  sparkline(hud.crowdSpark, tr.waiting, waitColor(S.live?.worstWait ?? 0), { floor: 50_000 });

  hud.punct.textContent = n1(S.ops.punctuality) + '%';
  hud.live.textContent = n0(paxStats.people);
}

// --- main loop --------------------------------------------------------------
let last = performance.now();
let panelAcc = 0, hudAcc = 0;

// Handy from the browser console: inspect state, force a redraw, step the clock.
window.cco = { S, map, panels, redraw: () => map.draw() };

function frame(now) {
  const dt = Math.min(120, now - last);
  last = now;

  advance(dt);
  map.draw();
  // The dispatch card describes a train that is moving underneath it, so it is
  // refreshed with the map rather than on the slow panel timer.
  panels.updateTrainCard();
  panels.renderModal();
  panels.renderTutorial();
  if (S.gameOver) panels.renderGameOver();

  hudAcc += dt;
  if (hudAcc > 120) { updateHud(); hudAcc = 0; }
  panelAcc += dt;
  if (panelAcc > 420) { panels.updatePanels(); panelAcc = 0; }

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
