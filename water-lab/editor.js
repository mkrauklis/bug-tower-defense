// Water Lab -- editor.html's page glue: pile/shovel terrain sculpting,
// save/load (localStorage + JSON file), and an optional "test water"
// mode that reuses the exact same engine.js/render.js the sim page uses.

const canvas = document.getElementById('editor-canvas');
const ctx = canvas.getContext('2d');

// Direct request: "scale to fill the screen". The sim itself always runs
// at its true cols*cellSize resolution (canvas.width/height) -- this only
// scales how big that renders on screen via CSS, same idea as a pixel-art
// game upscaling its framebuffer. Letterboxed to the canvas area's own
// aspect ratio (not stretched) so world-space stays undistorted, and
// sized explicitly in JS rather than via CSS object-fit so the element's
// own box exactly matches the visible content -- canvasPoint()'s
// getBoundingClientRect()-based math would otherwise be off inside
// object-fit's letterboxing margins.
function resizeCanvasToFit() {
  const area = canvas.parentElement;
  const scale = Math.min(area.clientWidth / canvas.width, area.clientHeight / canvas.height);
  canvas.style.width = `${canvas.width * scale}px`;
  canvas.style.height = `${canvas.height * scale}px`;
}
window.addEventListener('resize', resizeCanvasToFit);

const el = {
  newWidth: document.getElementById('new-width'),
  newHeight: document.getElementById('new-height'),
  newCellSize: document.getElementById('new-cell-size'),
  newMapBtn: document.getElementById('new-map-btn'),
  tilePileBtn: document.getElementById('tool-pile-btn'),
  toolShovelBtn: document.getElementById('tool-shovel-btn'),
  toolBulldozerBtn: document.getElementById('tool-bulldozer-btn'),
  toolEyedropperBtn: document.getElementById('tool-eyedropper-btn'),
  toolStartBtn: document.getElementById('tool-start-btn'),
  toolEndBtn: document.getElementById('tool-end-btn'),
  brushRadius: document.getElementById('brush-radius'),
  brushRadiusValue: document.getElementById('brush-radius-value'),
  brushStrength: document.getElementById('brush-strength'),
  brushStrengthValue: document.getElementById('brush-strength-value'),
  targetHeight: document.getElementById('target-height'),
  targetHeightValue: document.getElementById('target-height-value'),
  startAngle: document.getElementById('start-angle'),
  startAngleValue: document.getElementById('start-angle-value'),
  startRate: document.getElementById('start-rate'),
  startRateValue: document.getElementById('start-rate-value'),
  endRadius: document.getElementById('end-radius'),
  endRadiusValue: document.getElementById('end-radius-value'),
  statCastleHealth: document.getElementById('stat-castle-health'),
  mapName: document.getElementById('map-name'),
  saveBtn: document.getElementById('save-btn'),
  savedSelect: document.getElementById('saved-select'),
  loadBtn: document.getElementById('load-btn'),
  deleteBtn: document.getElementById('delete-btn'),
  exportBtn: document.getElementById('export-btn'),
  importInput: document.getElementById('import-input'),
  testWaterBtn: document.getElementById('test-water-btn'),
  clearWaterBtn: document.getElementById('clear-water-btn'),
};

let sim = null;
let tool = 'pile'; // 'pile' | 'shovel' | 'bulldozer' | 'eyedropper' | 'start' | 'end'
let testWaterEnabled = false;

// Direct request: "a radius for the water to damage it" -- mirrors
// js/flood.js's own getFloodGoalDamage (see engine.js's drainWaterEnd
// for the ported formula). `lastDamageRate` is damage/SECOND (not
// damage-this-tick) purely for drawWaterEnd's danger-color scaling, which
// shouldn't depend on the current frame's dt.
const CASTLE_START_HEALTH = 100;
let castleHealth = CASTLE_START_HEALTH;
let lastDamageRate = 0;
function resetCastleHealth() {
  castleHealth = CASTLE_START_HEALTH;
  lastDamageRate = 0;
}

