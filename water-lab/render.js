// Water Lab -- canvas rendering for a sim (see engine.js). Deliberately
// kept separate from engine.js: the engine itself has no canvas/DOM
// dependency at all (so it can be dropped into the real game later),
// this file is purely "how do we look at one" for the two lab pages.

// Two separate palettes split cleanly AT sea level (height 0) -- not one
// ramp blended across zero -- direct reports: "I still can't really tell
// what elevation things are" + "get rid of the contour lines entirely...
// use two separate color palettes split at sea level, a brown palette for
// everything above elevation 0 and a grey palette for everything below."
// Brown reads as dry land (darker near the waterline, paler sandy tan at
// higher peaks); grey reads as seafloor (lighter just below sea level,
// darker in deeper water) -- so which side of zero a cell is on, and
// roughly how far from it, are both readable from color alone, no lines
// needed.
const WATER_TOPO_LAND_LOW_COLOR = [107, 84, 48];       // right at sea level -- darker brown
const WATER_TOPO_LAND_HIGH_COLOR = [230, 213, 171];    // highest peaks -- pale sandy tan
const WATER_TOPO_SEABED_SHALLOW_COLOR = [150, 150, 150]; // just below sea level -- lighter grey
const WATER_TOPO_SEABED_DEEP_COLOR = [55, 58, 62];        // deepest seafloor -- darker grey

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

// Topo terrain pass: buckets every cell into one of WATER_BAND_COUNT
// elevation bands PER SIDE of sea level (one fill() per band, same
// "accumulate a whole layer into a single path" trick flood.js's own
// render settled on -- painting cell-by-cell would either be slow at this
// resolution or, if alpha were involved, reintroduce the exact "string of
// beads" compositing bug that fix was about). No contour lines at all --
// see this file's own WATER_TOPO_LAND_LOW_COLOR/etc. comment for why
// (color alone now carries the whole "how high/deep is this" signal).
// Each side's own ramp is stretched across the ACTUAL min/max THIS
// terrain reaches on that side of zero (same "use the real span, not a
// fixed theoretical range" principle the previous single-ramp version
// already established) -- a map that barely dips below sea level still
// shows its shallow seafloor as clearly lighter-grey than its deepest
// point, instead of both compressing into one fixed range's narrow slice.
function drawWaterTopology(ctx, sim) {
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let i = 0; i < sim.terrain.length; i += 1) {
    const h = sim.terrain[i];
    if (h < minHeight) minHeight = h;
    if (h > maxHeight) maxHeight = h;
  }
  const landSpan = Math.max(1, maxHeight); // 0 (sea level) .. maxHeight
  const seabedSpan = Math.max(1, -minHeight); // minHeight .. 0 (sea level)

  // Seabed bands occupy [0, WATER_BAND_COUNT), land bands occupy
  // [WATER_BAND_COUNT, 2 * WATER_BAND_COUNT) in this one shared array, so
  // both palettes can still be batched/filled with the same loop shape.
  const bandPaths = new Array(WATER_BAND_COUNT * 2);

  for (let row = 0; row < sim.rows; row += 1) {
    for (let col = 0; col < sim.cols; col += 1) {
      const idx = row * sim.cols + col;
      const height = sim.terrain[idx];
      let band;
      if (height < 0) {
        const t = Math.max(0, Math.min(1, (height - minHeight) / seabedSpan)); // 0 deepest, 1 just below sea level
        band = Math.min(WATER_BAND_COUNT - 1, Math.floor(t * WATER_BAND_COUNT));
      } else {
        const t = Math.max(0, Math.min(1, height / landSpan)); // 0 at sea level, 1 at the highest peak
        band = WATER_BAND_COUNT + Math.min(WATER_BAND_COUNT - 1, Math.floor(t * WATER_BAND_COUNT));
      }
      if (!bandPaths[band]) bandPaths[band] = new Path2D();
      bandPaths[band].rect(col * sim.cellSize, row * sim.cellSize, sim.cellSize, sim.cellSize);
    }
  }

  for (let band = 0; band < WATER_BAND_COUNT; band += 1) {
    if (!bandPaths[band]) continue;
    const t = (band + 0.5) / WATER_BAND_COUNT;
    const [r, g, b] = lerpColor(WATER_TOPO_SEABED_DEEP_COLOR, WATER_TOPO_SEABED_SHALLOW_COLOR, t);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fill(bandPaths[band]);
  }
  for (let band = 0; band < WATER_BAND_COUNT; band += 1) {
    const path = bandPaths[WATER_BAND_COUNT + band];
    if (!path) continue;
    const t = (band + 0.5) / WATER_BAND_COUNT;
    const [r, g, b] = lerpColor(WATER_TOPO_LAND_LOW_COLOR, WATER_TOPO_LAND_HIGH_COLOR, t);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fill(path);
  }
}

