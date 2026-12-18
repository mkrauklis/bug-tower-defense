// The water-lab engine's own water LOOK (color ramp + edge-fade alpha),
// factored out of render.js so it's genuinely ONE piece of code shared by
// both water-lab's own pages and the real game (js/flood.js) -- not two
// separate implementations that happen to look similar. Direct report,
// comparing the real game's flood rendering to this lab: "that's not the
// same engine... I want literally the same code, modularized... applied
// to the game levels." It wasn't -- js/flood.js had grown its own
// parallel color ramp (a 4-stop turquoise palette) and its own bilinear-
// sampling loop, written independently of this one and tuned to a
// different look, even though both ultimately read the exact same
// water-lab/engine.js depth field underneath. This file is the fix: pull
// the actual color math out to one place, so the real game's water is
// provably the same pixels this lab would draw for the same depth field,
// not a lookalike.
//
// Pure math + ImageData writes only -- no canvas-context assumptions
// beyond that, and no dependency beyond engine.js's lerp() -- so it drops
// into either a standalone water-lab page or the real game's script list
// with nothing extra to wire up.

const WATER_SHALLOW_COLOR = [137, 207, 230]; // light blue -- direct request's "shallow water is lighter blue"
const WATER_DEEP_COLOR = [8, 34, 74];        // dark navy -- "deep water is dark blue"
const WATER_FOAM_COLOR = [235, 248, 255];    // near-white -- surface-tension/meniscus highlight

// Alpha ramps 0..1 below this depth -- the same anti-flicker margin the
// lab's pool has always used, so a shallow puddle's edge fades out
// smoothly instead of stopping dead at a hard boundary.
const WATER_EDGE_FADE_DEPTH = WATER_MIN_DEPTH * 2.5;

// Direct report: "give it surface tension... make it feel like real
// water." A real puddle's edge isn't a flat color stopping dead at the
// shoreline -- it visibly catches the light right at the waterline
// (meniscus). `wave`'s own slosh (engine.js) is a HEIGHT signal, not a
// gradient, so it can't find the shoreline on its own -- this instead
// looks at the depth sample's own local spread (the 4 bilinear corners
// paintWaterDepthLayer already has on hand) as a cheap edge detector: a
// big spread between corners means this pixel sits right where wet meets
// dry. WATER_FOAM_GAIN turns that spread into a highlight strength;
// WATER_FOAM_MAX_DEPTH keeps it confined to genuinely shallow water (deep
// water's own corner-to-corner depth differences are real waves/terrain,
// not a shoreline, and shouldn't foam).
const WATER_FOAM_GAIN = 0.9;
const WATER_FOAM_MAX_DEPTH = 1.2;

// How strongly the cosmetic wave-ripple overlay (engine.js) brightens
// (crest) or darkens (trough) the ordinary depth color -- a highlight/
// shadow pass on top of the real color ramp, not a replacement for it, so
// depth is still what mainly reads as "how deep", same as before this was
// added.
const WATER_WAVE_VISUAL_GAIN = 0.12;

function lerpColor(colorA, colorB, t) {
  return [
    Math.round(lerp(colorA[0], colorB[0], t)),
    Math.round(lerp(colorA[1], colorB[1], t)),
    Math.round(lerp(colorA[2], colorB[2], t)),
  ];
}

