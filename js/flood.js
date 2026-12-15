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

const FLOOD_CELL_SIZE = 20;
const FLOOD_COLS = Math.ceil(MAP_WORLD_WIDTH / FLOOD_CELL_SIZE);
const FLOOD_ROWS = Math.ceil(MAP_WORLD_HEIGHT / FLOOD_CELL_SIZE);
// water-lab's own depth is intentionally unclamped (a pool can keep
// getting deeper). Sand Castle's tuned damage numbers
// (FLOOD_GOAL_DAMAGE_THRESHOLD) and render tiers (FLOOD_DEPTH_TIERS'
// `min` fractions) both assume the old 0..100 ceiling, so updateFlood()
// re-clamps depth to it every tick -- the same "danger can only climb so
// high" ceiling the original tier-capped level always had.
const FLOOD_CELL_MAX = 100;

// Terrain heightmap shape (see buildFloodTerrain()): how much lower the
// stream's own channel floor is than the surrounding high ground, how
// wide (px) that depression reaches before leveling off, and how much the
// map overall tilts from the shore down toward the castle (so even a
// spillover outside the channel still generally trends toward the
// castle, not just sideways).
const FLOOD_CHANNEL_DEPTH = 60;
const FLOOD_CHANNEL_WIDTH = 50;
const FLOOD_GLOBAL_TILT = 30;

// Direct report: "it's still using the old engine... update this to use
// the new water physics engine" -- stepWaterSim itself has been the
// water-lab engine since the Sand Castle rework (see this file's own
// header), but buildFloodTerrain's channel was a perfectly smooth
// analytic bowl (same parabolic cross-section at every point along the
// stream, levelling into a flat tilted shore) -- there's no unevenness
// for real flow physics to actually act on, so it fills as one uniform
// flat band no matter how good the underlying sim is. This is what water-
// lab's own sculpted maps have that this formula-built one didn't: gentle
// natural bumps and dips, so the channel floor has its own shallow/deep
// spots and the banks aren't flat sand, and water pools unevenly and
// finds its own level like it does on a hand-sculpted water-lab terrain.
const FLOOD_CHANNEL_NOISE_STRENGTH = 0.4; // channel floor depth varies +-40% of its formula value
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

// Builds the flood's own terrain heightmap and obstacle mask -- see this
// file's header comment for the overall shape. Two additive height
// components: a shallow, smooth-walled valley carved along the active
// map's own `stream` polyline (SAND_CASTLE_STREAM, map.js) -- lower at the
// stream's own centerline, leveling off to 0 beyond FLOOD_CHANNEL_WIDTH --
// plus a gentle overall tilt from the shore (x=0) down toward the castle's
// own x position, so a spillover outside the channel still generally
// trends toward the castle instead of just sideways. A map with no
// `stream` of its own (only Archery Range right now, which never runs the
// flood at all) gets flat terrain -- every height stays 0, same as before
// this heightmap existed.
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
  const goal = MAP_GOAL;
  const tiltSpan = goal ? Math.max(1, goal.x) : MAP_WORLD_WIDTH;
  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      const { x, y } = floodCellCenter(col, row);
      const idx = floodIndex(col, row);
      const noise = floodTerrainNoise(x, y);
      let channelDepth = 0;
      if (hasStream) {
        const dist = distanceToPolyline(x, y, stream);
        const falloff = Math.max(0, 1 - dist / FLOOD_CHANNEL_WIDTH);
        channelDepth = Math.max(0, FLOOD_CHANNEL_DEPTH * falloff * falloff * (1 + noise * FLOOD_CHANNEL_NOISE_STRENGTH));
      }
      const tilt = hasStream ? FLOOD_GLOBAL_TILT * Math.min(1, x / tiltSpan) : 0;
      floodChannelDepth[idx] = channelDepth;
      floodSim.terrain[idx] = -tilt - channelDepth + noise * FLOOD_BANK_NOISE_AMPLITUDE;
      floodSim.blocked[idx] = isPointInObstacle(x, y) ? 1 : 0;
    }
  }
}

function getFloodTerrainHeight(col, row) {
  return floodSim.terrain[floodIndex(col, row)];
}

function resetFlood() {
  floodSim = createWaterSim(FLOOD_COLS, FLOOD_ROWS, FLOOD_CELL_SIZE);
  buildFloodTerrain();
}

function getFloodSourceRate(round) {
  return FLOOD_BASE_SOURCE_RATE * FLOOD_SOURCE_GROWTH_PER_ROUND ** (round - 1);
}

