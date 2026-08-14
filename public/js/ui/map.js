// Canvas map of the network. Real line colours, double track with one rail per
// direction, parallel corridors where lines share a right-of-way, live train
// dots coloured by load, and station names that brighten and redden with the
// crowd standing on the platform.

import { S, lineHeadway } from '../sim/state.js';
import { FOOT_LINKS } from '../data/network.js';
import { trainXY, TRAIN_STATE } from '../sim/trains.js';
import { gapAhead } from '../sim/dispatch.js';
import { loadColor, waitColor } from './format.js';

const BG = '#080b11';

/** How far in the map will go. Beyond this the track geometry stops growing and
 *  only the spacing between stations opens up, which is where it stops earning. */
const MAX_ZOOM = 320;

/** Colour of a train standing in a yard: cold, and never a load colour. */
const STABLED = '#5d6b7b';

/** Collar on a train standing at a platform, as against one on the move. */
const BERTHED = '#e8eef6';

/** Collar on a train stopped in the queue for a platform it cannot enter yet. */
const STOPPED = '#E4A93C';

/**
 * How busy a platform reads on its own name. The crowd on a platform runs from
 * a couple of hundred at the median to a few thousand at the worst stations in
 * the peak, so the emphasis ramps between those; below the floor a station is
 * having an ordinary morning and should stay quiet on the map.
 */
const CROWD_FLOOR = 250, CROWD_FULL = 2500;

/** Blend two #rrggbb colours. */
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = Math.round((pa >> 16) + (((pb >> 16) - (pa >> 16)) * t));
  const g = Math.round(((pa >> 8) & 255) + ((((pb >> 8) & 255) - ((pa >> 8) & 255)) * t));
  const bl = Math.round((pa & 255) + (((pb & 255) - (pa & 255)) * t));
  return `rgb(${r},${g},${bl})`;
}

