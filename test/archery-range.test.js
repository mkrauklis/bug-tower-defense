const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGameContext, loadFullGameContext } = require('./support/loadGame');

// Archery Range (MAP_TYPES.archeryRange, js/map.js): originally built as
// Sandbox's own dedicated map, as part of the per-building-gamemode course
// correction relayed from the peer session — "instead for gamemodes they
// each have there own building for example sandbox will just be archery
// and the map will look like a archery map." A later direct follow-up
// ("make sandbox just the normal map") moved Sandbox onto
// MAP_TYPES.sandCastle instead (see 'start:archery' in activateRegion(),
// js/game.js); this map itself is left intact below, unreachable from the
// UI (deliberately left OUT of MAP_TYPE_ORDER, same "own-building-only"
// exclusion theHollowEvent/theBlizzardEvent use) but still exercised
// directly by these tests and by a couple of other tests that want a
// generic open-field map fixture.

function makeNoopCtx() {
  return new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        return () => {};
      },
      set() {
        return true;
      },
    }
  );
}

test('MAP_TYPES.archeryRange is a real open-field map with its own goal/obstacles/spawn edge, excluded from MAP_TYPE_ORDER and the map-select carousel', () => {
  const game = loadFullGameContext();
  const map = game.MAP_TYPES.archeryRange;

  assert.equal(map.terrain, 'archery');
  assert.equal(map.openField, true);
  assert.equal(typeof map.goal.x, 'number');
  assert.equal(typeof map.goal.y, 'number');
  assert.ok(map.goal.radius > 0);
  assert.ok(Array.isArray(map.obstacles) && map.obstacles.length > 0);
  assert.equal(typeof map.spawnEdge.x1, 'number');

  assert.equal(game.MAP_TYPE_ORDER.includes('archeryRange'), false);
  assert.equal(game.listAllMaps().some((m) => m.id === 'archeryRange'), false);
});

test('TERRAIN_THEMES.archery is registered — renderMap() would throw without it', () => {
  const game = loadGameContext();
  assert.equal(typeof game.TERRAIN_THEMES.archery, 'object');
  assert.equal(typeof game.TERRAIN_THEMES.archery.renderDecor, 'function');
});

test('renderMap never throws for the Archery Range\'s own terrain/decor (hay bales, target, tree-lined field)', () => {
  const game = loadGameContext();
  game.setActiveMap(game.MAP_TYPES.archeryRange);
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderMap(ctx, { width: 960, height: 640 }, 1.4));
});

test('buildOpenFieldRoute never crosses a hay bale by less than the requested clearance, across every bale and a couple of enemy radii', () => {
  const game = loadGameContext();
  const map = game.MAP_TYPES.archeryRange;
  const { obstacles, goal, spawnEdge } = map;

  [6, 16].forEach((enemyRadius) => {
    for (let i = 0; i <= 2; i += 1) {
      const t = i / 2;
      const spawnX = spawnEdge.x1 + (spawnEdge.x2 - spawnEdge.x1) * t;
      const spawnY = spawnEdge.y1 + (spawnEdge.y2 - spawnEdge.y1) * t;
      const route = game.buildOpenFieldRoute(spawnX, spawnY, goal.x, goal.y, obstacles, enemyRadius);

      for (let s = 0; s < route.length - 1; s += 1) {
        const a = route[s];
        const b = route[s + 1];
        for (let sample = 0; sample <= 10; sample += 1) {
          const tt = sample / 10;
          const px = a.x + (b.x - a.x) * tt;
          const py = a.y + (b.y - a.y) * tt;
          obstacles.forEach((obstacle) => {
            const clearance = game.distanceToObstacle(px, py, obstacle) - enemyRadius;
            assert.ok(clearance > -1, `route for radius ${enemyRadius} clipped a hay bale by ${-clearance}px`);
          });
        }
      }
    }
  });
});

test('MAP_ROSTERS has no \'archery\' entry, so getActiveRoster falls back to the Tide roster on a map with no roster of its own', () => {
  const game = loadGameContext();
  assert.equal(game.MAP_ROSTERS.archery, undefined);

  game.setActiveMap(game.MAP_TYPES.archeryRange);
  assert.equal(game.getActiveRoster(), game.TIDE_ROSTER);
});

test('getAllSpawnableEnemyKeys lists every roster\'s own keys combined once the Archery Range is active', () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.sandCastle);
  const tideKeys = game.getAllSpawnableEnemyKeys();

  game.setActiveMap(game.MAP_TYPES.archeryRange);
  // Only one roster exists right now (Tide), so this is currently
  // identical to Sand Castle's own keys — but it's driven by iterating
  // every MAP_ROSTERS entry (isEveryEnemyTerrain), not hardcoded to Tide,
  // so it stays correct if a second roster is ever added.
  assert.deepEqual(game.getAllSpawnableEnemyKeys(), tideKeys);
});
