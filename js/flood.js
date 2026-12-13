// Flood simulation -- core mechanic replacement for Sand Castle's real
// gameplay (direct requests: "get rid of all the enemies and replace them
// with the water, like water TD" started this; "also the water should
// behave like this" [reference image: branching, organic flood spreading
// across terrain] pushed it further; the explicit follow-up answers were
// "replace the core mechanic" and "drain it in a radius" (how Crab towers
// fight it); then "make the water follow a stream that eventually
// connects to the sand castle" and "make water behave like actual water
// physics" replaced the original random-walk spread below with a real
// heightmap-driven flow model.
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
// castle) and a water LEVEL (0..FLOOD_CELL_MAX) that rises as water is
// added. Water is continuously added at source cells along the map's own
// spawn edge, then every tick flows from each cell to any lower neighbor
// in proportion to the actual SURFACE height difference (terrain + water,
// the same "water finds its own level" rule real water follows) --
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

const FLOOD_CELL_SIZE = 20;
const FLOOD_COLS = Math.ceil(MAP_WORLD_WIDTH / FLOOD_CELL_SIZE);
const FLOOD_ROWS = Math.ceil(MAP_WORLD_HEIGHT / FLOOD_CELL_SIZE);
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

// A cell won't bother computing outflow below this level at all -- purely
// a performance/cleanliness floor (skips dry cells fast), not a direction
// gate any more (the terrain heightmap is what decides direction now).
const FLOOD_MIN_LEVEL = 0.05;
// Rate constant for surface-equalizing flow: the per-tick transfer toward
// a given lower neighbor is (surface height difference) * this * dt --
// bigger surface differences flow faster, same as real water pressure.
const FLOOD_FLOW_RATE = 0.6;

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

let floodGrid = new Float32Array(FLOOD_COLS * FLOOD_ROWS);
// A scratch buffer for this tick's net inflow/outflow (see updateFlood()):
// every cell's outflow is computed from a single start-of-tick snapshot
// and only applied to floodGrid once every cell has been considered, so
// water flowing out of cell A into cell B this tick can't also flow out
// of B again in the very same tick -- the standard "double buffer" fix
// for exactly the directional bias/instability an in-place update would
// otherwise introduce once a cell can push to more than one neighbor at
// once.
let floodDelta = new Float32Array(FLOOD_COLS * FLOOD_ROWS);
// Fixed per-cell terrain height (buildFloodTerrain() below) -- lower
// along the map's own stream bed, generally lower toward the castle.
// Water flows toward a lower SURFACE (terrain + water level), so this is
// what actually steers the flood toward/along the stream; it's static
// for a given map, rebuilt only when resetFlood() runs (a fresh run, or
// switching maps), not every tick.
let floodTerrain = new Float32Array(FLOOD_COLS * FLOOD_ROWS);
// Just the channel-carving component of floodTerrain, kept separately
// purely so the visual streambed tint (renderFloodStreambed below) can
// show the actual carved channel shape without the general shore-to-
// castle tilt also painting a tint gradient across the whole map.
let floodChannelDepth = new Float32Array(FLOOD_COLS * FLOOD_ROWS);

function floodIndex(col, row) {
  return row * FLOOD_COLS + col;
}

function isValidFloodCell(col, row) {
  return col >= 0 && col < FLOOD_COLS && row >= 0 && row < FLOOD_ROWS;
}

function floodCellCenter(col, row) {
  return { x: col * FLOOD_CELL_SIZE + FLOOD_CELL_SIZE / 2, y: row * FLOOD_CELL_SIZE + FLOOD_CELL_SIZE / 2 };
}

function worldToFloodCell(x, y) {
  return { col: Math.floor(x / FLOOD_CELL_SIZE), row: Math.floor(y / FLOOD_CELL_SIZE) };
}

// Driftwood blocks the flood exactly like it blocks tower placement --
// isPointInObstacle (map.js) already reads the active map's own
// MAP_OBSTACLES, so this stays correct across any future map with its own
// obstacle layout, not just Sand Castle's.
function isFloodCellBlocked(col, row) {
  const { x, y } = floodCellCenter(col, row);
  return isPointInObstacle(x, y);
}

function getFloodLevel(col, row) {
  if (!isValidFloodCell(col, row)) return 0;
  return floodGrid[floodIndex(col, row)];
}