export class NetworkMap {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.scale = 14;
    this.cx = 0; this.cy = 0;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.hover = null;
    this.hoverTrain = null;
    this.hoverYard = null;
    this.labelBoxes = null;
    this.selected = null;
    // The train under dispatch, held by id so it survives the roster churning.
    this.selectedTrain = null;
    this.focusLine = null;
    this.corridors = null;
    this.onSelect = null;
    // Overlay toggles, driven by the checkboxes above the map.
    this.layers = { wait: true, crowd: true, trainTags: false };
    this._bind();
    this.resize();
  }

  _bind() {
    const cv = this.cv;
    let dragging = false, lx = 0, ly = 0, moved = 0;
    cv.addEventListener('pointerdown', (e) => {
      dragging = true; moved = 0; lx = e.clientX; ly = e.clientY;
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      const r = cv.getBoundingClientRect();
      if (dragging) {
        const dx = e.clientX - lx, dy = e.clientY - ly;
        moved += Math.abs(dx) + Math.abs(dy);
        this.cx -= dx / this.scale;
        this.cy += dy / this.scale;
        lx = e.clientX; ly = e.clientY;
      }
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
      // Trains are drawn on top and are the thing you act on, so they win the
      // pointer; stations are the fallback.
      this.hoverTrain = this.pickTrain(this.pointer.x, this.pointer.y);
      this.hoverYard = this.hoverTrain ? null : this.pickYardSlot(this.pointer.x, this.pointer.y);
      this.hover = (this.hoverTrain || this.hoverYard)
        ? null : this.pick(this.pointer.x, this.pointer.y);
      cv.style.cursor = (this.hover || this.hoverTrain || this.hoverYard)
        ? 'pointer' : dragging ? 'grabbing' : 'grab';
    });
    const end = (e) => {
      if (dragging && moved < 5) {
        // Take the coordinates off the event itself rather than the last hover:
        // a tap, or a click with no pointer movement before it, never produces
        // a pointermove and would otherwise be read as a click at the origin.
        const r = cv.getBoundingClientRect();
        const px = e.clientX - r.left, py = e.clientY - r.top;
        const tr = this.pickTrain(px, py);
        const yard = tr ? null : this.pickYardSlot(px, py);
        if (tr) {
          this.selectedTrain = { li: tr.line.li, id: tr.train.id };
          this.selected = null;
          if (this.onSelect) this.onSelect({ kind: 'train', line: tr.line, train: tr.train });
        } else if (yard) {
          // Clicking a stabled train orders it out of the yard.
          if (this.onSelect) this.onSelect({ kind: 'yard', line: yard.line, slot: yard.slot });
        } else {
          const hit = this.pick(px, py);
          this.selected = hit ? hit.idx : null;
          this.selectedTrain = null;
          if (this.onSelect) this.onSelect(hit ? { kind: 'station', st: hit } : null);
        }
      }
      dragging = false;
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', () => { dragging = false; });
    cv.addEventListener('pointerleave', () => { this.pointer = null; this.hover = null; this.hoverYard = null; });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const before = this.toWorld(mx, my);
      const k = Math.exp(-e.deltaY * 0.0016);
      this.scale = Math.max(3.2, Math.min(MAX_ZOOM, this.scale * k));
      const after = this.toWorld(mx, my);
      this.cx += before.x - after.x;
      this.cy += before.y - after.y;
    }, { passive: false });
  }

  resize() {
    const r = this.cv.getBoundingClientRect();
    this.w = r.width; this.h = r.height;
    this.cv.width = Math.round(r.width * this.dpr);
    this.cv.height = Math.round(r.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  toScreen(x, y) {
    return { x: (x - this.cx) * this.scale + this.w / 2, y: -(y - this.cy) * this.scale + this.h / 2 };
  }
  toWorld(sx, sy) {
    return { x: (sx - this.w / 2) / this.scale + this.cx, y: -(sy - this.h / 2) / this.scale + this.cy };
  }

  /** Zoom about the centre of the viewport, for the on-screen buttons and keys. */
  zoomBy(factor) {
    const mid = this.toWorld(this.w / 2, this.h / 2);
    this.scale = Math.max(3.2, Math.min(MAX_ZOOM, this.scale * factor));
    const after = this.toWorld(this.w / 2, this.h / 2);
    this.cx += mid.x - after.x;
    this.cy += mid.y - after.y;
  }

  fit(pad = 60, coreOnly = true) {
    const sts = S.net.stations.filter((s) => !coreOnly || (Math.abs(s.x) < 16 && Math.abs(s.y) < 14));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const s of sts) {
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
    }
    this.cx = (minX + maxX) / 2; this.cy = (minY + maxY) / 2;
    this.scale = Math.min((this.w - pad * 2) / (maxX - minX), (this.h - pad * 2) / (maxY - minY));
  }

  focusStation(idx) {
    const s = S.net.stations[idx];
    if (!s) return;
    this.cx = s.x; this.cy = s.y;
    this.scale = Math.max(this.scale, 26);
    this.selected = idx;
  }

  /**
   * The station under the pointer, hit on its name rather than on its mark. The
   * mark is a narrow bar with trains standing on and beside it, so aiming at it
   * meant fighting the trains for the pointer; the label is a large, unambiguous
   * target sitting in clear space. Boxes come from the last frame's label pass,
   * so a station whose name was crowded out is not hoverable until you zoom in
   * far enough for it to be drawn.
   */
  pick(sx, sy) {
    const boxes = this.labelBoxes;
    if (!boxes) return null;
    for (const b of boxes) {
      if (sx >= b.x - 3 && sx <= b.x + b.w + 3 && sy >= b.y - 3 && sy <= b.y + b.h + 3) return b.st;
    }
    return null;
  }

  /** A train standing in a yard, for the dispatcher to order out. */
  pickYardSlot(sx, sy) {
    if (!this.corridors) this.buildCorridors();
    const G = this.geom();
    const R = Math.max(9, Math.min(G.lw * 0.5, G.gapIn * 0.44) + 5);
    let best = null, bd = R * R;
    for (const line of S.net.lines) {
      if (!line.depot || line.locked) continue;
      if (this.focusLine !== null && this.focusLine !== line.li) continue;
      for (const slot of line.depot.slots) {
        const w = this.yardSlotXY(line, slot);
        const p = this.toScreen(w.x, w.y);
        const dx = p.x - sx, dy = p.y - sy;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = { line, slot, p }; }
      }
    }
    return best;
  }

  /**
   * The train under the pointer. Hit-tested in screen space with a generous
   * radius, because these are small dots that move: a dispatcher should not
   * have to be accurate to three pixels to hold a train.
   */
  pickTrain(sx, sy) {
    if (!this.corridors) this.buildCorridors();
    const G = this.geom();
    const R = 12;
    let best = null, bd = R * R;
    for (const line of S.net.lines) {
      if (line.locked) continue;
      if (this.focusLine !== null && this.focusLine !== line.li) continue;
      for (const t of line.trains) {
        if (t.dead) continue;
        const p = this.trainScreen(line, t, G);
        const dx = p.x - sx, dy = p.y - sy;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = { line, train: t, p }; }
      }
    }
    return best;
  }

  /** Resolve the stored selection to the live train object, if it still exists. */
  currentTrain() {
    const sel = this.selectedTrain;
    if (!sel) return null;
    const line = S.net.lines[sel.li];
    if (!line) return null;
    for (const t of line.trains) if (t.id === sel.id) return { line, train: t };
    this.selectedTrain = null;    // retired to the yard while you were watching
    return null;
  }

  /** Group co-located segments so shared corridors draw as parallel ribbons. */
  buildCorridors() {
    const map = new Map();
    for (const line of S.net.lines) {
      for (let i = 0; i < line.stops.length - 1; i++) {
        const a = line.stops[i].idx, b = line.stops[i + 1].idx;
        const key = a < b ? a + ':' + b : b + ':' + a;
        if (!map.has(key)) map.set(key, []);
        // `flip` records whether this line runs the corridor against the grain
        // of whichever line claimed it first. Without it two lines sharing a
        // right-of-way in opposite directions would compute mirrored offsets and
        // draw on top of each other. It is defined against the first entry
        // rather than against the station numbering, which is arbitrary and
        // would make a line's offset alternate along a shared run.
        const group = map.get(key);
        group.push({ li: line.li, seg: i, a, b, flip: group.length > 0 && group[0].a !== a });
      }
    }
    // (line, segment) -> its slot in the corridor, so a train can be placed on
    // its own track without walking the corridor table every frame.
    const slots = new Map();
    for (const [, group] of map) {
      for (let gi = 0; gi < group.length; gi++) {
        const g = group[gi];
        slots.set(g.li + ':' + g.seg, { gi, n: group.length, flip: g.flip });
      }
    }
    // Where a station sits in each line that serves it, for the station marks.
    const stopIdx = new Map();
    for (const line of S.net.lines) {
      for (let i = 0; i < line.stops.length; i++) stopIdx.set(line.li + ':' + line.stops[i].idx, i);
    }
    this.corridors = map;
    this.slots = slots;
    this.stopIdx = stopIdx;
  }

  /**
   * The layout of a line's yard, in world coordinates: a lead off the station
   * into a throat, and a fan of stabling roads beyond it. A yard at the end of
   * a line extends past the buffer stop the way a real one does; one partway
   * along sits off to the side of the running line.
   */
  depotGeom(line) {
    if (line.yardGeom && line.yardGeom.fleet === line.fleetOwned) return line.yardGeom;
    const d = line.depot, n = line.stops.length;
    const P = line.stops[d.stop];
    const a = line.stops[Math.max(0, d.stop - 1)];
    const b = line.stops[Math.min(n - 1, d.stop + 1)];
    let tx = b.x - a.x, ty = b.y - a.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    let ax, ay;
    if (d.stop === 0) { ax = -tx; ay = -ty; }
    else if (d.stop === n - 1) { ax = tx; ay = ty; }
    else { ax = -ty; ay = tx; }
    const roads = Math.max(3, Math.min(6, Math.round(Math.sqrt(line.fleetOwned))));
    const per = Math.max(1, Math.ceil(line.fleetOwned / roads));
    const near = 0.22;
    line.yardGeom = {
      fleet: line.fleetOwned, P, ax, ay, lx: -ay, ly: ax, roads, per, near,
      far: near + Math.min(1.05, 0.07 * (per - 1) + 0.14),
      width: Math.min(0.40, 0.085 * (roads - 1)),
    };
    return line.yardGeom;
  }

  /** Where a train stabled on road `slot` physically stands. */
  yardSlotXY(line, slot) {
    const g = this.depotGeom(line);
    const road = slot % g.roads;
    const k = Math.min(g.per - 1, Math.floor(slot / g.roads));
    const along = g.near + (g.far - g.near) * (g.per <= 1 ? 0.5 : k / (g.per - 1));
    const lat = g.roads <= 1 ? 0 : (road / (g.roads - 1) - 0.5) * g.width;
    return { x: g.P.x + g.ax * along + g.lx * lat, y: g.P.y + g.ay * along + g.ly * lat };
  }

  /**
   * A shunting move, along the track it would actually use: out of the station
   * down the lead, through the throat, then up its own road to its stand. The
   * old version cut a straight line from the throat to the stand, which crossed
   * the other roads at an angle and looked like the train was driving over the
   * ballast. Progress is distributed by leg length so the speed stays even.
   */
  yardPathXY(line, slot, t) {
    const g = this.depotGeom(line);
    const road = slot % g.roads;
    const lat = g.roads <= 1 ? 0 : (road / (g.roads - 1) - 0.5) * g.width;
    const pts = [
      { x: g.P.x, y: g.P.y },                                                   // the platform
      { x: g.P.x + g.ax * g.near * 0.55, y: g.P.y + g.ay * g.near * 0.55 },     // the throat
      { x: g.P.x + g.ax * g.near + g.lx * lat, y: g.P.y + g.ay * g.near + g.ly * lat },
      this.yardSlotXY(line, slot),                                              // its stand
    ];
    const segs = [], total = (() => {
      let sum = 0;
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        segs.push(d); sum += d;
      }
      return sum || 1;
    })();
    let want = Math.max(0, Math.min(1, t)) * total;
    for (let i = 0; i < segs.length; i++) {
      if (want > segs[i] && i < segs.length - 1) { want -= segs[i]; continue; }
      const u = segs[i] > 0 ? Math.min(1, want / segs[i]) : 1;
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * u,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * u,
      };
    }
    return pts[pts.length - 1];
  }

  /**
   * Track geometry at the current zoom. Every line is two tracks, one per
   * direction, so a corridor of n lines is 2n rails wide: `gapIn` separates the
   * pair belonging to one line, `gapOut` separates one line from the next.
   */
  geom() {
    const lw = Math.max(1.6, Math.min(10, this.scale * 0.22));
    const tw = Math.max(1.0, lw * 0.44);
    const gapIn = tw * 1.9;
    return { lw, tw, gapIn, gapOut: gapIn + tw * 2.3 };
  }

  /** Station marker radius — used by the wait ring and the selection ring. */
  stationR(isX, g) {
    return isX ? Math.max(3.6, g.gapIn * 0.85) : Math.max(2.6, g.gapIn * 0.62);
  }

  /**
   * A station is drawn as a bar laid across the track, with rounded ends, rather
   * than as a dot beside it. One bar per bundle of lines running parallel here,
   * so an ordinary stop gets a single tick across its two rails, a shared
   * right-of-way like Paraíso gets one bar across all four, and an interchange
   * where lines cross gets a bar per direction — which reads as the cross it is.
   */
  stationMark(s, G) {
    if (!this.stopIdx) this.buildCorridors();
    const p = this.toScreen(s.x, s.y);
    // Every rail that passes through this station, as a point relative to it.
    const pts = [];
    for (const li of s.lines) {
      const line = S.net.lines[li];
      const idx = this.stopIdx.get(li + ':' + s.idx);
      if (idx == null) continue;
      const n = line.stops.length;
      const a = line.stops[Math.max(0, idx - 1)];
      const b = line.stops[Math.min(n - 1, idx + 1)];
      const pa = this.toScreen(a.x, a.y), pb = this.toScreen(b.x, b.y);
      let tx = pb.x - pa.x, ty = pb.y - pa.y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl; ty /= tl;
      const nx = -ty, ny = tx;
      for (const dir of [0, 1]) {
        const o = this.stopOffset(line, idx, dir, G);
        pts.push({ x: nx * o, y: ny * o });
      }
    }
    if (!pts.length) return null;

    // One stripe covering all of them, of the same width everywhere. Its axis is
    // the widest separation between any two rails, and it is long enough to
    // reach the furthest rail in any direction — so a single line gives a tick
    // square across the track, a shared right-of-way a longer bar across all
    // four, and crossing lines a bar spanning the junction. Always a stripe,
    // never a blob, and one mark per station rather than one per line.
    let ax = 1, ay = 0, best = -1;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[j].x - pts[i].x, dy = pts[j].y - pts[i].y;
        const d = dx * dx + dy * dy;
        if (d > best + 1e-9) { best = d; const l = Math.sqrt(d) || 1; ax = dx / l; ay = dy / l; }
      }
    }
    let halfLen = 0;
    for (const q of pts) halfLen = Math.max(halfLen, Math.hypot(q.x, q.y));
    // Just enough overhang to read as a bar laid across the track. It is a fixed
    // margin, not a multiple of the span, so a bar reaches the same distance
    // past the outermost rail whether it crosses one line or four — scaling it
    // up for interchanges left their end caps stranded out in empty space.
    halfLen += Math.max(2.2, G.tw * 1.35);
    return {
      x0: p.x - ax * halfLen, y0: p.y - ay * halfLen,
      x1: p.x + ax * halfLen, y1: p.y + ay * halfLen,
      ax, ay, halfLen, r: halfLen,
    };
  }

  /** The uniform width every station stripe is drawn at. */
  stationBarWidth(G) {
    return Math.max(2.9, G.tw * 1.64);
  }

  /**
   * Fill a station stripe. A stop on one line takes that line's colour; a
   * station where several meet is divided along its length between them, with
   * the boundaries cut on the diagonal so the join reads as a deliberate split
   * rather than a butt seam.
   */
  paintStationBar(m, colors, w) {
    const ctx = this.ctx;
    const bar = () => {
      ctx.beginPath();
      ctx.moveTo(m.x0, m.y0); ctx.lineTo(m.x1, m.y1);
      ctx.lineWidth = w; ctx.lineCap = 'round';
      ctx.stroke();
    };
    if (colors.length < 2) {
      ctx.strokeStyle = colors[0];
      bar();
      return;
    }
    const cx = (m.x0 + m.x1) / 2, cy = (m.y0 + m.y1) / 2;
    const L = m.halfLen, ax = m.ax, ay = m.ay, px = -ay, py = ax;
    const n = colors.length, over = L + 3 * w;
    for (let i = 0; i < n; i++) {
      const u0 = i === 0 ? -over : -L + (2 * L * i) / n;
      const u1 = i === n - 1 ? over : -L + (2 * L * (i + 1)) / n;
      ctx.save();
      ctx.beginPath();
      // A band of the local axis, its two edges slanted by the bar's own width.
      const corners = [[u0 - w, -w], [u1 - w, -w], [u1 + w, w], [u0 + w, w]];
      corners.forEach(([lx, ly], k) => {
        const sx = cx + ax * lx + px * ly, sy = cy + ay * lx + py * ly;
        if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.clip();
      ctx.strokeStyle = colors[i];
      bar();
      ctx.restore();
    }
  }

  /**
   * Sideways offset of one track, in screen pixels, measured in the segment's
   * own a→b frame. Right-hand running: direction 0 travels a→b and keeps to the
   * right of the centreline, direction 1 comes back on the other side — which is
   * what makes the direction of travel readable at a glance.
   */
  trackOffset(li, seg, dir, g) {
    const s = this.slots.get(li + ':' + seg);
    const centre = s ? (s.gi - (s.n - 1) / 2) * g.gapOut : 0;
    return (s && s.flip ? -centre : centre) + (dir === 0 ? g.gapIn / 2 : -g.gapIn / 2);
  }

  /**
   * The offset a rail should have *at a station*, which is the mean of the two
   * segments meeting there. Linha 1 and Linha 2 share the right-of-way between
   * Paraíso and Ana Rosa and run apart on either side, so the offset for that
   * one segment is half a corridor away from its neighbours': taking each
   * segment's offset literally puts a hard sideways step at both stations and
   * the line reads as broken. Interpolating between the two ends instead makes
   * the line converge into the shared corridor and back out of it.
   */
  stopOffset(line, stopIdx, dir, g) {
    const last = line.segMin.length - 1;
    const before = stopIdx > 0 ? this.trackOffset(line.li, stopIdx - 1, dir, g) : null;
    const after = stopIdx <= last ? this.trackOffset(line.li, stopIdx, dir, g) : null;
    if (before === null) return after;
    if (after === null) return before;
    return (before + after) / 2;
  }

  draw() {
    const ctx = this.ctx;
    if (!this.corridors) this.buildCorridors();
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, this.w, this.h);
    this.drawGrid();

    const dim = this.focusLine !== null;
    const G = this.geom();
    const lw = G.lw;

    // --- corridors: two rails per line, one for each direction --------------
    for (const [, group] of this.corridors) {
      for (const g of group) {
        const line = S.net.lines[g.li];
        const A = S.net.stations[g.a], B = S.net.stations[g.b];
        const p1 = this.toScreen(A.x, A.y), p2 = this.toScreen(B.x, B.y);
        const dx = p2.x - p1.x, dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy) || 1;
        const focused = !dim || this.focusLine === g.li;
        const blocked = line.blocked.has(g.seg);
        // Lines you have not been granted yet are drawn as faint ghosts.
        const alpha = line.locked ? 0.1 : focused ? 1 : 0.16;

        for (let dir = 0; dir < 2; dir++) {
          // Each end takes the offset of the station it meets, so a rail
          // entering or leaving a shared corridor tapers across instead of
          // jumping sideways.
          const oA = this.stopOffset(line, g.seg, dir, G);
          const oB = this.stopOffset(line, g.seg + 1, dir, G);
          const ux = -dy / len, uy = dx / len;
          ctx.globalAlpha = blocked ? alpha * 0.75 : alpha;
          ctx.strokeStyle = line.color;
          ctx.lineWidth = G.tw;
          ctx.lineCap = 'round';
          if (blocked) ctx.setLineDash([G.tw * 1.8, G.tw * 1.8]);
          ctx.beginPath();
          ctx.moveTo(p1.x + ux * oA, p1.y + uy * oA);
          ctx.lineTo(p2.x + ux * oB, p2.y + uy * oB);
          ctx.stroke();
          ctx.setLineDash([]);
          if (blocked && focused) {
            ctx.globalAlpha = 0.9;
            ctx.strokeStyle = '#ff5a5a';
            ctx.lineWidth = Math.max(0.8, G.tw * 0.45);
            ctx.stroke();
          }
        }
      }
    }
    ctx.globalAlpha = 1;

    this.drawFootLinks(G);
    this.drawYardTracks(dim, G);

    // --- stations ----------------------------------------------------------
    // Under the trains, not over them. A bar wide enough to cross the track is
    // also wide enough to swallow a train standing at the platform, and a train
    // that vanishes every time it stops is worse than a mark you have to look
    // for. Aiming at a station is done on its name now, so the bar no longer
    // has to win the pointer either.
    const barW = this.stationBarWidth(G);
    const marks = this.marks || (this.marks = new Map());
    marks.clear();
    for (const s of S.net.stations) {
      const p = this.toScreen(s.x, s.y);
      if (p.x < -40 || p.x > this.w + 40 || p.y < -40 || p.y > this.h + 40) continue;
      const focused = !dim || s.lines.includes(this.focusLine);
      const served = s.lines.some((li) => !S.net.lines[li].locked);
      ctx.globalAlpha = !served ? 0.14 : focused ? 1 : 0.2;
      const m = this.stationMark(s, G);
      if (!m) continue;
      marks.set(s.idx, m);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(m.x0, m.y0); ctx.lineTo(m.x1, m.y1);
      ctx.strokeStyle = '#0b0f16';
      ctx.lineWidth = barW + 2.8;
      ctx.stroke();
      this.paintStationBar(m, s.lines.map((li) => S.net.lines[li].color), barW);
    }
    ctx.globalAlpha = 1;

    // --- trains ------------------------------------------------------------
    // A train has to fit on its own rail: sized any larger than half the gap
    // between the two rails and the balls on opposite tracks overlap, which
    // reads as trains sitting on top of each other when they are simply passing.
    const tr = Math.max(1.5, Math.min(lw * 0.5, G.gapIn * 0.44));
    // Tagging four hundred trains at once is a wall of numbers. Show them when
    // zoomed in far enough to read, or at any workable zoom for a single
    // focused line; the dot colour carries the same signal the rest of the time.
    const tags = this.layers.trainTags
      && (this.scale > 30 || (this.focusLine !== null && this.scale > 12));
    const tagged = [];
    const sel = this.selectedTrain;
    const pulse = 0.55 + 0.45 * Math.sin(performance.now() / 260);
    for (const line of S.net.lines) {
      const focused = !dim || this.focusLine === line.li;
      ctx.globalAlpha = focused ? 1 : 0.18;
      for (const t of line.trains) {
        const p = this.trainScreen(line, t, G);
        if (p.x < -20 || p.x > this.w + 20 || p.y < -20 || p.y > this.h + 20) continue;

        // A bunched train wears a red ring that breathes, so a platoon reads as
        // a platoon even when the dots themselves are two pixels apart.
        if (t.bunched) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, tr + 3.4 + pulse * 1.6, 0, 7);
          ctx.strokeStyle = `rgba(219,79,74,${(0.35 + pulse * 0.5).toFixed(2)})`;
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, tr + 1.3, 0, 7);
        ctx.fillStyle = 'rgba(6,9,14,0.92)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, tr, 0, 7);
        ctx.fillStyle = loadColor(t.load);
        ctx.fill();

        // State, without giving up the load colour: a train berthed at a
        // platform wears a pale collar hugging the dot. Running trains have
        // none, and stabled stock is grey in the yard — three states, and the
        // fill still says how full it is.
        // Berthed at a platform, or stopped in the queue for one. Both are
        // "not moving", and the collar says which.
        const berthed = t.pos <= 0.02;
        const queued = !berthed && t.state === TRAIN_STATE.HELD;
        if (berthed || queued) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, tr + 1.5, 0, 7);
          ctx.strokeStyle = queued ? STOPPED : BERTHED;
          ctx.lineWidth = queued ? 1.8 : 1.2;
          ctx.stroke();
        }

        if (t.extra) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(1, tr * 0.42), 0, 7);
          ctx.fillStyle = 'rgba(8,11,17,0.85)';
          ctx.fill();
        }
        if (sel && sel.li === line.li && sel.id === t.id) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, tr + 6.5, 0, 7);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        if (tags && focused) tagged.push({ p, t, tr });
      }
    }
    this.drawYardTrains(dim, G, tr);
    ctx.globalAlpha = 1;

    this.drawDepots(dim, G);

    // Platform status goes on top of the trains: a station is at its busiest
    // exactly while a train is standing in it, which is when you most need to
    // see the crowd it is loading.
    this.drawStationStatus(dim, G);

    if (tagged.length) this.drawTrainTags(tagged);

    this.drawLabels(dim, barW);

    this.drawDataBlock(G);
    this.drawTooltip();
  }

  /**
   * Where a train is drawn: on the rail belonging to its direction, for the
   * whole of its run rather than only at platforms. Every train on a given rail
   * is therefore travelling the same way, and a train standing in a station sits
   * beside the station circle instead of on top of it.
   */
  trainScreen(line, t, G = this.geom()) {
    const w = trainXY(line, t);
    const p = this.toScreen(w.x, w.y);
    if (!this.slots) this.buildCorridors();
    // Offsets are defined in the segment's own a→b frame, which is the line's
    // forward order — not the train's, which may be running back down it. `u` is
    // how far along that frame the train sits, so it lands on the same tapered
    // rail the corridor pass drew.
    const last = line.segMin.length - 1;
    const atTerm = t.stop === 0 || t.stop === last + 1;
    let seg, u, side = t.dir;
    if (atTerm && t.pos <= 0.02 && (t.berth === 0 || t.berth === 1)) {
      // Standing at a terminus. A terminus has two roads and the train keeps the
      // one it berthed on until it pulls out, so use that rather than its
      // direction — which flipped the moment it arrived.
      seg = t.stop === 0 ? 0 : last;
      u = t.stop === 0 ? 0 : 1;
      side = t.berth;
    } else if (t.dir === 0) {
      // `pos` is where it physically is, whether it is running, held short of a
      // busy platform, or stopped by a blockage. Only a train standing at a
      // platform has pos 0, so this needs no special case for dwelling — and
      // keying it to the RUN state instead drew every queueing train back at
      // the station behind it, stacked on top of the others in the queue.
      seg = Math.min(last, t.stop);
      u = t.stop > last ? 1 : t.pos;
    } else {
      seg = Math.max(0, t.stop - 1);
      u = t.stop === 0 ? 0 : 1 - t.pos;
    }
    const A = line.stops[seg], B = line.stops[seg + 1];
    const pa = this.toScreen(A.x, A.y), pb = this.toScreen(B.x, B.y);
    const dx = pb.x - pa.x, dy = pb.y - pa.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return p;
    const oA = this.stopOffset(line, seg, side, G);
    const off = (oA + (this.stopOffset(line, seg + 1, side, G) - oA) * u) / len;
    return { x: p.x - dy * off, y: p.y + dx * off };
  }

  /**
   * The yards. A small shed beside the station a line stables at, carrying the
   * number of trains currently inside it — so where the fleet goes at night, and
   * how much of it is still sitting there at eight in the morning, is something
   * you can see on the map rather than infer from a panel.
   */
  /**
   * Passages that join two separately-named stations inside the paid area.
   * Paulista and Consolação are one complex reached through an underground
   * passage with moving walkways, and Luz and Júlio Prestes likewise — the
   * routing has always known that and sent passengers through, but nothing on
   * the map said so, which made a perfectly good interchange look like two
   * unrelated stations sitting near each other.
   */
  drawFootLinks(G) {
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = 'round';
    for (const [na, nb] of FOOT_LINKS) {
      const a = S.net.byName.get(na), b = S.net.byName.get(nb);
      if (!a || !b) continue;
      const pa = this.toScreen(a.x, a.y), pb = this.toScreen(b.x, b.y);
      if (Math.max(pa.x, pb.x) < -40 || Math.min(pa.x, pb.x) > this.w + 40) continue;
      if (Math.max(pa.y, pb.y) < -40 || Math.min(pa.y, pb.y) > this.h + 40) continue;
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = '#8fa0b4';
      ctx.lineWidth = Math.max(1, G.tw * 0.5);
      ctx.setLineDash([Math.max(1.6, G.tw * 0.7), Math.max(2.2, G.tw * 0.9)]);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  /** The stabling roads themselves, drawn under the trains that stand on them. */
  drawYardTracks(dim, G) {
    const ctx = this.ctx;
    ctx.lineCap = 'round';
    for (const line of S.net.lines) {
      if (!line.depot || line.locked) continue;
      const g = this.depotGeom(line);
      const p0 = this.toScreen(g.P.x, g.P.y);
      const pf = this.toScreen(g.P.x + g.ax * g.far, g.P.y + g.ay * g.far);
      if (Math.max(p0.x, pf.x) < -70 || Math.min(p0.x, pf.x) > this.w + 70) continue;
      if (Math.max(p0.y, pf.y) < -70 || Math.min(p0.y, pf.y) > this.h + 70) continue;

      ctx.globalAlpha = (!dim || this.focusLine === line.li) ? 0.55 : 0.12;
      ctx.strokeStyle = line.color;
      ctx.lineWidth = Math.max(0.8, G.tw * 0.6);
      const th = this.toScreen(g.P.x + g.ax * g.near * 0.55, g.P.y + g.ay * g.near * 0.55);
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(th.x, th.y); ctx.stroke();
      for (let r = 0; r < g.roads; r++) {
        const lat = g.roads <= 1 ? 0 : (r / (g.roads - 1) - 0.5) * g.width;
        const s1 = this.toScreen(g.P.x + g.ax * g.near + g.lx * lat, g.P.y + g.ay * g.near + g.ly * lat);
        const s2 = this.toScreen(g.P.x + g.ax * g.far + g.lx * lat, g.P.y + g.ay * g.far + g.ly * lat);
        ctx.beginPath();
        ctx.moveTo(th.x, th.y); ctx.lineTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Stock standing in the yards, and stock shunting between a road and the
   * platform. A pull-out is a train moving up the lead and onto the line; a
   * pull-in is the same in reverse. Nothing appears or disappears.
   */
  drawYardTrains(dim, G, tr) {
    const ctx = this.ctx;
    const empty = loadColor(0);
    for (const line of S.net.lines) {
      if (!line.depot || line.locked) continue;
      const focused = !dim || this.focusLine === line.li;
      ctx.globalAlpha = focused ? 1 : 0.18;

      // Parked stock is drawn the same size as a train in traffic — it is the
      // same train — but in a cold grey rather than a load colour, because it is
      // carrying nobody. The line's colour stays as a rim so you can still tell
      // whose it is, and clicking one orders it out.
      for (const slot of line.depot.slots) {
        const w = this.yardSlotXY(line, slot);
        const p = this.toScreen(w.x, w.y);
        if (p.x < -20 || p.x > this.w + 20 || p.y < -20 || p.y > this.h + 20) continue;
        const hot = this.hoverYard && this.hoverYard.line === line && this.hoverYard.slot === slot;
        ctx.beginPath(); ctx.arc(p.x, p.y, tr + 1.3, 0, 7);
        ctx.fillStyle = 'rgba(6,9,14,0.92)'; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, tr, 0, 7);
        ctx.fillStyle = hot ? '#c3d0de' : STABLED;
        ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, tr + 1.6, 0, 7);
        ctx.strokeStyle = line.color;
        ctx.lineWidth = hot ? 1.8 : 1;
        ctx.stroke();
      }

      for (const m of line.depot.moving) {
        const t = m.dir === 'out' ? 1 - m.t : m.t;
        const w = this.yardPathXY(line, m.slot, t);
        const p = this.toScreen(w.x, w.y);
        if (p.x < -20 || p.x > this.w + 20 || p.y < -20 || p.y > this.h + 20) continue;
        ctx.beginPath(); ctx.arc(p.x, p.y, tr + 1.3, 0, 7);
        ctx.fillStyle = 'rgba(6,9,14,0.92)'; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, tr, 0, 7);
        ctx.fillStyle = empty; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, tr + 2.6, 0, 7);
        ctx.strokeStyle = line.color; ctx.lineWidth = 1; ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  drawDepots(dim, G) {
    const ctx = this.ctx;
    const labelled = this.scale > 16;
    ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    // Presidente Altino stables Linha 8 and Linha 9, Calmon Viana stables Linha
    // 11 and Linha 12, so a shed can belong to more than one line: group by
    // station and stack, or the chips land exactly on top of one another.
    const byStation = new Map();
    for (const line of S.net.lines) {
      if (!line.depot || line.locked) continue;
      const idx = line.stops[line.depot.stop].idx;
      if (!byStation.has(idx)) byStation.set(idx, []);
      byStation.get(idx).push(line);
    }

    for (const [idx, lines] of byStation) {
      const st = S.net.stations[idx];
      const p = this.toScreen(st.x, st.y);
      if (p.x < -30 || p.x > this.w + 30 || p.y < -30 || p.y > this.h + 30) continue;
      // Offset clear of the station circle, and clear of the corridor it sits in.
      const off = this.stationR(st.lines.length > 1, G) + G.gapOut * 0.5 + 5;
      const h = labelled ? 12 : 7;
      let cy = p.y + off * 0.72;
      for (const line of lines) {
        ctx.globalAlpha = (!dim || this.focusLine === line.li) ? 1 : 0.18;
        const txt = labelled ? String(line.depot.held) : '';
        const w = labelled ? Math.max(13, ctx.measureText(txt).width + 9) : 7;
        const cx = p.x + off * 0.72;
        roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 2.5);
        ctx.fillStyle = 'rgba(8,11,17,0.92)';
        ctx.fill();
        ctx.strokeStyle = line.color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        if (labelled) {
          ctx.fillStyle = line.depot.held > 0 ? '#dbe4ee' : '#5f7085';
          ctx.fillText(txt, cx, cy + 0.5);
        }
        cy += h + 2;
      }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }

  /** Wait rings, crowd outlines and the selection ring — always on top. */
  drawStationStatus(dim, G) {
    const ctx = this.ctx;
    for (const s of S.net.stations) {
      const p = this.toScreen(s.x, s.y);
      if (p.x < -40 || p.x > this.w + 40 || p.y < -40 || p.y > this.h + 40) continue;
      const isX = s.lines.length > 1;
      const focused = !dim || s.lines.includes(this.focusLine);
      const served = s.lines.some((li) => !S.net.lines[li].locked);
      const r = this.stationR(isX, G);
      ctx.globalAlpha = !served ? 0.14 : focused ? 1 : 0.2;

      if (this.selected === s.idx) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 7, 0, 7); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Occupancy chips beside each train. Fullest trains are placed first and
   * overlapping chips are dropped, so what survives is the information that
   * matters: where the crush is.
   */
  drawTrainTags(list) {
    const ctx = this.ctx;
    ctx.font = '600 9.5px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    list.sort((a, b) => b.t.load - a.t.load);
    const placed = [];
    for (const { p, t, tr } of list) {
      const pctTxt = Math.round(t.load * 100) + '%';
      const w = ctx.measureText(pctTxt).width + 8;
      const h = 12;
      const x = p.x - w / 2, y = p.y - tr - h - 2.5;
      let hit = false;
      for (const o of placed) {
        if (x < o.x + o.w + 2 && x + w + 2 > o.x && y < o.y + o.h + 2 && y + h + 2 > o.y) { hit = true; break; }
      }
      if (hit) continue;
      placed.push({ x, y, w, h });
      roundRect(ctx, x, y, w, h, 3.5);
      ctx.fillStyle = 'rgba(8,11,17,0.88)';
      ctx.fill();
      ctx.strokeStyle = loadColor(t.load);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = t.load > 0.95 ? '#ffd9d6' : '#e8eef6';
      ctx.fillText(pctTxt, p.x, y + h / 2 + 0.5);
    }
    ctx.textAlign = 'left';
  }

  /**
   * Labels, placed most-important-first and skipped when they would collide.
   * Interchanges and termini win; ordinary stops fill in whatever room is left,
   * so zooming in reveals more names instead of turning the map into soup.
   */
  drawLabels(dim, barW = 4) {
    const ctx = this.ctx;
    ctx.font = '500 11px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';

    const cand = [];
    for (const s of S.net.stations) {
      const p = this.toScreen(s.x, s.y);
      if (p.x < -60 || p.x > this.w + 10 || p.y < -14 || p.y > this.h + 14) continue;
      const isHot = this.hover?.idx === s.idx || this.selected === s.idx;
      const focused = !dim || s.lines.includes(this.focusLine);
      const served = s.lines.some((li) => !S.net.lines[li].locked);
      let score = s.lines.length * 12 + s.attr * 0.35 + s.prod * 0.15;
      if (s.terminus) score += 8;
      if (focused) score += 20;
      if (!served) score -= 200;   // ghost stations yield their label slot
      if (isHot) score += 10000;
      cand.push({ s, p, isHot, focused, score });
    }
    cand.sort((a, b) => b.score - a.score);

    const placed = [];
    const boxes = [];
    const H = 13;
    const budget = this.scale > 30 ? 220 : this.scale > 18 ? 120 : 60;
    for (const c of cand) {
      if (placed.length >= budget && !c.isHot) continue;
      const w = ctx.measureText(c.s.name).width;
      // Clear of the station's own bar, not a fixed nine pixels: the bar spans
      // the tracks and so gets longer as the map zooms in, and a name pinned at
      // a constant offset ends up sitting on top of it.
      const m = this.marks && this.marks.get(c.s.idx);
      const reach = m ? Math.abs(m.ax) * m.halfLen + barW / 2 : 0;
      const x = c.p.x + Math.max(9, reach + 4), y = c.p.y - 0.5;
      const box = { x: x - 2, y: y - H / 2, w: w + 4, h: H };
      let hit = false;
      for (const o of placed) {
        if (box.x < o.x + o.w && box.x + box.w > o.x && box.y < o.y + o.h && box.y + box.h > o.y) {
          hit = true; break;
        }
      }
      if (hit && !c.isHot) continue;
      placed.push(box);
      if (c.score > 0) boxes.push({ st: c.s, x: box.x, y: box.y, w: box.w, h: box.h });
      ctx.globalAlpha = c.isHot ? 1 : c.score < 0 ? 0.2 : c.focused ? 0.88 : 0.15;
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = 'rgba(8,11,17,0.95)';
      ctx.strokeText(c.s.name, x, y);
      ctx.fillStyle = c.isHot ? '#ffffff' : this.labelColor(c.s);
      ctx.fillText(c.s.name, x, y);
    }
    this.labelBoxes = boxes;
    ctx.globalAlpha = 1;
  }

  /**
   * A station's name is where its business shows. The old halo swelled around a
   * circular marker; the marker is a bar now and a growing disc around it read
   * as a leftover. Brightness says how many people are standing there and hue
   * says how long they have been standing — a quiet stop stays grey, a filling
   * one whitens, and one where the queue has genuinely stalled goes amber and
   * then red on the same scale the legend already uses.
   */
  labelColor(s) {
    let col = s.lines.length > 1 ? '#dbe4ee' : '#a9b6c6';
    const people = s.people || 0;
    if (this.layers.crowd && people > CROWD_FLOOR) {
      const heat = Math.min(1, (people - CROWD_FLOOR) / (CROWD_FULL - CROWD_FLOOR));
      col = mixHex(col, '#ffffff', heat);
    }
    // The crowd gate is there to stop a near-empty platform with one stale
    // agent on it shouting; it barely touches the peak, where a third of the
    // network genuinely is queueing, but it quiets the small stops off-peak.
    if (this.layers.wait && people > 400 && (s.wait || 0) >= 4) col = waitColor(s.wait);
    return col;
  }

  drawGrid() {
    const ctx = this.ctx;
    const step = this.scale > 30 ? 1 : this.scale > 12 ? 2 : 5;
    ctx.strokeStyle = 'rgba(255,255,255,0.028)';
    ctx.lineWidth = 1;
    const tl = this.toWorld(0, 0), br = this.toWorld(this.w, this.h);
    ctx.beginPath();
    for (let x = Math.floor(tl.x / step) * step; x < br.x; x += step) {
      const p = this.toScreen(x, 0);
      ctx.moveTo(p.x, 0); ctx.lineTo(p.x, this.h);
    }
    for (let y = Math.floor(br.y / step) * step; y < tl.y; y += step) {
      const p = this.toScreen(0, y);
      ctx.moveTo(0, p.y); ctx.lineTo(this.w, p.y);
    }
    ctx.stroke();
  }

  drawTooltip() {
    if (this.hoverTrain && this.pointer) {
      const sel = this.selectedTrain;
      const same = sel && sel.li === this.hoverTrain.line.li && sel.id === this.hoverTrain.train.id;
      if (!same) this.drawTrainTooltip();
      return;
    }
    if (this.hoverYard && this.pointer) { this.drawYardTooltip(); return; }
    const s = this.hover;
    if (!s || !this.pointer) return;
    const ctx = this.ctx;
    const n0 = (v) => Math.round(v).toLocaleString('pt-BR');
    const wait = s.wait || 0;

    // Queues are held per line and per direction, which is the split that
    // actually tells a dispatcher something: one platform of a station can be
    // in crisis while the other is empty.
    const rows = [{ kind: 'title', text: s.name }];
    // Which network(s) call here, rather than the word "station" — the reader
    // can see it is a station; what they cannot see is whose it is.
    const kinds = [...new Set(s.lines.map((li) => S.net.lines[li].kind === 'cptm' ? 'CPTM' : 'Metrô'))];
    rows.push({ kind: 'sub', text: kinds.join(' · ') + (s.lines.length > 1 ? ' · integração' : '') });
    rows.push({ kind: 'gap' });
    for (const li of s.lines) {
      const line = S.net.lines[li];
      const qi = s.lines.indexOf(li);
      if (qi < 0 || !s.q || !s.q[qi]) continue;
      rows.push({ kind: 'line', text: `Linha ${line.num}-${line.name}`, color: line.color });
      for (const dir of [0, 1]) {
        const q = s.q[qi][dir];
        const people = q.w;
        const dest = line.stops[dir === 0 ? line.stops.length - 1 : 0].name;
        rows.push({ kind: 'dir', text: `→ ${dest}`, value: n0(people) });
      }
    }
    // A passage to a separately-named station is an interchange the map cannot
    // show by adjacency, so it is spelled out here.
    for (const [na, nb, mins] of FOOT_LINKS) {
      const other = na === s.name ? nb : nb === s.name ? na : null;
      if (!other) continue;
      const os = S.net.byName.get(other);
      if (!os) continue;
      rows.push({ kind: 'gap' });
      rows.push({ kind: 'sub', text: `Integração a pé · ${mins} min · gratuita` });
      for (const li of os.lines) {
        const l = S.net.lines[li];
        rows.push({ kind: 'line', text: `${other} · Linha ${l.num}-${l.name}`, color: l.color });
      }
    }

    rows.push({ kind: 'gap' });
    rows.push({ kind: 'kv', text: 'Na plataforma', value: n0(s.people || 0) });
    rows.push({ kind: 'kv', text: 'Espera atual', value: `${wait.toFixed(1)} min`, tone: waitColor(wait) });
    rows.push({ kind: 'kv', text: 'Pior fila', value: `${(s.headWait || 0).toFixed(0)} min` });
    rows.push({ kind: 'kv', text: 'Embarques hoje', value: n0(s.boarded) });
    rows.push({ kind: 'kv', text: 'Desembarques hoje', value: n0(s.alighted) });
    rows.push({ kind: 'kv', text: 'Desistências hoje', value: n0(s.abandoned || 0),
      tone: (s.abandoned || 0) > 0 ? '#e79792' : null });
    rows.push({ kind: 'kv', text: 'Satisfação da rede', value: String(Math.round(S.ops.satisfaction)) });

    const F = '11px ui-sans-serif, system-ui, sans-serif';
    const FB = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.font = F;
    let w = 0;
    for (const r of rows) {
      if (r.kind === 'gap') continue;
      ctx.font = r.kind === 'title' ? '600 12.5px ui-sans-serif, system-ui, sans-serif' : F;
      let width = ctx.measureText(r.text).width;
      if (r.kind === 'line') width += 14;
      if (r.value != null) width += 16 + ctx.measureText(r.value).width;
      w = Math.max(w, width);
    }
    const pad = 10, lh = 14.5, gap = 5;
    let bh = pad * 1.3;
    for (const r of rows) bh += r.kind === 'gap' ? gap : lh;
    const bw = w + pad * 2;
    let x = this.pointer.x + 16, y = this.pointer.y + 14;
    if (x + bw > this.w) x = this.pointer.x - bw - 12;
    if (y + bh > this.h) y = Math.max(4, this.h - bh - 6);
    ctx.fillStyle = 'rgba(13,18,26,0.97)';
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    roundRect(ctx, x, y, bw, bh, 8);
    ctx.fill(); ctx.stroke();

    ctx.textBaseline = 'top';
    let ty = y + pad * 0.65;
    for (const r of rows) {
      if (r.kind === 'gap') { ty += gap; continue; }
      const right = x + bw - pad;
      if (r.kind === 'title') {
        ctx.font = '600 12.5px ui-sans-serif, system-ui, sans-serif';
        ctx.fillStyle = '#f2f6fa';
        ctx.fillText(r.text, x + pad, ty);
      } else if (r.kind === 'sub') {
        ctx.font = F; ctx.fillStyle = '#5f7085';
        ctx.fillText(r.text, x + pad, ty);
      } else if (r.kind === 'line') {
        ctx.fillStyle = r.color;
        roundRect(ctx, x + pad, ty + 3, 9, 6, 2); ctx.fill();
        ctx.font = FB; ctx.fillStyle = '#dbe4ee';
        ctx.fillText(r.text, x + pad + 14, ty);
      } else {
        ctx.font = F;
        ctx.fillStyle = r.kind === 'dir' ? '#7d8ea3' : '#8fa0b4';
        ctx.fillText(r.text, x + pad + (r.kind === 'dir' ? 14 : 0), ty);
        ctx.textAlign = 'right';
        ctx.fillStyle = r.tone || '#e8eef6';
        ctx.font = FB;
        ctx.fillText(r.value, right, ty);
        ctx.textAlign = 'left';
      }
      ty += lh;
    }
  }

  /**
   * The selected train's data block, in the manner of a radar screen: a small
   * tag riding beside the target on a leader line, carrying only what a
   * controller needs at a glance. It follows the train rather than sitting in a
   * panel, so the identity, the load and the dot are all in one place instead of
   * needing to be matched up across the screen.
   */
  drawDataBlock(G) {
    const cur = this.currentTrain();
    if (!cur) return;
    const { line, train } = cur;
    const ctx = this.ctx;
    const p = this.trainScreen(line, train, G);
    const tr = Math.max(1.5, Math.min(G.lw * 0.5, G.gapIn * 0.44));

    const dest = line.stops[train.dir === 0 ? line.stops.length - 1 : 0].name;
    const gap = gapAhead(line, train);
    const people = Math.round(train.onboard.reduce((a, q) => a + q.w, 0));
    const rows = [
      { t: train.id, big: true },
      { t: `${Math.round(train.load * 100)}%  ${people}p  ${train.cars}c`
        + (isFinite(gap) ? `  ${gap.toFixed(1)}min` : ''), mono: true },
      { t: `→ ${dest}` },
    ];
    const note = train.bunched ? '⚠ comboio'
      : train.withdraw ? '■ recolhendo ao pátio'
      : train.extra ? `reserva · ${Math.max(0, Math.round(train.extraLeft))} min`
      : train.state === TRAIN_STATE.HELD ? '■ parado, aguardando plataforma'
      : train.pos <= 0.02 ? `■ parado em ${line.stops[train.stop].name}` : null;
    if (note) rows.push({ t: note, tone: train.bunched ? '#e79792' : '#cfa64e' });

    const MONO = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    const BIG = '600 12px ui-sans-serif, system-ui, sans-serif';
    const SMALL = '10.5px ui-sans-serif, system-ui, sans-serif';
    let w = 0;
    for (const r of rows) {
      ctx.font = r.big ? BIG : r.mono ? MONO : SMALL;
      w = Math.max(w, ctx.measureText(r.t).width);
    }
    const pad = 7, lh = 14;
    const bw = w + pad * 2 + 14, bh = rows.length * lh + pad * 1.4;

    // Up and to the right, flipping when it would run off the edge.
    const lead = 18;
    let x = p.x + lead, y = p.y - lead - bh;
    if (x + bw > this.w - 6) x = p.x - lead - bw;
    if (y < 6) y = p.y + lead;
    this.blockRect = { x, y, w: bw, h: bh };
    const anchorX = x < p.x ? x + bw : x;
    const anchorY = y < p.y ? y + bh : y;

    ctx.strokeStyle = line.color;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(p.x + (anchorX > p.x ? tr : -tr), p.y);
    ctx.lineTo(anchorX, anchorY);
    ctx.stroke();
    ctx.globalAlpha = 1;

    roundRect(ctx, x, y, bw, bh, 5);
    ctx.fillStyle = 'rgba(9,13,20,0.95)';
    ctx.fill();
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // A colour flash down the edge, so the block is tied to its line at a glance.
    ctx.fillStyle = line.color;
    roundRect(ctx, x, y + 3, 3, bh - 6, 1.5);
    ctx.fill();

    ctx.textBaseline = 'top';
    let ty = y + pad * 0.7;
    for (const r of rows) {
      ctx.font = r.big ? BIG : r.mono ? MONO : SMALL;
      ctx.fillStyle = r.tone || (r.big ? '#ffffff' : r.mono ? '#dbe4ee' : '#8fa0b4');
      ctx.fillText(r.t, x + pad + 8, ty);
      ty += lh;
    }
    // The system letter, sat in the corner like a squawk.
    ctx.font = '700 9px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = line.kind === 'cptm' ? '#c98fc6' : '#8fb4e8';
    ctx.textAlign = 'right';
    ctx.fillText(line.kind === 'cptm' ? 'C' : 'M', x + bw - pad, y + pad * 0.7 + 1);
    ctx.textAlign = 'left';
  }

  /** A stabled train, on hover: whose it is and what clicking it will do. */
  drawYardTooltip() {
    const { line } = this.hoverYard;
    const ctx = this.ctx;
    let roster = 0;
    for (const t of line.trains) if (!t.extra) roster++;
    const booked = roster < line.svc.trains;
    const rows = [
      `${line.depot.name} · Linha ${line.num}-${line.name}`,
      `${line.depot.held} de ${line.fleetOwned} composições recolhidas`,
      booked ? 'A programação ainda pede trens — sai sem custo extra'
             : `Acima da programação — sai como reserva por ${90} min, com convocação`,
      'clique para despachar',
    ];
    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    let w = 0;
    for (const l of rows) w = Math.max(w, ctx.measureText(l).width);
    const pad = 9, lh = 15;
    const bw = w + pad * 2, bh = rows.length * lh + pad * 1.2;
    let x = this.pointer.x + 16, y = this.pointer.y + 14;
    if (x + bw > this.w) x = this.pointer.x - bw - 12;
    if (y + bh > this.h) y = this.pointer.y - bh - 10;
    ctx.fillStyle = 'rgba(13,18,26,0.96)';
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    roundRect(ctx, x, y, bw, bh, 8);
    ctx.fill(); ctx.stroke();
    ctx.textBaseline = 'top';
    rows.forEach((l, i) => {
      ctx.fillStyle = i === 0 ? line.color : i === rows.length - 1 ? '#5f7085' : '#8fa0b4';
      ctx.font = i === 0 ? '600 12px ui-sans-serif, system-ui, sans-serif'
        : '11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(l, x + pad, y + pad * 0.6 + i * lh);
    });
  }

  /** What a train is doing, on hover — enough to decide whether to act on it. */
  drawTrainTooltip() {
    const { line, train } = this.hoverTrain;
    const ctx = this.ctx;
    const gap = gapAhead(line, train);
    const hw = lineHeadway(line);
    const dest = line.stops[train.dir === 0 ? line.stops.length - 1 : 0].name;
    const rows = [
      `${train.id} → ${dest}`,
      `${Math.round(train.load * 100)}% de ocupação · ${train.cars} carros`,
      isFinite(gap)
        ? `${gap.toFixed(1)} min do trem à frente${isFinite(hw) ? ` (intervalo ${hw.toFixed(1)})` : ''}`
        : 'sem trem à frente nesta direção',
    ];
    if (train.bunched) rows.push('⚠ comboio — rodando colado');
    if (train.state === TRAIN_STATE.HELD) rows.push('■ parado, aguardando plataforma');
    if (train.extra) rows.push(`reserva · ${Math.max(0, train.extraLeft).toFixed(0)} min restantes`);
    rows.push('clique para despachar');

    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    let w = 0;
    for (const l of rows) w = Math.max(w, ctx.measureText(l).width);
    const pad = 9, lh = 15;
    const bw = w + pad * 2, bh = rows.length * lh + pad * 1.2;
    let x = this.pointer.x + 16, y = this.pointer.y + 14;
    if (x + bw > this.w) x = this.pointer.x - bw - 12;
    if (y + bh > this.h) y = this.pointer.y - bh - 10;
    ctx.fillStyle = 'rgba(13,18,26,0.96)';
    ctx.strokeStyle = train.bunched ? 'rgba(219,79,74,0.55)' : 'rgba(255,255,255,0.10)';
    roundRect(ctx, x, y, bw, bh, 8);
    ctx.fill(); ctx.stroke();
    ctx.textBaseline = 'top';
    rows.forEach((l, i) => {
      ctx.fillStyle = i === 0 ? line.color
        : l.startsWith('⚠') ? '#e79792'
        : i === rows.length - 1 ? '#5f7085' : '#8fa0b4';
      ctx.font = i === 0 ? '600 12px ui-sans-serif, system-ui, sans-serif' : '11px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(l, x + pad, y + pad * 0.6 + i * lh);
    });
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
