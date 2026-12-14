const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Stream/real-physics follow-up to the flood mechanic (direct requests:
// "make the water follow a stream that eventually connects to the sand
// castle", then "also make water behave like actual water physics") --
// replaces the old "random neighbor pick weighted toward the goal" spread
// (js/flood.js's previous flowFromCell) with a real terrain heightmap
// (buildFloodTerrain) and a surface-equalizing flow rule (accumulateOutflow):
// water now flows toward whichever neighbor has the lower TERRAIN+WATER
// surface, the same "water finds its own level" rule real water follows,
// and the terrain itself carves a shallow channel along the map's own
// `stream` polyline (SAND_CASTLE_STREAM, js/map.js) plus an overall tilt
// toward the castle.

test('the stream channel is carved into terrain as the lowest ground on the map', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const stream = game.MAP_TYPES.sandCastle.stream;
  assert.ok(Array.isArray(stream) && stream.length > 1, 'Sand Castle should define a stream polyline');

  // A point right on the stream's own centerline...
  const onStream = stream[Math.floor(stream.length / 2)];
  const onCell = game.worldToFloodCell(onStream.x, onStream.y);
  const onHeight = game.getFloodTerrainHeight(onCell.col, onCell.row);

  // ...should be lower ground than a point far off to the side of it at
  // the same rough x position (same tilt contribution, so the difference
  // is purely the channel).
  const offCell = game.worldToFloodCell(onStream.x, onStream.y + 220);
  const offHeight = game.getFloodTerrainHeight(offCell.col, offCell.row);

  assert.ok(onHeight < offHeight, 'the stream centerline should be carved lower than ground far away from it');
});

test('terrain generally tilts downward from the shore toward the castle', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const goal = game.getMapGoal();

  // Sample well off the stream's own line (y=550, away from every
  // waypoint) so only the global tilt component is being compared.
  const nearShore = game.worldToFloodCell(40, 550);
  const nearCastle = game.worldToFloodCell(goal.x - 40, 550);
  assert.ok(
    game.getFloodTerrainHeight(nearCastle.col, nearCastle.row) < game.getFloodTerrainHeight(nearShore.col, nearShore.row),
    'ground near the castle should be lower than ground near the shore, away from the channel'
  );
});

test('water flows toward the carved channel rather than spreading evenly in every direction', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const stream = game.MAP_TYPES.sandCastle.stream;
  const waypoint = stream[2]; // an interior waypoint, well clear of the map edges and obstacles

  // Drop a single slug of water one cell above the channel (toward the
  // shore side, y smaller) -- confirm it drains toward the (lower)
  // channel rather than pooling in place or spreading symmetrically.
  const sourceCell = game.worldToFloodCell(waypoint.x, waypoint.y - 60);
  game.setFloodLevel(sourceCell.col, sourceCell.row, 80);

  // Summed over a region (not just the two immediate row neighbors) --
  // water-lab's engine (see js/flood.js's own header: "replace flood.js's
  // engine everywhere") spreads via full 8-direction diagonal flow across
  // several substeps per tick, so a single slug's peak often drifts
  // sideways along the slope rather than straight down the source cell's
  // own column; a single adjacent cell can register less of it by chance
  // even while the water is still clearly, overwhelmingly moving toward
  // the channel in aggregate, which is what actually matters here.
  for (let i = 0; i < 8; i += 1) game.updateFlood(1 / 60, 1);
  let towardSum = 0;
  let awaySum = 0;
  for (let col = sourceCell.col - 6; col <= sourceCell.col + 6; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) {
      const level = game.getFloodLevel(col, row);
      if (row > sourceCell.row) towardSum += level; // channel-ward of the source
      else if (row < sourceCell.row) awaySum += level; // shore-ward of the source
    }
  }
  assert.ok(towardSum > awaySum, 'water should preferentially flow toward the lower, channel-ward side');
});

test('surface-equalizing flow conserves total water in the interior (no source, no clamping, no obstacles)', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  // Build a small blob of water well inside the grid, far from every
  // edge/obstacle/clamp boundary, so total volume should be exactly
  // conserved by a redistribution-only tick.
  const center = game.worldToFloodCell(400, 300);
  game.setFloodLevel(center.col, center.row, 50);
  game.setFloodLevel(center.col + 1, center.row, 10);

  let before = 0;
  for (let col = 0; col < game.FLOOD_COLS; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) before += game.getFloodLevel(col, row);
  }

  game.updateFlood(0, 1); // deltaSeconds=0 so the spawn-edge source adds nothing this tick -- isolates pure redistribution
  let after = 0;
  for (let col = 0; col < game.FLOOD_COLS; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) after += game.getFloodLevel(col, row);
  }

  assert.ok(Math.abs(after - before) < 1e-6, `redistribution alone should conserve total water (before=${before}, after=${after})`);
});

test('buildFloodTerrain falls back to flat (all-zero) terrain for a map with no stream of its own', () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.archeryRange); // no `stream` field
  game.buildFloodTerrain();
  for (let col = 0; col < game.FLOOD_COLS; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) {
      assert.equal(game.getFloodTerrainHeight(col, row), 0);
    }
  }
});
