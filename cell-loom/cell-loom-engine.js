/* =========================================================================
   CELL-LOOM: cell-loom-engine.js
   Hard-edged cell mosaics. window.CellLoom.draw(ctx, W, H, recipe) is the
   entry point.

   How a picture is built, in three steps:

     1. Cut the frame into cells (triangles, hexagons, and so on).
     2. Give every cell one colour from a small set of broad regions, so the
        colour sits in big fields rather than in stripes.
     3. Inside each cell, draw nested bands of that colour around a black
        core. The reference art is built this way: every small triangle is a
        coloured frame with black inside, and the black between cells is part
        of the design.

   Every setting is read with a default, so an older recipe still draws.
   ========================================================================= */
(function (root) {
  "use strict";

  var TAU = Math.PI * 2;

  /* ------------------------------------------------------------- randomness */
  function hashSeed(s) {
    s = String(s == null ? "" : s).trim();
    if (!s) s = "loom";
    if (/^\d{1,9}$/.test(s)) return parseInt(s, 10) >>> 0;
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function num(v, d) { return typeof v === "number" && isFinite(v) ? v : d; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  /* ----------------------------------------------------------------- colour */
  /* Saturated hue rows. The Hues setting takes the first N, so a palette stays
     coherent with two colours and with six. */
  var PALETTES = {
    primary: [2, 122, 220, 48, 285, 172],
    citrus: [8, 40, 78, 122, 190, 330],
    ocean: [200, 184, 165, 218, 250, 32],
    sunset: [345, 12, 28, 48, 198, 278],
    violet: [268, 290, 312, 242, 330, 192],
    acid: [72, 96, 132, 52, 292, 22],
    ember: [352, 18, 36, 56, 202, 300],
    mint: [158, 174, 192, 132, 212, 40],
    candy: [318, 344, 20, 56, 192, 264],
    reef: [176, 8, 46, 210, 290, 100]
  };

  function hsl(h, s, l) {
    return "hsl(" + Math.round(((h % 360) + 360) % 360) + "," +
      Math.round(clamp(s, 0, 100)) + "%," + Math.round(clamp(l, 0, 100)) + "%)";
  }

  /* ---------------------------------------------------------------- geometry */
  function bboxOf(pts) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      if (pts[i][0] < x0) x0 = pts[i][0];
      if (pts[i][1] < y0) y0 = pts[i][1];
      if (pts[i][0] > x1) x1 = pts[i][0];
      if (pts[i][1] > y1) y1 = pts[i][1];
    }
    return [x0, y0, x1, y1];
  }

  function centroidOf(pts) {
    var x = 0, y = 0;
    for (var i = 0; i < pts.length; i++) { x += pts[i][0]; y += pts[i][1]; }
    return [x / pts.length, y / pts.length];
  }

  function areaOf(pts) {
    var a = 0;
    for (var i = 0, n = pts.length; i < n; i++) {
      var j = (i + 1) % n;
      a += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1];
    }
    return Math.abs(a) / 2;
  }

  /* Rough inradius: the radius of a circle that fits inside the cell. Motifs
     use this rather than the bounding box, so they scale with the cell and
     never spill into a neighbour. */
  function inradiusOf(pts) {
    var per = 0;
    for (var i = 0, n = pts.length; i < n; i++) {
      var j = (i + 1) % n;
      per += Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
    }
    if (!per) return 0;
    return 2 * areaOf(pts) / per;
  }

  /* Move every vertex a distance d toward the cell's centre. This leaves the
     black joins between cells. */
  function shrink(pts, d) {
    if (d <= 0) return pts;
    var c = centroidOf(pts);
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var dx = c[0] - pts[i][0], dy = c[1] - pts[i][1];
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var k = Math.min(1, d / len);
      out.push([pts[i][0] + dx * k, pts[i][1] + dy * k]);
    }
    return out;
  }

  /* Scale a polygon about a point. Used for the nested bands. */
  function scalePoly(pts, cx, cy, k) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      out.push([cx + (pts[i][0] - cx) * k, cy + (pts[i][1] - cy) * k]);
    }
    return out;
  }

  function pathPoly(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  /* Split a convex polygon by a chord joining two points on its perimeter.
     a and b are fractions of the perimeter. Returns one or two polygons. */
  function splitPoly(pts, a, b) {
    a = ((a % 1) + 1) % 1;
    b = ((b % 1) + 1) % 1;
    if (Math.abs(a - b) < 0.06) return [pts];
    if (b < a) { var t = a; a = b; b = t; }

    var n = pts.length, lens = [], total = 0, i;
    for (i = 0; i < n; i++) {
      var j = (i + 1) % n;
      var L = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
      lens.push(L); total += L;
    }
    if (!total) return [pts];

    function at(f) {
      var d = f * total, acc = 0;
      for (var k = 0; k < n; k++) {
        if (acc + lens[k] >= d) {
          var tt = (d - acc) / (lens[k] || 1);
          var p = pts[k], q = pts[(k + 1) % n];
          return {
            p: [p[0] + (q[0] - p[0]) * tt, p[1] + (q[1] - p[1]) * tt],
            edge: k
          };
        }
        acc += lens[k];
      }
      return { p: pts[0].slice(), edge: n - 1 };
    }

    var A = at(a), B = at(b);
    if (A.edge === B.edge) return [pts];

    var first = [A.p];
    for (i = (A.edge + 1) % n; ; i = (i + 1) % n) {
      first.push(pts[i]);
      if (i === B.edge) break;
    }
    first.push(B.p);

    var second = [B.p];
    for (i = (B.edge + 1) % n; ; i = (i + 1) % n) {
      second.push(pts[i]);
      if (i === A.edge) break;
    }
    second.push(A.p);

    if (areaOf(first) < 1 || areaOf(second) < 1) return [pts];
    return [first, second];
  }

  function splitInto(pts, k, r) {
    var out = [pts];
    var guard = 0;
    while (out.length < k && guard++ < k * 8) {
      var idx = Math.floor(r() * out.length);
      var piece = out[idx];
      if (piece.length < 3 || areaOf(piece) < 40) continue;
      var parts = splitPoly(piece, r(), r());
      if (parts.length === 2) out.splice(idx, 1, parts[0], parts[1]);
    }
    return out;
  }

  /* --------------------------------------------------------------- tilings */
  /* Every builder covers a generous field, so a shifted or rotated crop never
     shows an empty edge. */

  function cellsTriangle(W, H, S, r, offsetRows) {
    var out = [];
    var h = S * Math.sqrt(3) / 2;
    var rows = Math.ceil(H / h) + 4;
    var cols = Math.ceil(W / S) + 5;
    for (var j = 0; j < rows; j++) {
      var y0 = -2 * h + j * h;
      var shift = (j % 2 ? S / 2 : 0) + (offsetRows ? (r() - 0.5) * S * 0.4 : 0);
      for (var i = 0; i < cols; i++) {
        var x0 = -2 * S + i * S + shift;
        out.push({ pts: [[x0, y0 + h], [x0 + S / 2, y0], [x0 + S, y0 + h]], row: j });
        out.push({ pts: [[x0 + S / 2, y0], [x0 + 1.5 * S, y0], [x0 + S, y0 + h]], row: j });
      }
    }
    return out;
  }

  function cellsHex(W, H, S, r, offsetRows) {
    var out = [];
    var R = S / Math.sqrt(3);
    var w = Math.sqrt(3) * R, hh = 1.5 * R;
    var rows = Math.ceil(H / hh) + 4;
    var cols = Math.ceil(W / w) + 4;
    for (var j = 0; j < rows; j++) {
      var cy = -2 * hh + j * hh;
      var shift = (j % 2 ? w / 2 : 0) + (offsetRows ? (r() - 0.5) * w * 0.4 : 0);
      for (var i = 0; i < cols; i++) {
        var cx = -2 * w + i * w + shift;
        var pts = [];
        var turn = (r() - 0.5) * 0.25;
        for (var k = 0; k < 6; k++) {
          var a = TAU * k / 6 + Math.PI / 6 + turn;
          pts.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
        }
        out.push({ pts: pts, row: j });
      }
    }
    return out;
  }

  /* Flat-top hexagons cut through the middle give two exact trapezoids. */
  function cellsTrapezoid(W, H, S, r, offsetRows) {
    var out = [];
    var R = S / 2;
    var vspace = Math.sqrt(3) * R;
    var rows = Math.ceil(H / vspace) + 4;
    var cols = Math.ceil(W / (1.5 * R)) + 4;
    for (var j = 0; j < rows; j++) {
      var cy = -2 * vspace + j * vspace;
      var shift = offsetRows ? (r() - 0.5) * R : 0;
      for (var i = 0; i < cols; i++) {
        var cx = -2 * S + i * 1.5 * R + shift;
        out.push({
          pts: [[cx - R, cy], [cx - R / 2, cy - vspace / 2],
                [cx + R / 2, cy - vspace / 2], [cx + R, cy]], row: j
        });
        out.push({
          pts: [[cx + R, cy], [cx + R / 2, cy + vspace / 2],
                [cx - R / 2, cy + vspace / 2], [cx - R, cy]], row: j
        });
      }
    }
    return out;
  }

  function cellsRhombus(W, H, S, r) {
    var out = [];
    var side = S * 0.72;
    var rows = Math.ceil(H / side) + 8;
    var cols = Math.ceil(W / side) + 8;
    var cx = W / 2, cy = H / 2, ang = Math.PI / 4 + (r() - 0.5) * 0.5;
    var ca = Math.cos(ang), sa = Math.sin(ang);
    for (var j = 0; j < rows; j++) {
      for (var i = 0; i < cols; i++) {
        var x0 = (i - cols / 2) * side, y0 = (j - rows / 2) * side;
        var quad = [[x0, y0], [x0 + side, y0], [x0 + side, y0 + side], [x0, y0 + side]];
        var pts = [];
        for (var k = 0; k < 4; k++) {
          pts.push([cx + quad[k][0] * ca - quad[k][1] * sa,
                    cy + quad[k][0] * sa + quad[k][1] * ca]);
        }
        out.push({ pts: pts, row: j });
      }
    }
    return out;
  }

  function cellsKite(W, H, S, r) {
    var out = [];
    var rows = Math.ceil(H / S) + 4;
    var cols = Math.ceil(W / S) + 4;
    for (var j = 0; j < rows; j++) {
      for (var i = 0; i < cols; i++) {
        var x0 = -2 * S + i * S, y0 = -2 * S + j * S;
        var t = 0.3 + r() * 0.4;
        var px = x0 + S * t, py = y0 + S * (1 - t);
        var c = [[x0, y0], [x0 + S, y0], [x0 + S, y0 + S], [x0, y0 + S]];
        for (var k = 0; k < 4; k++) {
          out.push({ pts: [c[k], c[(k + 1) % 4], [px, py]], row: j });
        }
      }
    }
    return out;
  }

  function cellsPentagon(W, H, S, r) {
    var out = [];
    var rows = Math.ceil(H / S) + 4;
    var cols = Math.ceil(W / S) + 4;
    for (var j = 0; j < rows; j++) {
      for (var i = 0; i < cols; i++) {
        var x0 = -2 * S + i * S, y0 = -2 * S + j * S;
        var A = [x0, y0], B = [x0 + S, y0], C = [x0 + S, y0 + S], D = [x0, y0 + S];
        if ((i + j) % 2 === 0) {
          var m1 = [x0 + S / 2, y0], m2 = [x0 + S / 2, y0 + S / 2], m3 = [x0 + S / 2, y0 + S];
          out.push({ pts: [A, m1, m2, m3, D], row: j });
          out.push({ pts: [m1, B, C, m3, m2], row: j });
        } else {
          var n1 = [x0, y0 + S / 2], n2 = [x0 + S / 2, y0 + S / 2], n3 = [x0 + S, y0 + S / 2];
          out.push({ pts: [A, B, n3, n2, n1], row: j });
          out.push({ pts: [n1, n2, n3, C, D], row: j });
        }
      }
    }
    return out;
  }

  function cellsIrregular(W, H, S, r) {
    var out = [];
    var rows = Math.ceil(H / S) + 4;
    var cols = Math.ceil(W / S) + 4;
    for (var j = 0; j < rows; j++) {
      for (var i = 0; i < cols; i++) {
        var x0 = -2 * S + i * S, y0 = -2 * S + j * S;
        var sq = [[x0, y0], [x0 + S, y0], [x0 + S, y0 + S], [x0, y0 + S]];
        var k = 1 + Math.floor(r() * 4);
        var pieces = splitInto(sq, k, r);
        for (var p = 0; p < pieces.length; p++) out.push({ pts: pieces[p], row: j });
      }
    }
    return out;
  }

  function buildGrid(shape, W, H, S, r, offsetRows) {
    switch (shape) {
      case "hexagon": return cellsHex(W, H, S, r, offsetRows);
      case "rhombus": return cellsRhombus(W, H, S, r);
      case "kite": return cellsKite(W, H, S, r);
      case "trapezoid": return cellsTrapezoid(W, H, S, r, offsetRows);
      case "pentagon": return cellsPentagon(W, H, S, r);
      case "irregular": return cellsIrregular(W, H, S, r);
      default: return cellsTriangle(W, H, S, r, offsetRows);
    }
  }

  /* Concentric rings of wedge cells, for radial, ring and spiral divisions. */
  function cellsRadial(W, H, S, r, spiral) {
    var out = [];
    var cx = W / 2, cy = H / 2;
    var maxR = Math.hypot(W, H) * 0.56;
    var rings = clamp(Math.round(Math.min(W, H) / (S * 1.15)), 4, 20);
    var r0 = spiral ? maxR * 0.02 : 0, twist = 0;
    var golden = Math.PI * (3 - Math.sqrt(5));
    /* a spiral has to reach the frame in the number of rings allowed, so the
       step is solved up front instead of guessed per ring */
    var grow = spiral ? Math.pow(maxR / Math.max(1, r0), 1 / Math.max(1, rings)) : 1;

    for (var i = 0; i < rings; i++) {
      var r1 = spiral ? Math.min(maxR, r0 * grow) : (i + 1) / rings * maxR;
      if (r1 <= r0) r1 = r0 + maxR * 0.05;
      var mid = (r0 + r1) / 2;
      var sectors = clamp(Math.round(TAU * mid / (S * 0.85)), 4, 90);
      if (spiral) twist += golden * 0.6;
      var jitter = (r() - 0.5) * (TAU / sectors) * 0.3;
      for (var k = 0; k < sectors; k++) {
        var a0 = twist + k / sectors * TAU + jitter;
        var a1 = twist + (k + 1) / sectors * TAU + jitter;
        var pts = [];
        var steps = mid > S ? 3 : 1;
        for (var s = 0; s <= steps; s++) {
          var a = a0 + (a1 - a0) * s / steps;
          pts.push([cx + Math.cos(a) * r0, cy + Math.sin(a) * r0]);
        }
        for (var s2 = steps; s2 >= 0; s2--) {
          var a2 = a0 + (a1 - a0) * s2 / steps;
          pts.push([cx + Math.cos(a2) * r1, cy + Math.sin(a2) * r1]);
        }
        out.push({ pts: pts, row: i, ring: i });
      }
      r0 = r1;
      if (r0 >= maxR) break;
    }
    return out;
  }

  /* Horizontal bands, each cut with its own cell shape: the mixed-shape look. */
  function cellsMixed(W, H, S, r, offsetRows) {
    var names = ["triangle", "hexagon", "rhombus", "kite", "trapezoid", "pentagon"];
    var bands = 2 + Math.floor(r() * 3);
    var out = [];
    for (var b = 0; b < bands; b++) {
      var y0 = H * b / bands - H * 0.02;
      var y1 = H * (b + 1) / bands + H * 0.02;
      var shape = names[Math.floor(r() * names.length)];
      var part = buildGrid(shape, W, H, S, r, offsetRows);
      for (var i = 0; i < part.length; i++) {
        var bb = bboxOf(part[i].pts);
        if (bb[1] > y1 || bb[3] < y0) continue;
        part[i].band = b;
        out.push(part[i]);
      }
    }
    return out;
  }

  function zoomCells(list, W, H, f, r) {
    var zx = W * (0.2 + r() * 0.6), zy = H * (0.2 + r() * 0.6);
    for (var i = 0; i < list.length; i++) {
      var pts = list[i].pts;
      for (var k = 0; k < pts.length; k++) {
        pts[k] = [zx + (pts[k][0] - zx) * f, zy + (pts[k][1] - zy) * f];
      }
    }
    return list;
  }

  /* ------------------------------------------------------------------ cells */
  function collectCells(R, W, H, r) {
    var shape = R.shape || "triangle";
    var division = R.division || "grid";
    var across = clamp(num(R.across, 14), 6, 60);
    var S = Math.max(W, H) / across;
    var offsetRows = division === "brick";
    var list, i;

    var radial = division === "radial" || division === "rings" || division === "spiral";

    if (radial) {
      list = cellsRadial(W, H, S, r, division === "spiral");
    } else {
      /* build over a larger field, then shift and tilt it by the seed, so two
         seeds give genuinely different crops of the same tiling */
      var pad = 0.32;
      var W2 = W * (1 + 2 * pad), H2 = H * (1 + 2 * pad);
      if (shape === "mixed" || division === "mixed") {
        list = cellsMixed(W2, H2, S, r, offsetRows);
      } else {
        list = buildGrid(shape, W2, H2, S, r, offsetRows);
      }
      var ox = -(W2 - W) / 2, oy = -(H2 - H) / 2;
      var rot = (r() - 0.5) * 0.5;
      var dx = ox + (r() - 0.5) * S * 1.6;
      var dy = oy + (r() - 0.5) * S * 1.6;
      var ca = Math.cos(rot), sa = Math.sin(rot);
      var mx = W / 2, my = H / 2;
      for (var k = 0; k < list.length; k++) {
        var pts = list[k].pts;
        for (var p = 0; p < pts.length; p++) {
          var x = pts[p][0] + dx - mx, y = pts[p][1] + dy - my;
          pts[p] = [mx + x * ca - y * sa, my + x * sa + y * ca];
        }
      }
    }

    for (i = 0; i < list.length; i++) {
      list[i].bb = bboxOf(list[i].pts);
      list[i].cx = (list[i].bb[0] + list[i].bb[2]) / 2;
      list[i].cy = (list[i].bb[1] + list[i].bb[3]) / 2;
    }

    /* Recursive holes: a cell is either kept, or split again and only part of
       its children are filled, so the rest stays black. That is what gives the
       reference its big black gaps inside the colour fields. */
    var depth = clamp(Math.round(num(R.depth, 2)), 0, 4);
    if (division === "recursive" || division === "fracture") {
      var grown = [];
      var keepChance = division === "recursive" ? 0.6 : 0.9;

      function grow(c, level) {
        if (level >= depth) { grown.push(c); return; }
        var k2 = division === "fracture"
          ? 2 + Math.floor(r() * 3)
          : 2 + Math.floor(r() * 2);
        var pieces = splitInto(c.pts, k2, r);
        if (pieces.length < 2) { grown.push(c); return; }
        for (var q = 0; q < pieces.length; q++) {
          var pb = bboxOf(pieces[q]);
          var child = {
            pts: pieces[q], row: c.row, ring: c.ring, band: c.band,
            bb: pb, cx: (pb[0] + pb[2]) / 2, cy: (pb[1] + pb[3]) / 2,
            depth: level + 1
          };
          if (r() < keepChance) grown.push(child);
          else grow(child, level + 1);
        }
      }

      for (i = 0; i < list.length; i++) grow(list[i], 0);
      list = grown;
    }

    if (division === "zoom") {
      list = zoomCells(list, W, H, 1.7 + r() * 1.4, r);
    }

    /* drop cells entirely outside the frame, keep any that touch it */
    var kept = [];
    for (i = 0; i < list.length; i++) {
      var b = bboxOf(list[i].pts);
      list[i].bb = b;
      list[i].cx = (b[0] + b[2]) / 2;
      list[i].cy = (b[1] + b[3]) / 2;
      if (b[2] < 0 || b[3] < 0 || b[0] > W || b[1] > H) continue;
      kept.push(list[i]);
    }

    /* hard cap, so no setting can hang the phone */
    var CAP = 2600;
    if (kept.length > CAP) {
      var stride = kept.length / CAP;
      var thin = [];
      for (i = 0; i < CAP; i++) thin.push(kept[Math.floor(i * stride)]);
      kept = thin;
    }
    return kept;
  }

  /* ---------------------------------------------------------------- regions */
  /* Broad colour fields. Assigning a hue to a whole region, rather than to a
     row of cells, is what stops the picture reading as a striped rug. */
  function assignRegions(cells, count, method, W, H, r) {
    var i, c;
    var seeds = [];
    if (method === "walk" || method === "blobs") {
      var n = Math.max(count, 4);
      for (i = 0; i < n; i++) {
        seeds.push({ x: r() * W, y: r() * H, k: i % count });
      }
    }
    var rowCount = cells.reduce(function (m, c2) { return Math.max(m, c2.row || 0); }, 0) + 1;
    var bandHeight = Math.max(2, Math.round(rowCount / Math.max(2, count)));

    for (i = 0; i < cells.length; i++) {
      c = cells[i];
      var region;
      switch (method) {
        case "sector": {
          var a = Math.atan2(c.cy - H / 2, c.cx - W / 2) + Math.PI;
          region = Math.floor(a / TAU * count + 0.5) % count;
          break;
        }
        case "distance": {
          var d = Math.hypot(c.cx - W / 2, c.cy - H / 2) / (Math.hypot(W, H) * 0.5);
          region = Math.floor(d * count * 1.15) % count;
          break;
        }
        case "walk":
        case "blobs": {
          var best = 0, bd = Infinity;
          for (var s = 0; s < seeds.length; s++) {
            var dd = Math.hypot(c.cx - seeds[s].x, c.cy - seeds[s].y);
            if (dd < bd) { bd = dd; best = seeds[s].k; }
          }
          region = best % count;
          break;
        }
        case "noise": {
          var nz = (Math.sin(c.cx * 0.006 + c.cy * 0.002) +
                    Math.sin(c.cx * 0.0017 - c.cy * 0.0055) * 0.9) * 0.5 + 0.5;
          region = Math.floor(nz * (count + 1)) % count;
          break;
        }
        default: {
          region = Math.floor((c.row || 0) / bandHeight) % count;
        }
      }
      c.region = ((region % count) + count) % count;
    }
  }

  /* ---------------------------------------------------------------- texture */
  /* Draw one cell as nested bands: colour, then black, then colour again.
     Thick bands with black cores are the reference's whole surface. */
  function bandCell(ctx, pts, colour, dark, lw, levels, ink) {
    if (pts.length < 3) return;
    pathPoly(ctx, pts);
    ctx.fillStyle = colour;
    ctx.fill();

    if (levels < 1) return;
    var c = centroidOf(pts);
    var step = 0.74;
    var k = step;
    for (var i = 1; i <= levels; i++) {
      var inner = scalePoly(pts, c[0], c[1], k);
      pathPoly(ctx, inner);
      ctx.fillStyle = (i % 2) ? ink : colour;
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.lineWidth = Math.max(0.5, lw * 0.5);
      ctx.stroke();
      k *= step;
      if (k < 0.12) break;
    }
  }

  /* Small triangles packed along the cell's inside edge, like the reference's
     finely subdivided edges. Only used by the "subtess" fill. */
  function edgeTicks(ctx, pts, colour, lw, size) {
    var c = centroidOf(pts);
    var n = pts.length;
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n];
      var L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      var step = size;
      var count = Math.max(1, Math.floor(L / step));
      step = L / count;
      for (var k = 1; k < count; k++) {
        var t = k / count;
        var px = a[0] + (b[0] - a[0]) * t;
        var py = a[1] + (b[1] - a[1]) * t;
        /* point the tick at the cell centre */
        var dx = c[0] - px, dy = c[1] - py;
        var dl = Math.hypot(dx, dy) || 1;
        dx /= dl; dy /= dl;
        var nx = -dy, ny = dx;
        var half = step * 0.42;
        var depth = step * 0.5;
        ctx.beginPath();
        ctx.moveTo(px + nx * half, py + ny * half);
        ctx.lineTo(px - nx * half, py - ny * half);
        ctx.lineTo(px + dx * depth, py + dy * depth);
        ctx.closePath();
        ctx.fillStyle = colour;
        ctx.fill();
      }
    }
  }

  /* Small black triangles carved along a ring of the cell, pointing at the
     centre. In the reference the colour band is a neat row of these, so they
     are laid out evenly on each edge and never cross the outer boundary. */
  function carveRing(ctx, pts, ink, step, band) {
    var n = pts.length;
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n];
      var L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      var count = Math.max(1, Math.round(L / step));
      if (count < 1) continue;
      var sx = (b[0] - a[0]) / count, sy = (b[1] - a[1]) / count;
      for (var k = 0; k < count; k++) {
        var x0 = a[0] + sx * k, y0 = a[1] + sy * k;
        /* a triangle with its base on this edge, its point inside the band */
        var inx = -sy, iny = sx;
        var il = Math.hypot(inx, iny) || 1;
        inx /= il; iny /= il;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + sx, y0 + sy);
        ctx.lineTo(x0 + sx / 2 + inx * band, y0 + sy / 2 + iny * band);
        ctx.closePath();
        ctx.fillStyle = ink;
        ctx.fill();
      }
    }
  }

  /* ---------------------------------------------------------------- texture */
  /* Draw one cell as a solid colour field with concentric black rings inside
     it, and small black teeth cut into every colour band. Neighbouring cells
     of the same colour region join into one continuous field, which is how the
     reference reads: colour bands running through the whole picture, with
     black kept inside the cells. */
  function ringCell(ctx, pts, colour, ink, lw, levels, toothSize) {
    if (pts.length < 3) return;
    pathPoly(ctx, pts);
    ctx.fillStyle = colour;
    ctx.fill();

    var c = centroidOf(pts);
    var k = 1;
    var shrinkStep = 0.2;
    for (var i = 0; i < levels; i++) {
      k -= shrinkStep;
      if (k < 0.18) break;
      var outer = scalePoly(pts, c[0], c[1], k);
      pathPoly(ctx, outer);
      ctx.fillStyle = ink;
      ctx.fill();

      var innerK = k * 0.74;
      if (innerK < 0.14) break;
      var inner = scalePoly(pts, c[0], c[1], innerK);
      pathPoly(ctx, inner);
      ctx.fillStyle = colour;
      ctx.fill();

      /* teeth on the colour band, pointing inward */
      if (toothSize > 0) carveRing(ctx, inner, ink, toothSize, toothSize * 0.8);
      k = innerK;
    }
  }

  function drawCellTexture(ctx, cell, colour, ink, lw, fill, detail, r) {
    var bb = cell.bb;
    var w = bb[2] - bb[0], h = bb[3] - bb[1];
    if (w < 8 || h < 8) return;
    var cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    /* scale motifs from the cell's inradius, so they sit inside the cell */
    var m = Math.max(4, inradiusOf(cell.pts) * 2);
    var i, t;

    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = lw;

    switch (fill) {
      case "subtess": {
        /* the reference look: a solid colour field, then nested black-and-
           colour rings inside it, each colour band fringed with small black
           triangles. Two to four ring levels, scaled to the cell size. */
        var levels2 = clamp(Math.round(m / 34), 2, 5);
        ringCell(ctx, cell.pts, colour, ink, lw, levels2, Math.max(7, m / 11));
        break;
      }
      case "nested": {
        var levels = clamp(Math.round(m / 36), 2, 6);
        bandCell(ctx, cell.pts, colour, ink, lw, levels, ink);
        break;
      }
      case "rings": {
        var step = Math.max(4, m / 9);
        for (var rad = step; rad < m * 0.9; rad += step) {
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, TAU);
          ctx.lineWidth = Math.max(1, step * 0.22);
          ctx.stroke();
        }
        break;
      }
      case "dots": {
        var gap = Math.max(7, m / 5);
        var dot = Math.max(1.4, gap * 0.2);
        for (var yy = bb[1] + gap / 2; yy < bb[3]; yy += gap) {
          for (var xx = bb[0] + gap / 2; xx < bb[2]; xx += gap) {
            ctx.beginPath();
            ctx.arc(xx, yy, dot, 0, TAU);
            ctx.fill();
          }
        }
        break;
      }
      case "hatch": {
        var sp = Math.max(6, m / 8);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-Math.PI / 4 + (cell.angle || 0));
        var ext = Math.hypot(w, h);
        ctx.lineWidth = Math.max(1, sp * 0.28);
        for (i = -ext; i <= ext; i += sp) {
          ctx.beginPath();
          ctx.moveTo(i, -ext);
          ctx.lineTo(i, ext);
          ctx.stroke();
        }
        ctx.restore();
        break;
      }
      case "cross": {
        var sp2 = Math.max(7, m / 7);
        ctx.save();
        ctx.translate(cx, cy);
        var ext2 = Math.hypot(w, h);
        ctx.lineWidth = Math.max(1, sp2 * 0.24);
        for (t = 0; t < 2; t++) {
          ctx.save();
          ctx.rotate(t ? Math.PI / 4 : -Math.PI / 4);
          for (i = -ext2; i <= ext2; i += sp2) {
            ctx.beginPath();
            ctx.moveTo(i, -ext2);
            ctx.lineTo(i, ext2);
            ctx.stroke();
          }
          ctx.restore();
        }
        ctx.restore();
        break;
      }
      case "chevron": {
        var rows = clamp(Math.round(h / Math.max(10, m / 5)), 2, 10);
        var amp = Math.max(4, m * 0.14);
        ctx.lineWidth = Math.max(1, m / 40);
        for (var ry = 0; ry < rows; ry++) {
          var yy2 = bb[1] + (ry + 0.5) * h / rows;
          ctx.beginPath();
          var first = true;
          for (var xx2 = bb[0] - amp; xx2 < bb[2] + amp; xx2 += amp * 2) {
            if (first) { ctx.moveTo(xx2, yy2); first = false; }
            ctx.lineTo(xx2 + amp, yy2 - amp * 0.7);
            ctx.lineTo(xx2 + amp * 2, yy2);
          }
          ctx.stroke();
        }
        break;
      }
      case "burst": {
        var n = 8 + Math.round(detail / 3);
        ctx.lineWidth = Math.max(1, m / 40);
        for (i = 0; i < n; i++) {
          var a = TAU * i / n + (cell.angle || 0);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * m * 0.12, cy + Math.sin(a) * m * 0.12);
          ctx.lineTo(cx + Math.cos(a) * m, cy + Math.sin(a) * m);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(cx, cy, m * 0.14, 0, TAU);
        ctx.fill();
        break;
      }
      default:
        /* "empty": a plain black cell with only its coloured outline */
        ctx.lineWidth = Math.max(1.5, lw * 1.4);
        pathPoly(ctx, cell.pts);
        ctx.stroke();
        break;
    }
  }

  /* ------------------------------------------------------------------- draw */
  function draw(ctx, W, H, R) {
    R = R || {};
    var seed = hashSeed(R.seed);
    var r = rng(seed);

    var fill = R.fill || "subtess";
    var sym = R.sym || "none";
    var method = R.banding || "sector";
    var voidMode = R.voids || "joins";
    var paletteName = PALETTES[R.palette] ? R.palette : "primary";
    var hues = clamp(Math.round(num(R.colours, 3)), 2, 6);
    var sat = clamp(num(R.saturation, 90), 0, 100);
    var gapAmt = clamp(num(R.gap, 40), 0, 100);
    var lineAmt = clamp(num(R.line, 45), 0, 100);
    var detail = clamp(Math.round(num(R.detail, 18)), 6, 40);
    var fold = clamp(Math.round(num(R.fold, 6)), 2, 12);

    var stops = PALETTES[paletteName].slice(0, hues);
    var cells = collectCells(R, W, H, r);
    assignRegions(cells, stops.length, method, W, H, r);

    /* black ground first: every gap and every cell core reads as this */
    ctx.fillStyle = "#060607";
    ctx.fillRect(0, 0, W, H);

    var lw = Math.max(0.8, Math.min(W, H) / 1100) * (0.5 + lineAmt / 40);
    var baseGap = voidMode === "none" ? 0 : (Math.min(W, H) / 900) * 2.4 * (gapAmt / 50);

    for (var wi = 0; wi < cells.length; wi++) {
      cells[wi].angle = (r() - 0.5) * 0.5;
      cells[wi].fillKind = fill;
    }

    function paint(hueShift, blackBias) {
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        if (c.bb[2] < -2 || c.bb[3] < -2 || c.bb[0] > W + 2 || c.bb[1] > H + 2) continue;

        var region = ((c.region + hueShift) % stops.length + stops.length) % stops.length;
        var h = stops[region];
        var l = 46 + (region % 2) * 8;

        /* random black cells */
        if (voidMode === "random" && r() < 0.16 + blackBias) continue;

        var pts = baseGap > 0 ? shrink(c.pts, baseGap) : c.pts;
        if (pts.length < 3 || areaOf(pts) < 2) continue;

        var cell = { pts: pts, bb: bboxOf(pts), angle: c.angle, fillKind: fill };
        cell.bb = bboxOf(pts);

        ctx.save();
        pathPoly(ctx, pts);
        ctx.clip();

        var colour = hsl(h, sat, l);
        drawCellTexture(ctx, cell, colour, "#060607", lw, fill, detail, r);

        /* holes punched inside large cells */
        if (voidMode === "holes") {
          var cw = cell.bb[2] - cell.bb[0], ch = cell.bb[3] - cell.bb[1];
          if (Math.min(cw, ch) > 80) {
            var hw = cw * 0.24, hh = ch * 0.24;
            ctx.fillStyle = "#060607";
            ctx.fillRect((cell.bb[0] + cell.bb[2]) / 2 - hw,
                         (cell.bb[1] + cell.bb[3]) / 2 - hh, hw * 2, hh * 2);
          }
        }
        ctx.restore();
      }
    }

    if (sym === "mirror") {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W / 2, H); ctx.clip();
      paint(0, 0);
      ctx.restore();
      ctx.save();
      ctx.translate(W, 0); ctx.scale(-1, 1);
      ctx.beginPath(); ctx.rect(0, 0, W / 2, H); ctx.clip();
      paint(1, 0);
      ctx.restore();
    } else if (sym === "rotate" || sym === "fold") {
      var k = fold, stepA = TAU / k;
      for (var s = 0; s < k; s++) {
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.rotate(stepA * s);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, Math.hypot(W, H), -stepA / 2, stepA / 2);
        ctx.closePath();
        ctx.clip();
        ctx.translate(-W / 2, -H / 2);
        paint(sym === "fold" ? (s % 2) : 0, 0);
        ctx.restore();
      }
    } else {
      paint(0, 0);
    }

    /* tinted ground, for the "Tinted gradient" setting */
    if (R.ground === "gradient") {
      var g = ctx.createRadialGradient(W * 0.5, H * 0.42, 0,
                                       W * 0.5, H * 0.42, Math.hypot(W, H) * 0.7);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,0.5)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }

  root.CellLoom = {
    draw: draw,
    shapes: ["triangle", "hexagon", "rhombus", "kite", "trapezoid", "pentagon", "irregular", "mixed"],
    divisions: ["grid", "recursive", "fracture", "radial", "spiral", "brick", "rings", "zoom"],
    fills: ["subtess", "nested", "rings", "dots", "hatch", "cross", "chevron", "burst", "empty"],
    palettes: Object.keys(PALETTES),
    syms: ["none", "mirror", "rotate", "fold"],
    bands: ["sector", "row", "distance", "walk", "noise"],
    voids: ["joins", "random", "none", "holes"],
    hashSeed: hashSeed
  };
})(typeof window !== "undefined" ? window : this);
