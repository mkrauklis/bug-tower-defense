// Water Lab -- standalone prototype for a pixel/voxel-grid water engine,
// built to eventually replace js/flood.js's coarser tier-based render (see
// direct request: "the water simulation is pretty meh... create a 2d water
// simulation but with depth... topology like a topo map... water flows
// from high to low elevation and as it piles up on itself it gets deeper
// and darker"). This file is the simulation core ONLY -- no canvas, no
// DOM, no game.js/flood.js globals -- specifically so it can later be
// dropped into the real game as-is, the same way a sim object here is
// just plain data any caller can step/query/mutate.
//
// Researched (not copied) before building this: write-ups on falling-sand
// liquid cellular automata agree on two things worth keeping -- (1) store
// a continuous fill LEVEL per cell rather than discrete sand-style
// particles, and compute every cell's proposed transfer from one
// start-of-tick snapshot before applying any of them (otherwise water can
// "double move" through a cell in the same tick, the classic CA liquid
// bug); and (2) a surface-height model (terrain + water, not just raw
// water level) is what gives you correct pressure/hydrostatic behavior
// (water piling up over a dip and spilling over a lip) for free, instead
// of needing a bolted-on "pressure" pass. js/flood.js already independently
// landed on exactly that shape (see its own header comment) and it works
// well in the real game, so the flow rule below is the same core idea,
// just reworked as a reusable, DOM-free engine: continuous (unclamped)
// depth instead of a hard FLOOD_CELL_MAX tier ceiling (so pools can
// genuinely get deeper, not just "more full"), and an explicit
// active-cell/"sleep" list (the other half of what every falling-sand
// engine needs to stay fast without a GPU: don't re-examine a cell that
// has already settled) instead of a flat whole-grid scan every tick.
//
// Grid note: cell SIZE (world px per cell) is a parameter, not a
// constant, per direct request ("make it configurable") -- createWaterSim
// takes cols/rows/cellSize however the caller wants them; nothing in here
// assumes a fixed resolution.

// flood.js uses 0.6 at this same spot in its own flow formula, but that's
// tuned for a multi-minute tower-defense round pacing it, not an
// interactive toy someone is actively watching for tens of seconds --
// bumped here so the Water Lab's own default actually looks like it's
// flowing downhill (a gentle slope's cell-to-cell surface gap is tiny,
// so the per-tick transfer needs a much bigger rate constant than
// flood.js ever needed to still add up to visible motion within a few
// seconds, not several minutes). Direct report: "the water needs to even
// out much faster, I shouldn't be able to make a pile of water" --
// confirmed directly (pouring continuously at one point on flat ground
// for 10s held a standing mound: 8.6 deep at the pour point, 1.7 ten
// cells away). Diagnosed as the rate constant itself being far below
// where equalizeFactor (see stepWaterSim) actually saturates at its own
// oscillation-safety ceiling -- at the old default of 20, equalizeFactor
// never got anywhere near that ceiling at all, so there was slack left
// on the table that raising this constant alone (with WATER_SUBSTEPS_PER_TICK,
// below) can safely use: equalizeFactor is still clamped to the exact
// same WATER_EQUALIZE_FACTOR_MAX regardless of how high `rate` is
// pushed, so this cannot reintroduce the oscillation that constant
// guards against -- verified directly (same flat-pour oscillation probe
// that found the original ceiling, re-run at this rate, still settles
// to 0 active cells every time). 200 is high enough that equalizeFactor
// saturates at its ceiling well before a typical frame's deltaSeconds,
// so the ceiling (not this constant) is what actually governs flow
// speed in practice now.
const WATER_FLOW_RATE_DEFAULT = 200;
// Hard ceiling on equalizeFactor (see stepWaterSim) regardless of how high
// `rate` is pushed -- found empirically: this scheme updates every active
// cell from one shared start-of-tick snapshot (Jacobi-style), and above
// ~0.5 a flat test map stopped converging at all and instead locked into
// a permanent tick-to-tick checkerboard oscillation (full depth one tick,
// zero the next, forever -- every cell stuck "active"). 0.4 keeps a
// comfortable margin below that boundary even when a lagged frame's
// clamped dt pushes `rate * deltaSeconds` higher than usual.
const WATER_EQUALIZE_FACTOR_MAX = 0.4;
const WATER_MIN_DEPTH = 0.01;        // below this, a cell reads as dry for simulation purposes
const WATER_FLOW_EPSILON = 1e-6;     // filters true floating-point noise only -- NOT a "is this still worth simulating" threshold, see WATER_SETTLE_HEIGHT_EPSILON
// A neighbor pair whose SURFACE heights differ by less than this is
// treated as already level -- no transfer, and neither cell gets woken
// over this pair. This has to be a height-gap threshold, not a
// transferred-flow-amount threshold: a flow-amount cutoff conflates "this
// pair is basically equal" with "the flow-rate slider happens to make
// this tick's share tiny", and the latter is true for every thin,
// slow-spreading sheet long before it's actually level with its drier
// neighbor -- that was the bug behind water visibly stalling instead of
// spreading out to an even surface.
const WATER_SETTLE_HEIGHT_EPSILON = 0.01;

const WATER_TOPO_MIN_HEIGHT = -120;
const WATER_TOPO_MAX_HEIGHT = 120;

// Direct report: "the water is spreading in a diagonal, not in a
// radius." Root cause: only the 4 cardinal neighbors were ever
// candidates for a transfer, so information could only ever hop
// N/S/E/W -- a point source's flood frontier is exactly the set of
// cells reachable within N cardinal hops, which is a DIAMOND (Manhattan
// distance), not a circle, no matter how the per-hop amount is tuned.
// Adding the 4 diagonals turns that into an octagon close enough to
// read as round. `w` is each offset's own weight on the transfer
// amount below: a diagonal neighbor's cell center is cellSize*sqrt(2)
// away, not cellSize, so without correcting for that a diagonal pair
// would equalize just as fast per tick as a cardinal one despite being
// ~41% farther apart -- physically, equalizing a bigger gap in the same
// time means a faster rate, which would make the diagonal directions
// spread EVEN FASTER than cardinal ones instead of fixing the bias.
// 1/sqrt(2) scales each diagonal transfer down to the same per-distance
// rate as a cardinal one.
const WATER_NEIGHBOR_OFFSETS = [
  { dc: -1, dr: 0, w: 1 },
  { dc: 1, dr: 0, w: 1 },
  { dc: 0, dr: -1, w: 1 },
  { dc: 0, dr: 1, w: 1 },
  { dc: -1, dr: -1, w: Math.SQRT1_2 },
  { dc: 1, dr: -1, w: Math.SQRT1_2 },
  { dc: -1, dr: 1, w: Math.SQRT1_2 },
  { dc: 1, dr: 1, w: Math.SQRT1_2 },
];

