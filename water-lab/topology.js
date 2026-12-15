// Water Lab -- topology (terrain + level markers) save/load. Both the
// "Both" localStorage-and-JSON-file answer and the editor/sim split are
// covered here: a topology is {cols, rows, cellSize, heights[], start,
// end}, with no water DEPTH state (depth is always something you pour
// fresh, never saved) -- start/end are level design, not simulation
// state, so they persist the same way the terrain itself does.

const WATER_LAB_STORAGE_KEY = 'waterLab.savedTopologies.v1';

function serializeTopology(sim, name) {
  return {
    version: 2,
    name: name || 'untitled',
    cols: sim.cols,
    rows: sim.rows,
    cellSize: sim.cellSize,
    heights: Array.from(sim.terrain),
    start: sim.start,
    end: sim.end,
    savedAt: Date.now(),
  };
}

function createSimFromTopology(topo) {
  const sim = createWaterSim(topo.cols, topo.rows, topo.cellSize);
  const count = Math.min(topo.heights.length, sim.terrain.length);
  for (let i = 0; i < count; i += 1) sim.terrain[i] = topo.heights[i];
  // Older (version 1) saved topologies simply have no start/end field at
  // all -- `|| null` reads those the same as "nothing placed yet" rather
  // than needing a version check. A start saved before pipe angle/rate
  // existed just won't have those two fields either -- backfill the same
  // defaults setWaterSimStart itself uses for a freshly-placed one.
  sim.start = topo.start || null;
  if (sim.start) {
    if (sim.start.angle == null) sim.start.angle = WATER_START_DEFAULT_ANGLE;
    if (sim.start.pourRate == null) sim.start.pourRate = WATER_START_DEFAULT_POUR_RATE;
  }
  sim.end = topo.end || null;
  return sim;
}

function loadAllSavedTopologies() {
  try {
    const raw = localStorage.getItem(WATER_LAB_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (err) {
    console.warn('Water Lab: could not read saved topologies', err);
    return {};
  }
}

function listSavedTopologyNames() {
  return Object.keys(loadAllSavedTopologies()).sort();
}

function saveTopologyToStorage(name, topo) {
  const all = loadAllSavedTopologies();
  all[name] = topo;
  localStorage.setItem(WATER_LAB_STORAGE_KEY, JSON.stringify(all));
}

function loadTopologyFromStorage(name) {
  return loadAllSavedTopologies()[name] || null;
}

function deleteTopologyFromStorage(name) {
  const all = loadAllSavedTopologies();
  delete all[name];
  localStorage.setItem(WATER_LAB_STORAGE_KEY, JSON.stringify(all));
}

function downloadTopologyAsJSON(topo) {
  const blob = new Blob([JSON.stringify(topo, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${(topo.name || 'topology').replace(/[^a-z0-9_-]+/gi, '_')}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function readTopologyFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        resolve(JSON.parse(reader.result));
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}
