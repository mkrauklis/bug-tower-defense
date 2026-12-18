// Flood simulation -- core mechanic replacement for Sand Castle's real
// gameplay (direct requests: "get rid of all the enemies and replace them
// with the water, like water TD" started this; "also the water should
// behave like this" [reference image: branching, organic flood spreading
// across terrain] pushed it further; the explicit follow-up answers were
// "replace the core mechanic" and "drain it in a radius" (how Crab towers
// fight it); then "make the water follow a stream that eventually
// connects to the sand castle" and "make water behave like actual water
// physics" replaced the original random-walk spread with a real
// heightmap-driven flow model; most recently, "make the first map and add
// it to the game" -- answered as "replace flood.js's engine everywhere" --
// swapped this file's own hand-rolled 4-neighbor flow/active-scan code for
// water-lab/engine.js's more capable one (8-neighbor diagonal spread, an
// active-cell list instead of a flat whole-grid scan every tick, several
// substeps per tick so a correction can travel more than one cell per
// frame). See water-lab/engine.js's own header for that engine's own
// design notes; this file only wires it up and keeps Sand Castle's actual
// gameplay numbers/rendering exactly as tuned before the swap.
//
// This REPLACES TIDE_ROSTER/enemies.js's walking-enemy mechanic for every
// mode EXCEPT Sandbox -- Archery Range keeps the old discrete-enemy dummy-
// target mechanic entirely untouched (see game.js's own `currentMode.
// sandbox` branch in update()/startGame()), since Sandbox is explicitly
// about testing tower builds against real enemies, not "defend the castle
// from the flood." Nothing in this file is ever touched by a Sandbox run.
//
// Model: every cell has a fixed terrain HEIGHT (buildFloodTerrain() below
// -- a shallow valley carved along the map's own stream polyline,
// SAND_CASTLE_STREAM in map.js, plus a gentle overall tilt toward the
// castle) and a water DEPTH (floodSim.depth, clamped to FLOOD_CELL_MAX --
// see updateFlood) that rises as water is added. Water is continuously
// added at source cells along the map's own spawn edge, then water-lab's
// own stepWaterSim() flows it from each cell to any lower neighbor in
// proportion to the actual SURFACE height difference (terrain + water) --
// because the stream's own channel is the lowest ground on the map, water
// naturally collects and travels along it rather than needing a hand-
// tuned "bias toward the goal" pick, and it still eventually reaches the
// castle (the overall tilt) even where it spills outside the channel.
// Driftwood obstacles block cells outright, so the flood visibly routes
// around them. Crab towers continuously drain water within their own
// range (their existing damage/attackInterval stats become a drain-rate
// budget spread across every cell in range, same "damage" numbers meaning
// the same thing they always did, just applied to water instead of enemy
// HP), and the castle takes damage proportional to how flooded its own
// footprint gets.
//
// Deliberately NOT reused from water-lab/engine.js: its own end-marker
// sink/pull (setWaterSimEnd/drainWaterEnd/WATER_END_PULL_STRENGTH) -- those
// exist for water-lab's own design-tool castle, which has no other way to
// lose water. Sand Castle's real castle is a purely passive damage zone;
// water only ever leaves via a player-placed Crab tower's drain. Porting
// the sink/pull over would let the castle clear itself regardless of tower
// placement, undermining the entire point of the mode.

// WATER_PIPE_SPRITE itself is declared in water-depth-render.js (shared
// with water-lab's own pages) -- only its `.src` has to be set per host,
// since index.html sits at the repo root while water-lab/*.html live one
// level below sprites/ (see that file's own comment, and render.js's
// matching line).
WATER_PIPE_SPRITE.src = 'sprites/terrain/pipe.png';

// Direct report: "the grid [should be] finer specifically in the actual
// game levels... leaving whatever the editor's own default grid size is
// untouched" -- this is the real game's own grid (water-lab's lab pages
// keep their own separate default, unchanged). Was 8 (one commit back,
// from 20); halved again here for a visibly smoother channel -- see
// FLOOD_GLOBAL_TILT below for the matching flow-speed retune this forces.
const FLOOD_CELL_SIZE = 4;
// The pipe sprite's own size is tuned against this (see resetFlood's own
// floodSim.pipeScale, and getWaterPipeGeometry's comment in water-depth-
// render.js) rather than FLOOD_CELL_SIZE directly, so a grid-resolution
// change (purely a rendering-smoothness knob) never shrinks or grows it.
const FLOOD_PIPE_VISUAL_SCALE = 20;
const FLOOD_COLS = Math.ceil(MAP_WORLD_WIDTH / FLOOD_CELL_SIZE);
const FLOOD_ROWS = Math.ceil(MAP_WORLD_HEIGHT / FLOOD_CELL_SIZE);
// water-lab's own depth is intentionally unclamped (a pool can keep
// getting deeper). Sand Castle's tuned damage numbers
// (FLOOD_GOAL_DAMAGE_THRESHOLD) assume the old 0..100 ceiling, so
// updateFlood() re-clamps depth to it every tick -- the same "danger can
// only climb so high" ceiling the original tier-capped level always had.
const FLOOD_CELL_MAX = 100;