// One depth value -> [r, g, b, alpha(0..1)] -- `maxDisplayDepth` is a
// cosmetic calibration knob (how deep counts as "fully dark navy"), not a
// hard clamp on the sim itself; callers pick whatever value makes their
// own typical depths spread across the ramp instead of bunching at one
// end of it. `wave`/`foam` are both optional (default 0, i.e. the exact
// same color this function always returned) so any other caller of this
// function doesn't need to know either feature exists.
function waterDepthColor(depth, maxDisplayDepth, wave, foam) {
  const t = Math.max(0, Math.min(1, depth / maxDisplayDepth));
  let [r, g, b] = lerpColor(WATER_SHALLOW_COLOR, WATER_DEEP_COLOR, t);
  const edgeRamp = Math.min(1, depth / WATER_EDGE_FADE_DEPTH);
  let alpha = edgeRamp * lerp(0.5, 0.97, t);
  if (wave) {
    const brightness = Math.max(-0.5, Math.min(0.6, wave * WATER_WAVE_VISUAL_GAIN));
    const towardColor = brightness >= 0 ? WATER_FOAM_COLOR : [0, 0, 0];
    const mixT = Math.min(1, Math.abs(brightness));
    r = Math.round(lerp(r, towardColor[0], mixT));
    g = Math.round(lerp(g, towardColor[1], mixT));
    b = Math.round(lerp(b, towardColor[2], mixT));
  }
  if (foam) {
    const foamT = Math.max(0, Math.min(1, foam));
    r = Math.round(lerp(r, WATER_FOAM_COLOR[0], foamT));
    g = Math.round(lerp(g, WATER_FOAM_COLOR[1], foamT));
    b = Math.round(lerp(b, WATER_FOAM_COLOR[2], foamT));
    alpha = Math.max(alpha, foamT * 0.9);
  }
  return [r, g, b, alpha];
}

function sampleWaterDepth(sim, col, row) {
  if (col < 0 || col >= sim.cols || row < 0 || row >= sim.rows) return 0; // off the grid reads as dry, same as a shore
  return sim.depth[row * sim.cols + col];
}

function sampleWaterWave(sim, col, row) {
  if (!sim.waveA || col < 0 || col >= sim.cols || row < 0 || row >= sim.rows) return 0;
  return sim.waveA[row * sim.cols + col];
}