// Same mulberry32 generator js/random.js uses elsewhere in this project
// (kept as its own copy here, not a shared <script> include, since this
// whole folder is a standalone lab that doesn't load the real game's
// files) -- small, fast, reproducible from a seed.
function waterLabCreateRandom(seed) {
  let state = seed >>> 0;
  return function random() {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createWaterSim(cols, rows, cellSize) {
  const size = cols * rows;
  return {
    cols,
    rows,
    cellSize,
    terrain: new Float32Array(size),  // fixed elevation -- edited by the level editor's pile/shovel tools
    blocked: new Uint8Array(size),    // 1 = impassable (future obstacle support -- unused by the lab UI today, kept so this engine is already obstacle-ready for the real game)
    depth: new Float32Array(size),    // current water depth, unclamped (no tier ceiling -- a pool can keep getting deeper)
    delta: new Float32Array(size),    // this tick's scratch transfer buffer (double-buffered against `depth` -- see stepWaterSim)
    // Cosmetic wave/ripple overlay -- see updateWaterWaveField's own
    // comment. waveA/waveB are the two-buffer ripple's height history
    // (swapped every update, never both "current" at once); prevDepthForWave
    // is last update's depth snapshot, diffed against the live depth each
    // call to find out where/how hard to kick the ripple. None of these
    // three are read by anything gameplay-authoritative -- only by
    // rendering.
    waveA: new Float32Array(size),
    waveB: new Float32Array(size),
    prevDepthForWave: new Float32Array(size),
    // Active-cell bookkeeping: only cells in `activeList` are examined for
    // outflow each tick. `activeFlags`/`nextActiveFlags` exist purely to
    // dedupe pushes into the matching list in O(1); both pairs get
    // recycled tick to tick (see stepWaterSim) rather than reallocated.
    activeFlags: new Uint8Array(size),
    activeList: [],
    nextActiveFlags: new Uint8Array(size),
    nextActiveList: [],
    // Per-tick scratch dedup for `delta` writes (see stepWaterSim's
    // `touch()`) -- a typed array reused every tick, not reallocated,
    // same "clear only what you set" trick as activeFlags below.
    touchedFlags: new Uint8Array(size),
    // Level-design markers (direct request: "place a start and end... the
    // start will be a pipe that connects to the closest wall and the end
    // will be a sand castle... a radius for the water to damage it").
    // Both null until placed; see setWaterSimStart/setWaterSimEnd. Neither
    // affects the simulation on its own -- they're just saved/loaded with
    // the topology and read by the page glue to auto-pour from the start
    // and measure flood depth at the end, same "engine has no opinion
    // about how it's driven" separation as everything else here.
    start: null, // { x, y, wallX, wallY, side } -- side is which of the 4 edges it routes to
    end: null,   // { x, y, radius }
  };
}

// Generic linear interpolation -- shared by render.js (color ramps) and
// presets.js (terrain shaping), kept here since it's the one math helper
// both need and this file loads first.
function lerp(a, b, t) {
  return a + (b - a) * t;
}

function waterCellIndex(sim, col, row) {
  return row * sim.cols + col;
}

function waterInBounds(sim, col, row) {
  return col >= 0 && col < sim.cols && row >= 0 && row < sim.rows;
}

function worldToWaterCell(sim, x, y) {
  return { col: Math.floor(x / sim.cellSize), row: Math.floor(y / sim.cellSize) };
}

function waterCellCenter(sim, col, row) {
  return { x: col * sim.cellSize + sim.cellSize / 2, y: row * sim.cellSize + sim.cellSize / 2 };
}

function getWaterDepth(sim, col, row) {
  if (!waterInBounds(sim, col, row)) return 0;
  return sim.depth[waterCellIndex(sim, col, row)];
}

function getTerrainHeight(sim, col, row) {
  if (!waterInBounds(sim, col, row)) return 0;
  return sim.terrain[waterCellIndex(sim, col, row)];
}

function setTerrainHeight(sim, col, row, height) {
  if (!waterInBounds(sim, col, row)) return;
  const clamped = Math.max(WATER_TOPO_MIN_HEIGHT, Math.min(WATER_TOPO_MAX_HEIGHT, height));
  sim.terrain[waterCellIndex(sim, col, row)] = clamped;
}

function fillFlatTerrain(sim, height) {
  sim.terrain.fill(height || 0);
}

// Direct report: "make sure the water that's left behind evaporates
// quickly. E.g. a splash of water should be gone in 10s." -- water-lab is
// a testing tool, not the real game: js/flood.js never calls this, since
// its own siege mechanic needs water to accumulate over many rounds, not
// vanish on its own. This is a separate, opt-in pass only the lab's own
// editor/sim page loops call every frame. Proportional (half-life) decay
// rather than a flat per-second subtraction, so it scales down gracefully
// as a puddle thins instead of cutting off abruptly or going negative.
// Scans the WHOLE grid (not just stepWaterSim's own active-cell list)
// because a puddle that's fully settled and gone quiet still needs to
// keep shrinking even though nothing else is touching it.
//
// 15s, not something closer to 10s outright: for a thin, free-to-spread
// splash, ordinary flow (stepWaterSim thinning it out across the terrain)
// already does nearly all the work of making it visually vanish within a
// couple of seconds on its own -- a much shorter half-life "worked" too,
// but a sustained pour INTO A BASIN (the pipe-fed test pond this same
// page exists to test) has nowhere to spread thin, so evaporation is
// fighting inflow directly there, and a short half-life caps that pond's
// equilibrium volume far too low for the castle-flooding test to mean
// anything (measured: half-life 2s left only ~1400 of 15000 units
// poured over 30s). 15s still clears a splash within the requested
// window (measured: peak depth down to ~0.2-0.4, already visually flat,
// well before 10s) while leaving a 500/s pour's 30s equilibrium around
// 8000+ units -- plenty to still threaten a castle in a real test.
const WATER_EVAPORATION_HALF_LIFE = 15; // seconds for a cell's own depth to halve
function evaporateWater(sim, deltaSeconds) {
  const decay = 0.5 ** (deltaSeconds / WATER_EVAPORATION_HALF_LIFE);
  for (let i = 0; i < sim.depth.length; i += 1) {
    if (sim.depth[i] <= WATER_MIN_DEPTH) continue;
    const next = sim.depth[i] * decay;
    sim.depth[i] = next <= WATER_MIN_DEPTH ? 0 : next;
  }
}

function resetWater(sim) {
  sim.depth.fill(0);
  sim.delta.fill(0);
  sim.touchedFlags.fill(0);
  sim.activeFlags.fill(0);
  sim.activeList.length = 0;
  sim.nextActiveFlags.fill(0);
  sim.nextActiveList.length = 0;
  sim.waveA.fill(0);
  sim.waveB.fill(0);
  sim.prevDepthForWave.fill(0);
}

// Marks a cell as needing consideration on the NEXT call to
// stepWaterSim -- the only way a cell re-enters the active set once it's
// gone quiet. Safe to call from outside the sim (a faucet adding water,
// the editor repainting terrain under standing water) as well as from
// stepWaterSim's own neighbor-wake logic.
function wakeWaterCell(sim, col, row) {
  if (!waterInBounds(sim, col, row)) return;
  const idx = waterCellIndex(sim, col, row);
  if (!sim.nextActiveFlags[idx]) {
    sim.nextActiveFlags[idx] = 1;
    sim.nextActiveList.push(idx);
  }
}

function addWaterAtCell(sim, col, row, amount) {
  if (!waterInBounds(sim, col, row) || amount <= 0) return;
  const idx = waterCellIndex(sim, col, row);
  if (sim.blocked[idx]) return;
  sim.depth[idx] += amount;
  wakeWaterCell(sim, col, row);
}

// Pours `amountPerSecond * deltaSeconds` total (not per-cell -- see the
// weight normalization below) across every cell within `radiusPx` of
// (x, y), weighted by a squared radial falloff so the center of the
// faucet gets more than the rim. Normalizing by the total weight keeps
// the overall pour rate consistent regardless of brush size, so a
// "flow rate" slider in the UI means the same thing at any brush radius.
function pourWaterBrush(sim, x, y, radiusPx, amountPerSecond, deltaSeconds) {
  const totalAmount = amountPerSecond * deltaSeconds;
  if (totalAmount <= 0) return;
  const { col: centerCol, row: centerRow } = worldToWaterCell(sim, x, y);
  const radiusCells = Math.max(1, Math.ceil(radiusPx / sim.cellSize));
  const targets = [];
  let totalWeight = 0;
  for (let dRow = -radiusCells; dRow <= radiusCells; dRow += 1) {
    for (let dCol = -radiusCells; dCol <= radiusCells; dCol += 1) {
      const col = centerCol + dCol;
      const row = centerRow + dRow;
      if (!waterInBounds(sim, col, row)) continue;
      const idx = waterCellIndex(sim, col, row);
      if (sim.blocked[idx]) continue;
      const { x: cx, y: cy } = waterCellCenter(sim, col, row);
      const dist = Math.hypot(cx - x, cy - y);
      if (dist > radiusPx) continue;
      const weight = (1 - dist / radiusPx) ** 2;
      if (weight <= 0) continue;
      targets.push({ idx, col, row, weight });
      totalWeight += weight;
    }
  }
  if (totalWeight <= 0) return;
  targets.forEach(({ idx, col, row, weight }) => {
    sim.depth[idx] += (weight / totalWeight) * totalAmount;
    wakeWaterCell(sim, col, row);
  });
}

// Pile (positive strength) or shovel (negative strength) terrain brush --
// unlike pourWaterBrush, this is NOT normalized to a fixed total volume:
// a real pile naturally builds up thicker right under the tool and
// tapers at the rim, so each cell just gets its own weight * strength *
// deltaSeconds, same radial-falloff shape as the water brush.
function sculptTerrainBrush(sim, x, y, radiusPx, strengthPerSecond, deltaSeconds) {
  const amount = strengthPerSecond * deltaSeconds;
  if (amount === 0) return;
  const { col: centerCol, row: centerRow } = worldToWaterCell(sim, x, y);
  const radiusCells = Math.max(1, Math.ceil(radiusPx / sim.cellSize));
  for (let dRow = -radiusCells; dRow <= radiusCells; dRow += 1) {
    for (let dCol = -radiusCells; dCol <= radiusCells; dCol += 1) {
      const col = centerCol + dCol;
      const row = centerRow + dRow;
      if (!waterInBounds(sim, col, row)) continue;
      const { x: cx, y: cy } = waterCellCenter(sim, col, row);
      const dist = Math.hypot(cx - x, cy - y);
      if (dist > radiusPx) continue;
      const weight = (1 - dist / radiusPx) ** 2;
      if (weight <= 0) continue;
      const idx = waterCellIndex(sim, col, row);
      setTerrainHeight(sim, col, row, sim.terrain[idx] + weight * amount);
      // Standing water above resculpted ground needs re-checking -- a
      // shovel dug under a settled pool should make it flow again.
      wakeWaterCell(sim, col, row);
    }
  }
}

// Bulldozer/flatten brush -- direct follow-up request: Pile/Shovel are
// both purely additive/subtractive, so sculpting a long winding channel
// freehand (many overlapping falloff-shaped dabs) leaves a bumpy floor
// with small irregular high points, not a smooth consistent grade -- and
// a real streambed's water visibly snags and pools behind every one of
// those bumps instead of running all the way down it. This brush instead
// blends each affected cell's height TOWARD `targetHeight` (not away from
// its current value by some amount), using the same radial falloff
// weight as the other brushes, so repeated strokes along a path converge
// on one consistent, bump-free height instead of accumulating more and
// more unevenness. `strengthPerSecond` is how fast a cell at the brush's
// own center converges (not how much it moves by) -- high enough that a
// quick drag already mostly snaps to the target, same "hold to build up"
// feel as the other brushes just far more decisive, since the point is
// to commit to an exact number, not sculpt freehand.
function sculptTerrainBulldozer(sim, x, y, radiusPx, targetHeight, strengthPerSecond, deltaSeconds) {
  const convergeAll = Math.min(1, strengthPerSecond * deltaSeconds);
  if (convergeAll <= 0) return;
  const { col: centerCol, row: centerRow } = worldToWaterCell(sim, x, y);
  const radiusCells = Math.max(1, Math.ceil(radiusPx / sim.cellSize));
  for (let dRow = -radiusCells; dRow <= radiusCells; dRow += 1) {
    for (let dCol = -radiusCells; dCol <= radiusCells; dCol += 1) {
      const col = centerCol + dCol;
      const row = centerRow + dRow;
      if (!waterInBounds(sim, col, row)) continue;
      const { x: cx, y: cy } = waterCellCenter(sim, col, row);
      const dist = Math.hypot(cx - x, cy - y);
      if (dist > radiusPx) continue;
      const weight = (1 - dist / radiusPx) ** 2;
      if (weight <= 0) continue;
      const idx = waterCellIndex(sim, col, row);
      const current = sim.terrain[idx];
      setTerrainHeight(sim, col, row, current + (targetHeight - current) * weight * convergeAll);
      wakeWaterCell(sim, col, row);
    }
  }
}

// Eyedropper -- samples the terrain height at a single point, for picking
// up an existing flat area's exact height to feed back into the
// Bulldozer brush above (so a new stretch of channel floor can be set to
// match one that's already right, instead of guessing a number).
function sampleTerrainHeight(sim, x, y) {
  const { col, row } = worldToWaterCell(sim, x, y);
  return getTerrainHeight(sim, col, row);
}

// Direct request: "a gradient tool so we can easily make a gradient
// across basically the whole screen, or from point a to b... drop some
// water at one point and... have it flow to the other side of the
// screen. Gravity should be the tool for this, right?" -- yes: gravity
// (stepWaterSim's own downhill flow) already does that, what was missing
// was a quick way to sculpt a long monotonic slope, since Pile/Shovel/
// Bulldozer are all local, falloff-limited brushes. This sets EVERY
// cell's height by projecting it onto the drag line from (x1,y1) to
// (x2,y2), lerping between whatever heights are ALREADY at those two
// points (so it blends with the existing terrain there instead of
// introducing new arbitrary numbers) and holding flat beyond either end
// -- one drag tilts the whole map in one direction, the same shape as
// js/flood.js's own global-tilt term, just drawn by hand instead of
// baked into a formula.
function applyTerrainGradient(sim, x1, y1, x2, y2) {
  const h1 = sampleTerrainHeight(sim, x1, y1);
  const h2 = sampleTerrainHeight(sim, x2, y2);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq < 1) return false; // basically a click, not a drag -- nothing to project onto
  for (let row = 0; row < sim.rows; row += 1) {
    for (let col = 0; col < sim.cols; col += 1) {
      const { x, y } = waterCellCenter(sim, col, row);
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lengthSq));
      setTerrainHeight(sim, col, row, lerp(h1, h2, t));
      wakeWaterCell(sim, col, row);
    }
  }
  return true;
}