// Direct report: "the checkerboard area in the middle is flickering like
// crazy." Traced to a thin, nearly-flat seep fringe where cells' own
// steady-state depths (confirmed directly) ride right around
// WATER_MIN_DEPTH, oscillating by only ~0.001-0.002 tick to tick -- a
// tiny, bounded wobble physically, but drawWaterDepth's old
// `depth <= WATER_MIN_DEPTH` cutoff drew/skipped the whole cell as a
// single on/off switch, so that tiny wobble was popping cells fully in
// and out of view every few frames: a checkerboard flicker, not a
// physics instability. Fixing the physics (damping outflow near the
// threshold) didn't move the equilibrium point away from the threshold,
// so it still happened. A first attempt bucketed the fade into a
// handful of discrete sub-bands (reusing the main bands' own
// one-Path2D-per-band batching technique) -- that just relocated the
// same problem to each bucket's own edge: with a whole fringe's worth of
// cells spread across a range of near-threshold depths, some of them
// always ride one of THOSE edges instead (confirmed: 147 cells still
// flickering, just at different depths than before). Any finite number
// of discrete buckets has this problem. The actual fix is to not bucket
// this zone at all: alpha is a continuous function of depth with no
// edge anywhere to oscillate across, drawn per-cell (individually, not
// batched) only for the narrow band of cells it applies to -- the
// fringe is a small fraction of the grid, so the per-cell fillRect cost
// here is negligible; the bulk of the water below still goes through
// the batched Path2D bands further down, untouched.
const WATER_FADE_ZONE_DEPTH = WATER_MIN_DEPTH * 2.5; // fully faded in by here -- comfortably past the observed ~0.0092-0.0104 wobble
const WATER_FADE_MAX_ALPHA = 0.5; // matches the main bands' own alpha at t=0 (see lerp(0.5, 0.97, t) below)

// Direct report: "the water is filling in a square pattern." Root cause:
// each wet cell was painted as a plain axis-aligned rect, so a pool's own
// outer edge was always a staircase of grid-aligned corners -- correct
// per-cell, but reads as blocky/artificial rather than a natural pond.
// Fixed the same way js/flood.js's own renderFlood already solved this
// exact problem for the real game: paint each cell as a CIRCLE sized to
// overlap its orthogonal neighbors (radius > half the cell size) instead
// of a rect, still accumulated into one Path2D per band and filled once
// (so adjacent circles' overlap reads as one smooth union under the
// nonzero winding rule, not a stack of separately-composited layers) --
// a contiguous body of water now has a rounded, organic silhouette
// instead of a staircase of square corners.
const WATER_DEPTH_CELL_RADIUS_FACTOR = 0.8;