// Terrain heightmap shape (see buildFloodTerrain()): how much lower the
// stream's own channel floor is than the surrounding high ground, how
// wide (px) that depression reaches before leveling off, and how much the
// map overall tilts from the shore down toward the castle (so even a
// spillover outside the channel still generally trends toward the
// castle, not just sideways).
const FLOOD_CHANNEL_DEPTH = 60;
// Direct report: "way too narrow now" -- was 50 (a ~100px total channel
// given this is the falloff radius on each side of the centerline).
// Widened to a real, sweeping river's width -- paired with the
// simplified, broader-bend stream geometry above so a wide channel
// doesn't still read as a chain of tight diamonds.
const FLOOD_CHANNEL_WIDTH = 90;
// Direct report: "I want it to flow more quickly like real water." The
// per-neighbor transfer each simulation substep is driven by the actual
// world-space HEIGHT DIFFERENCE between adjacent cells (see engine.js's
// stepWaterSimOnce) -- raising WATER_FLOW_RATE_DEFAULT further wouldn't
// help, it already saturates that calculation's own cap regardless of
// how high it's set. The real lever is how much height this tilt spends
// per cell, which shrinks every time FLOOD_CELL_SIZE does (more, smaller
// steps across the same real slope). Retuned twice so far: 150 (5x the
// original 30) for the 20px->8px cut, then 600 (4x again) for the most
// recent 8px->4px cut below -- each time measured directly (a no-tower
// trial accumulating getFloodGoalDamage every tick) rather than guessed,
// since the relationship isn't linear in FLOOD_CELL_SIZE (crossing the
// same real distance costs more steps AND a smaller per-step nudge at a
// finer resolution, not just one or the other). Current number: the
// castle takes its first real damage ~20s in and is seriously threatened
// by 45-60s with nothing defending it, matching how the 150/8px tuning
// used to feel before this latest cut.
const FLOOD_GLOBAL_TILT = 600;

// Direct report (reversing an earlier one -- see git history for "it's
// still using the old engine... make the channel floor have bumps"):
// "make the path to the castle a smooth gradient in a channel." The
// channel floor itself no longer has any noise added to its depth at
// all -- a pure analytic bowl along the stream's own arc length, same
// shape every step of the way, so water finds one continuous downhill
// gradient to follow instead of pooling behind random bumps. Dry banks
// well outside the channel keep their own gentle noise texture (so the
// whole map isn't a featureless flat plane), faded OUT toward the
// channel's own centerline (via `1 - falloff` below) rather than applied
// uniformly, so that fade-out doesn't put any bump back into the channel
// itself right where it fades.
const FLOOD_BANK_NOISE_AMPLITUDE = 10; // small hills/dips on the banks and shore, independent of the channel

const FLOOD_GOAL_DAMAGE_THRESHOLD = 25; // per-cell level before the castle starts actually taking damage
const FLOOD_GOAL_DAMAGE_RATE = 0.09; // health lost per second, per unit of excess level, summed across the castle's footprint

const FLOOD_BASE_SOURCE_RATE = 46; // total water units/second across every source cell, round 1
// Same compounding shape enemies.js's own HEALTH_GROWTH_PER_ROUND uses,
// applied here to the flood's source rate instead of enemy health -- the
// escalating-difficulty feel the game always had, just driving a
// continuously rising tide instead of bigger discrete waves.
const FLOOD_SOURCE_GROWTH_PER_ROUND = 1.05;

// How long (seconds) each "round" lasts before the flood intensifies --
// replaces "a round ends when its wave is cleared," since there's no wave
// to clear anymore; the threat simply keeps rising the longer a run goes.
const FLOOD_ROUND_DURATION = 25;

// How many Shells a tower earns per unit of water it actually drains --
// replaces the old per-kill bounty economy (there's nothing left to kill).
const FLOOD_SHELLS_PER_DRAIN = 0.12;

