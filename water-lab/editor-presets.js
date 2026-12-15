// Water Lab -- a library of pre-built starting terrains for the Topology
// Editor. Direct report: "have a bunch of pre-builts in the editor mode
// that I can load. A dozen at least. A canyon. A beach. A river. A maze.
// etc." Separate from presets.js (sim.html's own small flat/slope/basin/
// hills/channel sanity-check set) since this is a much bigger, editor-only
// library meant to be sculpted further, not just exercised.
//
// Each generator fills sim.terrain in place from scratch (same contract
// as generatePresetTerrain in presets.js) -- it doesn't touch sim.start/
// sim.end, so whatever start/end markers are already placed stay put.

const EDITOR_PRESET_NAMES = [
  'flat', 'slope', 'canyon', 'beach', 'river', 'maze', 'basin', 'hills',
  'islands', 'lagoon', 'crater', 'terraces', 'plateau', 'dunes', 'valley',
];

const EDITOR_PRESET_LABELS = {
  flat: 'Flat',
  slope: 'Slope',
  canyon: 'Canyon',
  beach: 'Beach',
  river: 'River',
  maze: 'Maze',
  basin: 'Basin',
  hills: 'Hills',
  islands: 'Islands',
  lagoon: 'Lagoon',
  crater: 'Crater',
  terraces: 'Terraces',
  plateau: 'Plateau',
  dunes: 'Dunes',
  valley: 'Valley',
};

// Carves a simple perfect maze (randomized DFS / recursive backtracker)
// over a logical mazeCols x mazeRows grid of cells separated by walls,
// then returns a lookup so a caller can ask "is this maze-grid cell a
// wall or a passage" for any (col, row) in that logical grid, where both
// axes run 0..2*mazeCols/mazeRows (even = cell, odd = wall-between-cells,
// same "thick wall" representation classic maze generators use so walls
// render as their own occupiable grid cells instead of needing separate
// edge bookkeeping).
function carveMaze(mazeCols, mazeRows, random) {
  const gridW = mazeCols * 2 + 1;
  const gridH = mazeRows * 2 + 1;
  const open = new Uint8Array(gridW * gridH); // 1 = passage, 0 = wall
  const cellIndex = (cx, cy) => cy * mazeCols + cx;
  const gridIndex = (gx, gy) => gy * gridW + gx;
  const visited = new Uint8Array(mazeCols * mazeRows);

  const stack = [[0, 0]];
  visited[cellIndex(0, 0)] = 1;
  open[gridIndex(1, 1)] = 1;

  while (stack.length > 0) {
    const [cx, cy] = stack[stack.length - 1];
    const neighbors = [
      [cx + 1, cy, cx * 2 + 2, cy * 2 + 1],
      [cx - 1, cy, cx * 2, cy * 2 + 1],
      [cx, cy + 1, cx * 2 + 1, cy * 2 + 2],
      [cx, cy - 1, cx * 2 + 1, cy * 2],
    ].filter(([nx, ny]) => nx >= 0 && nx < mazeCols && ny >= 0 && ny < mazeRows && !visited[cellIndex(nx, ny)]);

    if (neighbors.length === 0) {
      stack.pop();
      continue;
    }
    const [nx, ny, wallX, wallY] = neighbors[Math.floor(random() * neighbors.length)];
    visited[cellIndex(nx, ny)] = 1;
    open[gridIndex(wallX, wallY)] = 1;
    open[gridIndex(nx * 2 + 1, ny * 2 + 1)] = 1;
    stack.push([nx, ny]);
  }

  return { gridW, gridH, isOpen: (gx, gy) => open[gridIndex(gx, gy)] === 1 };
}