// The map's own spawn edge (a vertical segment, same shape every map's
// SPAWN_EDGE already is -- see ARCHERY_SPAWN_EDGE/SAND_CASTLE_SPAWN_EDGE)
// expressed as source cells along its own column.
function getFloodSourceCells() {
  const edge = getActiveMap().spawnEdge;
  if (!edge) return [];
  const col = Math.max(0, Math.floor(edge.x1 / FLOOD_CELL_SIZE));
  const rowStart = Math.floor(Math.min(edge.y1, edge.y2) / FLOOD_CELL_SIZE);
  const rowEnd = Math.floor(Math.max(edge.y1, edge.y2) / FLOOD_CELL_SIZE);
  const cells = [];
  for (let row = rowStart; row <= rowEnd; row += 1) {
    if (isValidFloodCell(col, row) && !isFloodCellBlocked(col, row)) cells.push({ col, row });
  }
  return cells;
}

// Called once per update() tick (always a fixed 1/60s slice -- see
// game.js's own loop()). Source cells fill first (addWaterAtCell wakes
// them for the flow step below), then water-lab's own stepWaterSim()
// handles every cell's surface-equalizing outflow (8-neighbor diagonal
// spread, several substeps per call -- see water-lab/engine.js's own
// header for why). Depth is re-clamped to FLOOD_CELL_MAX afterward -- see
// that constant's own comment for why Sand Castle keeps a ceiling water-
// lab's own engine doesn't impose by itself.
function updateFlood(deltaSeconds, round) {
  const sourceCells = getFloodSourceCells();
  if (sourceCells.length > 0) {
    const perCellRate = getFloodSourceRate(round) / sourceCells.length;
    sourceCells.forEach(({ col, row }) => {
      addWaterAtCell(floodSim, col, row, perCellRate * deltaSeconds);
    });
  }

  stepWaterSim(floodSim, deltaSeconds, WATER_FLOW_RATE_DEFAULT);

  const { depth } = floodSim;
  for (let i = 0; i < depth.length; i += 1) {
    if (depth[i] > FLOOD_CELL_MAX) depth[i] = FLOOD_CELL_MAX;
  }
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
  const perCellBudget = (drainPerSecond * deltaSeconds) / cells.length;
  let totalDrained = 0;
  cells.forEach(({ col, row }) => {
    const idx = floodIndex(col, row);
    const current = floodSim.depth[idx];
    const actual = Math.min(current, perCellBudget);
    if (actual <= 0) return;
    floodSim.depth[idx] = current - actual;
    totalDrained += actual;
    wakeWaterCell(floodSim, col, row);
  });
  return totalDrained;
}