function setFloodLevel(col, row, value) {
  floodGrid[floodIndex(col, row)] = Math.max(0, Math.min(FLOOD_CELL_MAX, value));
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

// Builds the flood's own terrain heightmap -- see this file's header
// comment for the overall shape. Two additive components: a shallow,
// smooth-walled valley carved along the active map's own `stream`
// polyline (SAND_CASTLE_STREAM, map.js) -- lower at the stream's own
// centerline, leveling off to 0 beyond FLOOD_CHANNEL_WIDTH -- plus a
// gentle overall tilt from the shore (x=0) down toward the castle's own
// x position, so a spillover outside the channel still generally trends
// toward the castle instead of just sideways. A map with no `stream` of
// its own (only Archery Range right now, which never runs the flood at
// all) gets flat terrain -- every height stays 0, same as before this
// heightmap existed.
function buildFloodTerrain() {
  const stream = getActiveMap().stream;
  const goal = MAP_GOAL;
  const tiltSpan = goal ? Math.max(1, goal.x) : MAP_WORLD_WIDTH;
  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      const { x, y } = floodCellCenter(col, row);
      const idx = floodIndex(col, row);
      let channelDepth = 0;
      if (stream && stream.length > 1) {
        const dist = distanceToPolyline(x, y, stream);
        const falloff = Math.max(0, 1 - dist / FLOOD_CHANNEL_WIDTH);
        channelDepth = FLOOD_CHANNEL_DEPTH * falloff * falloff;
      }
      const tilt = goal ? FLOOD_GLOBAL_TILT * Math.min(1, x / tiltSpan) : 0;
      floodChannelDepth[idx] = channelDepth;
      floodTerrain[idx] = -tilt - channelDepth;
    }
  }
}

function getFloodTerrainHeight(col, row) {
  return floodTerrain[floodIndex(col, row)];
}