function generateEditorPresetTerrain(sim, preset, seed) {
  const random = waterLabCreateRandom(seed >>> 0);
  const { cols, rows } = sim;
  const worldW = cols * sim.cellSize;
  const worldH = rows * sim.cellSize;

  // Rolled once, up front, same reasoning as the 'hills' fix in
  // presets.js: a shared set of randomized features evaluated per-cell,
  // never fresh-rolled features per cell (that produces noise, not the
  // smooth shared shape the preset is named for).
  const hills = [];
  if (preset === 'hills' || preset === 'islands') {
    const count = preset === 'islands' ? 5 : 6;
    for (let h = 0; h < count; h += 1) {
      hills.push({
        hx: random() * worldW,
        hy: random() * worldH,
        radius: (preset === 'islands' ? 90 + random() * 160 : 140 + random() * 300),
        peak: preset === 'islands' ? 50 + random() * 40 : (random() - 0.35) * 70,
      });
    }
  }

  let maze = null;
  if (preset === 'maze') {
    const targetPixel = 3; // terrain cells per maze-grid cell
    const mazeCols = Math.max(4, Math.min(14, Math.round(cols / (targetPixel * 2))));
    const mazeRows = Math.max(4, Math.min(14, Math.round(rows / (targetPixel * 2))));
    maze = { ...carveMaze(mazeCols, mazeRows, random), mazeCols, mazeRows };
  }

  // Beach/river/dunes/valley all use a few fixed wiggly-channel wave
  // terms -- rolled once here rather than being pure functions of x so
  // the same preset doesn't look identical (and identically seeded) on
  // every load; small random phase/amplitude jitter per load instead.
  const wave = {
    phase1: random() * Math.PI * 2,
    phase2: random() * Math.PI * 2,
    amp: 0.8 + random() * 0.4,
  };

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col;
      const x = col * sim.cellSize + sim.cellSize / 2;
      const y = row * sim.cellSize + sim.cellSize / 2;
      const u = x / worldW; // 0..1 across the map
      const v = y / worldH; // 0..1 down the map
      let height = 0;

      if (preset === 'slope') {
        height = lerp(40, -40, u);
      } else if (preset === 'basin') {
        const dx = (x - worldW / 2) / (worldW / 2);
        const dy = (y - worldH / 2) / (worldH / 2);
        const dist = Math.sqrt(dx * dx + dy * dy);
        height = -70 + dist * dist * 100;
      } else if (preset === 'hills') {
        for (let h = 0; h < hills.length; h += 1) {
          const { hx, hy, radius, peak } = hills[h];
          const d = Math.hypot(x - hx, y - hy) / radius;
          height += peak * Math.max(0, 1 - d * d);
        }
      } else if (preset === 'islands') {
        height = -60;
        for (let h = 0; h < hills.length; h += 1) {
          const { hx, hy, radius, peak } = hills[h];
          const d = Math.hypot(x - hx, y - hy) / radius;
          height = Math.max(height, peak * Math.max(0, 1 - d * d) - 60 * Math.max(0, d - 1 + 0.3));
        }
      } else if (preset === 'canyon') {
        // Two high plateaus either side of a narrow, steep-walled trench
        // running down the middle of the map.
        const canyonX = worldW / 2 + Math.sin(v * 6 + wave.phase1) * worldW * 0.06;
        const distFromCanyon = Math.abs(x - canyonX);
        const halfWidth = worldW * 0.09;
        if (distFromCanyon < halfWidth) {
          const t = distFromCanyon / halfWidth;
          height = lerp(-95, 55, t * t);
        } else {
          height = 55 + Math.min(20, (distFromCanyon - halfWidth) * 0.05);
        }
      } else if (preset === 'beach') {
        // High dry land on the left, a gentle shoreline, open sea on the
        // right, with a couple of low dune ripples on the dry side.
        const shore = lerp(60, -70, Math.pow(u, 1.4));
        const dunes = u < 0.45 ? Math.sin(u * 40 + wave.phase1) * 6 * wave.amp : 0;
        height = shore + dunes;
      } else if (preset === 'river') {
        // A single winding channel from one edge to the other, cut into
        // gently sloped ground (so it reads as a river valley, not a
        // perfectly flat plain with a ditch in it).
        const slope = lerp(25, -10, u);
        const riverX = worldW * (0.5 + 0.25 * Math.sin(v * 5 + wave.phase1) + 0.08 * Math.sin(v * 11 + wave.phase2));
        const distFromRiver = Math.abs(x - riverX);
        const carve = Math.max(0, 1 - distFromRiver / (worldW * 0.05));
        height = slope - carve * carve * 70;
      } else if (preset === 'maze') {
        const gx = Math.min(maze.gridW - 1, Math.floor(u * maze.gridW));
        const gy = Math.min(maze.gridH - 1, Math.floor(v * maze.gridH));
        height = maze.isOpen(gx, gy) ? -15 : 65;
      } else if (preset === 'lagoon') {
        // A raised circular rim (like a coral atoll) with a calmer, lower
        // pool in the middle and open (lower still) water outside it.
        const dist = Math.hypot(x - worldW / 2, y - worldH / 2) / (Math.min(worldW, worldH) / 2);
        const rim = Math.exp(-Math.pow((dist - 0.75) * 6, 2)) * 85;
        const base = dist < 0.75 ? -25 : -55;
        height = base + rim;
      } else if (preset === 'crater') {
        // Steep raised rim around a deep central bowl, like an impact
        // crater -- distinct from 'basin' (a smooth, gentle bowl) by
        // having a sharp rim lip instead of a continuous curve.
        const dist = Math.hypot(x - worldW / 2, y - worldH / 2) / (Math.min(worldW, worldH) / 2);
        if (dist < 0.55) {
          height = lerp(-100, 20, Math.pow(dist / 0.55, 1.6));
        } else {
          const rim = Math.exp(-Math.pow((dist - 0.68) * 9, 2)) * 70;
          height = 20 + rim - Math.max(0, dist - 0.85) * 60;
        }
      } else if (preset === 'terraces') {
        // Stepped bands of elevation across the map, like rice terraces
        // on a hillside, each step flat with a short ramp to the next.
        const steps = 6;
        const raw = lerp(70, -70, u);
        const stepSize = 140 / steps;
        height = Math.round(raw / stepSize) * stepSize;
      } else if (preset === 'plateau') {
        // A single flat raised highland with steep cliff edges dropping
        // to low ground, off-center so the cliff itself is interesting
        // to route water around.
        const dx = (x - worldW * 0.6) / (worldW * 0.32);
        const dy = (y - worldH * 0.45) / (worldH * 0.32);
        const dist = Math.sqrt(dx * dx + dy * dy);
        height = dist < 1 ? 65 : lerp(65, -45, Math.min(1, (dist - 1) * 2.2));
      } else if (preset === 'dunes') {
        // Parallel wavy ridges, like wind-blown sand dunes, trending
        // diagonally across the map.
        const ridge = (x * 0.9 + y * 1.3) * 0.02;
        height = Math.sin(ridge + wave.phase1) * 35 * wave.amp + Math.sin(ridge * 2.3 + wave.phase2) * 10;
      } else if (preset === 'valley') {
        // A broad V-shaped valley floor between two ridgelines running
        // the length of the map, open at both ends (unlike 'canyon',
        // whose walls are steep and narrow).
        const center = worldW / 2 + Math.sin(v * 4 + wave.phase1) * worldW * 0.05;
        const dist = Math.abs(x - center) / (worldW * 0.5);
        height = lerp(-50, 60, Math.min(1, dist));
      }

      sim.terrain[idx] = Math.max(WATER_TOPO_MIN_HEIGHT, Math.min(WATER_TOPO_MAX_HEIGHT, height));
    }
  }
}
