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

// Direct report: "the ground color is too dark." The engine's own sculpt
// ceiling (WATER_TOPO_MIN_HEIGHT/MAX_HEIGHT, +-120) is how HIGH a brush
// can push a cell, not how high real maps actually get sculpted -- a
// typical pile/channel sits well under that (tens of units, not 120), so
// normalizing color against the full engine ceiling compressed nearly
// all real terrain into the darkest sliver of each ramp. These are a
// separate, smaller, purely-cosmetic reference range: still FIXED (not
// re-normalized per map, same reasoning as the ramp itself), just
// calibrated to where typical terrain actually sits so the full light-
// dark range is reachable without needing to sculpt all the way to the
// engine's own extremes.
const WATER_TOPO_LAND_VISUAL_MAX_HEIGHT = 55;
const WATER_TOPO_SEABED_VISUAL_MAX_DEPTH = 55;

const WATER_SHALLOW_COLOR = [137, 207, 230]; // light blue -- direct request's "shallow water is lighter blue"
const WATER_DEEP_COLOR = [8, 34, 74];        // dark navy -- "deep water is dark blue"

function lerpColor(colorA, colorB, t) {
  return [
    Math.round(lerp(colorA[0], colorB[0], t)),
    Math.round(lerp(colorA[1], colorB[1], t)),
    Math.round(lerp(colorA[2], colorB[2], t)),
  ];
}

// Converts one terrain height into its elevation color -- a FIXED mapping
// (always against the engine's own absolute WATER_TOPO_MIN_HEIGHT/
// MAX_HEIGHT ceiling, engine.js) rather than this map's own current
// min/max, and CONTINUOUS (a unique shade per exact height, not bucketed
// into a small band count) -- see drawWaterTopology's own comment for why.
function waterTopoColorForHeight(height) {
  if (height < 0) {
    const t = Math.max(0, Math.min(1, -height / WATER_TOPO_SEABED_VISUAL_MAX_DEPTH));
    return lerpColor(WATER_TOPO_SEABED_SHALLOW_COLOR, WATER_TOPO_SEABED_DEEP_COLOR, t);
  }
  const t = Math.max(0, Math.min(1, height / WATER_TOPO_LAND_VISUAL_MAX_HEIGHT));
  return lerpColor(WATER_TOPO_LAND_LOW_COLOR, WATER_TOPO_LAND_HIGH_COLOR, t);
}