function getTotalWaterVolume(sim) {
  let total = 0;
  for (let i = 0; i < sim.depth.length; i += 1) total += sim.depth[i];
  return total;
}

// Default radius for a newly-placed end marker -- matches
// js/map.js's own SAND_CASTLE_GOAL.radius (70), the real game's
// existing castle-footprint/damage-radius value, so a level built here
// starts from the same scale as the real goal structure it's meant to
// stand in for.
const WATER_END_DEFAULT_RADIUS = 70;
// Mirrors js/flood.js's own FLOOD_GOAL_DAMAGE_THRESHOLD/RATE (the real
// game's existing "how much the castle's health drains" formula for
// MAP_GOAL.radius) -- same shape (sum of excess-over-threshold depth
// across the footprint, times a rate, times deltaSeconds), just
// reusing water-lab's own continuous depth units (flood.js's "level" is
// capped at a tier count; this engine's depth is unclamped world-height
// units) rather than reusing flood.js's literal numbers, which were
// tuned for that different scale.
const WATER_END_DAMAGE_THRESHOLD = 1; // a light splash over the footprint doesn't count as damage
const WATER_END_DAMAGE_RATE = 2; // damage/second per unit of excess depth, summed across the footprint

// Nearest point on the map's own boundary (one of its 4 edges) to a given
// world point -- the start marker's pipe always routes there instead of
// needing to be aimed by hand, per direct request ("a pipe that connects
// to the closest wall").
function nearestWallPoint(sim, x, y) {
  const worldW = sim.cols * sim.cellSize;
  const worldH = sim.rows * sim.cellSize;
  const distLeft = x;
  const distRight = worldW - x;
  const distTop = y;
  const distBottom = worldH - y;
  const minDist = Math.min(distLeft, distRight, distTop, distBottom);
  if (minDist === distLeft) return { x: 0, y, side: 'left' };
  if (minDist === distRight) return { x: worldW, y, side: 'right' };
  if (minDist === distTop) return { x, y: 0, side: 'top' };
  return { x, y: worldH, side: 'bottom' };
}