// Direct report, playing a real run: "I can only afford to place one
// crab and the water moves right past it." Root cause: a tower's flood-
// drain rate (updateTowerDrain(), game.js) reuses its combat `damage` /
// `attackInterval` stats unchanged, but those were tuned for fighting
// actual enemy HP pools (7-220, enemies.js) in Sandbox/Archery, not for
// keeping up with FLOOD_BASE_SOURCE_RATE above (46 water units/second,
// scaled against a 100-per-cell ceiling) -- a single starting Crab's
// combat stats (damage 4, attackInterval 0.7) only drain ~5.7 units/sec,
// a fraction of what's pouring in even at round 1, so of course the tide
// just flows past it no matter where it's placed. This multiplier scales
// ONLY the flood-drain side of that same calculation (applied in
// updateTowerDrain(), never touching tower.stats.damage itself, so
// Sandbox/Archery combat balance against real enemies is untouched).
//
// Direct report, round 1: "the crabs basically do no damage to the
// water... zero effect." That was a real bug in drainFloodInRadius (see
// its own comment -- fixed to divide the budget across only the cells
// actually wet, not every cell in range), not this multiplier -- but
// this multiplier was tuned back when that bug was already silently
// throttling the achieved drain well below its nominal rate, so keeping
// it at the same value once the bug was gone made a single crab nearly
// unkillable-proof. Halved to 4.
//
// Round 2, much stronger: "I want you to play it and see if you can get
// a crab to stop the flow of water... you can't even tell." Direct
// measurement (comparing downstream water volume with/without a crab
// draining at a mid-channel chokepoint, called with no UI in a loop)
// showed 4 barely dented the flow even once updateTowerDrain's own
// range/radius bug (see its comment) was also fixed -- raised step by
// step in that same trial until downstream growth over an 8s window
// actually flattened to near zero with one crab. 50 is where it does:
// beyond it (tried up to 100) growth stopped improving at all, meaning
// the real ceiling by then was how fast the diffusion engine itself can
// feed water toward the chokepoint, not this multiplier -- so a crab at
// a real chokepoint can now genuinely choke the round-1 tide, matching
// the explicit ask, while FLOOD_SOURCE_GROWTH_PER_ROUND still outpaces a
// lone crab as rounds climb (the "one turret won't handle ALL of it
// forever" framing survives; it just means something now, instead of
// being true even at round 1).
const FLOOD_DRAIN_RATE_MULTIPLIER = 50;

// Purely cosmetic (see addWaveSplash, engine.js) -- how hard a crab's own
// drain burst kicks the wave-ripple overlay at its impact point. Tuned by
// eye against FLOOD_MAX_DISPLAY_DEPTH's own color ramp so a shot reads as
// a real splash (a visible bright/dark ring expanding from the impact
// point for a few frames) without the whole channel strobing.
const FLOOD_DRAIN_SPLASH_WAVE_STRENGTH = 6;

// The water-lab sim backing this grid -- floodSim.depth/floodSim.terrain/
// floodSim.blocked ARE the old floodGrid/floodTerrain/per-cell obstacle
// check now, just living on a water-lab sim object instead of their own
// standalone arrays. floodChannelDepth is kept as its own separate array,
// same role it always had: purely so the visual streambed tint
// (renderFloodStreambed below) can show the carved channel shape without
// the general shore-to-castle tilt also painting a tint gradient across
// the whole map.
let floodSim = createWaterSim(FLOOD_COLS, FLOOD_ROWS, FLOOD_CELL_SIZE);
let floodChannelDepth = new Float32Array(FLOOD_COLS * FLOOD_ROWS);

function floodIndex(col, row) {
  return row * FLOOD_COLS + col;
}

function isValidFloodCell(col, row) {
  return waterInBounds(floodSim, col, row);
}

function floodCellCenter(col, row) {
  return waterCellCenter(floodSim, col, row);
}

function worldToFloodCell(x, y) {
  return worldToWaterCell(floodSim, x, y);
}

// Driftwood blocks the flood exactly like it blocks tower placement --
// floodSim.blocked is populated from isPointInObstacle (map.js, which
// already reads the active map's own MAP_OBSTACLES) once per
// buildFloodTerrain() call, not recomputed live, since obstacles are
// static for a given map.
function isFloodCellBlocked(col, row) {
  if (!isValidFloodCell(col, row)) return false;
  return floodSim.blocked[floodIndex(col, row)] === 1;
}

function getFloodLevel(col, row) {
  if (!isValidFloodCell(col, row)) return 0;
  return floodSim.depth[floodIndex(col, row)];
}

function setFloodLevel(col, row, value) {
  if (!isValidFloodCell(col, row)) return;
  floodSim.depth[floodIndex(col, row)] = Math.max(0, Math.min(FLOOD_CELL_MAX, value));
  // water-lab's engine only examines cells in its own active list each
  // tick (unlike this file's old whole-grid scan, which considered every
  // cell regardless) -- without this, a cell set directly here would sit
  // inert forever, never flowing, since nothing else would ever notice it.
  wakeWaterCell(floodSim, col, row);
}

// Minimum distance from (px, py) to the segment (x1,y1)-(x2,y2) -- the
// standard project-onto-segment-and-clamp formula, same shape
// distanceToObstacle (map.js) already uses for its own capsule check.
function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSq));
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  return Math.hypot(px - closestX, py - closestY);
}

// Minimum distance from (px, py) to any segment of a polyline.
function distanceToPolyline(px, py, points) {
  let min = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const d = distanceToSegment(px, py, points[i].x, points[i].y, points[i + 1].x, points[i + 1].y);
    if (d < min) min = d;
  }
  return min;
}