// The single wettest cell in range, in world coordinates -- used purely
// for cosmetic aiming (a draining Crab's claw-swing animation points at
// whatever water it's actually draining, rather than a fixed direction),
// not by the drain math itself (drainFloodInRadius above already treats
// every cell in range uniformly). Returns null when nothing in range is
// wet at all, so a tower with no water nearby just doesn't animate.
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
function renderFloodStreambed(ctx) {
  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      const depth = floodChannelDepth[floodIndex(col, row)];
      if (depth <= 1) continue;
      const { x, y } = floodCellCenter(col, row);
      const alpha = Math.min(0.3, (depth / FLOOD_CHANNEL_DEPTH) * 0.3);
      ctx.fillStyle = `rgba(90, 70, 40, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, FLOOD_CELL_SIZE * 0.68, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// Depth tiers, shallowest to deepest -- each tier's own color, reached
// once a cell's fill fraction clears `min`. Direct follow-up request
// ("make waves look like these" [reference photo: aerial tropical surf --
// bright turquoise shallows fading to a darker teal deep water, breaking
// in lacy white foam]) retuned these from the previous muted ocean-blue
// palette to a turquoise one to match.
const FLOOD_DEPTH_TIERS = [
  { min: 0, color: '120, 211, 197' },
  { min: 0.25, color: '72, 182, 184' },
  { min: 0.55, color: '38, 139, 158' },
  { min: 0.8, color: '18, 92, 120' },
];

// Deterministic per-call hash -> [0, 1), seeded by 3 small integers (a
// leading-edge cell's own index in this frame's list, which fleck of that
// cell this is, and a salt to decorrelate angle/distance/radius draws
// that would otherwise all land on the same value for the same (i, s)).
// Stable frame to frame for the same inputs (no Math.random) -- the lacy
// foam scatter below only moves because `shimmer` nudges the angle, not
// because it's re-randomized every frame, so it doesn't flicker.
function floodFoamHash(i, s, salt) {
  let h = (i * 374761393 + s * 668265263 + salt * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

// How many small foam flecks get scattered around each leading-edge cell
// (see renderFlood's own lacy-scatter pass) -- the reference photo's foam
// reads as a web of thin swirling tendrils, not a clean band, so this
// layer exists purely to break the main foam blob's own clean circular
// edge up into something irregular.
const FLOOD_FOAM_FLECKS_PER_CELL = 4;

// The 8 directions a leading-edge cell's own "am I bordering a much drier
// neighbor" check below scans -- matches water-lab/engine.js's own
// WATER_NEIGHBOR_OFFSETS (diagonals included) so the foam line traces the
// flood's real spread shape, not just its 4-neighbor silhouette.
const FLOOD_RENDER_NEIGHBOR_OFFSETS = [
  { dc: -1, dr: 0 },
  { dc: 1, dr: 0 },
  { dc: 0, dr: -1 },
  { dc: 0, dr: 1 },
  { dc: -1, dr: -1 },
  { dc: 1, dr: -1 },
  { dc: -1, dr: 1 },
  { dc: 1, dr: 1 },
];

// Direct report, comparing this to water-lab's own (since-fixed) render:
// "the water doesn't behave like the water lab." This used to bucket
// cells into FLOOD_DEPTH_TIERS (4 discrete bands) and batch each band's
// circles into one Path2D fill -- exactly the technique water-lab/
// render.js's own drawWaterDepth had before its "why is the water
// round?? ... looks horrible" bullseye-ring fix (see that file's own
// history): a radially-symmetric pool buckets into a visible target
// pattern, and with only 4 bands here (vs water-lab's old 16) the
// stepping was even coarser. Ported the same fix: depth is bilinearly
// interpolated at every output PIXEL instead of bucketed per cell, giving
// a continuous (unbanded) color/alpha gradient across FLOOD_DEPTH_TIERS'
// own color stops.
//
// Built on an offscreen layer (floodWaterLayer below), composited onto
// the main canvas with ONE ctx.drawImage, rather than water-lab's own
// technique of writing straight into the main canvas' ImageData: this
// game's background under the water (sand, driftwood, map decor) isn't
// a simple formula the way water-lab's flat elevation palette is, so
// there's no way to recompute what's already there to blend into without
// reading it back -- and reading the canvas back is exactly what water-
// lab's OWN tainted-canvas SecurityError report was about (any same-
// origin image drawn via file:// can mark a canvas as unreadable
// forever). drawImage only ever WRITES to the main canvas, which is
// always allowed regardless of taint, so this is immune to that failure
// mode even if something elsewhere in the game ever trips it.
//
// Leading-edge foam detection (a wet cell bordering a much drier one)
// stays cell-based, in its own loop now instead of piggybacked on the
// old per-tier loop -- unchanged logic, just no longer needs "only the
// deepest tier" bookkeeping since there's only one pass over the grid.
// The foam itself keeps drawing straight onto the main canvas via Path2D,
// same as before; it was never part of the banding problem.
let floodWaterLayer = null;
let floodWaterLayerCtx = null;

function floodWaterColorForFill(fill, shimmer) {
  const t = Math.max(0, Math.min(1, fill));
  let i = 0;
  while (i < FLOOD_DEPTH_TIERS.length - 1 && t >= FLOOD_DEPTH_TIERS[i + 1].min) i += 1;
  const a = FLOOD_DEPTH_TIERS[i];
  const b = FLOOD_DEPTH_TIERS[Math.min(i + 1, FLOOD_DEPTH_TIERS.length - 1)];
  const localT = a === b ? 1 : Math.max(0, Math.min(1, (t - a.min) / (b.min - a.min)));
  const colorA = a.color.split(',').map(Number);
  const colorB = b.color.split(',').map(Number);
  const r = Math.round(lerp(colorA[0], colorB[0], localT));
  const g = Math.round(lerp(colorA[1], colorB[1], localT));
  const bch = Math.round(lerp(colorA[2], colorB[2], localT));
  const alpha = Math.max(0.15, Math.min(0.95, 0.5 + t * 0.45 + shimmer)); // continuous version of the old 0.5 + tierIndex*0.16 steps
  return [r, g, bch, alpha];
}

function sampleFloodDepth(col, row) {
  if (!isValidFloodCell(col, row)) return 0;
  return floodSim.depth[floodIndex(col, row)];
}

function renderFlood(ctx) {
  ctx.save();
  renderFloodStreambed(ctx);

  const shimmer = Math.sin(animationTime * 1.6) * 0.07;
  const { depth } = floodSim;

  if (!floodWaterLayer) {
    floodWaterLayer = document.createElement('canvas');
    floodWaterLayer.width = FLOOD_COLS * FLOOD_CELL_SIZE;
    floodWaterLayer.height = FLOOD_ROWS * FLOOD_CELL_SIZE;
    floodWaterLayerCtx = floodWaterLayer.getContext('2d');
  }
  const { width, height } = floodWaterLayer;
  const imageData = floodWaterLayerCtx.createImageData(width, height);
  const { data } = imageData;

  for (let py = 0; py < height; py += 1) {
    const fRow = py / FLOOD_CELL_SIZE - 0.5; // pixel center in cell-space, offset so cell centers land on integers
    const row0 = Math.floor(fRow);
    const rowT = fRow - row0;
    for (let px = 0; px < width; px += 1) {
      const fCol = px / FLOOD_CELL_SIZE - 0.5;
      const col0 = Math.floor(fCol);
      const colT = fCol - col0;

      const d00 = sampleFloodDepth(col0, row0);
      const d10 = sampleFloodDepth(col0 + 1, row0);
      const d01 = sampleFloodDepth(col0, row0 + 1);
      const d11 = sampleFloodDepth(col0 + 1, row0 + 1);
      if (d00 <= 1 && d10 <= 1 && d01 <= 1 && d11 <= 1) continue; // all 4 corners dry -- any point between them must be too
      const level = lerp(lerp(d00, d10, colT), lerp(d01, d11, colT), rowT);
      if (level <= 1) continue;

      const [r, g, b, alpha] = floodWaterColorForFill(level / FLOOD_CELL_MAX, shimmer);
      const idx = (py * width + px) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  floodWaterLayerCtx.putImageData(imageData, 0, 0);
  ctx.drawImage(floodWaterLayer, 0, 0);

  const leadingEdgeCells = [];
  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      const level = depth[floodIndex(col, row)];
      if (level <= 1) continue;
      for (let i = 0; i < FLOOD_RENDER_NEIGHBOR_OFFSETS.length; i += 1) {
        const nCol = col + FLOOD_RENDER_NEIGHBOR_OFFSETS[i].dc;
        const nRow = row + FLOOD_RENDER_NEIGHBOR_OFFSETS[i].dr;
        if (!isValidFloodCell(nCol, nRow)) continue;
        if (level - depth[floodIndex(nCol, nRow)] > FLOOD_CELL_MAX * 0.12) {
          const { x, y } = floodCellCenter(col, row);
          leadingEdgeCells.push({ x, y });
          break;
        }
      }
    }
  }

  if (leadingEdgeCells.length) {
    // Core foam band -- same single-path-per-layer treatment as the depth
    // tiers above, just tighter than before so the lacy scatter layer
    // below reads as texture on top of it rather than getting swallowed.
    ctx.beginPath();
    leadingEdgeCells.forEach(({ x, y }) => {
      ctx.moveTo(x + FLOOD_CELL_SIZE * 0.3, y);
      ctx.arc(x, y, FLOOD_CELL_SIZE * 0.3, 0, Math.PI * 2);
    });
    const foamAlpha = Math.max(0.35, Math.min(0.8, 0.6 + shimmer * 1.5));
    ctx.fillStyle = `rgba(255, 255, 255, ${foamAlpha})`;
    ctx.fill();

    // Lacy scatter -- a handful of small, irregularly placed/sized blobs
    // fanned out around each leading-edge cell, breaking its own clean
    // circular edge into something closer to the reference photo's web of
    // thin swirling foam tendrils. `shimmer` rotates the whole scatter
    // slowly so it reads as drifting, not static dots.
    ctx.beginPath();
    leadingEdgeCells.forEach(({ x, y }, i) => {
      for (let s = 0; s < FLOOD_FOAM_FLECKS_PER_CELL; s += 1) {
        const angle = floodFoamHash(i, s, 1) * Math.PI * 2 + shimmer * 2;
        const dist = (0.35 + floodFoamHash(i, s, 2) * 0.95) * FLOOD_CELL_SIZE;
        const flRadius = (0.1 + floodFoamHash(i, s, 3) * 0.22) * FLOOD_CELL_SIZE;
        const fx = x + Math.cos(angle) * dist;
        const fy = y + Math.sin(angle) * dist;
        ctx.moveTo(fx + flRadius, fy);
        ctx.arc(fx, fy, flRadius, 0, Math.PI * 2);
      }
    });
    const laceAlpha = Math.max(0.2, Math.min(0.55, 0.38 + shimmer));
    ctx.fillStyle = `rgba(255, 255, 255, ${laceAlpha})`;
    ctx.fill();
  }

  ctx.restore();
}
