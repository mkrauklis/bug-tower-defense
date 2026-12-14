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

const WATER_FLOW_RATE_DEFAULT = 0.6; // same magnitude flood.js already validated in the real game
const WATER_MIN_DEPTH = 0.01;        // below this, a cell reads as dry for simulation purposes
const WATER_FLOW_EPSILON = 0.0005;   // a proposed transfer smaller than this is just discarded (not worth tracking)
const WATER_SETTLE_EPSILON = 0.02;   // a cell's total outflow below this doesn't count as "still churning" -- lets flat, settled pools go to sleep instead of being re-walked forever just for having water in them

const WATER_TOPO_MIN_HEIGHT = -120;
const WATER_TOPO_MAX_HEIGHT = 120;

const WATER_NEIGHBOR_OFFSETS = [
  { dc: -1, dr: 0 },
  { dc: 1, dr: 0 },
  { dc: 0, dr: -1 },
  { dc: 0, dr: 1 },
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

function resetWater(sim) {
  sim.depth.fill(0);
  sim.delta.fill(0);
  sim.touchedFlags.fill(0);
  sim.activeFlags.fill(0);
  sim.activeList.length = 0;
  sim.nextActiveFlags.fill(0);
  sim.nextActiveList.length = 0;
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

function getTotalWaterVolume(sim) {
  let total = 0;
  for (let i = 0; i < sim.depth.length; i += 1) total += sim.depth[i];
  return total;
}

// One simulation tick. Only cells in sim.activeList are examined; a cell
// (or its neighbor) only re-enters next tick's active list if it moved a
// non-negligible amount of water THIS tick (see WATER_SETTLE_EPSILON) --
// so a pool that has fully leveled out stops costing anything at all,
// even though it's still "wet". `touched`/`touchedFlags` are a second,
// separate active-style list scoped to just this tick: every index whose
// `delta` actually got written needs its depth applied and its scratch
// state cleared afterward, and tracking exactly that set (instead of
// scanning the whole grid every tick) is what keeps a single step's cost
// proportional to how much water is actually moving, not to map size.
function stepWaterSim(sim, deltaSeconds, flowRate) {
  const rate = flowRate == null ? WATER_FLOW_RATE_DEFAULT : flowRate;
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
    const col = idx % sim.cols;
    const row = (idx - col) / sim.cols;
    const surface = sim.terrain[idx] + depth;
    let totalOut = 0;
    for (let n = 0; n < WATER_NEIGHBOR_OFFSETS.length; n += 1) {
      const nCol = col + WATER_NEIGHBOR_OFFSETS[n].dc;
      const nRow = row + WATER_NEIGHBOR_OFFSETS[n].dr;
      if (!waterInBounds(sim, nCol, nRow)) continue;
      const nIdx = waterCellIndex(sim, nCol, nRow);
      if (sim.blocked[nIdx]) continue;
      const neighborSurface = sim.terrain[nIdx] + sim.depth[nIdx];
      const diff = surface - neighborSurface;
      if (diff <= 0) continue;
      const flow = Math.min(diff * rate * deltaSeconds, depth * 0.25);
      if (flow <= WATER_FLOW_EPSILON) continue;
      sim.delta[nIdx] += flow;
      totalOut += flow;
      touch(nIdx);
      if (flow > WATER_SETTLE_EPSILON) wakeWaterCell(sim, nCol, nRow);
    }
    if (totalOut > 0) {
      sim.delta[idx] -= totalOut;
      touch(idx);
      if (totalOut > WATER_SETTLE_EPSILON) wakeWaterCell(sim, col, row);
    }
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
}