function buildFlatSim(cols, rows, cellSize) {
  sim = createWaterSim(cols, rows, cellSize);
  canvas.width = cols * cellSize;
  canvas.height = rows * cellSize;
  resizeCanvasToFit();
  resetCastleHealth();
}

el.newMapBtn.addEventListener('click', () => {
  const worldW = Math.max(100, Number(el.newWidth.value) || 800);
  const worldH = Math.max(100, Number(el.newHeight.value) || 500);
  const cellSize = Number(el.newCellSize.value) || 6;
  const cols = Math.max(4, Math.round(worldW / cellSize));
  const rows = Math.max(4, Math.round(worldH / cellSize));
  buildFlatSim(cols, rows, cellSize);
});

const TOOL_BUTTONS = {
  pile: el.tilePileBtn,
  shovel: el.toolShovelBtn,
  bulldozer: el.toolBulldozerBtn,
  eyedropper: el.toolEyedropperBtn,
  start: el.toolStartBtn,
  end: el.toolEndBtn,
};

function setTool(nextTool) {
  tool = nextTool;
  Object.entries(TOOL_BUTTONS).forEach(([name, btn]) => btn.classList.toggle('active', name === nextTool));
}

Object.entries(TOOL_BUTTONS).forEach(([name, btn]) => btn.addEventListener('click', () => setTool(name)));

function bindSliderDisplay(input, display, decimals) {
  input.addEventListener('input', () => {
    display.textContent = decimals ? Number(input.value).toFixed(decimals) : input.value;
  });
}
bindSliderDisplay(el.brushRadius, el.brushRadiusValue, 0);
bindSliderDisplay(el.brushStrength, el.brushStrengthValue, 0);
bindSliderDisplay(el.targetHeight, el.targetHeightValue, 0);
bindSliderDisplay(el.startAngle, el.startAngleValue, 0);
bindSliderDisplay(el.startRate, el.startRateValue, 0);
bindSliderDisplay(el.endRadius, el.endRadiusValue, 0);
// Live-adjust an already-placed start/end marker too, not just the
// slider's own label -- no need to re-place either one to tweak it.
el.startAngle.addEventListener('input', () => {
  if (sim && sim.start) sim.start.angle = Number(el.startAngle.value);
});
el.startRate.addEventListener('input', () => {
  if (sim && sim.start) sim.start.pourRate = Number(el.startRate.value);
});
el.endRadius.addEventListener('input', () => {
  if (sim && sim.end) sim.end.radius = Number(el.endRadius.value);
});

function refreshSavedOptions() {
  const names = listSavedTopologyNames();
  el.savedSelect.innerHTML = names.length
    ? names.map((name) => `<option value="${name}">${name}</option>`).join('')
    : '<option value="">(none saved)</option>';
}
refreshSavedOptions();

el.saveBtn.addEventListener('click', () => {
  const name = el.mapName.value.trim();
  if (!name) {
    alert('Give the map a name first.');
    return;
  }
  saveTopologyToStorage(name, serializeTopology(sim, name));
  refreshSavedOptions();
  el.savedSelect.value = name;
});

function loadTopoIntoEditor(topo) {
  sim = createSimFromTopology(topo);
  canvas.width = sim.cols * sim.cellSize;
  canvas.height = sim.rows * sim.cellSize;
  resizeCanvasToFit();
  el.newWidth.value = sim.cols * sim.cellSize;
  el.newHeight.value = sim.rows * sim.cellSize;
  el.newCellSize.value = String(sim.cellSize);
  el.mapName.value = topo.name || el.mapName.value;
  if (sim.start) {
    el.startAngle.value = String(sim.start.angle);
    el.startAngleValue.textContent = String(sim.start.angle);
    el.startRate.value = String(sim.start.pourRate);
    el.startRateValue.textContent = String(sim.start.pourRate);
  }
  if (sim.end) {
    el.endRadius.value = String(sim.end.radius);
    el.endRadiusValue.textContent = String(sim.end.radius);
  }
  resetCastleHealth();
}

