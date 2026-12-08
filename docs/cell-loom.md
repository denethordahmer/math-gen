# Cell Loom

One of the seven tools in the Math Gen toolbox. Its files live in `cell-loom/`.

Hard-edged cell mosaics. The frame is cut into cells, and every cell is filled
with nested colour bands around a black core, with small black teeth cut into
the bands. The black between and inside cells is part of the design, as it is
in the reference picture it was built from. Every output is a different
picture: the seed changes the crop, the tilt and the division of the tiling.
No build step, no libraries: open the toolbox hub and tap its card, or open
`cell-loom/index.html` directly.

## Files

| File | Purpose |
|---|---|
| `index.html` | Markup and every settings control |
| `cell-loom.css` | Styling and the bottom sheet |
| `cell-loom-engine.js` | The drawing. Entry point `window.CellLoom.draw(ctx, W, H, recipe)` |
| `cell-loom-app.js` | Controls, randomiser, saved look, PNG export |
| `fonts/` | Bundled woff2 files, so the page works offline |
| `icon/` | Icon assets, plus `iconmaker.html` to regenerate them |

Script order matters: `cell-loom-engine.js`, `../shared/app-kit.js`, then
`cell-loom-app.js`.

## Typography

Two bundled open-licensed fonts, latin subset:

| File | Family used in CSS | Role |
|---|---|---|
| `fonts/bungee.woff2` | `CellLoomTitle` | Wordmark and the group headings |
| `fonts/c3-rajdhani.woff2` | `CellLoomUI` | Every other word: labels, values, buttons |

## Settings

| Control | Values |
|---|---|
| Cell shape | triangle, hexagon, rhombus, kite, trapezoid, pentagon, irregular splits, mixed shapes |
| Division | even grid, recursive holes, random fracture, radial growth, spiral, offset brick rows, concentric rings, cropped zoom |
| Cell fill | sub-tessellation, nested shapes, rings, dots, hatching, crosshatch, chevrons, starbursts, empty black |
| Scale | 6 to 60 cells across, recursion depth 0 to 4, motif detail 6 to 40 |
| Symmetry | none, mirror, rotational, fold (2 to 12 folds) |
| Colour | 10 palettes, 2 to 6 hues, banded by sector, row, distance, random walk or noise, saturation |
| Voids | black joins, random black cells, holes in large cells, none; join width |
| Ground | pure black, tinted gradient |

## How a picture is built

1. A tiling covers a field larger than the frame. The seed shifts and tilts
   that field, so two seeds crop the same tiling differently.
2. Every cell is assigned to a broad colour region. Region first, cell second,
   is what keeps the colour in fields instead of in stripes.
3. Each cell is filled with a solid colour, then alternating black and colour
   rings scaled toward its centre. Small black triangles are cut along every
   colour band.
4. Black joins between cells come from shrinking each cell toward its centre.

Recursive holes and random fracture keep only part of a cell's children, so
the rest of the cell stays black. That is what produces the large black gaps
inside the colour fields.

## Limits

- The cell count is capped at 2600 per draw, so no setting combination can
  hang the phone.
- At 4000 px the draw takes a second or two; the page is busy while it works.
- Preview and export run the same drawing code, so the saved file matches the
  preview.
