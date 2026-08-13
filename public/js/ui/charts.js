// Small HUD charts. Palette validated for the dark surface #10161f
// (lightness band, chroma floor, deuteranopia separation, contrast).
// Result bars are a diverging pair around a zero baseline — polarity, not
// identity — so they also carry position as a secondary encoding.

export const CHART = {
  surface: '#10161f',
  positive: '#0F9E86',
  negative: '#DB4F4A',
  cash: '#4A82DE',
  ridership: '#B5822A',
  grid: 'rgba(255,255,255,0.07)',
  axis: 'rgba(255,255,255,0.16)',
  ink: '#e6edf5',
  muted: '#8496ab',
};

function prep(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  return { ctx, w: r.width, h: r.height };
}

function roundTopRect(ctx, x, y, w, h, r) {
  // Rounded at the data end only; the baseline end stays square.
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h));
  ctx.beginPath();
  if (h >= 0) {
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h);
  } else {
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y - rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y - rr);
    ctx.lineTo(x + w, y + h);
  }
  ctx.closePath();
}

/** Daily surplus / deficit, diverging around zero. */
export function resultBars(canvas, values, hoverIdx = -1) {
  const p = prep(canvas);
  if (!p) return;
  const { ctx, w, h } = p;
  const pad = { t: 8, b: 14, l: 4, r: 4 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  const max = Math.max(1, ...values.map((v) => Math.abs(v)));
  const zeroY = pad.t + ih * (max / (max * 2));

  ctx.strokeStyle = CHART.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad.l, zeroY + 0.5); ctx.lineTo(w - pad.r, zeroY + 0.5);
  ctx.stroke();

  const n = Math.max(1, values.length);
  const slot = iw / n;
  const bw = Math.max(2, slot - 2);   // 2px surface gap between bars
  values.forEach((v, i) => {
    const x = pad.l + i * slot + (slot - bw) / 2;
    const bh = (v / max) * (ih / 2);
    ctx.fillStyle = v >= 0 ? CHART.positive : CHART.negative;
    ctx.globalAlpha = hoverIdx === -1 || hoverIdx === i ? 1 : 0.45;
    roundTopRect(ctx, x, zeroY - bh, bw, bh, 3);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
}

/** Single-series line. No legend — the panel title names it. */
export function lineSeries(canvas, values, color, { fill = true, zeroBase = false } = {}) {
  const p = prep(canvas);
  if (!p || values.length === 0) return;
  const { ctx, w, h } = p;
  const pad = { t: 8, b: 8, l: 2, r: 2 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  let min = Math.min(...values), max = Math.max(...values);
  if (zeroBase) min = Math.min(0, min);
  if (max === min) { max += 1; min -= 1; }
  const X = (i) => pad.l + (values.length === 1 ? iw / 2 : (i / (values.length - 1)) * iw);
  const Y = (v) => pad.t + ih - ((v - min) / (max - min)) * ih;

  if (min < 0 && max > 0) {
    ctx.strokeStyle = CHART.grid;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad.l, Y(0) + 0.5); ctx.lineTo(w - pad.r, Y(0) + 0.5); ctx.stroke();
  }

  if (fill) {
    const g = ctx.createLinearGradient(0, pad.t, 0, h);
    g.addColorStop(0, color + '4d');
    g.addColorStop(1, color + '00');
    ctx.beginPath();
    ctx.moveTo(X(0), Y(values[0]));
    values.forEach((v, i) => ctx.lineTo(X(i), Y(v)));
    ctx.lineTo(X(values.length - 1), h - pad.b);
    ctx.lineTo(X(0), h - pad.b);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
  }

  ctx.beginPath();
  values.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Terminal marker (≥8px hit area), ringed against the surface.
  const lx = X(values.length - 1), ly = Y(values[values.length - 1]);
  ctx.beginPath(); ctx.arc(lx, ly, 4.5, 0, 7);
  ctx.fillStyle = color; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = CHART.surface; ctx.stroke();
}

/**
 * Topbar sparkline: the last few simulated hours of one KPI, drawn small enough
 * to sit under the number it belongs to. The stroke carries the status colour of
 * the current value, so the chip reads at a glance and the shape answers the
 * question a bare number cannot — whether it is getting better or worse.
 * The scale is zero-based with a `floor`, so an idle night does not blow a flat
 * line up into a mountain range. `span` instead tracks the data, widening to at
 * least that many units inside `bounds`: satisfaction moves a couple of points
 * over a day, and a rigid 0–100 axis would flatten every one of those moves into
 * a straight line — which is the one thing a trend chart must not do.
 */
export function sparkline(canvas, values, color, { floor = 1, span = 0, bounds = null } = {}) {
  const p = prep(canvas);
  if (!p) return;
  const { ctx, w, h } = p;
  if (!values.length) return;
  const pad = 2.5;
  const iw = w - pad * 2, ih = h - pad * 2 - 1;
  let min = 0, max = Math.max(floor, ...values) * 1.08;
  if (span > 0) {
    const lo = Math.min(...values), hi = Math.max(...values);
    const half = Math.max(span, (hi - lo) * 1.3) / 2, mid = (lo + hi) / 2;
    min = mid - half; max = mid + half;
    if (bounds) {
      if (min < bounds[0]) { max += bounds[0] - min; min = bounds[0]; }
      if (max > bounds[1]) { min = Math.max(bounds[0], min - (max - bounds[1])); max = bounds[1]; }
    }
  }
  const range = max - min || 1;
  const X = (i) => pad + (values.length === 1 ? iw : (i / (values.length - 1)) * iw);
  const Y = (v) => pad + ih - ((Math.max(min, Math.min(max, v)) - min) / range) * ih;

  const g = ctx.createLinearGradient(0, pad, 0, h);
  g.addColorStop(0, color + '59');
  g.addColorStop(1, color + '00');
  ctx.beginPath();
  ctx.moveTo(X(0), Y(values[0]));
  values.forEach((v, i) => ctx.lineTo(X(i), Y(v)));
  ctx.lineTo(X(values.length - 1), h - pad);
  ctx.lineTo(X(0), h - pad);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();

  ctx.beginPath();
  values.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.stroke();

  const lx = X(values.length - 1), ly = Y(values[values.length - 1]);
  ctx.beginPath(); ctx.arc(lx, ly, 2, 0, 7);
  ctx.fillStyle = color; ctx.fill();
}

/** Load-factor profile bar strip used on the line cards. */
export function miniBar(canvas, value, color) {
  const p = prep(canvas);
  if (!p) return;
  const { ctx, w, h } = p;
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  roundTopRect(ctx, 0, 0, w, h, h / 2); ctx.fill();
  const v = Math.max(0, Math.min(1.25, value)) / 1.25;
  ctx.fillStyle = color;
  roundTopRect(ctx, 0, 0, Math.max(3, w * v), h, h / 2); ctx.fill();
}
