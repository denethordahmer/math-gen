/* =========================================================================
   CELL-LOOM: cell-loom-engine.js
   Hard-edged cell mosaics. window.CellLoom.draw(ctx, W, H, recipe) is the
   entry point.

   How a picture is built:

     1. Cut a disc larger than the frame into cells (triangles, hexagons, ...).
        A disc rather than a rectangle, because every symmetry mode turns the
        same artwork; a disc stays covered however far it is turned.
     2. Give every cell one colour from a small set of broad regions, so the
        colour sits in big fields rather than in stripes.
     3. Inside each cell, draw a fine repeating motif aligned to the frame, so
        neighbouring cells join into one continuous surface.

   The frame is never left with a black edge: the lattice is always built past
   the corners, and every crop scales or turns about the frame centre.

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
     are scaled from this, never from the bounding box, so they behave the same
     in a triangle as in a hexagon. */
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
  /* Every builder fills a disc of radius R around the origin. Cells whose
     centre lies outside the disc are skipped, which keeps the count close to
     what the frame actually needs. */
  function keep(cx0, cy0, R, S) {
    return Math.hypot(cx0, cy0) <= R + S;
  }

  function cellsTriangle(R, S, r, offsetRows) {
    var out = [];
    var h = S * Math.sqrt(3) / 2;
    var rows = Math.ceil(R / h) + 2;
    var cols = Math.ceil(R / S) + 2;
    for (var j = -rows; j <= rows; j++) {
      var y0 = j * h;
      var shift = offsetRows ? (j % 2 ? S * 0.18 : -S * 0.18) : 0;
      for (var i = -cols; i <= cols; i++) {
        var x0 = i * S + (j % 2 ? S / 2 : 0) + shift;
        if (!keep(x0 + S / 2, y0 + h / 2, R, S)) continue;
        out.push({ pts: [[x0, y0 + h], [x0 + S / 2, y0], [x0 + S, y0 + h]], row: j });
        out.push({ pts: [[x0 + S / 2, y0], [x0 + 1.5 * S, y0], [x0 + S, y0 + h]], row: j });
      }
    }
    return out;
  }

  function cellsHex(R, S, r, offsetRows) {
    var out = [];
    var rad = S / Math.sqrt(3);
    var w = Math.sqrt(3) * rad, hh = 1.5 * rad;
    var rows = Math.ceil(R / hh) + 2;
    var cols = Math.ceil(R / w) + 2;
    for (var j = -rows; j <= rows; j++) {
      var cyRow = j * hh;
      var shift = offsetRows ? (j % 2 ? w * 0.16 : -w * 0.16) : 0;
      for (var i = -cols; i <= cols; i++) {
        var cxCell = i * w + (j % 2 ? w / 2 : 0) + shift;
        if (!keep(cxCell, cyRow, R, S)) continue;
        var pts = [];
        for (var k = 0; k < 6; k++) {
          var a = TAU * k / 6 + Math.PI / 6;
          pts.push([cxCell + rad * Math.cos(a), cyRow + rad * Math.sin(a)]);
        }
        out.push({ pts: pts, row: j });
      }
    }
    return out;
  }

  /* Flat-top hexagons cut through the middle give two exact trapezoids. */
  function cellsTrapezoid(R, S, r, offsetRows) {
    var out = [];
    var rad = S / 2;
    var vspace = Math.sqrt(3) * rad;
    var rows = Math.ceil(R / vspace) + 2;
    var cols = Math.ceil(R / (1.5 * rad)) + 2;
    for (var j = -rows; j <= rows; j++) {
      var cyRow = j * vspace;
      var shift = offsetRows ? (j % 2 ? rad * 0.25 : -rad * 0.25) : 0;
      for (var i = -cols; i <= cols; i++) {
        var cxCell = i * 1.5 * rad + shift;
        if (!keep(cxCell, cyRow, R, S)) continue;
        out.push({
          pts: [[cxCell - rad, cyRow], [cxCell - rad / 2, cyRow - vspace / 2],
                [cxCell + rad / 2, cyRow - vspace / 2], [cxCell + rad, cyRow]], row: j
        });
        out.push({
          pts: [[cxCell + rad, cyRow], [cxCell + rad / 2, cyRow + vspace / 2],
                [cxCell - rad / 2, cyRow + vspace / 2], [cxCell - rad, cyRow]], row: j
        });
      }
    }
    return out;
  }

  /* Rhombi: a square lattice turned 45 degrees. */
  function cellsRhombus(R, S, r) {
    var out = [];
    var side = S * 0.72;
    var reach = Math.ceil((R + S) / side) + 1;
    var ang = Math.PI / 4;
    var ca = Math.cos(ang), sa = Math.sin(ang);
    for (var j = -reach; j <= reach; j++) {
      for (var i = -reach; i <= reach; i++) {
        var x0 = i * side, y0 = j * side;
        var qx = x0 + side / 2, qy = y0 + side / 2;
        var wx = qx * ca - qy * sa, wy = qx * sa + qy * ca;
        if (!keep(wx, wy, R, S)) continue;
        var quad = [[x0, y0], [x0 + side, y0], [x0 + side, y0 + side], [x0, y0 + side]];
        var pts = [];
        for (var k = 0; k < 4; k++) {
          pts.push([quad[k][0] * ca - quad[k][1] * sa,
                    quad[k][0] * sa + quad[k][1] * ca]);
        }
        out.push({ pts: pts, row: j });
      }
    }
    return out;
  }

  function cellsKite(R, S, r) {
    var out = [];
    var rows = Math.ceil(R / S) + 2;
    var cols = Math.ceil(R / S) + 2;
    for (var j = -rows; j <= rows; j++) {
      for (var i = -cols; i <= cols; i++) {
        var x0 = i * S, y0 = j * S;
        if (!keep(x0 + S / 2, y0 + S / 2, R, S)) continue;
        var t = 0.34 + r() * 0.32;
        var px = x0 + S * t, py = y0 + S * (1 - t);
        var c = [[x0, y0], [x0 + S, y0], [x0 + S, y0 + S], [x0, y0 + S]];
        for (var k = 0; k < 4; k++) {
          out.push({ pts: [c[k], c[(k + 1) % 4], [px, py]], row: j });
        }
      }
    }
    return out;
  }

  function cellsPentagon(R, S, r) {
    var out = [];
    var rows = Math.ceil(R / S) + 2;
    var cols = Math.ceil(R / S) + 2;
    for (var j = -rows; j <= rows; j++) {
      for (var i = -cols; i <= cols; i++) {
        var x0 = i * S, y0 = j * S;
        if (!keep(x0 + S / 2, y0 + S / 2, R, S)) continue;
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

  /* Cascade: the look of the original reference sheet. Each cell is repeated
     as a set of copies shrinking toward one of its own corners, so the same
     shape steps down through the cell with black between the steps. Because
     the copies are of the cell's own polygon, every shape gets its own version
     of the effect: triangles nest as triangles, hexagons as hexagons, and so
     on. How deep the nest runs, which corner it leans toward and how far each
     step shrinks all come from the seed. */
  function cellsCascade(shape, R, S, r) {
    var base = buildGrid(shape, R, S, r, false);
    var out = [];
    var levels = 2 + Math.floor(r() * 3);
    for (var i = 0; i < base.length; i++) {
      var c = base[i];
      var pts = c.pts;
      if (pts.length < 3) continue;
      var cen = centroidOf(pts);
      /* lean the nest toward a corner of the cell, so the steps gather at one
         end the way the reference does */
      var corner = pts[Math.floor(r() * pts.length)];
      var lean = 0.35 + r() * 0.4;
      var ax = cen[0] + (corner[0] - cen[0]) * lean;
      var ay = cen[1] + (corner[1] - cen[1]) * lean;
      var f = 0.56 + r() * 0.16;
      var cur = pts;
      for (var l = 0; l < levels; l++) {
        if (areaOf(cur) < S * S * 0.02) break;
        out.push({ pts: cur, row: c.row, level: l });
        /* shrink about the leaning point, which keeps each step inside the
           one before it and leaves a black gap between them */
        var nxt = [];
        for (var p = 0; p < cur.length; p++) {
          nxt.push([ax + (cur[p][0] - ax) * f, ay + (cur[p][1] - ay) * f]);
        }
        cur = nxt;
      }
    }
    return out;
  }

  /* Plain square grid. The most legible of the lattices, and the one that
     shows a cascade most clearly. */
  function cellsSquare(R, S, r, offsetRows) {
    var out = [];
    var rows = Math.ceil(R / S) + 2;
    var cols = Math.ceil(R / S) + 2;
    for (var j = -rows; j <= rows; j++) {
      var shift = offsetRows ? (j % 2 ? S * 0.2 : -S * 0.2) : 0;
      for (var i = -cols; i <= cols; i++) {
        var x0 = i * S + shift, y0 = j * S;
        if (!keep(x0 + S / 2, y0 + S / 2, R, S)) continue;
        out.push({ pts: [[x0, y0], [x0 + S, y0], [x0 + S, y0 + S], [x0, y0 + S]], row: j });
      }
    }
    return out;
  }

  function cellsIrregular(R, S, r) {    var out = [];
    var rows = Math.ceil(R / S) + 2;
    var cols = Math.ceil(R / S) + 2;
    for (var j = -rows; j <= rows; j++) {
      for (var i = -cols; i <= cols; i++) {
        var x0 = i * S, y0 = j * S;
        if (!keep(x0 + S / 2, y0 + S / 2, R, S)) continue;
        var sq = [[x0, y0], [x0 + S, y0], [x0 + S, y0 + S], [x0, y0 + S]];
        var k = 1 + Math.floor(r() * 4);
        var pieces = splitInto(sq, k, r);
        for (var p = 0; p < pieces.length; p++) out.push({ pts: pieces[p], row: j });
      }
    }
    return out;
  }

  function buildGrid(shape, R, S, r, offsetRows) {
    switch (shape) {
      case "hexagon": return cellsHex(R, S, r, offsetRows);
      case "rhombus": return cellsRhombus(R, S, r);
      case "kite": return cellsKite(R, S, r);
      case "trapezoid": return cellsTrapezoid(R, S, r, offsetRows);
      case "pentagon": return cellsPentagon(R, S, r);
      case "irregular": return cellsIrregular(R, S, r);
      case "square": return cellsSquare(R, S, r, offsetRows);
      default: return cellsTriangle(R, S, r, offsetRows);
    }
  }

  /* Concentric rings of wedge cells, for radial, ring and spiral divisions.
     The outer radius reaches past the frame corners, so no black corner is
     left in a tall frame. */
  function cellsRadial(R, S, r, spiral, stretch) {
    var out = [];
    var maxR = R;
    var ks = stretch && stretch > 1 ? stretch : 1;
    var rings = clamp(Math.round(R / (S * 1.15 / Math.sqrt(ks))), 5, 26);
    var r0 = spiral ? maxR * 0.015 : 0, twist = r() * TAU;
    var golden = Math.PI * (3 - Math.sqrt(5));
    var grow = spiral ? Math.pow(maxR / Math.max(1, r0), 1 / Math.max(1, rings)) : 1;

    for (var i = 0; i < rings; i++) {
      var r1 = spiral ? Math.min(maxR, r0 * grow) : (i + 1) / rings * maxR;
      if (r1 <= r0) r1 = r0 + maxR * 0.05;
      var mid = (r0 + r1) / 2;
      /* more wedges in a stretched ring, so the cells stay roughly square */
      var sectors = clamp(Math.round(TAU * mid * Math.sqrt(ks) / (S * 0.85)), 4, 160);
      if (spiral) twist += golden * 0.6;
      for (var k = 0; k < sectors; k++) {
        var a0 = twist + k / sectors * TAU;
        var a1 = twist + (k + 1) / sectors * TAU;
        var pts = [];
        var steps = mid > S ? 3 : 1;
        for (var s = 0; s <= steps; s++) {
          var a = a0 + (a1 - a0) * s / steps;
          pts.push([Math.cos(a) * r0, Math.sin(a) * r0 * ks]);
        }
        for (var s2 = steps; s2 >= 0; s2--) {
          var a2 = a0 + (a1 - a0) * s2 / steps;
          pts.push([Math.cos(a2) * r1, Math.sin(a2) * r1 * ks]);
        }
        out.push({ pts: pts, row: i, ring: i });
      }
      r0 = r1;
      if (r0 >= maxR) break;
    }
    return out;
  }

  /* Horizontal bands, each cut with its own cell shape: the mixed-shape look.
     Every band uses a full disc of its own lattice; the band clip keeps only
     its slice. */
  function cellsMixed(R, S, r, offsetRows) {
    var names = ["triangle", "hexagon", "rhombus", "trapezoid", "pentagon"];
    var bands = 2 + Math.floor(r() * 3);
    var out = [];
    for (var b = 0; b < bands; b++) {
      var shape = names[Math.floor(r() * names.length)];
      var part = buildGrid(shape, R, S, r, offsetRows);
      for (var i = 0; i < part.length; i++) {
        part[i].band = b;
        out.push(part[i]);
      }
    }
    out.bands = bands;
    return out;
  }

  /* --------------------------------------------------------------- collect */

  /* Rotational symmetry is built from a radial lattice whose sector lines sit
     exactly on the fold lines. Rotation then maps whole cells onto whole cells,
     so the copies line up instead of shearing through each other, and there is
     no seam to hide. */
  function cellsKaleido(R, S, r, fold, spiral, dihedral) {
    var out = [];
    var rings = clamp(Math.round(R / (S * 1.1)), 4, 20);
    var r0 = spiral ? R * 0.015 : 0;
    var grow = spiral ? Math.pow(R / Math.max(1, r0), 1 / Math.max(1, rings)) : 1;

    for (var i = 0; i < rings; i++) {
      var r1 = spiral ? Math.min(R, r0 * grow) : (i + 1) / rings * R;
      if (r1 <= r0) r1 = r0 + R * 0.05;
      var mid = (r0 + r1) / 2;
      /* sector count is a whole multiple of the fold, so a fold turn lands a
         cell exactly on the next cell */
      var cellsPerFold = Math.max(1, Math.round(TAU * mid / (S * 0.9) / fold));
      var sectors = fold * cellsPerFold * (dihedral ? 2 : 1);
      var steps = mid > S ? 3 : 1;
      for (var k = 0; k < sectors; k++) {
        var a0 = k / sectors * TAU;
        var a1 = (k + 1) / sectors * TAU;
        var pts = [];
        for (var s1 = 0; s1 <= steps; s1++) {
          var a = a0 + (a1 - a0) * s1 / steps;
          pts.push([Math.cos(a) * r0, Math.sin(a) * r0]);
        }
        for (var s2 = steps; s2 >= 0; s2--) {
          var a2 = a0 + (a1 - a0) * s2 / steps;
          pts.push([Math.cos(a2) * r1, Math.sin(a2) * r1]);
        }
        out.push({ pts: pts, row: i, ring: i, wedge: k });
      }
      r0 = r1;
      if (r0 >= R) break;
    }
    return out;
  }

  /* Lattices that map onto themselves after a turn about a lattice point:
     the triangular family every 60 degrees, the square-family every 90.
     Turning one of these gives exact symmetry with whole cells, no seams. */
  function turnSpan(shape) {
    if (shape === "rhombus") return 4;
    if (shape === "triangle" || shape === "hexagon" || shape === "trapezoid") return 6;
    return 0;
  }

  function snapFold(shape, fold) {
    var span = turnSpan(shape);
    if (!span) return fold;
    var best = 2, bd = 99;
    for (var f = 2; f <= span; f++) {
      if (span % f) continue;
      var d = Math.abs(f - fold);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  /* The lattice vertex closest to the origin. Moving it to the frame centre
     puts a full fan of cell edges around the centre, which is what lets a
     turn land cell on cell. */
  function anchorOf(list) {
    var best = [0, 0], bd = Infinity;
    for (var i = 0; i < list.length; i++) {
      var pts = list[i].pts;
      for (var k = 0; k < pts.length; k++) {
        var d = pts[k][0] * pts[k][0] + pts[k][1] * pts[k][1];
        if (d < bd) { bd = d; best = [pts[k][0], pts[k][1]]; }
      }
    }
    return best;
  }

  var CAP = 3200;

  function collectCells(R, W, H, r, cap, sym, fold) {
    var shape = R.shape || "triangle";
    var division = R.division || "grid";
    var across = clamp(num(R.across, 14), 6, 60);
    var depth = clamp(Math.round(num(R.depth, 2)), 0, 4);
    var S = Math.min(W, H) / across;

    /* A dense setting can ask for more cells than the phone can draw. Rather
       than drop cells, which would leave black holes, the cells are made
       bigger and the frame is cut again. The picture stays whole. */
    for (var tryN = 0; tryN < 6; tryN++) {
      var made = collectAt(shape, division, depth, S, W, H, r, cap, true, sym, fold);
      if (made.length <= cap) { made.unit = S; return made; }
      S *= Math.sqrt(made.length / cap) * 1.06;
    }
    var last = collectAt(shape, division, depth, S, W, H, r, cap, false, sym, fold);
    last.unit = S;
    return last;
  }

  function collectAt(shape, division, depth, S, W, H, r, cap, mayCap, sym, fold) {
    var offsetRows = division === "brick";
    var cx = W / 2, cy = H / 2;
    /* The lattice covers a disc past the frame corners. Any later turn about
       the frame centre keeps it covered. */
    var disc = Math.hypot(W, H) / 2 * 1.12;
    var list, i;

    /* Seed variation lives in colour, detail and cell splits. The lattice
       itself stays square to the frame: a random tilt makes the result look
       wonky and breaks the mirror across the centre. A slight growth keeps the
       field past the corners without changing the angles. */
    var scale = 1 + r() * 0.06;
    var turn = 0;
    var ox = 0;
    var oy = 0;
    var rad = disc * scale;

    var radial = division === "radial" || division === "rings" || division === "spiral";
    var turning = sym === "rotate" || sym === "fold";
    var span = turnSpan(shape);

    if (turning && span) {
      /* centred lattice with a vertex at the frame centre: a turn then lands
         whole cells on whole cells */
      list = buildGrid(shape, rad, S, r, offsetRows);
      list.symmetric = true;
      list.fold = snapFold(shape, fold);
      var anchor = anchorOf(list);
      for (i = 0; i < list.length; i++) {
        var apts = list[i].pts;
        for (var ap = 0; ap < apts.length; ap++) {
          apts[ap] = [apts[ap][0] - anchor[0], apts[ap][1] - anchor[1]];
        }
      }
      turn = 0; ox = 0; oy = 0;
      scale = 1;
      rad = disc;
      list.origin = true;
    } else if (turning) {
      /* a turned picture is laid on its own radial lattice, so the folds land
         on cell edges */
      list = cellsKaleido(rad, S, r, fold, division === "spiral", sym === "fold");
      list.kaleido = true;
      list.fold = fold;
      list.dihedral = sym === "fold";
      scale = 1; turn = 0; ox = 0; oy = 0;
    } else if (radial) {
      /* A round picture that stops at a circle shows its own outline, and in a
         tall frame that outline lands on the left and right edges and reads as
         cut off. So the rings are built out to the corners and beyond: the
         pattern simply continues off every edge, with no circle to slice and
         no black left anywhere. */
      list = cellsRadial(rad, S, r, division === "spiral");
    } else if (division === "cascade") {
      /* the cascade style is a nest of the chosen shape's own copies, so it
         works on every shape in the list */
      list = cellsCascade(shape, rad, S, r);
    } else if (shape === "mixed" || division === "mixed") {
      list = cellsMixed(rad, S, r, offsetRows);
    } else {
      list = buildGrid(shape, rad, S, r, offsetRows);
    }

    /* a turned picture keeps its lattice square to the fold lines; the other
       divisions keep the seed's slight tilt */
    if (turning) turn = 0;
    var ca = Math.cos(turn), sa = Math.sin(turn);
    var origin = list.origin;
    for (i = 0; i < list.length; i++) {
      var pts = list[i].pts;
      for (var p = 0; p < pts.length; p++) {
        var x = pts[p][0], y = pts[p][1];
        if (origin) {
          /* already measured from the frame centre */
          pts[p] = [cx + x * ca - y * sa, cy + x * sa + y * ca];
        } else {
          pts[p] = [cx + x * ca - y * sa + ox, cy + x * sa + y * ca + oy];
        }
      }
    }

    for (i = 0; i < list.length; i++) {
      var b = bboxOf(list[i].pts);
      list[i].bb = b;
      list[i].cx = (b[0] + b[2]) / 2;
      list[i].cy = (b[1] + b[3]) / 2;
    }

    if (list.symmetric) {
      /* Which turn and which mirror half each cell sits in, measured from the
         frame centre. Cells are whole and the lattice is symmetric, so two
         cells with the same key really are copies of one another. */
      var foldN = list.fold || 2;
      var stepF = TAU / foldN;
      for (i = 0; i < list.length; i++) {
        var ang = Math.atan2(list[i].cy - cy, list[i].cx - cx);
        var norm = ((ang + Math.PI) % TAU + TAU) % TAU;
        list[i].turnKey = Math.floor(norm / stepF) % foldN;
        list[i].mirrorKey = Math.floor(norm / (stepF / 2)) % 2;
      }
    }

    /* Recursive holes: a cell is either kept, or split again and only part of
       its children are filled, so the rest stays black. */
    if (division === "recursive" || division === "fracture") {
      var grown = [];
      var keepChance = division === "recursive" ? 0.6 : 0.9;
      if (list.kaleido) { grown.kaleido = true; grown.fold = list.fold; }
      if (list.symmetric) { grown.symmetric = true; grown.fold = list.fold; }

      function grow(c, level) {
        if (level >= depth || (mayCap && grown.length >= cap)) {
          grown.push(c);
          return;
        }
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
      var bandsAttr = list.bands;
      var kaleidoAttr = list.kaleido, foldAttr = list.fold, dihAttr = list.dihedral;
      var symAttr = list.symmetric;
      list = grown;
      list.bands = bandsAttr;
      if (kaleidoAttr) {
        list.kaleido = true; list.fold = foldAttr; list.dihedral = dihAttr;
      }
      if (symAttr) { list.symmetric = true; list.fold = foldAttr; }
    }

    /* Cropped zoom: scale about the frame centre, so the picture only gets
       bigger and the frame stays covered. */
    if (division === "zoom") {
      var f = 1.2 + r() * 0.45;
      for (i = 0; i < list.length; i++) {
        var zpts = list[i].pts;
        for (var z = 0; z < zpts.length; z++) {
          zpts[z] = [cx + (zpts[z][0] - cx) * f, cy + (zpts[z][1] - cy) * f];
        }
        var zb = bboxOf(zpts);
        list[i].bb = zb;
        list[i].cx = (zb[0] + zb[2]) / 2;
        list[i].cy = (zb[1] + zb[3]) / 2;
      }
    }

    /* drop cells entirely outside the frame, keep any that touch it */
    var kept = [];
    for (i = 0; i < list.length; i++) {
      var bb2 = list[i].bb;
      if (bb2[2] < 0 || bb2[3] < 0 || bb2[0] > W || bb2[1] > H) continue;
      kept.push(list[i]);
    }
    kept.bands = list.bands;
    kept.kaleido = list.kaleido;
    kept.fold = list.fold;
    kept.dihedral = list.dihedral;
    kept.symmetric = list.symmetric;
    kept.turnSpan = list.symmetric ? turnSpan(shape) : 0;
    return kept;
  }

  /* ---------------------------------------------------------------- regions */
  /* Broad colour fields. Assigning a hue to a whole region, rather than to a
     row of cells, is what stops the picture reading as a striped rug. */
  function assignRegions(cells, count, method, W, H, r) {
    var i, c;
    var seeds = [];

    /* Scattered seed points give organic colour fields. Without points the
       nearest-seed test has nothing to compare against and every cell lands
       in region 0, which is why blobs used to draw a single flat colour. */
    if (method === "walk" || method === "blobs") {
      var nSeeds = Math.max(3, count * 2);
      for (var s = 0; s < nSeeds; s++) {
        seeds.push({ x: r() * W, y: r() * H, k: s % count });
      }
    }

    var rows = [];
    for (i = 0; i < cells.length; i++) rows.push(cells[i].row || 0);
    var minRow = Math.min.apply(null, rows), maxRow = Math.max.apply(null, rows);
    var rowSpan = Math.max(1, (maxRow - minRow) / Math.max(2, count));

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
          region = Math.floor(((c.row || 0) - minRow) / rowSpan) % count;
        }
      }
      c.region = ((region % count) + count) % count;
    }
  }

  /* ---------------------------------------------------------------- texture */
  /* Nested bands: colour, then black, then colour again. */
  function bandCell(ctx, pts, colour, ink, lw, levels) {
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
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(0.5, lw * 0.5);
      ctx.stroke();
      k *= step;
      if (k < 0.12) break;
    }
  }

  /* Small black triangles carved along a ring of the cell, pointing at the
     centre. Evenly laid on each edge, so they never cross the boundary. */
  function carveRing(ctx, pts, ink, step, band) {
    var n = pts.length;
    for (var i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n];
      var L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      var count = Math.max(1, Math.round(L / step));
      var sx = (b[0] - a[0]) / count, sy = (b[1] - a[1]) / count;
      for (var k = 0; k < count; k++) {
        var x0 = a[0] + sx * k, y0 = a[1] + sy * k;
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

  /* A solid colour field with concentric black rings inside it and small black
     teeth cut into every colour band. Neighbouring cells of the same colour
     region join into one continuous field. */
  function ringCell(ctx, pts, colour, ink, lw, levels, toothSize) {
    if (pts.length < 3) return;
    pathPoly(ctx, pts);
    ctx.fillStyle = colour;
    ctx.fill();

    var c = centroidOf(pts);
    var k = 1;
    /* Thick bands read as structure; thin ones read as noise. Each step is a
       wide black ring followed by a wide colour ring. */
    var shrinkStep = 0.2;
    for (var i = 0; i < levels; i++) {
      k -= shrinkStep;
      if (k < 0.2) break;
      var outer = scalePoly(pts, c[0], c[1], k);
      pathPoly(ctx, outer);
      ctx.fillStyle = ink;
      ctx.fill();

      var innerK = k * 0.62;
      if (innerK < 0.14) break;
      var inner = scalePoly(pts, c[0], c[1], innerK);
      pathPoly(ctx, inner);
      ctx.fillStyle = colour;
      ctx.fill();

      if (toothSize > 0) carveRing(ctx, inner, ink, toothSize, toothSize * 0.8);
      k = innerK;
    }
  }

  /* Textural fills sit on a solid colour field. Their lines are laid on a grid
     fixed to the frame, not to each cell, so a line continues across a cell
     boundary: the surface reads as one woven sheet rather than a patchwork.
     Every line is drawn inside a clip of the cell, so nothing spills. */
  function drawCellTexture(ctx, cell, colour, ink, lw, fill, detail, W, H, unit) {
    var bb = cell.bb;
    if (bb[2] - bb[0] < 3 || bb[3] - bb[1] < 3) return;
    var cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    var inr = inradiusOf(cell.pts);
    var i;

    if (fill === "empty") {
      /* a black cell with a coloured hairline edge, part of the design */
      pathPoly(ctx, cell.pts);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.lineWidth = Math.max(0.9, lw * 0.9);
      ctx.strokeStyle = colour;
      ctx.stroke();
      return;
    }

    pathPoly(ctx, cell.pts);
    ctx.fillStyle = colour;
    ctx.fill();

    /* Below this size a pattern would turn to grey mush on a phone. The cell
       keeps its flat colour instead. */
    if (inr < Math.max(2.5, Math.min(W, H) / 420)) return;

    /* One spacing for the whole picture, taken from the cell size setting.
       Because every cell uses the same grid, the lines run straight on across
       cell boundaries and the surface reads as one woven sheet. */
    var sp = Math.max(2, (unit || Math.min(W, H) / 16) * 0.34);
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;

    switch (fill) {
      case "subtess": {
        var levels = clamp(Math.round(inr / 12), 2, 5);
        var tooth = inr > 13 ? Math.max(7, inr * 0.6) : 0;
        ringCell(ctx, cell.pts, colour, ink, lw, levels, tooth);
        break;
      }
      case "nested": {
        var lv = clamp(Math.round(inr / 12), 2, 5);
        bandCell(ctx, cell.pts, colour, ink, lw, lv);
        break;
      }
      case "rings": {
        ctx.lineWidth = Math.max(0.8, sp * 0.16);
        for (var rad = inr * 0.28; rad < inr * 0.95; rad += inr * 0.22) {
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, TAU);
          ctx.stroke();
        }
        break;
      }
      case "dots": {
        var r0 = Math.max(1, sp * 0.13);
        var gx = Math.floor(bb[0] / sp) * sp;
        var gy = Math.floor(bb[1] / sp) * sp;
        for (var yy = gy; yy <= bb[3] + sp; yy += sp) {
          for (var xx = gx; xx <= bb[2] + sp; xx += sp) {
            ctx.beginPath();
            ctx.arc(xx, yy, r0, 0, TAU);
            ctx.fill();
          }
        }
        break;
      }
      /* Diagonal lines use x + y = c and x - y = c. Both sets are fixed to the
         frame, so they run unbroken across every cell. */
      case "hatch": {
        ctx.lineWidth = Math.max(0.7, sp * 0.17);
        var c0 = Math.floor((bb[0] + bb[1]) / sp) * sp;
        var c1 = bb[2] + bb[3];
        for (var cA = c0; cA <= c1; cA += sp) {
          ctx.beginPath();
          ctx.moveTo(cA - bb[1] - sp, bb[1] - sp);
          ctx.lineTo(cA - bb[3] + sp, bb[3] + sp);
          ctx.stroke();
        }
        break;
      }
      case "cross": {
        ctx.lineWidth = Math.max(0.7, sp * 0.15);
        var d0 = Math.floor((bb[0] - bb[3]) / sp) * sp;
        var d1 = bb[2] - bb[1];
        for (var cB = d0; cB <= d1; cB += sp) {
          ctx.beginPath();
          ctx.moveTo(cB + bb[1] - sp, bb[1] - sp);
          ctx.lineTo(cB + bb[3] + sp, bb[3] + sp);
          ctx.stroke();
        }
        var e0 = Math.floor((bb[0] + bb[1]) / sp) * sp;
        var e1 = bb[2] + bb[3];
        for (var cC = e0; cC <= e1; cC += sp) {
          ctx.beginPath();
          ctx.moveTo(cC - bb[1] - sp, bb[1] - sp);
          ctx.lineTo(cC - bb[3] + sp, bb[3] + sp);
          ctx.stroke();
        }
        break;
      }
      case "chevron": {
        var rowH = sp * 0.9;
        var amp = rowH * 0.55;
        var per = sp * 2;
        ctx.lineWidth = Math.max(0.7, sp * 0.17);
        var y0 = Math.floor(bb[1] / rowH) * rowH;
        for (var ry = y0; ry <= bb[3] + rowH; ry += rowH) {
          ctx.beginPath();
          var first = true;
          for (var x2 = Math.floor(bb[0] / per) * per; x2 <= bb[2] + per; x2 += per) {
            if (first) { ctx.moveTo(x2, ry); first = false; }
            ctx.lineTo(x2 + per / 2, ry - amp);
            ctx.lineTo(x2 + per, ry);
          }
          ctx.stroke();
        }
        break;
      }
      case "burst": {
        var n = 8 + Math.round(detail / 3);
        ctx.lineWidth = Math.max(0.7, sp * 0.14);
        for (i = 0; i < n; i++) {
          var a = TAU * i / n + (cell.angle || 0);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * inr * 0.12, cy + Math.sin(a) * inr * 0.12);
          ctx.lineTo(cx + Math.cos(a) * inr * 0.95, cy + Math.sin(a) * inr * 0.95);
          ctx.stroke();
        }
        break;
      }
      default:
        break;
    }
  }

  /* ------------------------------------------------------------------- draw */
  function draw(ctx, W, H, R) {
    R = R || {};
    var r = rng(hashSeed(R.seed));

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

    /* Symmetry paints the same cells several times, so the cell budget is
       shared out over the copies. */
    var copies = sym === "mirror" ? 2 : 1;
    var cells = collectCells(R, W, H, r, Math.max(400, Math.floor(CAP / copies)), sym, fold);

    /* A turned picture repeats one wedge. Colour by angle would put the whole
       wedge in a single hue, so the finished picture would be flat; rings,
       blobs and noise vary within a wedge and repeat with it. */
    if (sym === "rotate" || sym === "fold") {
      if (method === "sector" || method === "row") method = "distance";
    }
    assignRegions(cells, stops.length, method, W, H, r);

    /* black ground first: every gap and every cell core reads as this */
    ctx.fillStyle = "#060607";
    ctx.fillRect(0, 0, W, H);

    var lw = Math.max(0.7, Math.min(W, H) / 1300) * (0.5 + lineAmt / 40);
    var baseGap = voidMode === "none" ? 0 : (Math.min(W, H) / 1400) * 2.2 * (gapAmt / 50);

    /* Every random choice a cell needs is fixed here, once, so the symmetry
       pass can paint the same cells again and the halves match exactly. */
    var heavyFill = fill === "subtess" || fill === "nested" ||
                    fill === "rings" || fill === "dots";

    /* The size that matters is the usual cell in this picture, not a fixed
       slice of the frame. A dense setting has small cells everywhere, and a
       frame-relative cut-off would mark every one of them plain. */
    var sizes = [];
    for (var sz = 0; sz < cells.length; sz++) {
      var cSz = cells[sz];
      cSz.inr = inradiusOf(cSz.pts);
      if (cSz.inr > 0) sizes.push(cSz.inr);
    }
    sizes.sort(function (a, b) { return a - b; });
    var median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;

    for (var wi = 0; wi < cells.length; wi++) {
      var c0 = cells[wi];
      c0.angle = (r() - 0.5) * 0.5;
      c0.black = voidMode === "random" && r() < 0.14;
      c0.hole = voidMode === "holes" && Math.min(
        c0.bb[2] - c0.bb[0], c0.bb[3] - c0.bb[1]) > 80;
      /* A motif on every tiny cell turns the picture into one flat screen:
         nothing reads as a shape and the colour fields vanish. Small cells
         stay a flat colour, and the heavier motifs also skip part of the
         mid-size cells, so the surface reads as inlay rather than patchwork. */
      var skip = c0.inr < median * 0.6;
      if (!skip && heavyFill && c0.inr < median * 1.15) skip = r() < 0.4;
      c0.plain = skip;
    }

    var bandCount = cells.bands || 0;
    var bandH = bandCount ? H / bandCount : 0;
    var unit = cells.unit || Math.min(W, H) / 16;

    function paint(hueShift, target) {
      var g = target || ctx;
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        if (c.black) continue;

        var region = ((c.region + hueShift) % stops.length + stops.length) % stops.length;
        var h = stops[region];
        var l = 46 + (region % 2) * 8;
        var colour = hsl(h, sat, l);

        var pts = baseGap > 0 ? shrink(c.pts, baseGap) : c.pts;
        if (pts.length < 3 || areaOf(pts) < 2) continue;

        var bb = bboxOf(pts);
        var cell = { pts: pts, bb: bb, angle: c.angle };

        g.save();
        if (bandCount) {
          g.beginPath();
          g.rect(0, c.band * bandH, W, bandH + 1);
          g.clip();
        }
        pathPoly(g, pts);
        g.clip();

        if (c.plain) {
          /* no motif: a flat field of colour, which is what lets a run of
             cells read as one area instead of a tiled swatch */
          pathPoly(g, pts);
          g.fillStyle = colour;
          g.fill();
        } else {
          drawCellTexture(g, cell, colour, "#060607", lw, fill, detail, W, H, unit);
        }

        if (c.hole) {
          /* the hole is the cell's own shape, scaled down, so a wedge keeps a
             wedge-shaped hole instead of a black stripe */
          var centre = centroidOf(pts);
          var holePts = scalePoly(pts, centre[0], centre[1], 0.42);
          pathPoly(g, holePts);
          g.fillStyle = "#060607";
          g.fill();
        }
        g.restore();
      }
    }

    if (sym === "mirror") {
      /* paint the left half, then reflect the very same half into the right */
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W / 2, H); ctx.clip();
      paint(0);
      ctx.restore();

      ctx.save();
      ctx.translate(W, 0); ctx.scale(-1, 1);
      ctx.beginPath(); ctx.rect(0, 0, W / 2, H); ctx.clip();
      paint(0);
      ctx.restore();
    } else if (sym === "rotate" || sym === "fold") {
      /* Turned pictures are painted once onto a square sheet centred on the
         frame, then wedge slices of that sheet are copied round the frame.
         The sheet is built to the frame's corner distance, so every copy
         reaches the corners: a frame-sized sheet would only cover a disc of
         half the short side and slice the art off at the sides. */
      var k = fold, stepA = TAU / k;
      var sheetR = Math.ceil(Math.hypot(W, H) / 2) + 2;
      var radius = sheetR;
      var sheet = null;
      try {
        sheet = document.createElement("canvas");
        sheet.width = sheetR * 2;
        sheet.height = sheetR * 2;
      } catch (e) { sheet = null; }

      if (sheet && sheet.getContext) {
        var sctx = sheet.getContext("2d");
        /* sheet coordinates: frame centre sits at (sheetR, sheetR) */
        sctx.save();
        sctx.translate(sheetR - W / 2, sheetR - H / 2);
        paint(0, sctx);
        sctx.restore();

        for (var wi2 = 0; wi2 < k; wi2++) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(W / 2, H / 2);
          ctx.arc(W / 2, H / 2, radius,
                  -Math.PI / 2 + stepA * (wi2 - 0.5),
                  -Math.PI / 2 + stepA * (wi2 + 0.5));
          ctx.closePath();
          ctx.clip();
          ctx.translate(W / 2, H / 2);
          ctx.rotate(stepA * wi2);

          if (sym === "fold") {
            /* mirror each half of the wedge about the wedge's centre line,
               so the finished picture is symmetric about every fold */
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, radius * 1.5, -Math.PI / 2 - stepA / 2, -Math.PI / 2);
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(sheet, -sheetR, -sheetR);
            ctx.restore();

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.arc(0, 0, radius * 1.5, -Math.PI / 2, -Math.PI / 2 + stepA / 2);
            ctx.closePath();
            ctx.clip();
            ctx.scale(-1, 1);
            ctx.drawImage(sheet, -sheetR, -sheetR);
            ctx.restore();
          } else {
            ctx.drawImage(sheet, -sheetR, -sheetR);
          }
          ctx.restore();
        }
      } else {
        /* no offscreen canvas available: fall back to turning live painting */
        for (var bs = 0; bs < k; bs++) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(W / 2, H / 2);
          ctx.arc(W / 2, H / 2, radius,
                  -Math.PI / 2 + stepA * (bs - 0.5),
                  -Math.PI / 2 + stepA * (bs + 0.5));
          ctx.closePath();
          ctx.clip();
          ctx.translate(W / 2, H / 2);
          ctx.rotate(stepA * bs);
          ctx.translate(-W / 2, -H / 2);
          paint(sym === "fold" ? (bs % 2) : 0);
          ctx.restore();
        }
      }
    } else {
      paint(0);
    }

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
    shapes: ["triangle", "hexagon", "rhombus", "square", "trapezoid", "pentagon", "irregular", "mixed"],
    divisions: ["grid", "recursive", "fracture", "cascade", "radial", "spiral", "brick", "rings", "zoom"],
    fills: ["subtess", "nested", "rings", "dots", "hatch", "cross", "chevron", "burst", "empty"],
    palettes: Object.keys(PALETTES),
    syms: ["none", "mirror", "rotate", "fold"],
    bands: ["sector", "row", "distance", "walk", "noise"],
    voids: ["joins", "random", "none", "holes"],
    hashSeed: hashSeed
  };
})(typeof window !== "undefined" ? window : this);