// Same closest-point search as distanceToPolyline, but also reports how
// far along the polyline's own total length that closest point sits (0 at
// the first waypoint, 1 at the last) -- see buildFloodTerrain()'s own
// comment for why this replaced a plain x-coordinate fraction.
// `cumulativeLengths[i]` is the arc length from the polyline's start up to
// waypoint i; `totalLength` is `cumulativeLengths[points.length - 1]`.
function progressAlongPolyline(px, py, points, cumulativeLengths, totalLength) {
  let minDist = Infinity;
  let progress = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const x1 = points[i].x;
    const y1 = points[i].y;
    const x2 = points[i + 1].x;
    const y2 = points[i + 1].y;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSq));
    const closestX = x1 + t * dx;
    const closestY = y1 + t * dy;
    const d = Math.hypot(px - closestX, py - closestY);
    if (d < minDist) {
      minDist = d;
      const segLength = Math.sqrt(lengthSq);
      progress = totalLength > 0 ? (cumulativeLengths[i] + t * segLength) / totalLength : 0;
    }
  }
  return progress;
}

// Builds the flood's own terrain heightmap and obstacle mask -- see this
// file's header comment for the overall shape. Two additive height
// components: a shallow, smooth-walled valley carved along the active
// map's own `stream` polyline (SAND_CASTLE_STREAM, map.js) -- lower at the
// stream's own centerline, leveling off to 0 beyond FLOOD_CHANNEL_WIDTH --
// plus a gentle overall tilt that follows how far along the STREAM'S OWN
// PATH each cell sits (not just its raw x coordinate), so a spillover
// outside the channel still generally trends toward the castle instead of
// just sideways. A map with no `stream` of its own (only Archery Range
// right now, which never runs the flood at all) gets flat terrain --
// every height stays 0, same as before this heightmap existed.
//
// Direct report, on Serpentine Cove (a switchbacked stream that doubles
// back vertically, barely moving in x within a single bend): "this
// doesn't look at all like it's our water physics engine" -- water pooled
// in disconnected patches with a dry gap stalled mid-channel, instead of
// one continuous advancing front. Root cause: this file's tilt used to be
// a flat `x / goal.x` fraction -- for Sand Castle's own left-to-right
// stream that's almost the same thing as "progress along the stream," so
// it always reinforced the channel's own downhill direction. But within
// one of Serpentine Cove's vertical legs, x barely changes at all, so
// that tilt gave almost zero push along the one direction water actually
// needed to travel -- it had nothing but the channel's own noise-bumped
// cross-section to crawl forward on, so it pooled and stalled behind
// every little random bump instead of reliably flowing on through. Fixed
// by measuring tilt from each cell's progress ALONG THE STREAM'S OWN ARC
// LENGTH (progressAlongPolyline() above) instead of its raw x -- this
// still reduces to essentially the same thing Sand Castle always had
// (its stream is itself roughly monotonic in x), so this is a strict
// generalization, not a Sand-Castle-specific behavior change.
// Deterministic "fake Perlin" value, 3 octaves of sine at offset phases/
// frequencies -- cheap, seamless, and (unlike a hash-grid noise) needs no
// lookup table, which matters here since it runs once per cell on every
// resetFlood(). Not meant to look like any particular real noise function,
// just smoothly varying and uncorrelated enough between the 3 terms that
// its peaks and valleys don't line up into a visible repeating grid.
function floodTerrainNoise(x, y) {
  return (
    Math.sin(x * 0.015 + y * 0.011) * 0.5 +
    Math.sin(x * 0.037 - y * 0.029 + 1.7) * 0.3 +
    Math.sin(x * 0.071 + y * 0.064 + 4.1) * 0.2
  );
}

function buildFloodTerrain() {
  const stream = getActiveMap().stream;
  const hasStream = Boolean(stream && stream.length > 1);
  let cumulativeLengths = null;
  let totalStreamLength = 0;
  if (hasStream) {
    cumulativeLengths = [0];
    for (let i = 0; i < stream.length - 1; i += 1) {
      totalStreamLength += Math.hypot(stream[i + 1].x - stream[i].x, stream[i + 1].y - stream[i].y);
      cumulativeLengths.push(totalStreamLength);
    }
  }
  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      const { x, y } = floodCellCenter(col, row);
      const idx = floodIndex(col, row);
      const noise = floodTerrainNoise(x, y);
      let channelDepth = 0;
      let tilt = 0;
      // Bank noise fades OUT toward the channel's own centerline (instead of
      // applying everywhere uniformly) so it never puts a bump back into
      // the one smooth gradient the channel itself is supposed to be --
      // stays at full strength (1) off the stream entirely (no `hasStream`
      // at all, e.g. Archery Range) since there's no channel to fade toward.
      let bankNoiseFactor = 1;
      if (hasStream) {
        const dist = distanceToPolyline(x, y, stream);
        const falloff = Math.max(0, 1 - dist / FLOOD_CHANNEL_WIDTH);
        channelDepth = FLOOD_CHANNEL_DEPTH * falloff * falloff; // pure smooth bowl, no noise term
        tilt = FLOOD_GLOBAL_TILT * progressAlongPolyline(x, y, stream, cumulativeLengths, totalStreamLength);
        bankNoiseFactor = 1 - falloff;
      }
      floodChannelDepth[idx] = channelDepth;
      floodSim.terrain[idx] = -tilt - channelDepth + noise * FLOOD_BANK_NOISE_AMPLITUDE * bankNoiseFactor;
      floodSim.blocked[idx] = isPointInObstacle(x, y) ? 1 : 0;
    }
  }
}

