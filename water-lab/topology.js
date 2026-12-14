// Water Lab -- topology (terrain-only) save/load. Both the "Both"
// localStorage-and-JSON-file answer and the editor/sim split are covered
// here: a topology is just {cols, rows, cellSize, heights[]}, with no
// water state (depth is always something you pour fresh, never saved).

const WATER_LAB_STORAGE_KEY = 'waterLab.savedTopologies.v1';

function serializeTopology(sim, name) {
  return {
    version: 1,
    name: name || 'untitled',
    cols: sim.cols,
    rows: sim.rows,
    cellSize: sim.cellSize,
    heights: Array.from(sim.terrain),
    savedAt: Date.now(),
  };
}

function createSimFromTopology(topo) {
  const sim = createWaterSim(topo.cols, topo.rows, topo.cellSize);
  const count = Math.min(topo.heights.length, sim.terrain.length);
  for (let i = 0; i < count; i += 1) sim.terrain[i] = topo.heights[i];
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