// Water pass: same single-path-per-band technique, this time bucketed by
// depth/maxDisplayDepth instead of elevation. `maxDisplayDepth` is a pure
// display calibration (how deep counts as "fully dark" on screen), not a
// simulation limit -- the engine itself never caps depth.
function drawWaterDepth(ctx, sim, maxDisplayDepth) {
  const bandPaths = new Array(WATER_BAND_COUNT);
  const radius = sim.cellSize * WATER_DEPTH_CELL_RADIUS_FACTOR;
  ctx.fillStyle = `rgb(${WATER_SHALLOW_COLOR.join(', ')})`;
  for (let row = 0; row < sim.rows; row += 1) {
    for (let col = 0; col < sim.cols; col += 1) {
      const idx = row * sim.cols + col;
      const depth = sim.depth[idx];
      if (depth <= 0) continue;
      const x = col * sim.cellSize + sim.cellSize / 2;
      const y = row * sim.cellSize + sim.cellSize / 2;
      if (depth < WATER_FADE_ZONE_DEPTH) {
        const alpha = Math.min(1, depth / WATER_FADE_ZONE_DEPTH) * WATER_FADE_MAX_ALPHA;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      const t = Math.max(0, Math.min(1, depth / maxDisplayDepth));
      const band = Math.min(WATER_BAND_COUNT - 1, Math.floor(t * WATER_BAND_COUNT));
      if (!bandPaths[band]) bandPaths[band] = new Path2D();
      bandPaths[band].moveTo(x + radius, y);
      bandPaths[band].arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  ctx.globalAlpha = 1;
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

// Ported from the real game (direct request: "the end will be a sand
// castle like I gave you") -- js/map.js's own drawSandCastle, plus the
// two small shading helpers it depends on (js/map.js's
// applyBlobShading, js/towers.js's shadeColor), copied verbatim rather
// than redrawn from a description so the lab's castle actually matches
// the one the real game already has. water-lab has no game.js/flood.js
// globals to depend on, so these are self-contained copies, not
// imports -- if the real ones change, these won't automatically follow.
function shadeColor(hex, percent) {
  const num = parseInt(hex.slice(1), 16);
  const amt = Math.round(2.55 * percent);
  const r = Math.min(255, Math.max(0, (num >> 16) + amt));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + amt));
  const b = Math.min(255, Math.max(0, (num & 0xff) + amt));
  return `rgb(${r}, ${g}, ${b})`;
}

function applyBlobShading(ctx, x, y, r) {
  const blockSize = Math.max(1.5, r * 0.12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  [[-0.3, -0.35], [-0.15, -0.5], [-0.45, -0.18]].forEach(([dx, dy]) => {
    ctx.fillRect(x + dx * r - blockSize / 2, y + dy * r - blockSize / 2, blockSize, blockSize);
  });
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  [[0.3, 0.35], [0.45, 0.18], [0.15, 0.5]].forEach(([dx, dy]) => {
    ctx.fillRect(x + dx * r - blockSize / 2, y + dy * r - blockSize / 2, blockSize, blockSize);
  });
}

function drawSandCastle(ctx, x, y, size, time = 0) {
  const sandShadow = shadeColor('#d9c192', -18);
  const stone = '#cdb27e';
  const stoneShadow = shadeColor(stone, -24);

  ctx.save();

  ctx.fillStyle = sandShadow;
  ctx.beginPath();
  ctx.ellipse(x, y + size * 0.55, size * 1.25, size * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();

  const drawTurret = (tx, ty, theight, twidth) => {
    ctx.fillStyle = stone;
    ctx.fillRect(tx - twidth / 2, ty - theight, twidth, theight);
    const teeth = 4;
    for (let i = 0; i < teeth; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? stone : stoneShadow;
      ctx.fillRect(tx - twidth / 2 + (i * twidth) / teeth, ty - theight - twidth * 0.22, twidth / teeth, twidth * 0.22);
    }
    applyBlobShading(ctx, tx, ty - theight / 2, twidth * 0.8);
  };

  // 3 crenellated turrets: 2 flanking, 1 smaller one tucked behind center.
  drawTurret(x - size * 0.55, y + size * 0.1, size * 0.75, size * 0.34);
  drawTurret(x + size * 0.55, y + size * 0.1, size * 0.75, size * 0.34);
  drawTurret(x, y - size * 0.15, size * 0.5, size * 0.26);

  // The taller center tower, its own conical roof, small doorway, flag.
  const towerW = size * 0.42;
  const towerH = size * 1.2;
  const towerX = x;
  const towerY = y + size * 0.18;
  ctx.fillStyle = stone;
  ctx.fillRect(towerX - towerW / 2, towerY - towerH, towerW, towerH);
  applyBlobShading(ctx, towerX, towerY - towerH / 2, towerW * 0.9);

  ctx.fillStyle = '#b5472e';
  ctx.beginPath();
  ctx.moveTo(towerX - towerW * 0.65, towerY - towerH);
  ctx.lineTo(towerX + towerW * 0.65, towerY - towerH);
  ctx.lineTo(towerX, towerY - towerH - size * 0.55);
  ctx.closePath();
  ctx.fill();

  const flagWave = Math.sin(time * 2) * size * 0.08;
  ctx.strokeStyle = '#5a3c22';
  ctx.lineWidth = Math.max(1.5, size * 0.03);
  ctx.beginPath();
  ctx.moveTo(towerX, towerY - towerH - size * 0.55);
  ctx.lineTo(towerX, towerY - towerH - size * 0.8);
  ctx.stroke();
  ctx.fillStyle = '#d6372a';
  ctx.beginPath();
  ctx.moveTo(towerX, towerY - towerH - size * 0.8);
  ctx.lineTo(towerX + size * 0.26 + flagWave, towerY - towerH - size * 0.74);
  ctx.lineTo(towerX, towerY - towerH - size * 0.66);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = sandShadow;
  ctx.beginPath();
  ctx.arc(towerX, towerY - towerH * 0.28, towerW * 0.3, Math.PI, 0);
  ctx.lineTo(towerX + towerW * 0.3, towerY);
  ctx.lineTo(towerX - towerW * 0.3, towerY);
  ctx.closePath();
  ctx.fill();

  // The larger base-center arched doorway.
  const doorW = size * 0.5;
  const doorH = size * 0.55;
  ctx.fillStyle = sandShadow;
  ctx.beginPath();
  ctx.arc(x, y + size * 0.55 - doorH, doorW / 2, Math.PI, 0);
  ctx.lineTo(x + doorW / 2, y + size * 0.55);
  ctx.lineTo(x - doorW / 2, y + size * 0.55);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

// Damage-rate value (see engine.js's drainWaterEnd) at which the
// end's radius ring reads as "fully red" -- a cosmetic scale for this
// lab only, not a balance number.
const WATER_END_DANGER_VISUAL_SCALE = 5;

// Direct request: "make it a pipe coming up out of the ground. Use the
// pipe sprites I gave you." -- raw_assets/pipes.png, cropped/pixelated
// (not redrawn from a description) into sprites/terrain/pipe.png via
// scripts/pixelate.py. Loaded the same lightweight, async, no-fallback-
// needed way js/sprites.js loads its own sprites, just scoped locally to
// this file since water-lab is deliberately kept free of js/*.js globals.
const WATER_PIPE_SPRITE = new Image();
WATER_PIPE_SPRITE.src = '../sprites/terrain/pipe.png'; // water-lab/*.html live one level below the repo-root sprites/ folder

// Direct report: "fade the top of the pipe into the background." The
// sprite's own top edge (the flange/cap) was a hard, flat silhouette
// against whatever's behind it -- reads as a capped-off, complete
// object sitting ON the ground rather than a longer pipe just
// EMERGING from it. Pre-rendered once (on load, not every frame) into
// an offscreen canvas with a top-to-bottom alpha gradient punched
// through it via destination-in, so the top couple rows fade toward
// transparent and the rest of the sprite is untouched.
let waterPipeSpriteFaded = null;
WATER_PIPE_SPRITE.addEventListener('load', () => {
  const { naturalWidth: w, naturalHeight: h } = WATER_PIPE_SPRITE;
  const faded = document.createElement('canvas');
  faded.width = w;
  faded.height = h;
  const fctx = faded.getContext('2d');
  fctx.drawImage(WATER_PIPE_SPRITE, 0, 0);
  fctx.globalCompositeOperation = 'destination-in';
  const gradient = fctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(0.55, 'rgba(0, 0, 0, 1)');
  fctx.fillStyle = gradient;
  fctx.fillRect(0, 0, w, h);
  waterPipeSpriteFaded = faded;
});

// Start marker: just the pipe sprite, anchored by its own bottom-center
// so it reads as sticking up out of the ground. Direct report (twice
// over): the very first version was a thick line the whole way to the
// nearest map edge with flange/outlet circles at each end, which "looks
// super weird"; a follow-up still routed a thin version of that same
// line to the wall, and the next direct report was "what is the line
// going to the side for? I just want the pipe." So: no line at all now
// -- sim.start.wallX/wallY (see engine.js's nearestWallPoint) stays in
// the DATA model (still genuinely "piped in from the nearest edge" for
// anything that wants that later), it's just not drawn. A dark buried-
// shadow ellipse under the sprite's base, with the sprite's own bottom
// few pixels drawn slightly INSIDE that shadow rather than sitting flush
// on top of it, is what actually sells "emerging from a hole in the
// ground" instead of "a sticker pasted onto the terrain".
function drawWaterStart(ctx, sim) {
  if (!sim.start) return;
  const { x, y } = sim.start;
  const pipeHeight = Math.max(18, sim.cellSize * 5);
  const pipeWidth = pipeHeight * (WATER_PIPE_SPRITE.naturalWidth / WATER_PIPE_SPRITE.naturalHeight || 0.75);
  const embed = pipeHeight * 0.12;
  ctx.save();
  ctx.fillStyle = 'rgba(40, 30, 20, 0.45)';
  ctx.beginPath();
  ctx.ellipse(x, y, pipeWidth * 0.55, pipeWidth * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();
  if (waterPipeSpriteFaded) {
    ctx.drawImage(waterPipeSpriteFaded, x - pipeWidth / 2, y - pipeHeight + embed, pipeWidth, pipeHeight);
  }
  ctx.restore();
}

// End marker: the castle (drawSandCastle above) plus its damage radius,
// drawn more intensely red the more damage it's currently taking (per
// `dangerT`, which the page glue derives from drainWaterEnd each
// tick) so "is this actually hurting the castle right now" reads at a
// glance, not just "water happens to be nearby."
// Direct report: "the circle for the end needs to be more like an oval
// around the base of the end. Almost like an isometric perspective."
// Squashed to the same vertical:horizontal ratio as drawSandCastle's own
// ground-shadow ellipse further down, and recentered on that same
// ground line (the castle's (x, y) is roughly its mid-height, not its
// base) instead of the castle's nominal center -- so the ring reads as
// sitting on the ground around the castle, not floating through its
// middle. Purely cosmetic: the actual drain/damage footprint in
// engine.js's drainWaterEnd stays a true circle in world space, same as
// the castle's own shadow is a cosmetic squash of what is, underneath,
// just a radius.
const WATER_END_RING_SQUASH = 0.45;
function drawWaterEnd(ctx, sim, time, damageRate) {
  if (!sim.end) return;
  const { x, y, radius } = sim.end;
  const groundY = y + radius * 0.5 * 0.55; // matches drawSandCastle's own `size * 0.55` shadow offset, size = radius * 0.5
  const dangerT = Math.max(0, Math.min(1, (damageRate || 0) / WATER_END_DANGER_VISUAL_SCALE));
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x, groundY, radius, radius * WATER_END_RING_SQUASH, 0, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(255, ${Math.round(lerp(190, 50, dangerT))}, ${Math.round(lerp(130, 50, dangerT))}, 0.85)`;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  if (dangerT > 0) {
    ctx.fillStyle = `rgba(220, 60, 40, ${(0.08 + dangerT * 0.22).toFixed(3)})`;
    ctx.fill();
  }
  ctx.restore();
  drawSandCastle(ctx, x, y, Math.max(18, radius * 0.5), time);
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