function getFloodTerrainHeight(col, row) {
  return floodSim.terrain[floodIndex(col, row)];
}

// The pipe's own angle (degrees, 0 = straight up, see engine.js's
// setWaterSimStart) -- aimed along the stream's own first segment (its
// start point to its next waypoint), not guessed from which wall the map
// happens to spawn on, so the outlet (getWaterStartOutlet, water-depth-
// render.js, offset `reach` px from the base along this same angle)
// always lands pointed straight down the channel's own opening instead
// of potentially drifting onto the dry bank beside it on a sharper turn.
function getFloodPipeAngle(stream) {
  if (!stream || stream.length < 2) return 0;
  const dx = stream[1].x - stream[0].x;
  const dy = stream[1].y - stream[0].y;
  return (Math.atan2(dx, -dy) * 180) / Math.PI;
}

function resetFlood() {
  floodSim = createWaterSim(FLOOD_COLS, FLOOD_ROWS, FLOOD_CELL_SIZE);
  floodSim.pipeScale = FLOOD_PIPE_VISUAL_SCALE;
  buildFloodTerrain();
  const stream = getActiveMap().stream;
  if (stream && stream.length > 0) {
    setWaterSimStart(floodSim, stream[0].x, stream[0].y, getFloodPipeAngle(stream));
  }
  floodStreambedLayerDirty = true; // channel shape just changed (new map/run) -- repaint the cached layer once
}

function getFloodSourceRate(round) {
  return FLOOD_BASE_SOURCE_RATE * FLOOD_SOURCE_GROWTH_PER_ROUND ** (round - 1);
}

// Direct report: "make the water spawn from a pipe (a start, in the lab)
// only into the channel." This used to add water across every cell along
// the map's own spawn edge (a whole vertical line, ~25 source cells wide)
// -- physically nothing like a real source, and nothing like water-lab's
// own single pipe outlet either. Replaced with the exact same mechanic
// the lab uses: floodSim.start (set up in resetFlood(), below) plus
// engine.js's own pourWaterBrush() at the pipe's actual outlet point
// (getWaterStartOutlet(), water-depth-render.js) -- one small radius
// right where the stream's own channel begins, same as a lab map's own
// faucet pours into its own sculpted channel.
const FLOOD_PIPE_OUTLET_RADIUS = 10;

// Called once per update() tick (always a fixed 1/60s slice -- see
// game.js's own loop()). The pipe pours first (pourWaterBrush wakes
// whatever cells it touches for the flow step below), then water-lab's
// own stepWaterSim() handles every cell's surface-equalizing outflow
// (8-neighbor diagonal spread, several substeps per call -- see water-
// lab/engine.js's own header for why). Depth is re-clamped to
// FLOOD_CELL_MAX afterward -- see that constant's own comment for why
// Sand Castle keeps a ceiling water-lab's own engine doesn't impose by
// itself.
function updateFlood(deltaSeconds, round) {
  const outlet = getWaterStartOutlet(floodSim);
  if (outlet) pourWaterBrush(floodSim, outlet.x, outlet.y, FLOOD_PIPE_OUTLET_RADIUS, getFloodSourceRate(round), deltaSeconds);

  stepWaterSim(floodSim, deltaSeconds, WATER_FLOW_RATE_DEFAULT);

  const { depth } = floodSim;
  for (let i = 0; i < depth.length; i += 1) {
    if (depth[i] > FLOOD_CELL_MAX) depth[i] = FLOOD_CELL_MAX;
  }

  // Cosmetic only -- see updateWaterWaveField's own comment (engine.js).
  // Runs after the clamp above so a pour that got capped doesn't kick the
  // ripple harder than the water that's actually visible.
  updateWaterWaveField(floodSim);
}

// Every flood cell whose center falls within range of (x, y) -- shared by
// both the tower-drain and castle-damage calculations below so they agree
// on exactly what "in range of this point" means.
function getFloodCellsInRadius(x, y, radius) {
  const minCol = Math.max(0, Math.floor((x - radius) / FLOOD_CELL_SIZE));
  const maxCol = Math.min(FLOOD_COLS - 1, Math.floor((x + radius) / FLOOD_CELL_SIZE));
  const minRow = Math.max(0, Math.floor((y - radius) / FLOOD_CELL_SIZE));
  const maxRow = Math.min(FLOOD_ROWS - 1, Math.floor((y + radius) / FLOOD_CELL_SIZE));
  const cells = [];
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let col = minCol; col <= maxCol; col += 1) {
      const center = floodCellCenter(col, row);
      if (Math.hypot(center.x - x, center.y - y) <= radius) cells.push({ col, row });
    }
  }
  return cells;
}