// Paints ONLY the water into `imageData` (sized sim.cols*sim.cellSize x
// sim.rows*sim.cellSize) -- fully transparent (alpha 0) wherever it's
// dry, real per-pixel RGBA everywhere else. This is the same bilinear-
// at-every-pixel sampling drawWaterScene (render.js) has always done,
// just split out so a caller that can't bake water straight into one
// merged opaque pass with its own terrain -- the real game's photo-sand
// background has no formula engine.js could recompute, unlike the lab's
// own flat elevation palette -- can still composite this layer on top
// (ctx.drawImage) and get the identical water shape/color either way.
function paintWaterDepthLayer(imageData, sim, maxDisplayDepth) {
  const { width, height, data } = imageData;
  for (let py = 0; py < height; py += 1) {
    const fRow = py / sim.cellSize - 0.5; // pixel center in cell-space, offset so cell centers land on integers
    const row0 = Math.floor(fRow);
    const rowT = fRow - row0;
    for (let px = 0; px < width; px += 1) {
      const fCol = px / sim.cellSize - 0.5;
      const col0 = Math.floor(fCol);
      const colT = fCol - col0;
      const idx = (py * width + px) * 4;

      const d00 = sampleWaterDepth(sim, col0, row0);
      const d10 = sampleWaterDepth(sim, col0 + 1, row0);
      const d01 = sampleWaterDepth(sim, col0, row0 + 1);
      const d11 = sampleWaterDepth(sim, col0 + 1, row0 + 1);
      // All 4 corners already dry -- any point interpolated between them
      // must be too, so skip the lerp math entirely (cheap and exact,
      // not an approximation -- this is almost always true across a
      // typically-mostly-dry grid, which is where the real cost would be).
      if (d00 <= 0.0005 && d10 <= 0.0005 && d01 <= 0.0005 && d11 <= 0.0005) {
        data[idx + 3] = 0;
        continue;
      }

      const depth = lerp(lerp(d00, d10, colT), lerp(d01, d11, colT), rowT);
      if (depth <= 0.0005) {
        data[idx + 3] = 0;
        continue;
      }

      const wave = lerp(
        lerp(sampleWaterWave(sim, col0, row0), sampleWaterWave(sim, col0 + 1, row0), colT),
        lerp(sampleWaterWave(sim, col0, row0 + 1), sampleWaterWave(sim, col0 + 1, row0 + 1), colT),
        rowT
      );
      // Cheap shoreline/meniscus detector -- see WATER_FOAM_GAIN's own
      // comment: a shallow pixel whose 4 bilinear corners disagree a lot
      // is sitting right where wet meets dry.
      const spread = Math.abs(d10 - d00) + Math.abs(d01 - d00) + Math.abs(d11 - d10) + Math.abs(d11 - d01);
      const shallowness = Math.max(0, 1 - depth / WATER_FOAM_MAX_DEPTH);
      const foam = Math.min(1, spread * WATER_FOAM_GAIN) * shallowness;

      const [r, g, b, alpha] = waterDepthColor(depth, maxDisplayDepth, wave, foam);
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
}

// The pipe sprite itself (raw_assets/pipes.png, cropped/pixelated into
// sprites/terrain/pipe.png via scripts/pixelate.py) -- one shared Image,
// drawn by drawWaterStart below. Its own `.src` has to be set by whichever
// page actually includes this file (water-lab/*.html live one level below
// the repo-root sprites/ folder; the real game's index.html sits right
// at that root), so it's left unset here -- see render.js's own line
// right after its own include of this file, and flood.js's equivalent.
const WATER_PIPE_SPRITE = new Image();

// Shared geometry between drawWaterStart and getWaterStartOutlet below --
// kept in one place so the two can never drift apart.
// sim.pipeScale lets a host decouple the pipe's own on-screen size from
// the grid's simulation resolution -- direct need: the real game picked
// a finer FLOOD_CELL_SIZE purely to smooth out rendering, and without
// this the pipe sprite (tied to cellSize below) would shrink right along
// with it, for a reason that has nothing to do with how big a pipe
// should look. Falls back to sim.cellSize when unset, so water-lab's own
// pages (where cellSize genuinely IS the zoom level the pipe should
// scale with) are unaffected.
function getWaterPipeGeometry(sim) {
  const pipeHeight = Math.max(18, (sim.pipeScale || sim.cellSize) * 5);
  const pipeWidth = pipeHeight * (WATER_PIPE_SPRITE.naturalWidth / WATER_PIPE_SPRITE.naturalHeight || 0.75);
  const embed = pipeHeight * 0.12;
  return { pipeHeight, pipeWidth, embed };
}

// The pipe's own outlet point in world space -- rotates the same local
// "straight up from the base, pipeHeight - embed tall" vector
// drawWaterStart itself draws the sprite at, by the same angle, around
// the same base point -- so this always matches wherever the sprite is
// actually drawn, whatever angle it's at. Whatever pours water into the
// sim (pourWaterBrush, engine.js) should pour it here, not at sim.start's
// own base point, so it visibly comes out of the sprite's own opening.
function getWaterStartOutlet(sim) {
  if (!sim.start) return null;
  const { x, y, angle } = sim.start;
  const { pipeHeight, embed } = getWaterPipeGeometry(sim);
  const reach = pipeHeight - embed;
  const rad = ((angle || 0) * Math.PI) / 180;
  return { x: x + reach * Math.sin(rad), y: y - reach * Math.cos(rad) };
}

// Start marker: just the pipe sprite, anchored by its own base, rotated
// around that base point by sim.start.angle (degrees, 0 = straight up --
// see engine.js's setWaterSimStart).
function drawWaterStart(ctx, sim) {
  if (!sim.start) return;
  const { x, y } = sim.start;
  const angle = ((sim.start.angle || 0) * Math.PI) / 180;
  const { pipeHeight, pipeWidth, embed } = getWaterPipeGeometry(sim);
  ctx.save();
  if (WATER_PIPE_SPRITE.complete && WATER_PIPE_SPRITE.naturalWidth > 0) {
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.translate(-x, -y);
    ctx.drawImage(WATER_PIPE_SPRITE, x - pipeWidth / 2, y - pipeHeight + embed, pipeWidth, pipeHeight);
  }
  ctx.restore();
}
