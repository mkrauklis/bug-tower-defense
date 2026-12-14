// Water Lab -- a handful of terrain presets for quickly exercising the
// sim (flat/slope are trivial sanity checks, basin/hills/channel are the
// ones that actually show off pooling + depth-based color + flow routing
// around raised ground). Each just fills sim.terrain in place.

const WATER_PRESET_NAMES = ['flat', 'slope', 'basin', 'hills', 'channel'];

function generatePresetTerrain(sim, preset, seed) {
  const random = waterLabCreateRandom(seed >>> 0);
  const { cols, rows } = sim;
  const worldW = cols * sim.cellSize;
  const worldH = rows * sim.cellSize;

  // Direct report: "there's a wide variety of elevation that can be all
  // the same color with no topo lines" -- part of the real cause (for
  // the 'hills' preset specifically) turned out to be this: the 6
  // hills' own random center/radius/peak were being rolled freshly
  // INSIDE the per-cell loop below, instead of once each before it. That
  // meant every single cell evaluated its height against 6 BRAND NEW
  // random hills of its own, centered at essentially unrelated random
  // points -- so a hill's "radius" almost never actually contained the
  // very cell that just rolled it, and the result was close to pure
  // per-cell noise (confirmed directly: adjacent cells sampled at
  // 0.00, -4.7, 0.0, 22.4, 0.0, 0.0... -- not a smooth bump field at
  // all), not the 6 smooth, shared, overlapping hills the preset is
  // named for. Rolling all 6 hills' parameters ONCE here, before the
  // per-cell loop, is the actual fix -- drawWaterTopology's dynamic
  // color-range change (see render.js) only makes correctly-generated
  // terrain easier to read; it can't fix terrain that's broken upstream.
  const hills = [];
  if (preset === 'hills') {
    for (let h = 0; h < 6; h += 1) {
      hills.push({
        hx: random() * worldW,
        hy: random() * worldH,
        // 60-180 (the original, already-broken value) reads as fairly
        // steep and cramped once 6 of them can genuinely overlap (they
        // never did before this bug was fixed) -- confirmed directly,
        // side by side, that 140-440 reads as clearly separated, gently
        // rounded hills instead of a lumpy mosaic at this map's scale.
        radius: 140 + random() * 300,
        peak: (random() - 0.35) * 70,
      });
    }
  }

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const idx = row * cols + col;
      const x = col * sim.cellSize + sim.cellSize / 2;
      const y = row * sim.cellSize + sim.cellSize / 2;
      let height = 0;

      if (preset === 'slope') {
        height = lerp(40, -40, x / worldW);
      } else if (preset === 'basin') {
        const dx = (x - worldW / 2) / (worldW / 2);
        const dy = (y - worldH / 2) / (worldH / 2);
        const dist = Math.sqrt(dx * dx + dy * dy);
        height = -70 + dist * dist * 100;
      } else if (preset === 'hills') {
        height = 0;
        for (let h = 0; h < hills.length; h += 1) {
          const { hx, hy, radius, peak } = hills[h];
          const d = Math.hypot(x - hx, y - hy) / radius;
          height += peak * Math.max(0, 1 - d * d);
        }
      } else if (preset === 'channel') {
        const slope = lerp(30, -50, x / worldW);
        const channelY = worldH / 2 + Math.sin(x * 0.01) * worldH * 0.18;
        const distFromChannel = Math.abs(y - channelY);
        const carve = Math.max(0, 1 - distFromChannel / (worldH * 0.1));
        height = slope - carve * carve * 55;
      }

      sim.terrain[idx] = Math.max(WATER_TOPO_MIN_HEIGHT, Math.min(WATER_TOPO_MAX_HEIGHT, height));
    }
  }
}