// Topo terrain pass: direct report (with a screenshot of a sculpted pit
// showing visible concentric rings): "I don't think we want a dynamic
// gradient. I think we want a fixed gradient with smooth transitions."
// Two changes from the previous version here: (1) FIXED -- each side's
// ramp is now always scaled against the engine's own absolute height
// ceiling (WATER_TOPO_MIN_HEIGHT/MAX_HEIGHT), not re-normalized to
// whatever min/max the CURRENTLY loaded map happens to reach, so the same
// world height always reads as the same color on every map instead of
// shifting depending on what else is sculpted; (2) SMOOTH -- color is a
// continuous per-cell lerp now (written straight into an ImageData
// buffer, one unique shade per actual height value), not bucketed into a
// small band count -- the previous banding was invisible on jagged,
// already-noisy terrain, but a smooth, continuous height falloff (a
// sculpted radial pit/pile, same shape the Pile/Shovel brush always
// makes) turned that same bucketing into obvious concentric rings, since
// a true gradient only had ~16 colors in it at a time. No contour lines
// at all -- see this file's own WATER_TOPO_LAND_LOW_COLOR/etc. comment
// for why color alone now carries the whole "how high/deep is this"
// signal.
function drawWaterTopology(ctx, sim) {
  const width = sim.cols * sim.cellSize;
  const height = sim.rows * sim.cellSize;
  const imageData = ctx.createImageData(width, height);
  const { data } = imageData;

  for (let row = 0; row < sim.rows; row += 1) {
    for (let col = 0; col < sim.cols; col += 1) {
      const [r, g, b] = waterTopoColorForHeight(sim.terrain[row * sim.cols + col]);
      const x0 = col * sim.cellSize;
      const y0 = row * sim.cellSize;
      for (let dy = 0; dy < sim.cellSize; dy += 1) {
        let p = ((y0 + dy) * width + x0) * 4;
        for (let dx = 0; dx < sim.cellSize; dx += 1) {
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
          data[p + 3] = 255;
          p += 4;
        }
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

// Direct reports, across two rounds of the same underlying problem: (1)
// "the water is filling in a square pattern" -- fixed previously by
// painting each wet CELL as an overlapping circle instead of a rect; (2)
// on a test pool poured onto flat ground, which is genuinely a circle
// (confirmed by direct radius measurement in 8 directions): "why is the
// water round?? ... the water being circular looks horrible" -- circles
// fixed the square edges but traded them for a visible bullseye of
// concentric rings, because WATER_BAND_COUNT-style bucketing on a
// perfectly radially-symmetric depth field reads as even more
// artificial/geometric than the square version did. Bucketing by CELL
// with a fixed circle radius can't do better than that either way: two
// adjacent cells' circles only ever fully union or don't, there's no way
// to taper continuously between a wet cell and a dry neighbor without
// either banding (many buckets) or a hard edge (one).
//
// Rewritten to not work cell-by-cell at all: depth is a continuous
// scalar field, bilinearly interpolated at every output PIXEL (not just
// each cell's own center) from its four surrounding cell depths. That
// gets, in one pass, with no circle math, band-batching, or separate
// checkerboard-flicker fade zone needed at all: a continuous (unbanded)
// color gradient, since no two pixels share a bucket; and a naturally
// organic, tapered edge, since interpolating toward a dry (depth 0)
// neighbor fades smoothly across the cell instead of stopping dead at
// the cell boundary -- the final shape follows the sim's own actual
// depth field, not an idealized circle drawn on top of it.
const WATER_EDGE_FADE_DEPTH = WATER_MIN_DEPTH * 2.5; // alpha ramps 0..1 below this -- same anti-flicker margin as before

function waterDepthColor(depth, maxDisplayDepth) {
  const t = Math.max(0, Math.min(1, depth / maxDisplayDepth));
  const [r, g, b] = lerpColor(WATER_SHALLOW_COLOR, WATER_DEEP_COLOR, t);
  const edgeRamp = Math.min(1, depth / WATER_EDGE_FADE_DEPTH); // 0 at the dry edge, 1 a little past it
  const alpha = edgeRamp * lerp(0.5, 0.97, t);
  return [r, g, b, alpha];
}

function sampleDepth(sim, col, row) {
  if (col < 0 || col >= sim.cols || row < 0 || row >= sim.rows) return 0; // off the grid reads as dry, same as a shore
  return sim.depth[row * sim.cols + col];
}

// Direct report: "Uncaught SecurityError: Failed to execute
// 'getImageData' ... The canvas has been tainted by cross-origin data."
// Root cause: this file's own WATER_PIPE_SPRITE (drawWaterStart, below)
// is loaded via a plain relative path -- served fine same-origin over
// the dev server, but opening these pages directly as local files
// (file://) makes the browser treat that image load as tainting, same as
// a true cross-origin image would. Once ANY tainting image has EVER been
// drawn to a canvas, every later getImageData/toDataURL call on that
// SAME canvas throws, permanently, even on frames that never touch the
// sprite again -- which is exactly what the earlier version of this
// function did (reading back whatever drawWaterTopology had just
// painted, including the pipe drawn in a previous frame). The actual
// fix is to never read the canvas back at all: recompute the terrain's
// own color directly from sim.terrain (cellColors below, precomputed
// once per cell so this doesn't cost anything extra per pixel) instead
// of looking at what's already on screen, so this whole pass is
// write-only -- immune to tainting no matter how the page is opened.
// drawWaterTopology itself was already write-only (createImageData, not
// getImageData) and untouched by this bug; it stays as the lighter
// "terrain only, no water" pass for when test water is off.
function drawWaterScene(ctx, sim, maxDisplayDepth) {
  const width = sim.cols * sim.cellSize;
  const height = sim.rows * sim.cellSize;

  const cellColors = new Array(sim.terrain.length);
  for (let i = 0; i < sim.terrain.length; i += 1) {
    cellColors[i] = waterTopoColorForHeight(sim.terrain[i]);
  }

  const imageData = ctx.createImageData(width, height);
  const { data } = imageData;

  for (let py = 0; py < height; py += 1) {
    const cellRow = Math.min(sim.rows - 1, (py / sim.cellSize) | 0);
    const fRow = py / sim.cellSize - 0.5; // pixel center in cell-space, offset so cell centers land on integers
    const row0 = Math.floor(fRow);
    const rowT = fRow - row0;
    for (let px = 0; px < width; px += 1) {
      const cellCol = Math.min(sim.cols - 1, (px / sim.cellSize) | 0);
      const idx = (py * width + px) * 4;
      const [tr, tg, tb] = cellColors[cellRow * sim.cols + cellCol];

      const fCol = px / sim.cellSize - 0.5;
      const col0 = Math.floor(fCol);
      const colT = fCol - col0;
      const d00 = sampleDepth(sim, col0, row0);
      const d10 = sampleDepth(sim, col0 + 1, row0);
      const d01 = sampleDepth(sim, col0, row0 + 1);
      const d11 = sampleDepth(sim, col0 + 1, row0 + 1);
      // All 4 corners already below the dry threshold -- any point interpolated
      // between them must be too, so skip the lerp math entirely. Cheap and
      // exact (not an approximation): this is almost always true across a
      // typically-mostly-dry grid, which is where the real cost would be.
      const dry = d00 <= 0.0005 && d10 <= 0.0005 && d01 <= 0.0005 && d11 <= 0.0005;
      const depth = dry ? 0 : lerp(lerp(d00, d10, colT), lerp(d01, d11, colT), rowT);

      if (depth <= 0.0005) {
        data[idx] = tr;
        data[idx + 1] = tg;
        data[idx + 2] = tb;
        data[idx + 3] = 255;
        continue;
      }
      const [wr, wg, wb, alpha] = waterDepthColor(depth, maxDisplayDepth);
      data[idx] = Math.round(lerp(tr, wr, alpha));
      data[idx + 1] = Math.round(lerp(tg, wg, alpha));
      data[idx + 2] = Math.round(lerp(tb, wb, alpha));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imageData, 0, 0);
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

// Direct follow-up: "please use the new sandcastle sprite for the end" --
// same raw_assets/sandcastle.png -> sprites/terrain/sand-castle.png the
// real game now draws (js/sprites.js's SPRITE_MANIFEST), loaded here as
// its own local Image() same as WATER_PIPE_SPRITE below -- water-lab has
// no js/sprites.js registry to depend on, so this is a self-contained
// copy, not an import.
const WATER_CASTLE_SPRITE = new Image();
WATER_CASTLE_SPRITE.src = '../sprites/terrain/sand-castle.png';

function drawSandCastle(ctx, x, y, size, time = 0) {
  const sandShadow = shadeColor('#d9c192', -18);
  const stone = '#cdb27e';
  const stoneShadow = shadeColor(stone, -24);

  ctx.save();

  ctx.fillStyle = sandShadow;
  ctx.beginPath();
  ctx.ellipse(x, y + size * 0.55, size * 1.25, size * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();

  if (WATER_CASTLE_SPRITE.complete && WATER_CASTLE_SPRITE.naturalWidth > 0) {
    const h = size * 2.2;
    const w = h * (WATER_CASTLE_SPRITE.naturalWidth / WATER_CASTLE_SPRITE.naturalHeight);
    const groundY = y + size * 0.55;
    const previous = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(WATER_CASTLE_SPRITE, x - w / 2, groundY - h, w, h);
    ctx.imageSmoothingEnabled = previous;
    ctx.restore();
    return;
  }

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
// Shared geometry between drawWaterStart and getWaterStartOutlet below --
// kept in one place so the two can never drift apart.
function getWaterPipeGeometry(sim) {
  const pipeHeight = Math.max(18, sim.cellSize * 5);
  const pipeWidth = pipeHeight * (WATER_PIPE_SPRITE.naturalWidth / WATER_PIPE_SPRITE.naturalHeight || 0.75);
  const embed = pipeHeight * 0.12;
  return { pipeHeight, pipeWidth, embed };
}

// Direct report: "the water needs to come out of the end of the pipe."
// Before the pipe could be rotated, pouring from its base (sim.start.x/y)
// was close enough to "out of the pipe" to not matter; now that angle can
// point it sideways, the base and the actual sprite opening can be most
// of the pipe's own length apart. Rotates the same local "straight up
// from the base, pipeHeight - embed tall" vector drawWaterStart itself
// draws the sprite at, by the same angle, around the same base point --
// so this always matches wherever the sprite is actually drawn, whatever
// angle it's at.
function getWaterStartOutlet(sim) {
  if (!sim.start) return null;
  const { x, y, angle } = sim.start;
  const { pipeHeight, embed } = getWaterPipeGeometry(sim);
  const reach = pipeHeight - embed;
  const rad = ((angle || 0) * Math.PI) / 180;
  return { x: x + reach * Math.sin(rad), y: y - reach * Math.cos(rad) };
}

// Direct request: "can we turn the start pipe? Have the ability to
// rotate it so it can be oriented in a direction?" -- sim.start.angle
// (degrees, 0 = straight up, see engine.js's setWaterSimStart) is applied
// around the pipe's own base point (x, y), so it swivels in place like a
// hinge rather than orbiting somewhere else on the map.
// Direct report: "we don't need a hole under the pipe" -- the buried-
// shadow ellipse previously drawn here read as a dark pit/crater next to
// the pipe rather than a shadow, especially once the ground palette got
// lighter overall; dropped entirely.
function drawWaterStart(ctx, sim) {
  if (!sim.start) return;
  const { x, y } = sim.start;
  const angle = ((sim.start.angle || 0) * Math.PI) / 180;
  const { pipeHeight, pipeWidth, embed } = getWaterPipeGeometry(sim);
  ctx.save();
  if (waterPipeSpriteFaded) {
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.translate(-x, -y);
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
