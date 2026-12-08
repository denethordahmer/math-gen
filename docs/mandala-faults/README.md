# Mandala: fault evidence pack

For the coding model working on `math-gen/mandala/`. This pack holds the evidence
from a phone run of the live app. Use it with the diagnosis below; the code
reading and the fix are yours to do.

**Status: reference material only. No app files were changed.**

## What the four screenshots show

The owner's phone screenshots are copied and annotated in this folder. The red
marks show the fault on each.

| File | Screen | Fault |
|---|---|---|
| `fault-1-centre-seam.jpg` | Bloom field | A vertical join runs near the centre line. The pattern steps sideways across it and the rings do not continue through it. The red line marks the join; the cyan box is the artwork's bounds. |
| `fault-2-corner-cut.jpg` | Bloom field | A straight diagonal line cuts the top-right corner at about 45 degrees. Inside the cut the pattern is a different phase. |
| `fault-3-jagged-jog.jpg` | Orbit filigree | A vertical join runs down the frame and the bands step sideways across it. The red line marks it. Note the artwork also spills outside the canvas: the cyan box does not contain all the drawing. |
| `fault-4-half-offset.jpg` | Fractal zoom | A horizontal join crosses the frame. The bands do not line up above and below it, and the drawing runs past the canvas edges on all four sides. |

`fault-5-clean-reference.png` is a mandala built the right way, by rotating one
wedge into place. Its measured rotation error is 2.9 and its mirror error 3.65
on an 0-255 scale, so it is symmetric to within antialiasing. Use it as the
visual target: every wedge identical, no straight lines running through the
centre, every band closing on itself.

## Measured behaviour of the current build

These come from running the app's own `window.Mandala.draw()` into an offscreen
900x900 canvas, so the screen is not involved. The screenshots' tears are
therefore in the product of the drawing code, not in the phone's display.

1. **No symmetry.** I rotated a rendered bitmap by one wedge and compared it with
   the original. Mean per-channel difference was 92 to 101 on a 0-255 scale for
   fold counts 6, 7 and 8. A correct n-fold mandala should come out near zero.
   Flipping the bitmap horizontally differs by 73 to 90. So the pictures are not
   symmetric at all; they only look circular.
2. **Straight tears that move with the fold.** Strongest single-line
   discontinuity in a 900x900 Bloom field:
   - fold 7: worst column at x=306, strength 93
   - fold 6: worst column at x=569, strength 99
   - fold 9: worst column at x=251, strength 115
   The position changes with the fold count, so the tear is tied to the wedge
   maths.
3. **`foldX()` itself is continuous.** I sampled it either side of all six wedge
   boundaries at radius 300. The folded coordinate matched to four decimals and
   the jump was 0 px. So the fault is in how the styles use the fold, not in the
   fold function.
4. **Some seeds draw an almost empty frame.** Two of six random seeds with
   Kaleido produced a single flat fill. The engine's flatness guard
   (`flatShare` / `dominantShare`, three retries at `scale *= 1.35`) did not
   catch them.

## Where to look

- `mandala-engine.js`, `foldX()` at about line 132. It is continuous, but it
  takes `Math.atan2` of the *centred* point. Check every caller passes a point
  centred on the frame, and that no caller mixes a centred point with an
  uncentred one.
- The same file, `renderField()` at about line 151. It samples `x - W / 2`,
  `y - H / 2`. For an odd or even W this leaves a half-pixel offset. Compare a
  pixel and its mirror partner: `x` and `W-1-x` both fall half a pixel off the
  true centre when W is even. That produces exactly the one-pixel step down the
  middle that fault 1 shows. Use `(x + 0.5) - W / 2` and the same for y.
- Every style samples through `foldX`, then adds an anchor offset (`ax`, `ay` in
  `kaleido`) or applies a twist. An offset added *after* the fold is not
  symmetric, because it shifts the folded wedge rather than the pre-fold space.
  That alone breaks the mirror property. Any offset has to be applied before
  the fold.
- `bloom()` uses a Julia set seeded from `R.rnd()`. A Julia set only gives the
  fold something symmetric to work with when it is centred on the origin. Check
  the seed stays centred, and that `escapeJulia` is given z0 inside the wedge
  rather than a translated point.
- `filigree()` records the first near-origin pass of each orbit. Check the
  radius test uses the folded coordinate.