// A tower's own damage/attackInterval stats become a drain-RATE budget
// (units/second, same "damage" meaning it always had) spread evenly
// across every cell currently in range -- so a tower doesn't get stronger
// for free just because more of its own range happens to be wet, and a
// tower with nothing to drain nearby (no water in range at all) correctly
// does nothing. Returns the amount actually removed (bounded by what was
// really there), which callers use to credit Shells 1-for-1 with real
// drainage, not a tower's theoretical max. Drained cells are woken so
// water-lab's own flow step notices the sudden depth drop and pulls more
// in from just outside the radius next tick, instead of leaving a hole
// nothing flows into until something else wakes it (same reason
// water-lab's own drainWaterEnd wakes every cell it touches).
function drainFloodInRadius(x, y, radius, drainPerSecond, deltaSeconds) {
  const cells = getFloodCellsInRadius(x, y, radius);
  if (cells.length === 0) return 0;
  // Direct report: "the crabs basically do no damage to the water... zero
  // effect." Root cause: the budget used to get divided across EVERY cell
  // in range, dry ones included -- harmless back when FLOOD_CELL_SIZE was
  // coarse enough that most of a tower's range circle was actually
  // channel, but shrinking the grid (previous commit) multiplied the cell
  // count in the same radius without multiplying how much of it is
  // actually wet, so the per-cell share (and therefore the total, since
  // dry cells contribute nothing) collapsed toward zero. Dividing across
  // only the cells that are actually wet keeps a tower's real total drain
  // capacity at drainPerSecond regardless of grid resolution or how much
  // of its range circle happens to be dry sand.
  const wetCells = cells.filter(({ col, row }) => floodSim.depth[floodIndex(col, row)] > 0);
  if (wetCells.length === 0) return 0;
  const perCellBudget = (drainPerSecond * deltaSeconds) / wetCells.length;
  let totalDrained = 0;
  wetCells.forEach(({ col, row }) => {
    const idx = floodIndex(col, row);
    const current = floodSim.depth[idx];
    const actual = Math.min(current, perCellBudget);
    floodSim.depth[idx] = current - actual;
    totalDrained += actual;
    wakeWaterCell(floodSim, col, row);
  });
  return totalDrained;
}

// The single wettest cell in range, in world coordinates -- purely
// cosmetic aiming (a draining Crab's claw-swing/shot points at whatever
// water it's actually draining, rather than a fixed direction); the real
// drain (updateTowerDrain, game.js) covers the tower's whole range, not
// just this one point. Returns null when nothing in range is wet at all,
// so a tower with no water nearby just doesn't fire or drain this tick.
function getWettestCellInRadius(x, y, radius) {
  const cells = getFloodCellsInRadius(x, y, radius);
  let best = null;
  let bestLevel = 0;
  cells.forEach(({ col, row }) => {
    const level = getFloodLevel(col, row);
    if (level > bestLevel) {
      bestLevel = level;
      best = floodCellCenter(col, row);
    }
  });
  return best;
}

// How much player health the castle loses this tick -- the sum of every
// excess-over-threshold unit across its own footprint (MAP_GOAL's own
// circle), so a castle surrounded by a deep flood bleeds fast while a
// lightly-splashed one barely notices, rather than either a flat per-leak
// hit or an all-or-nothing threshold. Purely a read -- the castle is a
// passive damage zone, never a sink (see this file's header comment);
// only a Crab tower's own drainFloodInRadius above ever removes water.
function getFloodGoalDamage(deltaSeconds) {
  if (!MAP_GOAL) return 0;
  const cells = getFloodCellsInRadius(MAP_GOAL.x, MAP_GOAL.y, MAP_GOAL.radius);
  let totalExcess = 0;
  cells.forEach(({ col, row }) => {
    const level = getFloodLevel(col, row);
    if (level > FLOOD_GOAL_DAMAGE_THRESHOLD) totalExcess += level - FLOOD_GOAL_DAMAGE_THRESHOLD;
  });
  return totalExcess * FLOOD_GOAL_DAMAGE_RATE * deltaSeconds;
}

// Darkest right along the stream's own centerline, fading out by
// FLOOD_CHANNEL_DEPTH -- so the carved channel reads as a visible dry
// streambed groove in the sand even before any water has reached a given
// stretch of it, not just wherever water currently happens to sit.
//
// Direct report: "everything is so blocky in the levels... we want the
// water to flow like water." This used to paint one overlapping circle
// per CELL (same per-cell-circle technique water-lab's own pool rendering
// moved away from a while ago, see paintWaterDepthLayer's own history) --
// floodChannelDepth is a smooth, continuously-varying field exactly like
// floodSim.depth is, so it gets the same fix: bilinearly sampled at every
// output PIXEL instead of bucketed per cell. Cached on its own offscreen
// layer and only repainted when the channel shape itself changes
// (floodStreambedLayerDirty, set in resetFlood()) rather than every frame
// -- unlike the water layer, this field never changes once a map loads.
let floodStreambedLayer = null;
let floodStreambedLayerCtx = null;
let floodStreambedLayerDirty = true;

