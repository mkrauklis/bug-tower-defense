// Water Lab -- sim.html's page glue: owns the sim instance, the render
// loop, and all the control-panel wiring. Pure DOM/canvas code; all the
// actual simulation logic lives in engine.js.

const canvas = document.getElementById('sim-canvas');
const ctx = canvas.getContext('2d');

// Direct request: "scale to fill the screen" -- see editor.js's own copy
// of this function for why it's sized explicitly in JS (matching
// canvasPoint()'s getBoundingClientRect() math exactly) instead of via
// CSS object-fit. The imageRendering toggle (direct report: "artifacts
// that look like kaka", a moire pattern) is also explained there --
// nearest-neighbor downscaling (lab.css's unconditional pixelated) drops
// most source pixels per destination pixel instead of averaging them.
function resizeCanvasToFit() {
  const area = canvas.parentElement;
  const scale = Math.min(area.clientWidth / canvas.width, area.clientHeight / canvas.height);
  canvas.style.width = `${canvas.width * scale}px`;
  canvas.style.height = `${canvas.height * scale}px`;
  canvas.style.imageRendering = scale < 1 ? 'auto' : 'pixelated';
}
window.addEventListener('resize', resizeCanvasToFit);

const el = {
  worldWidth: document.getElementById('world-width'),
  worldHeight: document.getElementById('world-height'),
  cellSize: document.getElementById('cell-size'),
  rebuildBtn: document.getElementById('rebuild-grid-btn'),
  presetSelect: document.getElementById('preset-select'),
  regenerateBtn: document.getElementById('regenerate-btn'),
  savedTopoSelect: document.getElementById('saved-topo-select'),
  loadSavedBtn: document.getElementById('load-saved-btn'),
  importInput: document.getElementById('import-input'),
  pourRate: document.getElementById('pour-rate'),
  pourRateValue: document.getElementById('pour-rate-value'),
  brushRadius: document.getElementById('brush-radius'),
  brushRadiusValue: document.getElementById('brush-radius-value'),
  flowRate: document.getElementById('flow-rate'),
  flowRateValue: document.getElementById('flow-rate-value'),
  maxDepth: document.getElementById('max-depth'),
  maxDepthValue: document.getElementById('max-depth-value'),
  drainBtn: document.getElementById('drain-btn'),
  statFps: document.getElementById('stat-fps'),
  statActive: document.getElementById('stat-active'),
  statTotal: document.getElementById('stat-total'),
  statWater: document.getElementById('stat-water'),
  statCastleHealth: document.getElementById('stat-castle-health'),
};

let sim = null;
let lastPreset = 'basin';

// See editor.js's own copy of this for the full explanation -- presets
// here never carry a start/end of their own, but a LOADED topology can.
const CASTLE_START_HEALTH = 100;
let castleHealth = CASTLE_START_HEALTH;
let lastDamageRate = 0;
function resetCastleHealth() {
  castleHealth = CASTLE_START_HEALTH;
  lastDamageRate = 0;
}
// Rate itself is per-map now (sim.start.pourRate, set in the editor's
// "Water rate" slider) -- only the outlet radius is still a fixed lab
// constant here.
// Direct report: "the water is still coming out of the middle of the
// spout" -- at radius 14 (vs the pipe's own ~26px base-to-tip reach) the
// splash spread back down over half the pipe's visible length.
const PIPE_OUTLET_RADIUS = 6;

function buildSim(cols, rows, cellSize, preset) {
  sim = createWaterSim(cols, rows, cellSize);
  generatePresetTerrain(sim, preset, Date.now());
  canvas.width = cols * cellSize;
  canvas.height = rows * cellSize;
  resizeCanvasToFit();
  resetCastleHealth();
}

function rebuildFromControls() {
  const worldW = Math.max(100, Number(el.worldWidth.value) || 800);
  const worldH = Math.max(100, Number(el.worldHeight.value) || 500);
  const cellSize = Number(el.cellSize.value) || 6;
  const cols = Math.max(4, Math.round(worldW / cellSize));
  const rows = Math.max(4, Math.round(worldH / cellSize));
  lastPreset = el.presetSelect.value;
  buildSim(cols, rows, cellSize, lastPreset);
}

el.rebuildBtn.addEventListener('click', rebuildFromControls);
el.regenerateBtn.addEventListener('click', () => {
  lastPreset = el.presetSelect.value;
  generatePresetTerrain(sim, lastPreset, Date.now());
  resetWater(sim);
  resetCastleHealth();
});

function refreshSavedTopoOptions() {
  const names = listSavedTopologyNames();
  el.savedTopoSelect.innerHTML = names.length
    ? names.map((name) => `<option value="${name}">${name}</option>`).join('')
    : '<option value="">(none saved)</option>';
}
refreshSavedTopoOptions();

el.loadSavedBtn.addEventListener('click', () => {
  const name = el.savedTopoSelect.value;
  if (!name) return;
  const topo = loadTopologyFromStorage(name);
  if (!topo) return;
  sim = createSimFromTopology(topo);
  canvas.width = sim.cols * sim.cellSize;
  canvas.height = sim.rows * sim.cellSize;
  resizeCanvasToFit();
  el.worldWidth.value = sim.cols * sim.cellSize;
  el.worldHeight.value = sim.rows * sim.cellSize;
  el.cellSize.value = String(sim.cellSize);
  resetCastleHealth();
});