function resetFlood() {
  floodGrid.fill(0);
  floodDelta.fill(0);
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

const FLOOD_NEIGHBOR_OFFSETS = [
  { dc: -1, dr: 0 },
  { dc: 1, dr: 0 },
  { dc: 0, dr: -1 },
  { dc: 0, dr: 1 },
];

// One cell's own outflow step ("actual water physics": water flows
// toward a lower SURFACE -- terrain height plus however much water is
// already sitting there -- not just a lower raw water level, and not a
// single random pick any more). Reads only from the start-of-tick
// snapshot already sitting in floodGrid (nothing has been applied yet
// this tick -- see updateFlood()) and accumulates into floodDelta, which
// is applied to every cell at once after every cell has been considered.
function accumulateOutflow(col, row, deltaSeconds) {
  const level = floodGrid[floodIndex(col, row)];
  if (level <= FLOOD_MIN_LEVEL) return;

  const surface = getFloodTerrainHeight(col, row) + level;
  let totalOut = 0;
  const outflows = [];
  FLOOD_NEIGHBOR_OFFSETS.forEach(({ dc, dr }) => {
    const nCol = col + dc;
    const nRow = row + dr;
    if (!isValidFloodCell(nCol, nRow) || isFloodCellBlocked(nCol, nRow)) return;
    const nIdx = floodIndex(nCol, nRow);
    const neighborSurface = getFloodTerrainHeight(nCol, nRow) + floodGrid[nIdx];
    const diff = surface - neighborSurface;
    if (diff <= 0) return;
    // Capped per-neighbor at a quarter of this cell's own level -- with
    // up to 4 neighbors each capped the same way, total outflow this tick
    // can never exceed the water actually here, however steep the
    // surrounding surface drop is.
    const flow = Math.min(diff * FLOOD_FLOW_RATE * deltaSeconds, level * 0.25);
    if (flow <= 0) return;
    outflows.push({ idx: nIdx, flow });
    totalOut += flow;
  });
  if (totalOut <= 0) return;

  const idx = floodIndex(col, row);
  floodDelta[idx] -= totalOut;
  outflows.forEach(({ idx: nIdx, flow }) => {
    floodDelta[nIdx] += flow;
  });
}

// Called once per update() tick (always a fixed 1/60s slice -- see
// game.js's own loop()). Source cells fill first (applied directly --
// there's nothing to double-buffer about adding water, only about
// cells trading it with each other), then every cell's outflow is
// computed from one shared snapshot and applied all at once, so water
// leaving cell A into cell B this tick can't also leave B again in the
// very same tick (the bias/instability an in-place update would
// otherwise risk now that a cell can push to more than one neighbor).
function updateFlood(deltaSeconds, round) {
  const sourceCells = getFloodSourceCells();
  if (sourceCells.length > 0) {
    const perCellRate = getFloodSourceRate(round) / sourceCells.length;
    sourceCells.forEach(({ col, row }) => {
      setFloodLevel(col, row, getFloodLevel(col, row) + perCellRate * deltaSeconds);
    });
  }

  floodDelta.fill(0);
  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      if (isFloodCellBlocked(col, row)) continue;
      accumulateOutflow(col, row, deltaSeconds);
    }
  }
  for (let i = 0; i < floodGrid.length; i += 1) {
    if (floodDelta[i] === 0) continue;
    floodGrid[i] = Math.max(0, Math.min(FLOOD_CELL_MAX, floodGrid[i] + floodDelta[i]));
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
// drainage, not a tower's theoretical max.
function drainFloodInRadius(x, y, radius, drainPerSecond, deltaSeconds) {
  const cells = getFloodCellsInRadius(x, y, radius);
  if (cells.length === 0) return 0;
  const perCellBudget = (drainPerSecond * deltaSeconds) / cells.length;
  let totalDrained = 0;
  cells.forEach(({ col, row }) => {
    const idx = floodIndex(col, row);
    const current = floodGrid[idx];
    const actual = Math.min(current, perCellBudget);
    floodGrid[idx] = current - actual;
    totalDrained += actual;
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
// hit or an all-or-nothing threshold.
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

// Direct follow-up request ("make water behave like actual water
// physics... IS IT THAT HARD"): the simulation itself was already a real
// heightmap flow model (see this file's own header comment) well before
// this change, but the render was still the earlier, much simpler "one
// overlapping circle per cell, alpha scaled by that cell's own level"
// pass. Painting translucent circles individually like that makes every
// cell its own alpha-compositing event -- wherever two neighbors'
// circles overlap the paint goes darker, and the gap between circle
// centers stays at a single layer's alpha, so any chain of wet cells
// reads as a visible string of beads no matter how much the circles
// overlap. This instead buckets cells into depth tiers (shallow to
// deep), and for each tier accumulates every one of its cells' circles
// into a SINGLE path, filled ONCE -- a path's own self-overlap paints as
// one flat region under the nonzero winding rule, not a stack of
// separately-composited layers, so a whole pond or stream segment reads
// as one continuous body of water at that tier's own flat color. Tiers
// are drawn shallow-to-deep so a deep pond's center still shows the
// lighter shallow-water halo around its own rim, same as real water
// looks lighter where it's thin. A slow shared alpha shimmer
// (animationTime-driven) is this scene's cue that the surface is
// actually moving, not a static painted shape. Leading-edge foam (a
// bright rim on any wet cell bordering a much drier one -- the real
// advancing waterline) gets the same single-path treatment, drawn last
// so it reads crisp against the body beneath it.
//
// No ctx.filter blur, deliberately: an earlier version of this function
// also ran a ctx.filter = 'blur()' pass over each tier to soften its
// edges further, but a canvas blur filter re-samples the whole filled
// region (which can cover a large fraction of the map once the flood
// spreads) EVERY frame, and that turned out to cost enough to visibly
// lag the game. The single-path-per-tier fill above is what actually
// fixes the "string of beads" look (one flat-alpha union paint instead
// of many separately-composited overlapping circles), so the blur was
// only ever a soft-edge nicety on top of that, not load-bearing -- cut
// outright rather than throttled, once it was the one thing changed
// right before the game started lagging.
function renderFlood(ctx) {
  ctx.save();
  renderFloodStreambed(ctx);

  const radius = FLOOD_CELL_SIZE * 0.8;
  const shimmer = Math.sin(animationTime * 1.6) * 0.07;
  const leadingEdgeCells = [];

  for (let t = 0; t < FLOOD_DEPTH_TIERS.length; t += 1) {
    const tier = FLOOD_DEPTH_TIERS[t];
    const nextMin = t + 1 < FLOOD_DEPTH_TIERS.length ? FLOOD_DEPTH_TIERS[t + 1].min : Infinity;
    let hasAny = false;
    ctx.beginPath();
    for (let row = 0; row < FLOOD_ROWS; row += 1) {
      for (let col = 0; col < FLOOD_COLS; col += 1) {
        const level = floodGrid[floodIndex(col, row)];
        if (level <= 1) continue;
        const fill = level / FLOOD_CELL_MAX;
        if (fill < tier.min) continue;
        const { x, y } = floodCellCenter(col, row);
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        hasAny = true;

        // Only the deepest tier a cell belongs to needs to check for a
        // leading edge -- checking at every tier would just re-add the
        // same cell up to 3 times.
        if (fill < nextMin) {
          for (let i = 0; i < FLOOD_NEIGHBOR_OFFSETS.length; i += 1) {
            const nCol = col + FLOOD_NEIGHBOR_OFFSETS[i].dc;
            const nRow = row + FLOOD_NEIGHBOR_OFFSETS[i].dr;
            if (!isValidFloodCell(nCol, nRow)) continue;
            if (level - floodGrid[floodIndex(nCol, nRow)] > FLOOD_CELL_MAX * 0.12) {
              leadingEdgeCells.push({ x, y });
              break;
            }
          }
        }
      }
    }
    if (hasAny) {
      const alpha = Math.max(0.15, Math.min(0.95, 0.5 + t * 0.16 + shimmer));
      ctx.fillStyle = `rgba(${tier.color}, ${alpha})`;
      ctx.fill();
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
