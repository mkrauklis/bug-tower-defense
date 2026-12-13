// Flood simulation -- core mechanic replacement for Sand Castle's real
// gameplay (direct requests: "get rid of all the enemies and replace them
// with the water, like water TD" started this; "also the water should
// behave like this" [reference image: branching, organic flood spreading
// across terrain, not a single-file line of walking enemies] pushed it
// further, and the explicit follow-up answers were "replace the core
// mechanic" (not just a visual reskin) and "drain it in a radius" (how
// Crab towers fight it, not blocking/damming cells).
//
// This REPLACES TIDE_ROSTER/enemies.js's walking-enemy mechanic for every
// mode EXCEPT Sandbox -- Archery Range keeps the old discrete-enemy dummy-
// target mechanic entirely untouched (see game.js's own `currentMode.
// sandbox` branch in update()/startGame()), since Sandbox is explicitly
// about testing tower builds against real enemies, not "defend the castle
// from the flood." Nothing in this file is ever touched by a Sandbox run.
//
// Model: a coarse grid of cells, each holding a water "level" (0..
// FLOOD_CELL_MAX). Water is continuously added at source cells along the
// map's own spawn edge (SAND_CASTLE_SPAWN_EDGE, map.js), then spreads one
// step at a time: a cell holding more than FLOOD_FLOW_THRESHOLD picks ONE
// lower neighbor (weighted toward the castle, but not exclusively --
// that's what keeps the spread looking like organic, branching channels
// instead of a single straight line or a uniform smooth puddle) and pushes
// some of its excess there. Driftwood obstacles block cells outright, so
// the flood visibly routes around them. Crab towers continuously drain
// water within their own range (their existing damage/attackInterval
// stats become a drain-rate budget spread across every cell in range,
// same "damage" numbers meaning the same thing they always did, just
// applied to water instead of enemy HP), and the castle takes damage
// proportional to how flooded its own footprint gets.

const FLOOD_CELL_SIZE = 20;
const FLOOD_COLS = Math.ceil(MAP_WORLD_WIDTH / FLOOD_CELL_SIZE);
const FLOOD_ROWS = Math.ceil(MAP_WORLD_HEIGHT / FLOOD_CELL_SIZE);
const FLOOD_CELL_MAX = 100;

// A cell won't push water to a neighbor until it holds at least this much
// -- without a threshold, even a single drop would immediately smear out
// across the whole grid every tick (a uniform fog, not channels).
const FLOOD_FLOW_THRESHOLD = 18;
// Units/second of transfer once a cell is above threshold, independent of
// framerate (update() always calls this with a fixed 1/60s step -- see
// game.js's own loop()/FIXED_DT).
const FLOOD_FLOW_RATE_PER_SEC = 70;
// How strongly a cell's one random outflow pick favors the direction
// toward the castle over an equally-valid sideways/backward neighbor --
// 0 would be a pure random walk (never reliably reaches the goal), 1
// would be a dead-straight line (no branching at all). This sits in
// between on purpose.
const FLOOD_GOAL_BIAS = 2.2;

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

function resetFlood() {
  floodGrid.fill(0);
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

// One cell's own single outflow step: picks ONE lower, unblocked neighbor
// (weighted toward the castle -- see FLOOD_GOAL_BIAS's own comment above
// for why this isn't a dead-straight line or a pure random walk) and
// transfers part of its excess there. Returns nothing -- mutates
// floodGrid directly; see updateFlood()'s own comment for why an in-place
// update (rather than a double-buffered snapshot) is an acceptable
// shortcut here.
function flowFromCell(col, row, deltaSeconds) {
  const level = getFloodLevel(col, row);
  if (level <= FLOOD_FLOW_THRESHOLD) return;

  const { x, y } = floodCellCenter(col, row);
  const goal = MAP_GOAL;
  const toGoalX = goal ? goal.x - x : 1;
  const toGoalY = goal ? goal.y - y : 0;
  const toGoalLen = Math.hypot(toGoalX, toGoalY) || 1;

  const candidates = [];
  let totalWeight = 0;
  FLOOD_NEIGHBOR_OFFSETS.forEach(({ dc, dr }) => {
    const nCol = col + dc;
    const nRow = row + dr;
    if (!isValidFloodCell(nCol, nRow) || isFloodCellBlocked(nCol, nRow)) return;
    const nLevel = getFloodLevel(nCol, nRow);
    if (nLevel >= level) return;
    // Alignment (-1..1) between this neighbor's own direction and the
    // direction toward the castle -- a neighbor pointed straight at the
    // castle scores 1, straight away scores -1, sideways scores ~0.
    const alignment = (dc * toGoalX + dr * toGoalY) / toGoalLen;
    const weight = Math.max(0.05, 1 + FLOOD_GOAL_BIAS * alignment);
    totalWeight += weight;
    candidates.push({ col: nCol, row: nRow, weight });
  });
  if (candidates.length === 0) return;

  let pick = random() * totalWeight;
  let chosen = candidates[candidates.length - 1];
  for (const candidate of candidates) {
    if (pick < candidate.weight) {
      chosen = candidate;
      break;
    }
    pick -= candidate.weight;
  }

  const excess = level - FLOOD_FLOW_THRESHOLD;
  const transfer = Math.min(excess, FLOOD_FLOW_RATE_PER_SEC * deltaSeconds);
  if (transfer <= 0) return;
  setFloodLevel(col, row, level - transfer);
  setFloodLevel(chosen.col, chosen.row, getFloodLevel(chosen.col, chosen.row) + transfer);
}

// Called once per update() tick (always a fixed 1/60s slice -- see
// game.js's own loop()). Source cells fill first, then every cell gets a
// chance to push its own excess onward. A plain in-place scan (rather
// than reading from a snapshot and writing to a second buffer) means a
// cell that just received water THIS tick can immediately push some of
// it onward again in the same pass -- a minor, harmless shortcut at this
// tick rate (1/60s) and transfer size, not a physically exact fluid sim.
function updateFlood(deltaSeconds, round) {
  const sourceCells = getFloodSourceCells();
  if (sourceCells.length > 0) {
    const perCellRate = getFloodSourceRate(round) / sourceCells.length;
    sourceCells.forEach(({ col, row }) => {
      setFloodLevel(col, row, getFloodLevel(col, row) + perCellRate * deltaSeconds);
    });
  }

  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      if (isFloodCellBlocked(col, row)) continue;
      flowFromCell(col, row, deltaSeconds);
    }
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

// Drawn as overlapping soft-edged circles rather than flat grid squares --
// cheap, and it lets adjacent wet cells blend into a continuous-looking
// channel through ordinary alpha compositing instead of reading as a
// blocky grid.
function renderFlood(ctx) {
  ctx.save();
  for (let row = 0; row < FLOOD_ROWS; row += 1) {
    for (let col = 0; col < FLOOD_COLS; col += 1) {
      const level = floodGrid[floodIndex(col, row)];
      if (level <= 1) continue;
      const { x, y } = floodCellCenter(col, row);
      const alpha = Math.min(0.82, 0.16 + (level / FLOOD_CELL_MAX) * 0.66);
      ctx.fillStyle = `rgba(42, 111, 174, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, FLOOD_CELL_SIZE * 0.68, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}