// Direct request: "can we turn the start pipe? Have the ability to
// rotate it so it can be oriented in a direction?" -- angle is degrees,
// 0 = straight up (the sprite's own un-rotated orientation), applied by
// render.js around the pipe's own base point. Also carries the map's own
// pour rate now (previously a single hardcoded PIPE_POUR_RATE shared by
// every map -- direct request: "add the ability to control the rate of
// water on a map") -- both are level-design data, saved/loaded with the
// topology the same way start.x/y already were.
const WATER_START_DEFAULT_ANGLE = 0;
const WATER_START_DEFAULT_POUR_RATE = 220; // matches editor.js/sim.js's own historical PIPE_POUR_RATE

function setWaterSimStart(sim, x, y, angle, pourRate) {
  const wall = nearestWallPoint(sim, x, y);
  sim.start = {
    x,
    y,
    wallX: wall.x,
    wallY: wall.y,
    side: wall.side,
    angle: angle == null ? WATER_START_DEFAULT_ANGLE : angle,
    pourRate: pourRate == null ? WATER_START_DEFAULT_POUR_RATE : pourRate,
  };
}

function setWaterSimEnd(sim, x, y, radius) {
  sim.end = { x, y, radius: radius == null ? WATER_END_DEFAULT_RADIUS : radius };
}