el.loadBtn.addEventListener('click', () => {
  const name = el.savedSelect.value;
  if (!name) return;
  const topo = loadTopologyFromStorage(name);
  if (topo) loadTopoIntoEditor(topo);
});

el.deleteBtn.addEventListener('click', () => {
  const name = el.savedSelect.value;
  if (!name) return;
  if (!confirm(`Delete saved map "${name}"? This can't be undone.`)) return;
  deleteTopologyFromStorage(name);
  refreshSavedOptions();
});

el.exportBtn.addEventListener('click', () => {
  downloadTopologyAsJSON(serializeTopology(sim, el.mapName.value.trim() || 'topology'));
});

el.importInput.addEventListener('change', async () => {
  const file = el.importInput.files[0];
  if (!file) return;
  try {
    const topo = await readTopologyFromFile(file);
    loadTopoIntoEditor(topo);
  } catch (err) {
    alert(`Could not read that file as a topology: ${err.message}`);
  }
  el.importInput.value = '';
});

el.testWaterBtn.addEventListener('click', () => {
  testWaterEnabled = !testWaterEnabled;
  el.testWaterBtn.textContent = testWaterEnabled ? 'Disable test water' : 'Enable test water';
  el.testWaterBtn.classList.toggle('active', testWaterEnabled);
  resetWater(sim);
  resetCastleHealth(); // fresh run every time, whether starting or stopping
});
el.clearWaterBtn.addEventListener('click', () => {
  resetWater(sim);
  resetCastleHealth();
});

// Brush interaction -- same "hold to build up" language as the sim
// page's faucet: holding sculpts more, pile/shovel sign comes from
// `tool`. While Test Water is on, the SAME click-and-hold instead pours,
// via pourWaterBrush, so switching modes doesn't require learning a
// second interaction.
let isHeld = false;
let cursorX = 0;
let cursorY = 0;
let hasCursor = false;

function canvasPoint(evt) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((evt.clientX - rect.left) / rect.width) * canvas.width,
    y: ((evt.clientY - rect.top) / rect.height) * canvas.height,
  };
}

canvas.addEventListener('mousedown', (evt) => {
  const p = canvasPoint(evt);
  cursorX = p.x;
  cursorY = p.y;
  hasCursor = true;
  if (tool === 'eyedropper' && !testWaterEnabled) {
    // One-shot sample, not a hold-to-build-up brush: pick up this point's
    // height into "Bulldozer height" and switch straight to the Bulldozer
    // tool, same as an eyedropper in any paint program.
    const sampled = Math.round(sampleTerrainHeight(sim, p.x, p.y));
    el.targetHeight.value = String(sampled);
    el.targetHeightValue.textContent = String(sampled);
    setTool('bulldozer');
    return;
  }
  if (tool === 'start' && !testWaterEnabled) {
    // One-shot placement, same as the eyedropper -- a pipe isn't
    // something you'd "hold and drag" to build up. Picks up whatever the
    // angle/rate sliders are currently set to, same as 'end' below reads
    // its own radius slider at placement time.
    setWaterSimStart(sim, p.x, p.y, Number(el.startAngle.value), Number(el.startRate.value));
    return;
  }
  if (tool === 'end' && !testWaterEnabled) {
    setWaterSimEnd(sim, p.x, p.y, Number(el.endRadius.value));
    resetCastleHealth(); // a (re)placed castle starts undamaged
    return;
  }
  isHeld = true;
});
canvas.addEventListener('mousemove', (evt) => {
  const p = canvasPoint(evt);
  cursorX = p.x;
  cursorY = p.y;
  hasCursor = true;
});
canvas.addEventListener('mouseleave', () => {
  hasCursor = false;
});
window.addEventListener('mouseup', () => {
  isHeld = false;
});

