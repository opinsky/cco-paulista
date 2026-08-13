// Route planning. Passengers plan on a graph whose nodes are (station, line)
// pairs, so an interchange costs a real transfer penalty plus the expected wait
// on the next line. One backwards Dijkstra per destination station gives every
// passenger an O(1) "what do I do next" lookup at every station they touch.

export const RIDE = 0;
export const TRANSFER = 1;   // same station, different line
export const WALK = 2;       // foot link between two nearby stations
export const ARRIVE = 3;

const DWELL_EST = 0.42;      // minutes of dwell assumed per intermediate stop
const XFER_WALK = 4.0;       // minutes of walking inside an interchange
// Riders dislike changing trains well beyond the time it costs them. Without
// this the model routes people through three lines for a two-stop saving and
// interchange stations carry roughly twice their real load.
const XFER_AVERSION = 5.5;

class Heap {
  constructor(n) { this.k = new Float64Array(n + 1); this.v = new Int32Array(n + 1); this.n = 0; }
  clear() { this.n = 0; }
  push(key, val) {
    let i = ++this.n;
    this.k[i] = key; this.v[i] = val;
    while (i > 1) {
      const p = i >> 1;
      if (this.k[p] <= this.k[i]) break;
      const tk = this.k[p], tv = this.v[p];
      this.k[p] = this.k[i]; this.v[p] = this.v[i];
      this.k[i] = tk; this.v[i] = tv;
      i = p;
    }
  }
  pop() {
    const top = this.v[1];
    this.k[1] = this.k[this.n]; this.v[1] = this.v[this.n]; this.n--;
    let i = 1;
    for (;;) {
      const l = i << 1, r = l + 1;
      let m = i;
      if (l <= this.n && this.k[l] < this.k[m]) m = l;
      if (r <= this.n && this.k[r] < this.k[m]) m = r;
      if (m === i) break;
      const tk = this.k[m], tv = this.v[m];
      this.k[m] = this.k[i]; this.v[m] = this.v[i];
      this.k[i] = tk; this.v[i] = tv;
      i = m;
    }
    return top;
  }
}

export function buildGraph(net, footLinks) {
  const nodes = [];
  for (const line of net.lines) {
    line.nodeIds = [];
    line.stops.forEach((s, pos) => {
      const n = { id: nodes.length, st: s.idx, li: line.li, pos };
      nodes.push(n);
      line.nodeIds.push(n.id);
      s.nodes.push(n.id);
    });
  }

  // Forward edge list, flattened CSR-style for speed.
  const out = nodes.map(() => []);
  for (const line of net.lines) {
    const ids = line.nodeIds;
    for (let i = 0; i < ids.length - 1; i++) {
      out[ids[i]].push({ to: ids[i + 1], kind: RIDE, seg: i, dir: 0, li: line.li });
      out[ids[i + 1]].push({ to: ids[i], kind: RIDE, seg: i, dir: 1, li: line.li });
    }
  }
  for (const s of net.stations) {
    for (const a of s.nodes) for (const b of s.nodes) {
      if (a !== b) out[a].push({ to: b, kind: TRANSFER, seg: -1, dir: 0, li: nodes[b].li });
    }
  }
  for (const [na, nb, mins] of footLinks) {
    const sa = net.byName.get(na), sb = net.byName.get(nb);
    if (!sa || !sb) continue;
    for (const a of sa.nodes) for (const b of sb.nodes) {
      out[a].push({ to: b, kind: WALK, seg: -1, dir: 0, li: nodes[b].li, walk: mins });
      out[b].push({ to: a, kind: WALK, seg: -1, dir: 0, li: nodes[a].li, walk: mins });
    }
  }

  // Reverse adjacency (used by the backwards Dijkstra).
  const rev = nodes.map(() => []);
  for (let u = 0; u < nodes.length; u++) {
    for (const e of out[u]) rev[e.to].push({ from: u, kind: e.kind, seg: e.seg, dir: e.dir, li: e.li, walk: e.walk });
  }

  return { nodes, out, rev };
}

/**
 * Recompute all-destinations routing tables.
 * @param cost.segMin      (li, seg) -> minutes, Infinity if blocked
 * @param cost.waitEst     (li) -> expected wait in minutes, Infinity if line is down
 */
export function computeRoutes(net, graph, cost) {
  const N = graph.nodes.length;
  const S = net.stations.length;
  const heap = new Heap(N * 4);
  const tables = new Array(S);

  for (let d = 0; d < S; d++) {
    const dist = new Float32Array(N).fill(Infinity);
    const nx = new Int16Array(N).fill(-1);
    const via = new Int8Array(N).fill(ARRIVE);
    const dirA = new Int8Array(N);
    heap.clear();
    for (const n of net.stations[d].nodes) { dist[n] = 0; via[n] = ARRIVE; heap.push(0, n); }
    const done = new Uint8Array(N);
    while (heap.n) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1;
      const du = dist[u];
      for (const e of graph.rev[u]) {
        const v = e.from;
        if (done[v]) continue;
        let w;
        if (e.kind === RIDE) {
          w = cost.segMin(e.li, e.seg) + DWELL_EST;
        } else if (e.kind === TRANSFER) {
          w = XFER_WALK + XFER_AVERSION + cost.waitEst(e.li);
        } else {
          w = e.walk + XFER_AVERSION + cost.waitEst(e.li);
        }
        if (!(w < Infinity)) continue;
        const nd = du + w;
        if (nd < dist[v] - 1e-6) {
          dist[v] = nd; nx[v] = u; via[v] = e.kind; dirA[v] = e.dir;
          heap.push(nd, v);
        }
      }
    }
    tables[d] = { dist, nx, via, dir: dirA };
  }
  return tables;
}

/**
 * Decide the first move for someone standing at `st` heading to `dest`.
 * Returns null when the destination is unreachable right now.
 */
export function firstHop(net, graph, tables, st, dest, accessCost) {
  if (st === dest) return { kind: ARRIVE };
  const t = tables[dest];
  let best = null, bestCost = Infinity;
  for (const n of net.stations[st].nodes) {
    const dv = t.dist[n];
    if (!(dv < Infinity)) continue;
    const kind = t.via[n];
    // Cost of actually using this node from the platform hall: the headway wait
    // plus however long the queue in front of you will take to clear.
    const access = kind === RIDE ? accessCost(graph.nodes[n].li, t.dir[n], st) : 0;
    const c = dv + access;
    if (c < bestCost) { bestCost = c; best = n; }
  }
  if (best === null) return null;
  // A same-station transfer edge should never win (its target node is cheaper
  // and also in this station's node list), but resolve the chain defensively.
  let guard = 0;
  while (t.via[best] === TRANSFER && t.nx[best] >= 0 && guard++ < 8) best = t.nx[best];
  const kind = t.via[best];
  if (kind === RIDE) {
    return { kind: RIDE, node: best, li: graph.nodes[best].li, dir: t.dir[best], eta: bestCost };
  }
  if (kind === WALK) {
    return { kind: WALK, node: t.nx[best], toSt: graph.nodes[t.nx[best]].st, mins: 4, eta: bestCost };
  }
  return { kind: ARRIVE };
}