// How much the castle's health should drain THIS tick -- see the
// WATER_END_DAMAGE_THRESHOLD/RATE comment above. Returns 0 (not an
// error) when there's no end marker placed yet, so callers can call this
// unconditionally every tick.
// Direct report: "the end isn't absorbing the water. It should act as a
// sink. Any water that goes into the circle of the end should
// effectively go down the drain and be consumed." Previously this only
// ever READ depth (to compute damage) and never touched it, so water
// that reached the castle just sat there and kept piling up like
// anywhere else on the map. Renamed from getWaterEndDamage to reflect
// that it now has a real side effect: every cell inside the radius gets
// its OWN depth removed from the simulation entirely every tick (not
// redistributed to neighbors -- an actual sink, same as a real drain),
// on top of computing the same excess-over-threshold damage as before.
// Woken afterward so the flow step notices the sudden depth drop and
// pulls in more from just outside the radius next tick, instead of
// leaving a visible "hole" that nothing flows into until something else
// wakes it.
//
// Follow-up direct report: "water should disappear when it hits the
// castle." The first version drained a FRACTION of depth per tick
// (exponential decay toward, but never quite reaching, zero) -- fast
// enough to read as "mostly gone" within about a second, but a thin
// film was still visibly sitting there fading out rather than actually
// vanishing the instant it arrived. Zeroing depth outright here (instead
// of decaying it) makes the disappearance instant and complete, matching
// "disappear" literally -- combined with WATER_END_PULL_STRENGTH above
// (which keeps nudging nearby water toward this same radius), the net
// effect is water visibly getting drawn in and vanishing right at the
// castle's edge, the way draining into a real drain looks.
function drainWaterEnd(sim, deltaSeconds) {
  if (!sim.end) return 0;
  const { x, y, radius } = sim.end;
  const { col: centerCol, row: centerRow } = worldToWaterCell(sim, x, y);
  const radiusCells = Math.max(1, Math.ceil(radius / sim.cellSize));
  let totalExcess = 0;
  for (let dRow = -radiusCells; dRow <= radiusCells; dRow += 1) {
    for (let dCol = -radiusCells; dCol <= radiusCells; dCol += 1) {
      const col = centerCol + dCol;
      const row = centerRow + dRow;
      if (!waterInBounds(sim, col, row)) continue;
      const { x: cx, y: cy } = waterCellCenter(sim, col, row);
      if (Math.hypot(cx - x, cy - y) > radius) continue;
      const idx = waterCellIndex(sim, col, row);
      const depth = sim.depth[idx];
      if (depth <= 0) continue;
      if (depth > WATER_END_DAMAGE_THRESHOLD) totalExcess += depth - WATER_END_DAMAGE_THRESHOLD;
      sim.depth[idx] = 0;
      wakeWaterCell(sim, col, row);
    }
  }
  return totalExcess * WATER_END_DAMAGE_RATE * deltaSeconds;
}

// Scratch arrays for stepWaterSim's own per-cell neighbor pass -- at most
// 8 neighbors (4 cardinal + 4 diagonal, see WATER_NEIGHBOR_OFFSETS),
// reused every cell/every tick instead of allocating a new array per
// cell.
const WATER_SCRATCH_NEIGHBOR_IDX = new Int32Array(8);
const WATER_SCRATCH_NEIGHBOR_COL = new Int32Array(8);
const WATER_SCRATCH_NEIGHBOR_ROW = new Int32Array(8);
const WATER_SCRATCH_NEIGHBOR_FLOW = new Float64Array(8);

