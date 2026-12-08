/* =========================================================================
   CELL-LOOM: cell-loom-app.js
   Controls, randomiser, saved look, image saving.
   The drawing itself lives in cell-loom-engine.js.
   ========================================================================= */
(function () {
  "use strict";

  function $(id) { return document.getElementById(id); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  var canvas = $("mainCanvas");
  var sheet = $("sheet");
  var handle = $("sheetHandle");
  var toastEl = $("toast");

  var CONTROLS = [
    "shape", "division", "fill", "seed", "across", "depth", "detail",
    "sym", "fold", "palette", "colours", "banding", "saturation",
    "voids", "gap", "line", "ground", "size", "filename"
  ];
  var SELECTS = ["shape", "division", "fill", "sym", "banding", "voids", "ground", "size"];

  var SIZES = {
    square: [1500, 1500],
    portrait: [1080, 1620],
    a17: [1080, 2340],
    landscape: [1920, 1080],
    large: [3000, 3000],
    print: [4000, 4000],
    phone: [1080, 2400]
  };
  var SIZE_NAMES = {
    square: "Square 1500", portrait: "Portrait 1080×1620", a17: "Samsung A17",
    landscape: "Landscape 1920×1080", large: "Large 3000", print: "Print 4000",
    phone: "My phone 1080×2400"
  };

  var NAMES = {
    shape: {
      triangle: "Triangle", hexagon: "Hexagon", rhombus: "Rhombus",
      trapezoid: "Trapezoid", pentagon: "Pentagon", square: "Square",
      irregular: "Irregular splits", mixed: "Mixed shapes"
    },
    division: {
      grid: "Even grid", recursive: "Recursive holes", fracture: "Random fracture",
      cascade: "Cascade",
      radial: "Radial growth", spiral: "Spiral", brick: "Offset brick rows",
      rings: "Concentric rings", zoom: "Cropped zoom"
    },
    fill: {
      subtess: "Sub-tessellation", nested: "Nested shapes", rings: "Rings",
      dots: "Dots", hatch: "Hatching", cross: "Crosshatch",
      chevron: "Chevrons", burst: "Starbursts", empty: "Empty black"
    },
    sym: { none: "None", mirror: "Mirror", rotate: "Rotational", fold: "Fold" },
    banding: {
      sector: "Sector", row: "Row", distance: "Distance", blobs: "Blobs",
      walk: "Random walk", noise: "Noise"
    },
    voids: {
      joins: "Black joins", random: "Random black cells",
      holes: "Holes in large cells", none: "None"
    },
    ground: { pure: "Pure black", gradient: "Tinted gradient" }
  };

  var SEED_WORDS = ["loom", "cell", "mosaic", "shard", "tile", "weave", "prism",
    "grid", "quilt", "inlay", "facet", "block", "brick", "kite", "sigil", "tern",
    "hex", "edge", "fold", "seam"];
  var RECIPE_KEY = "mathgen_cellloom_v1";
  var PREVIEW_MAX = 900;

  /* ------------------------------------------------------------- preview */
  function v(id) {
    var el = $(id);
    return el ? el.value : "";
  }

  function readRecipe() {
    return {
      shape: v("shape"),
      division: v("division"),
      fill: v("fill"),
      seed: v("seed"),
      across: Number(v("across")),
      depth: Number(v("depth")),
      detail: Number(v("detail")),
      sym: v("sym"),
      fold: Number(v("fold")),
      palette: v("palette"),
      colours: Number(v("colours")),
      banding: v("banding"),
      saturation: Number(v("saturation")),
      voids: v("voids"),
      gap: Number(v("gap")),
      line: Number(v("line")),
      ground: v("ground")
    };
  }

  function drawTo(target, W, H, recipe) {
    target.width = W;
    target.height = H;
    var ctx = target.getContext("2d");
    ctx.clearRect(0, 0, W, H);
    window.CellLoom.draw(ctx, W, H, recipe);
  }

  var render = AppKit.progressive({
    canvas: canvas,
    max: PREVIEW_MAX,
    size: function () { return SIZES[v("size")] || SIZES.square; },
    draw: function (target, w, h) { drawTo(target, w, h, readRecipe()); },
    after: layoutCanvas
  });
  function renderPreview() { render.now(); }
  function schedule() { render.schedule(); }

  /* fit the bitmap into the space between the top bar and the sheet */
  function layoutCanvas() {
    var bar = document.querySelector(".topBar");
    var top = bar ? Math.ceil(bar.getBoundingClientRect().bottom) + 6 : 56;
    var sheetRect = sheet.getBoundingClientRect();
    var bottom = sheetRect.height + 10;
    var availH = Math.max(120, window.innerHeight - top - bottom - 8);
    var availW = Math.max(120, window.innerWidth - 24);
    var size = SIZES[v("size")] || SIZES.square;
    var ar = size[0] / size[1];
    var w = availW, h = w / ar;
    if (h > availH) { h = availH; w = h * ar; }
    canvas.style.width = Math.round(w) + "px";
    canvas.style.height = Math.round(h) + "px";
    canvas.style.top = Math.round(top + (availH - h) / 2) + "px";
    canvas.style.left = Math.round((window.innerWidth - w) / 2) + "px";
  }
  window.addEventListener("resize", layoutCanvas);
  if (window.ResizeObserver) {
    new ResizeObserver(function () { layoutCanvas(); }).observe(sheet);
  }

  /* -------------------------------------------------------------- badges */
  function syncBadge(id) {
    var el = $(id + "Val");
    if (!el) return;
    var raw = v(id);
    var map = NAMES[id];
    if (map) el.textContent = map[raw] || raw;
    else if (id === "size") el.textContent = SIZE_NAMES[raw] || raw;
    else if (id === "seed") el.textContent = raw || "—";
    else if (id === "filename") el.textContent = raw || "—";
    else el.textContent = raw;
  }
  function syncAll() { CONTROLS.forEach(syncBadge); }

  /* ------------------------------------------------------------ swatches */
  /* The palette rings, copied from the engine so the swatches show the real
     hues. Keep in step with PALETTES in cell-loom-engine.js. */
  var PALETTE_HUES = {
    primary: [2, 122, 220, 48, 285, 175],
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
  function hueCss(h) { return "hsl(" + h + ",88%,54%)"; }

  function buildSwatches() {
    var grid = $("swatchGrid");
    if (!grid) return;
    grid.innerHTML = "";
    window.CellLoom.palettes.forEach(function (name) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch" + (v("palette") === name ? " on" : "");
      btn.setAttribute("aria-label", name);
      btn.title = name;
      (PALETTE_HUES[name] || []).forEach(function (h) {
        var s = document.createElement("span");
        s.style.background = hueCss(h);
        btn.appendChild(s);
      });
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        $("palette").value = name;
        syncBadge("palette");
        buildSwatches();
        schedule();
      });
      grid.appendChild(btn);
    });
  }

  /* --------------------------------------------------------------- sheet */
  handle.addEventListener("click", function (e) {
    if (e.target.closest(".generateBtn")) return;
    sheet.classList.toggle("open");
  });
  canvas.addEventListener("click", function () { sheet.classList.remove("open"); });

  document.querySelectorAll(".settingRow").forEach(function (row) {
    row.addEventListener("click", function (e) {
      if (e.target.closest(".settingControl") && row.classList.contains("active")) return;
      var wasActive = row.classList.contains("active");
      document.querySelectorAll(".settingRow.active").forEach(function (r) {
        r.classList.remove("active");
      });
      if (!wasActive) row.classList.add("active");
    });
  });

  /* -------------------------------------------------------------- wiring */
  function onControlChange(id) {
    syncBadge(id);
    if (id === "palette") buildSwatches();
    if (id === "size") layoutCanvas();
    schedule();
    updateHeader();
  }

  CONTROLS.forEach(function (id) {
    var el = $(id);
    if (!el) return;
    el.addEventListener("input", function () { onControlChange(id); });
    el.addEventListener("change", function () { onControlChange(id); });
  });

  $("btnNewSeed").addEventListener("click", function (e) {
    e.stopPropagation();
    $("seed").value = randomSeed();
    refreshAll();
  });

  $("btnShuffleStyle").addEventListener("click", function (e) {
    e.stopPropagation();
    $("shape").value = pick(window.CellLoom.shapes);
    $("division").value = pick(window.CellLoom.divisions);
    $("fill").value = pick(window.CellLoom.fills);
    refreshAll();
  });

  $("btnRandomize").addEventListener("click", randomiseAll);
  $("btnExport").addEventListener("click", exportImage);
  $("btnSaveWide").addEventListener("click", function (e) { e.stopPropagation(); exportImage(); });

  $("btnGenerate").addEventListener("click", function () {
    saveRecipe();
    sheet.classList.remove("open");
    toast("Look saved");
  });

  function refreshAll() {
    syncAll();
    buildSwatches();
    updateHeader();
    schedule();
  }

  function updateHeader() {
    var shape = NAMES.shape[v("shape")] || "Cell";
    var div = NAMES.division[v("division")] || "";
    $("sheetLabel").textContent = shape + " · " + div;
  }

  /* ------------------------------------------------------------ functions */
  function randomSeed() {
    var w = pick(SEED_WORDS);
    return w + "-" + Math.floor(Math.random() * 9000 + 1000);
  }

  function randomInt(lo, hi) { return lo + Math.floor(Math.random() * (hi - lo + 1)); }

  /* Randomise covers style, shape, palette, symmetry, scale and every niche
     setting, so every press is a visibly different picture. */
  function randomiseAll() {
    $("shape").value = pick(window.CellLoom.shapes);
    $("division").value = pick(window.CellLoom.divisions);
    $("fill").value = pick(window.CellLoom.fills);
    $("sym").value = pick(window.CellLoom.syms);
    $("banding").value = pick(window.CellLoom.bands);
    $("voids").value = pick(window.CellLoom.voids);
    $("ground").value = Math.random() < 0.7 ? "pure" : "gradient";
    $("palette").value = pick(window.CellLoom.palettes);
    $("seed").value = randomSeed();

    $("across").value = randomInt(8, 42);
    $("depth").value = randomInt(0, 4);
    $("detail").value = randomInt(10, 32);
    $("fold").value = randomInt(3, 10);
    $("colours").value = randomInt(2, 6);
    $("saturation").value = randomInt(70, 100);
    $("gap").value = randomInt(0, 70);
    $("line").value = randomInt(20, 70);

    refreshAll();
    renderPreview();
  }

  function saveRecipe() {
    try {
      localStorage.setItem(RECIPE_KEY, JSON.stringify(readRecipe()));
    } catch (e) {
      toast("Could not save on this phone.");
    }
  }

  function restoreRecipe() {
    var raw = null;
    try { raw = localStorage.getItem(RECIPE_KEY); } catch (e) { return; }
    if (!raw) return;
    var r;
    try { r = JSON.parse(raw); } catch (e) { return; }
    if (!r || typeof r !== "object") return;

    SELECTS.forEach(function (k) {
      if (k === "size") return;
      var el = $(k);
      if (el && r[k] !== undefined && r[k] !== null) el.value = r[k];
    });
    if (r.palette && window.CellLoom.palettes.indexOf(r.palette) >= 0) $("palette").value = r.palette;
    ["seed"].forEach(function (k) {
      if (r[k]) $("seed").value = r[k];
    });
    ["across", "depth", "detail", "fold", "colours", "saturation", "gap", "line"].forEach(function (k) {
      var n = Number(r[k]);
      if (isFinite(n) && $(k)) $(k).value = n;
    });
  }

  var toastFn = AppKit.makeToast(toastEl, 1800);
  function toast(msg) { toastFn(msg); }

  function exportImage() {
    var size = SIZES[v("size")] || SIZES.square;
    var recipe = readRecipe();
    AppKit.exportImage({
      size: size,
      draw: function (out, W, H) { drawTo(out, W, H, recipe); },
      filename: AppKit.cleanName(v("filename") || v("seed"), "cell-loom"),
      button: $("btnExport"),
      toast: toast
    });
  }

  /* ---------------------------------------------------------------- start */
  restoreRecipe();
  if (!v("seed")) $("seed").value = randomSeed();
  buildSwatches();
  syncAll();
  updateHeader();
  renderPreview();
})();