const EDITOR_POUR_RATE = 240;
// How fast the Bulldozer brush snaps to its target height, independent of
// the Pile/Shovel "Brush strength" slider (that slider's units are
// height/second to ADD, which isn't what this tool does) -- high enough
// that under a second of holding already reads as "set", not "sculpted".
const BULLDOZER_CONVERGE_PER_SECOND = 6;
// The start pipe's own continuous output -- same shape as the manual
// faucet (pourWaterBrush), just always-on instead of click-driven, and a
// tighter radius since it's meant to read as "a pipe", not a wide hose.
// The RATE itself is per-map now (sim.start.pourRate, see "Water rate"
// slider above) -- only the outlet radius is still a fixed lab constant.
const PIPE_OUTLET_RADIUS = 14;

let lastFrameTime = performance.now();

function frame(now) {
  const dt = Math.min(1 / 20, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (isHeld && hasCursor) {
    const radius = Number(el.brushRadius.value);
    if (testWaterEnabled) {
      pourWaterBrush(sim, cursorX, cursorY, radius, EDITOR_POUR_RATE, dt);
    } else if (tool === 'bulldozer') {
      sculptTerrainBulldozer(sim, cursorX, cursorY, radius, Number(el.targetHeight.value), BULLDOZER_CONVERGE_PER_SECOND, dt);
    } else {
      const strength = Number(el.brushStrength.value) * (tool === 'pile' ? 1 : -1);
      sculptTerrainBrush(sim, cursorX, cursorY, radius, strength, dt);
    }
  }
  if (testWaterEnabled) {
    // The pipe pours on its own the whole time test water is running --
    // direct request's whole point of a "start" marker is a water source
    // you place once, not one you have to keep clicking.
    if (sim.start) {
      // Direct report: "the water needs to come out of the end of the
      // pipe" -- pour from the sprite's own (possibly rotated) opening,
      // not the base, now that angle can point it away from straight up.
      const outlet = getWaterStartOutlet(sim);
      pourWaterBrush(sim, outlet.x, outlet.y, PIPE_OUTLET_RADIUS, sim.start.pourRate, dt);
    }
    stepWaterSim(sim, dt, WATER_FLOW_RATE_DEFAULT);
    const damage = drainWaterEnd(sim, dt);
    castleHealth = Math.max(0, castleHealth - damage);
    lastDamageRate = dt > 0 ? damage / dt : 0;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (testWaterEnabled) {
    drawWaterScene(ctx, sim, 45);
  } else {
    drawWaterTopology(ctx, sim);
  }
  drawWaterStart(ctx, sim);
  drawWaterEnd(ctx, sim, now / 1000, lastDamageRate);
  if (hasCursor) {
    const TOOL_CURSOR_COLORS = {
      pile: 'rgba(255, 210, 120, 0.8)',
      shovel: 'rgba(255, 120, 120, 0.8)',
      bulldozer: 'rgba(140, 220, 160, 0.8)',
      eyedropper: 'rgba(220, 220, 255, 0.8)',
      start: 'rgba(120, 180, 255, 0.8)',
      end: 'rgba(255, 140, 140, 0.8)',
    };
    const cursorColor = testWaterEnabled ? 'rgba(180, 220, 255, 0.7)' : TOOL_CURSOR_COLORS[tool];
    if (!testWaterEnabled && (tool === 'start' || tool === 'end')) {
      // These are one-shot placements, not brushes -- a plain crosshair
      // reads better than a brush-radius ring that doesn't apply here.
      drawBrushCursor(ctx, cursorX, cursorY, 4, cursorColor);
    } else {
      drawBrushCursor(ctx, cursorX, cursorY, Number(el.brushRadius.value), cursorColor);
    }
  }

  el.statCastleHealth.textContent = sim.end ? castleHealth.toFixed(0) : '--';

  requestAnimationFrame(frame);
}

buildFlatSim(Math.round(800 / 6), Math.round(500 / 6), 6);
requestAnimationFrame(frame);