el.importInput.addEventListener('change', async () => {
  const file = el.importInput.files[0];
  if (!file) return;
  try {
    const topo = await readTopologyFromFile(file);
    sim = createSimFromTopology(topo);
    canvas.width = sim.cols * sim.cellSize;
    canvas.height = sim.rows * sim.cellSize;
    resizeCanvasToFit();
    el.worldWidth.value = sim.cols * sim.cellSize;
    el.worldHeight.value = sim.rows * sim.cellSize;
    el.cellSize.value = String(sim.cellSize);
    resetCastleHealth();
  } catch (err) {
    alert(`Could not read that file as a topology: ${err.message}`);
  }
  el.importInput.value = '';
});

el.drainBtn.addEventListener('click', () => {
  resetWater(sim);
  resetCastleHealth();
});

function bindSliderDisplay(input, display, decimals) {
  input.addEventListener('input', () => {
    display.textContent = decimals ? Number(input.value).toFixed(decimals) : input.value;
  });
}
bindSliderDisplay(el.pourRate, el.pourRateValue, 0);
bindSliderDisplay(el.brushRadius, el.brushRadiusValue, 0);
bindSliderDisplay(el.flowRate, el.flowRateValue, 0);
bindSliderDisplay(el.maxDepth, el.maxDepthValue, 0);

// Faucet interaction: holding the mouse down pours continuously; a quick
// down+up (under POUR_TAP_MS) still drops one small splash so a single
// click reads as "a drop of water", not nothing.
const POUR_TAP_MS = 180;
let isPouring = false;
let pourDownAt = 0;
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
  isPouring = true;
  pourDownAt = performance.now();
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

// Direct report: "we need to be able to pump up the flow rate of the
// start and the click. Are those two tied together now? If not, they
// should be." -- a loaded topology's own pipe rate now also governs
// manual clicks/splashes whenever a start exists, instead of a
// separate "Flow rate" slider value; that slider still applies on its
// own when testing a map with no start placed at all.
function getManualPourRate() {
  return sim.start ? sim.start.pourRate : Number(el.pourRate.value);
}

window.addEventListener('mouseup', () => {
  if (isPouring && performance.now() - pourDownAt < POUR_TAP_MS) {
    const radius = Number(el.brushRadius.value);
    pourWaterBrush(sim, cursorX, cursorY, radius, getManualPourRate(), 0.25); // one small splash's worth
  }
  isPouring = false;
});

// Main loop -- fixed-ish dt per frame, clamped so a backgrounded tab
// resuming doesn't dump a huge pending flow all at once.
let lastFrameTime = performance.now();
let fpsAccumulator = 0;
let fpsFrames = 0;
let fpsDisplayTimer = 0;
let statsTimer = 0;

function frame(now) {
  const dt = Math.min(1 / 20, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (isPouring && hasCursor) {
    const radius = Number(el.brushRadius.value);
    pourWaterBrush(sim, cursorX, cursorY, radius, getManualPourRate(), dt);
  }
  // A loaded topology's own pipe pours on its own, same as the editor's
  // test-water mode -- this page has no separate "enabled" toggle, so it
  // just always runs once a start marker exists.
  if (sim.start) {
    // Direct report: "the water needs to come out of the end of the
    // pipe" -- pour from the sprite's own (possibly rotated) opening,
    // not the base, now that angle can point it away from straight up.
    const outlet = getWaterStartOutlet(sim);
    pourWaterBrush(sim, outlet.x, outlet.y, PIPE_OUTLET_RADIUS, sim.start.pourRate, dt);
  }
  stepWaterSim(sim, dt, Number(el.flowRate.value));
  // Direct report: "make sure the water that's left behind evaporates
  // quickly... a splash of water should be gone in 10s" -- a lab-only
  // pass, never applied to the real game's own flood (see
  // evaporateWater's own comment, engine.js).
  evaporateWater(sim, dt);
  const damage = drainWaterEnd(sim, dt);
  castleHealth = Math.max(0, castleHealth - damage);
  lastDamageRate = dt > 0 ? damage / dt : 0;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawWaterScene(ctx, sim, Number(el.maxDepth.value));
  drawWaterStart(ctx, sim);
  drawWaterEnd(ctx, sim, now / 1000, lastDamageRate);
  if (hasCursor) {
    drawBrushCursor(ctx, cursorX, cursorY, Number(el.brushRadius.value), 'rgba(180, 220, 255, 0.7)');
  }

  fpsAccumulator += dt;
  fpsFrames += 1;
  fpsDisplayTimer += dt;
  if (fpsDisplayTimer >= 0.5) {
    el.statFps.textContent = (fpsFrames / fpsAccumulator).toFixed(0);
    fpsAccumulator = 0;
    fpsFrames = 0;
    fpsDisplayTimer = 0;
  }

  statsTimer += dt;
  if (statsTimer >= 0.25) {
    statsTimer = 0;
    el.statActive.textContent = sim.activeList.length;
    el.statTotal.textContent = sim.cols * sim.rows;
    el.statWater.textContent = getTotalWaterVolume(sim).toFixed(0);
    el.statCastleHealth.textContent = sim.end ? castleHealth.toFixed(0) : '--';
  }

  requestAnimationFrame(frame);
}

rebuildFromControls();
requestAnimationFrame(frame);
