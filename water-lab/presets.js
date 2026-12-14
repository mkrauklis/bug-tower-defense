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
        for (let h = 0; h < 6; h += 1) {
          const hx = random() * worldW;
          const hy = random() * worldH;
          const radius = 60 + random() * 120;
          const peak = (random() - 0.35) * 70;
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