// One simulation tick. Only cells in sim.activeList are examined; a cell
// (or its neighbor) only re-enters next tick's active list if at least
// one of its neighbor pairs is still more than WATER_SETTLE_HEIGHT_EPSILON
// from level -- so a pool that has genuinely leveled out stops costing
// anything at all, even though it's still "wet". `touched`/`touchedFlags` are a second,
// separate active-style list scoped to just this tick: every index whose
// `delta` actually got written needs its depth applied and its scratch
// state cleared afterward, and tracking exactly that set (instead of
// scanning the whole grid every tick) is what keeps a single step's cost
// proportional to how much water is actually moving, not to map size.
//
// Flow rule, per lower neighbor: the amount that would make this PAIR's
// surfaces equal is diff/2 (half the gap, since moving water only changes
// depth -- surface moves 1-for-1 with it, on both sides of the pair).
// `equalizeFactor` (derived from the flow-rate slider) takes a fraction of
// that per tick, so two cells converge toward level gradually across
// several ticks rather than snapping flat in one -- this is the part that
// actually makes it "flow" rather than teleport. Earlier version of this
// function instead capped each neighbor's share at `depth * 0.25` (a
// fraction of the SOURCE cell's own depth, unrelated to how big the
// surface gap actually was) -- harmless for a cell sitting in deep water,
// but for a thin spreading sheet at the leading edge (small depth, but
// still a real surface gap to a dry neighbor) that cap bound the outflow
// to a tiny number well before the pair was anywhere near level, and a
// flow-amount-based settle check then read that tiny outflow as "settled"
// and put the cell to sleep -- the bug behind water visibly failing to
// spread out and level off. The fix has two parts: size each neighbor's share off the actual
// remaining gap (diff), not off the giving cell's own depth; the ONLY
// depth-based limit left is the conservation check below (a cell can
// never give away more than it currently holds), applied by scaling every
// neighbor's share down together if their sum would exceed that.
// stepWaterSim runs the core update below more than once per call (see
// stepWaterSim itself, further down) so water can meaningfully
// redistribute across SEVERAL cells within one rendered frame, not just
// hand off to its immediate neighbors -- without raising equalizeFactor's
// own per-substep ceiling (still capped at WATER_EQUALIZE_FACTOR_MAX for
// the oscillation-safety reason documented there). Each substep reads the
// depths the PREVIOUS substep already applied, so information actually
// propagates further per frame instead of just repeating the same
// single-hop transfer N times. Direct report: "the water needs to even
// out much faster, I shouldn't be able to make a pile of water" -- once
// WATER_FLOW_RATE_DEFAULT (above) was raised enough that equalizeFactor
// actually saturates at its safety ceiling, THIS is the remaining lever:
// more substeps means a correction physically hops further across the
// grid within one rendered frame, without ever touching the per-substep
// ceiling that keeps any single substep stable. Doubled from 4 -- tested
// directly against the same flat-pour pile probe: a 10-second standing
// mound's center depth dropped from 8.6 to 1.3 (with the flow-rate bump
// above), with diminishing returns past this (16 substeps barely moved
// it further), so 8 is the efficient point, not just "more is better".
const WATER_SUBSTEPS_PER_TICK = 8;

// How much of a single neighbor pair's gap a cell will hand over in one
// substep is already bounded by equalizeFactor -- but that bound is a
// FRACTION OF THE GAP, not of the cell's own depth, and on steep terrain
// a thin film's gap to its downhill neighbor can be enormous relative to
// how little water it actually holds. Direct report: "water flows
// downhill way too fast, so fast it fragments into individual pixels."
// Diagnosed as exactly this -- a thin leading-edge cell's entire depth
// (its only candidate neighbor being the one steep downhill direction)
// getting handed to that one neighbor, which looks like discrete droplets
// hopping down a slope rather than a sheet flowing smoothly, since
// neighboring cells along the slope don't all empty in the same instant.
// Capping each PAIR's own transfer at a fraction of the giving cell's
// CURRENT depth (independent of the conservation-scaling safety net
// below, which only looks at the sum across all of a cell's neighbors)
// forces that handoff across more than one substep instead, smoothing it
// into a continuous-looking flow -- but since WATER_SUBSTEPS_PER_TICK
// substeps run back-to-back within a single rendered frame, a cap that
// only bounds ONE substep still lets repeated application drain most of
// a cell within that same invisible-to-the-user frame (capping at 50%
// per substep, 4 times over, is a ~94% drain overall). So this is solved
// backward from the actually-visible target instead: cap the WHOLE
// frame's worth of substeps at WATER_MAX_OUTFLOW_FRACTION_PER_FRAME, and
// derive each substep's own share of that from
// 1 - (1 - perSubstep)^WATER_SUBSTEPS_PER_TICK = perFrame.
const WATER_MAX_OUTFLOW_FRACTION_PER_FRAME = 0.5;
const WATER_MAX_OUTFLOW_FRACTION_PER_NEIGHBOR = 1 - (1 - WATER_MAX_OUTFLOW_FRACTION_PER_FRAME) ** (1 / WATER_SUBSTEPS_PER_TICK);

// Direct report: "the checkerboard area in the middle is flickering like
// crazy." Root cause: WATER_MIN_DEPTH used to be a single hard on/off
// switch for whether a cell gives water to neighbors at all (depth above
// it: actively dumps its excess downhill every tick; at or below it:
// holds completely, zero outflow). A cell sitting in a wide, nearly-flat
// seep/fringe area that's getting a small steady trickle from an upstream
// neighbor rides that cliff edge: the trickle nudges it just above
// WATER_MIN_DEPTH, it immediately becomes "active" and hands its (now
// current) depth onward to ITS downhill neighbor, dropping back below
// the line, goes inactive, refills, repeats -- a self-sustaining limit
// cycle, confirmed directly (one map's fringe cells were crossing the
// wet/dry line 100+ times within 3 simulated seconds). Every crossing
// flips that cell between drawn (a water color) and not drawn (bare
// terrain) in drawWaterDepth, which is the actual flicker. Fixed by
// making the ON/OFF switch a smooth ramp instead of a cliff: a cell's
// outflow scales up continuously from 0 at WATER_MIN_DEPTH to full
// strength by WATER_OUTFLOW_RAMP_DEPTH, so a cell near the line gives
// away proportionally less the closer it sits to empty -- a continuous
// negative-feedback response instead of a bang-bang one, which settles
// to a steady depth near the boundary instead of oscillating across it.
const WATER_OUTFLOW_RAMP_DEPTH = WATER_MIN_DEPTH * 3;

// Direct request: "make the water get slightly pulled until it reaches
// the end." Without this, water only ever moves on a genuine terrain
// slope -- a level has to be sculpted so every last puddle has somewhere
// downhill to go, or water just sits wherever it lands, right up
// against the castle, forever. This adds a small bias toward the end
// marker on top of (never instead of) the real terrain-height flow
// below: for each neighbor, how much CLOSER that hop gets you to the
// end (in world px) is added to that pair's height `diff` before the
// settle check, scaled down to a "slight" nudge, not a second gravity
// well that would override real terrain. A neighbor that moves AWAY
// from the end gets no bonus (clamped to 0, never negative) -- this
// only ever adds a reason to flow end-ward, it never fights a genuine
// downhill flow in some other direction or pulls water somewhere a real
// wall blocks. With no end marker placed, this is skipped entirely
// (both for performance on the plain presets, which have no end, and
// so a map with no castle behaves exactly as before).
const WATER_END_PULL_STRENGTH = 0.05;

