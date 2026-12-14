// Water Lab -- canvas rendering for a sim (see engine.js). Deliberately
// kept separate from engine.js: the engine itself has no canvas/DOM
// dependency at all (so it can be dropped into the real game later),
// this file is purely "how do we look at one" for the two lab pages.

const WATER_TOPO_CONTOUR_INTERVAL = 12; // height units between topo-map contour lines
const WATER_TOPO_LOW_COLOR = [58, 82, 50];     // low ground -- muted marsh green
const WATER_TOPO_MID_COLOR = [172, 146, 98];   // midland -- sandy brown
const WATER_TOPO_HIGH_COLOR = [232, 221, 190]; // high ground -- pale sandy highland

const WATER_SHALLOW_COLOR = [137, 207, 230]; // light blue -- direct request's "shallow water is lighter blue"
const WATER_DEEP_COLOR = [8, 34, 74];        // dark navy -- "deep water is dark blue"
const WATER_BAND_COUNT = 16; // depth buckets for the single-path-per-band fill below

function lerpColor(colorA, colorB, t) {
  return [
    Math.round(lerp(colorA[0], colorB[0], t)),
    Math.round(lerp(colorA[1], colorB[1], t)),
    Math.round(lerp(colorA[2], colorB[2], t)),
  ];
}

// Elevation -> color, through 3 stops (low/mid/high) rather than 2, so a
// map with both carved valleys and piled-up hills reads as distinctly
// different terrain, not just "light version of the same brown."
function colorForElevation(height) {
  const t = Math.max(0, Math.min(1, (height - WATER_TOPO_MIN_HEIGHT) / (WATER_TOPO_MAX_HEIGHT - WATER_TOPO_MIN_HEIGHT)));
  const [r, g, b] = t < 0.5
    ? lerpColor(WATER_TOPO_LOW_COLOR, WATER_TOPO_MID_COLOR, t / 0.5)
    : lerpColor(WATER_TOPO_MID_COLOR, WATER_TOPO_HIGH_COLOR, (t - 0.5) / 0.5);
  return `rgb(${r}, ${g}, ${b})`;
}

// Topo-map terrain pass: buckets every cell into one of WATER_BAND_COUNT
// elevation bands (one fill() per band, same "accumulate a whole layer
// into a single path" trick flood.js's own render settled on -- painting
// cell-by-cell would either be slow at this resolution or, if alpha were
// involved, reintroduce the exact "string of beads" compositing bug that
// fix was about), then strokes a contour line wherever two adjacent
// cells fall into different WATER_TOPO_CONTOUR_INTERVAL bands -- the
// actual "looks like a topo map" part.
function drawWaterTopology(ctx, sim) {
  const bandPaths = new Array(WATER_BAND_COUNT);
  const contours = new Path2D();

  for (let row = 0; row < sim.rows; row += 1) {
    for (let col = 0; col < sim.cols; col += 1) {
      const idx = row * sim.cols + col;
      const height = sim.terrain[idx];
      const t = Math.max(0, Math.min(1, (height - WATER_TOPO_MIN_HEIGHT) / (WATER_TOPO_MAX_HEIGHT - WATER_TOPO_MIN_HEIGHT)));
      const band = Math.min(WATER_BAND_COUNT - 1, Math.floor(t * WATER_BAND_COUNT));
      if (!bandPaths[band]) bandPaths[band] = new Path2D();
      const x = col * sim.cellSize;
      const y = row * sim.cellSize;
      bandPaths[band].rect(x, y, sim.cellSize, sim.cellSize);

      const contourBand = Math.floor(height / WATER_TOPO_CONTOUR_INTERVAL);
      if (col + 1 < sim.cols) {
        const rightHeight = sim.terrain[idx + 1];
        if (Math.floor(rightHeight / WATER_TOPO_CONTOUR_INTERVAL) !== contourBand) {
          contours.moveTo(x + sim.cellSize, y);
          contours.lineTo(x + sim.cellSize, y + sim.cellSize);
        }
      }
      if (row + 1 < sim.rows) {
        const belowHeight = sim.terrain[idx + sim.cols];
        if (Math.floor(belowHeight / WATER_TOPO_CONTOUR_INTERVAL) !== contourBand) {
          contours.moveTo(x, y + sim.cellSize);
          contours.lineTo(x + sim.cellSize, y + sim.cellSize);
        }
      }
    }
  }

  for (let band = 0; band < WATER_BAND_COUNT; band += 1) {
    if (!bandPaths[band]) continue;
    const t = (band + 0.5) / WATER_BAND_COUNT;
    const [r, g, b] = t < 0.5
      ? lerpColor(WATER_TOPO_LOW_COLOR, WATER_TOPO_MID_COLOR, t / 0.5)
      : lerpColor(WATER_TOPO_MID_COLOR, WATER_TOPO_HIGH_COLOR, (t - 0.5) / 0.5);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fill(bandPaths[band]);
  }

  ctx.strokeStyle = 'rgba(40, 30, 10, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke(contours);
}

// Water pass: same single-path-per-band technique, this time bucketed by
// depth/maxDisplayDepth instead of elevation. `maxDisplayDepth` is a pure
// display calibration (how deep counts as "fully dark" on screen), not a
// simulation limit -- the engine itself never caps depth.
function drawWaterDepth(ctx, sim, maxDisplayDepth) {
  const bandPaths = new Array(WATER_BAND_COUNT);
  for (let row = 0; row < sim.rows; row += 1) {
    for (let col = 0; col < sim.cols; col += 1) {
      const idx = row * sim.cols + col;
      const depth = sim.depth[idx];
      if (depth <= WATER_MIN_DEPTH) continue;
      const t = Math.max(0, Math.min(1, depth / maxDisplayDepth));
      const band = Math.min(WATER_BAND_COUNT - 1, Math.floor(t * WATER_BAND_COUNT));
      if (!bandPaths[band]) bandPaths[band] = new Path2D();
      bandPaths[band].rect(col * sim.cellSize, row * sim.cellSize, sim.cellSize, sim.cellSize);
    }
  }
  for (let band = 0; band < WATER_BAND_COUNT; band += 1) {
    if (!bandPaths[band]) continue;
    const t = (band + 0.5) / WATER_BAND_COUNT;
    const [r, g, b] = lerpColor(WATER_SHALLOW_COLOR, WATER_DEEP_COLOR, t);
    const alpha = lerp(0.5, 0.97, t);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
    ctx.fill(bandPaths[band]);
  }
}

function drawWaterScene(ctx, sim, maxDisplayDepth) {
  drawWaterTopology(ctx, sim);
  drawWaterDepth(ctx, sim, maxDisplayDepth);
}

// A faint ring at the brush's own world position/radius -- shared by both
// the faucet cursor (sim.js) and the pile/shovel cursor (editor.js).
function drawBrushCursor(ctx, x, y, radiusPx, color) {
  ctx.save();
  ctx.strokeStyle = color || 'rgba(255, 255, 255, 0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radiusPx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