// Direct report (reference clip attached): a wide, solid, dark wet-mud
// bank with a pale rim at its edge, not a faint tint. RIM_T is how much of
// the falloff (0 at the very edge, 1 at the channel's own deepest point)
// the pale-to-mud blend spans -- past it, it's flat FLOOD_STREAMBED_MUD_
// COLOR at FLOOD_STREAMBED_MAX_ALPHA, same as the reference's solid dirt.
const FLOOD_STREAMBED_RIM_T = 0.22;
const FLOOD_STREAMBED_DEEP_T = 0.6;
const FLOOD_STREAMBED_RIM_COLOR = [255, 214, 92];
const FLOOD_STREAMBED_MUD_COLOR = [83, 61, 38];
// Direct report: "clean brown land / grey seafloor" -- the deepest part
// of the channel (closest to its own centerline, also where water sits
// most often) crossfades on into this grey past FLOOD_STREAMBED_DEEP_T,
// same two-tone split water-lab's own drawWaterTopology uses between dry
// land and submerged seafloor, rather than solid mud everywhere under
// the water too.
const FLOOD_STREAMBED_DEEP_COLOR = [87, 90, 94];
const FLOOD_STREAMBED_MAX_ALPHA = 0.82;

function sampleFloodChannelDepth(col, row) {
  if (!isValidFloodCell(col, row)) return 0;
  return floodChannelDepth[floodIndex(col, row)];
}

function renderFloodStreambed(ctx) {
  if (!floodStreambedLayer) {
    floodStreambedLayer = document.createElement('canvas');
    floodStreambedLayer.width = FLOOD_COLS * FLOOD_CELL_SIZE;
    floodStreambedLayer.height = FLOOD_ROWS * FLOOD_CELL_SIZE;
    floodStreambedLayerCtx = floodStreambedLayer.getContext('2d');
  }
  if (floodStreambedLayerDirty) {
    const { width, height } = floodStreambedLayer;
    const imageData = floodStreambedLayerCtx.createImageData(width, height);
    const { data } = imageData;
    for (let py = 0; py < height; py += 1) {
      const fRow = py / FLOOD_CELL_SIZE - 0.5;
      const row0 = Math.floor(fRow);
      const rowT = fRow - row0;
      for (let px = 0; px < width; px += 1) {
        const fCol = px / FLOOD_CELL_SIZE - 0.5;
        const col0 = Math.floor(fCol);
        const colT = fCol - col0;
        const idx = (py * width + px) * 4;
        const d00 = sampleFloodChannelDepth(col0, row0);
        const d10 = sampleFloodChannelDepth(col0 + 1, row0);
        const d01 = sampleFloodChannelDepth(col0, row0 + 1);
        const d11 = sampleFloodChannelDepth(col0 + 1, row0 + 1);
        if (d00 <= 1 && d10 <= 1 && d01 <= 1 && d11 <= 1) {
          data[idx + 3] = 0;
          continue;
        }
        const depth = lerp(lerp(d00, d10, colT), lerp(d01, d11, colT), rowT);
        // Direct report (reference clip attached): a wide, solid wet-mud
        // bank on both sides of the water, with a lighter rim right where
        // it meets the dry ground -- this used to read as barely more
        // than a faint tint (alpha capped at 0.3) because it was tuned
        // when the whole channel was the one thing being compared against
        // water-lab's own (bank-less) look. A short rim band (t below
        // FLOOD_STREAMBED_RIM_T) blends up from a light sandy highlight
        // instead of jumping straight to full mud, same idea as the
        // reference's pale edge line; past that band it's solid dark mud.
        const t = Math.min(1, depth / FLOOD_CHANNEL_DEPTH);
        // Two distinct phases, not one continuous blend -- a continuous
        // lerp across the whole band made the rim fade in at the same low
        // alpha as everything else near the edge, reading as a smudge
        // rather than a highlight. Alpha ramps to full strength quickly
        // (within the rim band itself) so the rim color actually shows up
        // solid at FLOOD_STREAMBED_MAX_ALPHA, THEN color crossfades from
        // rim to mud over the following band while alpha just holds.
        const rimT = Math.min(1, t / FLOOD_STREAMBED_RIM_T);
        const colorT = Math.max(0, Math.min(1, (t - FLOOD_STREAMBED_RIM_T) / FLOOD_STREAMBED_RIM_T));
        const deepT = Math.max(0, Math.min(1, (t - FLOOD_STREAMBED_DEEP_T) / (1 - FLOOD_STREAMBED_DEEP_T)));
        const bandColor = [
          lerp(FLOOD_STREAMBED_RIM_COLOR[0], FLOOD_STREAMBED_MUD_COLOR[0], colorT),
          lerp(FLOOD_STREAMBED_RIM_COLOR[1], FLOOD_STREAMBED_MUD_COLOR[1], colorT),
          lerp(FLOOD_STREAMBED_RIM_COLOR[2], FLOOD_STREAMBED_MUD_COLOR[2], colorT),
        ];
        data[idx] = Math.round(lerp(bandColor[0], FLOOD_STREAMBED_DEEP_COLOR[0], deepT));
        data[idx + 1] = Math.round(lerp(bandColor[1], FLOOD_STREAMBED_DEEP_COLOR[1], deepT));
        data[idx + 2] = Math.round(lerp(bandColor[2], FLOOD_STREAMBED_DEEP_COLOR[2], deepT));
        data[idx + 3] = Math.round(rimT * FLOOD_STREAMBED_MAX_ALPHA * 255);
      }
    }
    floodStreambedLayerCtx.putImageData(imageData, 0, 0);
    floodStreambedLayerDirty = false;
  }
  ctx.drawImage(floodStreambedLayer, 0, 0);
}