- The corner cut in fault 2 is a straight line at 45 degrees. That is the shape
  of a rotated square edge, which points at a shape rotated with `ctx.rotate`
  and the canvas clip, not at a field. Look in `lattice()` for a rectangle or
  polygon drawn in rotated space.
- **Drawing past the canvas.** Faults 3 and 4 show artwork outside the canvas
  bounds: curves and bands continue beyond the visible square on all sides. The
  preview canvas is therefore either not clipped to its own area, or a transform
  (`ctx.scale` / `ctx.translate` / `ctx.rotate`) is left applied when a style
  returns. Check that every style that saves the context also restores it, and
  that the canvas element has `overflow: hidden` on its wrapper in
  `mandala.css`. This also explains the straight edges in fault 4: they are where
  the canvas ends and the unclipped drawing carries on.
- The flat frames in item 4: the retry loop shrinks the scale but does not
  re-roll the seed. Consider re-drawing with a different seed when
  `flatShare(fld)` is high.

## How to verify a fix

Run the app's own draw into an offscreen canvas and check these three numbers.
The script below is self-contained; save it as `check-mandala.js` and run it with
the same Playwright that is already installed.

```js
const { chromium } = require('/root/.npm/_npx/705bc6b22212b352/node_modules/playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.goto('file:///storage/emulated/0/math-gen/mandala/index.html');
  await p.waitForTimeout(1500);
  const out = await p.evaluate(() => {
    const c = document.createElement('canvas'); c.width = c.height = 900;
    const ctx = c.getContext('2d');
    const results = [];
    for (const style of window.Mandala.styles) {
      for (const seed of ['halo973','coral613','seed892','rose261','orbit139']) {
        ctx.clearRect(0,0,900,900);
        window.Mandala.draw(ctx, 900, 900, { style, seed, palette: 'spectrum', grain: 0, vignette: 0 });
        const W = 900, H = 900, d = ctx.getImageData(0,0,W,H).data;
        // 1. mirror error about the vertical centre line
        let m = 0, cnt = 0;
        for (let y = 0; y < H; y += 2) for (let x = 0; x < W/2; x += 2) {
          const i = (y*W+x)*4, j = (y*W+(W-1-x))*4;
          m += Math.abs(d[i]-d[j]) + Math.abs(d[i+1]-d[j+1]) + Math.abs(d[i+2]-d[j+2]); cnt += 3;
        }
        // 2. worst single-column step, compared with the median step
        const col = new Float64Array(W-1);
        for (let x = 0; x < W-1; x++) { let s = 0;
          for (let y = 0; y < H; y++) { const i = (y*W+x)*4;
            s += Math.abs(d[i]-d[i+4]) + Math.abs(d[i+1]-d[i+5]) + Math.abs(d[i+2]-d[i+6]); }
          col[x] = s / H; }
        const med = [...col].sort((a,b)=>a-b)[Math.floor(col.length/2)] || 1;
        const peak = Math.max(...col);
        // 3. flatness
        const uniq = new Set();
        for (let i = 0; i < d.length; i += 4*97) uniq.add(d[i]+','+d[i+1]+','+d[i+2]);
        results.push({ style, seed,
          mirrorErr: +(m/cnt).toFixed(1),
          seamRatio: +(peak/med).toFixed(2),
          distinctColours: uniq.size });
      }
    }
    return results;
  });
  const bad = out.filter(r => r.mirrorErr > 12 || r.seamRatio > 2.5 || r.distinctColours < 8);
  console.table(bad);
  console.log(bad.length ? 'FAIL: ' + bad.length + ' cases' : 'PASS: all cases');
  await b.close();
})();
```

Pass conditions, using the reference image's numbers as the guide:
- `mirrorErr` under about 12.
- `seamRatio` under 2.5, meaning no isolated line stands out from ordinary detail.
- `distinctColours` at least 8, meaning no flat frames.

## Screenshots, for reference

The originals are at the root of internal storage:

- `/storage/emulated/0/Screenshot_20261114_114046.jpg`
- `/storage/emulated/0/Screenshot_20261114_114056.jpg`
- `/storage/emulated/0/Screenshot_20261114_114109.jpg`
- `/storage/emulated/0/Screenshot_20261114_114155.jpg`