function stepWaterSimOnce(sim, equalizeFactor) {
  const touchedList = [];
  const { touchedFlags } = sim;

  function touch(idx) {
    if (!touchedFlags[idx]) {
      touchedFlags[idx] = 1;
      touchedList.push(idx);
    }
  }

  const { activeList } = sim;
  for (let i = 0; i < activeList.length; i += 1) {
    const idx = activeList[i];
    const depth = sim.depth[idx];
    if (depth <= WATER_MIN_DEPTH) continue;
    const outflowRamp = Math.min(1, depth / WATER_OUTFLOW_RAMP_DEPTH);
    const col = idx % sim.cols;
    const row = (idx - col) / sim.cols;
    const surface = sim.terrain[idx] + depth;

    // See WATER_END_PULL_STRENGTH above -- computed once per active cell
    // (not per neighbor) since it only depends on this cell's own
    // position, not which neighbor is being considered.
    const hasEnd = sim.end != null;
    const distToEnd = hasEnd
      ? Math.hypot(col * sim.cellSize + sim.cellSize / 2 - sim.end.x, row * sim.cellSize + sim.cellSize / 2 - sim.end.y)
      : 0;

    let candidateCount = 0;
    let totalIdeal = 0;
    for (let n = 0; n < WATER_NEIGHBOR_OFFSETS.length; n += 1) {
      const nCol = col + WATER_NEIGHBOR_OFFSETS[n].dc;
      const nRow = row + WATER_NEIGHBOR_OFFSETS[n].dr;
      if (!waterInBounds(sim, nCol, nRow)) continue;
      const nIdx = waterCellIndex(sim, nCol, nRow);
      if (sim.blocked[nIdx]) continue;
      const neighborSurface = sim.terrain[nIdx] + sim.depth[nIdx];
      let diff = surface - neighborSurface;
      if (hasEnd) {
        const neighborDistToEnd = Math.hypot(nCol * sim.cellSize + sim.cellSize / 2 - sim.end.x, nRow * sim.cellSize + sim.cellSize / 2 - sim.end.y);
        diff += Math.max(0, WATER_END_PULL_STRENGTH * (distToEnd - neighborDistToEnd));
      }
      // A pair this close to level is DONE, full stop -- no transfer,
      // and (critically) no wake either, regardless of how far `idx`'s
      // OTHER neighbors still are from level. This is the only thing
      // that decides whether a pair goes quiet; how big this tick's
      // actual transfer rounds to (next) never factors into that.
      if (diff <= WATER_SETTLE_HEIGHT_EPSILON) continue;
      WATER_SCRATCH_NEIGHBOR_IDX[candidateCount] = nIdx;
      WATER_SCRATCH_NEIGHBOR_COL[candidateCount] = nCol;
      WATER_SCRATCH_NEIGHBOR_ROW[candidateCount] = nRow;
      WATER_SCRATCH_NEIGHBOR_FLOW[candidateCount] = diff * 0.5 * equalizeFactor * outflowRamp * WATER_NEIGHBOR_OFFSETS[n].w;
      candidateCount += 1;
    }
    if (candidateCount === 0) continue;

    // Direct report: "the water needs to even out much faster, I
    // shouldn't be able to make a pile of water." The per-neighbor cap
    // above (depth * WATER_MAX_OUTFLOW_FRACTION_PER_NEIGHBOR) was tuned
    // for the single-downhill-neighbor case -- a thin leading-edge cell
    // with exactly one escape route, where without SOME cap the
    // conservation check below has nothing to scale against and the
    // cell's entire depth can dump there in one hop. But that same fixed
    // fraction also throttled a cell sitting in a MOUND with water (or
    // room to flow) on every side, where the "one steep hop" problem
    // doesn't apply -- confirmed directly: a continuously-poured point on
    // flat ground held 8.57 depth at its center after 10 seconds while a
    // cell 10 steps away sat at 1.71, a visible standing pile rather than
    // a spreading puddle. Scaling the cap by how many outlets this cell
    // actually has this tick (one keeps the original tight bound; several
    // relaxes it close to unbound, leaving equalizeFactor and the
    // conservation check below as the real limits) fixes both: a lone
    // steep neighbor is still capped the same as before, but a mound
    // with several lower neighbors around it can empty into all of them
    // at once instead of being held back as if it only had one way out.
    const perNeighborCap = depth * Math.min(1, WATER_MAX_OUTFLOW_FRACTION_PER_NEIGHBOR * candidateCount);
    for (let c = 0; c < candidateCount; c += 1) {
      if (WATER_SCRATCH_NEIGHBOR_FLOW[c] > perNeighborCap) WATER_SCRATCH_NEIGHBOR_FLOW[c] = perNeighborCap;
      totalIdeal += WATER_SCRATCH_NEIGHBOR_FLOW[c];
    }

    // Conservation safety net: never give away more than this cell
    // actually has, even if every neighbor's own ideal share summed
    // together would ask for more.
    const scale = totalIdeal > depth ? depth / totalIdeal : 1;
    let totalOut = 0;
    for (let c = 0; c < candidateCount; c += 1) {
      const flow = WATER_SCRATCH_NEIGHBOR_FLOW[c] * scale;
      if (flow > WATER_FLOW_EPSILON) {
        const nIdx = WATER_SCRATCH_NEIGHBOR_IDX[c];
        sim.delta[nIdx] += flow;
        totalOut += flow;
        touch(nIdx);
      }
      // Still above the settle-height threshold even if this tick's own
      // share rounded to ~0 (a slow flow-rate setting on a huge gap) --
      // it needs re-checking next tick regardless, or it would never
      // get the chance to keep closing that gap.
      wakeWaterCell(sim, WATER_SCRATCH_NEIGHBOR_COL[c], WATER_SCRATCH_NEIGHBOR_ROW[c]);
    }
    if (totalOut > 0) {
      sim.delta[idx] -= totalOut;
      touch(idx);
    }
    wakeWaterCell(sim, col, row); // at least one neighbor pair isn't level yet
  }

  for (let i = 0; i < touchedList.length; i += 1) {
    const idx = touchedList[i];
    sim.depth[idx] = Math.max(0, sim.depth[idx] + sim.delta[idx]);
    sim.delta[idx] = 0; // reset in place -- cheaper than a full-array fill(0) every tick
    touchedFlags[idx] = 0; // same "clear only what you set" cleanup as activeFlags below
  }

  // Swap in next tick's active list/flags, then reset the buffer we just
  // retired (`finishedFlags`) by clearing ONLY the indices it actually
  // had set -- an O(active-count) cleanup instead of an O(grid) fill(0),
  // so a huge mostly-dry map never costs anything proportional to its
  // total size, only to how much of it is actually moving.
  const finishedList = sim.activeList;
  const finishedFlags = sim.activeFlags;
  sim.activeList = sim.nextActiveList;
  sim.activeFlags = sim.nextActiveFlags;
  for (let i = 0; i < finishedList.length; i += 1) finishedFlags[finishedList[i]] = 0;
  finishedList.length = 0;
  sim.nextActiveList = finishedList;
  sim.nextActiveFlags = finishedFlags;
  return sim.activeList.length > 0;
}