// Direct report, comparing this to water-lab's own look: "that's not the
// same engine... I want literally the same code, modularized, that we
// used in the lab." This used to have its own separate 4-stop turquoise
// palette (FLOOD_DEPTH_TIERS) and its own bilinear-sampling loop, written
// independently of water-lab/render.js's version -- same SIMULATION
// underneath the whole time (floodSim is a real water-lab createWaterSim()
// object), but a visibly different paint job on top of it, which is
// exactly what read as "not the same engine" no matter how correct the
// physics underneath actually was. Now paints through water-depth-
// render.js's paintWaterDepthLayer() directly -- the SAME color ramp/
// alpha code the lab's own pages draw with, not a lookalike reimplementing
// the same idea.
//
// Still built on an offscreen layer (floodWaterLayer below), composited
// onto the main canvas with ONE ctx.drawImage, rather than water-lab's own
// technique of writing straight into the main canvas' ImageData: this
// game's background under the water (sand, driftwood, map decor) isn't a
// simple formula the way water-lab's flat elevation palette is, so there's
// no way to recompute what's already there to blend into without reading
// it back -- and reading the canvas back is exactly what water-lab's OWN
// tainted-canvas SecurityError report was about (any same-origin image
// drawn via file:// can mark a canvas as unreadable forever). drawImage
// only ever WRITES to the main canvas, which is always allowed regardless
// of taint, so this is immune to that failure mode even if something
// elsewhere in the game ever trips it.
//
// FLOOD_MAX_DISPLAY_DEPTH is the one Sand-Castle-specific knob left here --
// a pure cosmetic calibration (see water-depth-render.js's own
// waterDepthColor comment), picked so a puddle around FLOOD_GOAL_DAMAGE_
// THRESHOLD (25, where the castle starts actually taking damage) reads as
// meaningfully darker than a shallow one, not a hard physics parameter.
const FLOOD_MAX_DISPLAY_DEPTH = 40;

let floodWaterLayer = null;
let floodWaterLayerCtx = null;

// Direct report: "not sure why everything is so blocky... we want the
// water to flow like... well... water." The per-cell circle stamping
// (old renderFloodStreambed/foam system, removed above) was the main
// culprit, but FLOOD_CELL_SIZE (20px) is still far coarser than water-
// lab's own default (6px -- see water-lab/sim.js), so a diagonal channel
// edge still traces a visible staircase one grid step at a time no
// matter how smoothly the colors in between are interpolated. Shrinking
// the grid to match would also shrink the pipe sprite (its size is tied
// to sim.cellSize, water-depth-render.js's own getWaterPipeGeometry) and
// slow down how fast water reaches the castle (confirmed by a direct
// before/after sim test) -- a cell-size change ripples into balance and
// art, not just smoothness. A cheap blur on just these two composited
// layers softens that staircase into a soft gradient instead, at zero
// simulation cost and with nothing else to retune.
const FLOOD_RENDER_BLUR = '3px';

function renderFlood(ctx) {
  ctx.save();
  ctx.filter = `blur(${FLOOD_RENDER_BLUR})`;
  renderFloodStreambed(ctx);

  if (!floodWaterLayer) {
    floodWaterLayer = document.createElement('canvas');
    floodWaterLayer.width = FLOOD_COLS * FLOOD_CELL_SIZE;
    floodWaterLayer.height = FLOOD_ROWS * FLOOD_CELL_SIZE;
    floodWaterLayerCtx = floodWaterLayer.getContext('2d');
  }
  const { width, height } = floodWaterLayer;
  const imageData = floodWaterLayerCtx.createImageData(width, height);
  paintWaterDepthLayer(imageData, floodSim, FLOOD_MAX_DISPLAY_DEPTH);
  floodWaterLayerCtx.putImageData(imageData, 0, 0);
  ctx.drawImage(floodWaterLayer, 0, 0);

  ctx.filter = 'none';
  drawWaterStart(ctx, floodSim);
  ctx.restore();
}
