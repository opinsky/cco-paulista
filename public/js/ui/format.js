const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const n0 = (v) => nf0.format(v || 0);
export const n1 = (v) => nf1.format(v || 0);

/** Compact money in reais: 1,2 mi / 340 mil / R$ 5,20 */
export function money(v, sign = false) {
  const s = v < 0 ? '−' : sign ? '+' : '';
  const a = Math.abs(v || 0);
  if (a >= 1e9) return `${s}R$ ${nf2.format(a / 1e9)} bi`;
  if (a >= 1e6) return `${s}R$ ${nf1.format(a / 1e6)} mi`;
  if (a >= 1e3) return `${s}R$ ${nf0.format(a / 1e3)} mil`;
  return `${s}R$ ${nf2.format(a)}`;
}

export const brl = (v) => 'R$ ' + nf2.format(v || 0);

export function clock(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60), mm = Math.floor(m % 60);
  return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

export function hourLabel(h) {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

export function dateLabel(d) {
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
}

export function pct(v, digits = 0) {
  return (v * 100).toFixed(digits).replace('.', ',') + '%';
}

// Platform waiting time as a three-state status scale. Validated against the
// map surface for deuteranopia and normal-vision separation; the yellow sits
// slightly above the categorical lightness band on purpose, because rising
// severity should gain salience rather than hold equal visual weight.
export const WAIT_STATUS = [
  { max: 4, color: '#4A82DE', label: 'até 4 min' },
  { max: 10, color: '#C9A227', label: '4 a 10 min' },
  { max: Infinity, color: '#DB4F4A', label: 'mais de 10 min' },
];

/** Colour for how long the front of the queue has been waiting, in minutes. */
export function waitColor(mins) {
  for (const s of WAIT_STATUS) if (mins < s.max) return s.color;
  return WAIT_STATUS[WAIT_STATUS.length - 1].color;
}

export function waitLabel(mins) {
  if (mins < 4) return 'normal';
  if (mins < 10) return 'atenção';
  return 'crítica';
}

/** Green → amber → red ramp used for load factors and crowding. */
export function loadColor(load) {
  const t = Math.max(0, Math.min(1.35, load)) / 1.35;
  const stops = [
    [0.00, [56, 200, 140]],
    [0.45, [120, 205, 105]],
    [0.65, [235, 190, 80]],
    [0.82, [240, 140, 60]],
    [1.00, [235, 75, 75]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0] || i === stops.length - 1) {
      const a = stops[i - 1], b = stops[i];
      const k = Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0])));
      const c = a[1].map((v, j) => Math.round(v + (b[1][j] - v) * k));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return '#e44';
}