// Direct report: "when it's on top of itself, deeper water, it barely
// flows at all." A single call to stepWaterSimOnce only ever lets a cell
// exchange with its IMMEDIATE neighbors, using one shared start-of-step
// snapshot -- so within one rendered frame, a correction can only ever
// travel one cell's width, no matter how large equalizeFactor is. A wide,
// already-mostly-level pool that's been poured into unevenly needs that
// correction to propagate across MANY cells to look like it's actively
// redistributing, which one substep's worth of "immediate neighbors only"
// can't do. Running several substeps per call (WATER_SUBSTEPS_PER_TICK,
// declared above), each reading the depths the previous substep just
// wrote, lets that correction actually travel several cells per rendered
// frame -- without ever raising any single substep's own equalizeFactor
// past the oscillation-safety ceiling.
function stepWaterSim(sim, deltaSeconds, flowRate) {
  const rate = flowRate == null ? WATER_FLOW_RATE_DEFAULT : flowRate;
  const subDeltaSeconds = deltaSeconds / WATER_SUBSTEPS_PER_TICK;
  const equalizeFactor = Math.min(WATER_EQUALIZE_FACTOR_MAX, rate * subDeltaSeconds);
  for (let s = 0; s < WATER_SUBSTEPS_PER_TICK; s += 1) {
    const stillActive = stepWaterSimOnce(sim, equalizeFactor);
    if (!stillActive) break; // fully settled -- no point spending the remaining substeps
  }
}

// Direct report: "make the water slosh. Give it momentum. Give it
// surface tension... make it feel like real water sloshing around and
// getting shot up by them crabbies." stepWaterSim above is pure
// diffusion -- every tick moves straight toward the current local
// equilibrium with no memory of how it got there, which is exactly right
// for gameplay (flow/choking/damage all need to stay predictable and
// tunable) but reads as flat and lifeless, since nothing ever overshoots
// or rings. Reworking the authoritative depth field itself into a real
// shallow-water-with-velocity model would fix that at the source, but
// it's a much bigger, riskier rewrite than a "feel" pass calls for --
// instead this is a SEPARATE cosmetic height field layered on top purely
// for rendering (water-depth-render.js samples it alongside depth) --
// depth itself, and everything that reads it (flow, drain, castle
// damage), is completely untouched by any of this.
//
// Classic two-buffer "ripple" technique (the same trick behind old
// interactive-water/plasma demos): each update, a cell's new height is
// (the average of its 4 neighbors' CURRENT heights) doubled, minus its
// own height from the PREVIOUS update, then damped. That "minus the
// previous update" term is what gives a ripple real inertia -- a crest
// doesn't just flatten out, it overshoots into a trough and rings back a
// few times before settling, unlike a plain blur which only ever smooths
// monotonically toward flat. Driven by diffing this update's depth
// against last update's snapshot, so ANY depth change -- the pipe
// pouring, a wavefront advancing over dry ground, a crab's drain burst
// pulling water away -- naturally kicks the surface instead of needing
// every caller to remember to report it.
const WATER_WAVE_DAMPING = 0.985;
const WATER_WAVE_INJECT_GAIN = 0.6;

function updateWaterWaveField(sim) {
  const { cols, rows, depth, prevDepthForWave } = sim;
  let { waveA, waveB } = sim;
  const n = cols * rows;
  for (let i = 0; i < n; i += 1) {
    const d = depth[i] - prevDepthForWave[i];
    if (d !== 0) waveA[i] += d * WATER_WAVE_INJECT_GAIN;
  }
  for (let row = 0; row < rows; row += 1) {
    const rowOffset = row * cols;
    for (let col = 0; col < cols; col += 1) {
      const idx = rowOffset + col;
      const left = col > 0 ? waveA[idx - 1] : waveA[idx];
      const right = col < cols - 1 ? waveA[idx + 1] : waveA[idx];
      const up = row > 0 ? waveA[idx - cols] : waveA[idx];
      const down = row < rows - 1 ? waveA[idx + cols] : waveA[idx];
      const next = ((left + right + up + down) * 0.5 - waveB[idx]) * WATER_WAVE_DAMPING;
      waveB[idx] = Number.isFinite(next) ? next : 0;
    }
  }
  sim.waveA = waveB;
  sim.waveB = waveA;
  prevDepthForWave.set(depth);
}

// A deliberate, one-shot splash -- much bigger than the ambient ripple
// ordinary flow already produces via updateWaterWaveField's own depth-
// diffing, so a crab's drain burst (game.js's updateTowerDrain) reads as
// a real "shot up" splash at the impact point, not just extra ambient
// shimmer indistinguishable from the current already sloshing nearby.
// Negative strength (a dip, not a bump) -- a drain pulls water away.
function addWaveSplash(sim, x, y, strength) {
  const { col, row } = worldToWaterCell(sim, x, y);
  if (!waterInBounds(sim, col, row)) return;
  sim.waveA[waterCellIndex(sim, col, row)] -= strength;
}
