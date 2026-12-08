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
