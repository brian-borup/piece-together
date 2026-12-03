// Jigsaw geometry: the tab and blank shapes on each edge, and the outline of
// every piece. No page code, so the same seed always gives the same cut.
(function (root) {
  'use strict';

  // Small seeded random number generator (mulberry32).
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // One edge from (0,0) to (1,0) with a tab bulging toward +y, as cubic
  // segments [control1, control2, end]. Symmetric around x = 0.5.
  const BASE = [
    [[0.25, 0], [0.44, -0.03], [0.40, 0.05]],
    [[0.30, 0.15], [0.36, 0.26], [0.50, 0.26]],
    [[0.64, 0.26], [0.70, 0.15], [0.60, 0.05]],
    [[0.56, -0.03], [0.75, 0], [1, 0]],
  ];

  // Every inner edge gets a direction (t: which piece gets the tab), a little
  // sideways shift (o) and a size (k), so no two pieces look quite alike.
  //   h[r][c]: the edge under row r, column c   (rows - 1 rows of cols)
  //   v[r][c]: the edge right of column c, row r (rows rows of cols - 1)
  function edges(cols, rows, seed) {
    const r = rng(seed);
    const one = () => ({ t: r() < 0.5 ? -1 : 1, o: (r() - 0.5) * 0.12, k: 0.9 + r() * 0.18 });
    const h = [];
    const v = [];
    for (let y = 0; y < rows - 1; y++) { h.push([]); for (let x = 0; x < cols; x++) h[y].push(one()); }
    for (let y = 0; y < rows; y++) { v.push([]); for (let x = 0; x < cols - 1; x++) v[y].push(one()); }
    return { h, v };
  }

  // The edge in its own 0..1 space; a border edge (null) is a straight line.
  function canon(e) {
    if (!e) return { start: [0, 0], segs: [[[1 / 3, 0], [2 / 3, 0], [1, 0]]] };
    const f = ([x, y]) => [0.5 + e.o + (x - 0.5) * e.k, y * e.k * e.t];
    return {
      start: [0, 0],
      segs: BASE.map((seg, i) => seg.map((p, j) => (i === 3 && j === 2 ? [1, 0] : f(p)))),
    };
  }

  // The same edge walked the other way.
  function reverse(e) {
    const pts = [e.start, ...e.segs.map((s) => s[2])];
    const segs = [];
    for (let i = e.segs.length - 1; i >= 0; i--) segs.push([e.segs[i][1], e.segs[i][0], pts[i]]);
    return { start: pts[pts.length - 1], segs };
  }

  // The outline of piece (c, r) in puzzle coordinates, where each piece's
  // square is s wide and the whole puzzle starts at (0, 0). Walked clockwise.
  function outline(cols, rows, s, E, c, r) {
    const sides = [
      [r > 0 ? E.h[r - 1][c] : null, false, (u, v) => [c * s + u * s, r * s + v * s]],
      [c < cols - 1 ? E.v[r][c] : null, false, (u, v) => [(c + 1) * s + v * s, r * s + u * s]],
      [r < rows - 1 ? E.h[r][c] : null, true, (u, v) => [c * s + u * s, (r + 1) * s + v * s]],
      [c > 0 ? E.v[r][c - 1] : null, true, (u, v) => [c * s + v * s, r * s + u * s]],
    ];
    let start = null;
    const curves = [];
    for (const [e, rev, map] of sides) {
      const edge = rev ? reverse(canon(e)) : canon(e);
      if (!start) start = map(...edge.start);
      for (const sg of edge.segs) curves.push([map(...sg[0]), map(...sg[1]), map(...sg[2])]);
    }
    return { start, curves };
  }

  function path(cols, rows, s, E, c, r) {
    const o = outline(cols, rows, s, E, c, r);
    const p = new Path2D();
    p.moveTo(o.start[0], o.start[1]);
    for (const [a, b, d] of o.curves) p.bezierCurveTo(a[0], a[1], b[0], b[1], d[0], d[1]);
    p.closePath();
    return p;
  }

  const Shapes = { rng, edges, outline, path };
  if (typeof module !== 'undefined' && module.exports) module.exports = Shapes;
  else root.Shapes = Shapes;
})(this);
