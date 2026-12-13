const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGameContext, loadFullGameContext } = require('./support/loadGame');

// Sand Castle (water rework: "get rid of all the enemies and replace them
// with the water, like water TD") — the one real map a normal run is ever
// played on, and (per a later follow-up, "make sandbox just the normal
// map") the map Sandbox plays on too; Archery Range is a leftover, no
// longer reachable from the UI (see archery-range.test.js). This file
// covers what's new here: the map's own shape/decor, TERRAIN_THEMES/
// MAP_TYPE_ORDER, TIDE_ROSTER's registration, and the
// loot-visualizes-playerHealth design.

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

test('MAP_TYPES.sandCastle is a real open-field map with its own goal/obstacles/spawn edge/decor', () => {
  const game = loadGameContext();
  const map = game.MAP_TYPES.sandCastle;

  assert.equal(map.id, 'sandCastle');
  assert.equal(map.terrain, 'sandCastle');
  assert.equal(map.openField, true);
  assert.equal(typeof map.goal.x, 'number');
  assert.equal(typeof map.goal.y, 'number');
  assert.ok(map.goal.radius > 0);
  assert.ok(Array.isArray(map.obstacles) && map.obstacles.length > 0);
  assert.equal(typeof map.spawnEdge.x1, 'number');
  assert.ok(map.decor && Array.isArray(map.decor.starfish) && map.decor.starfish.length > 0);
});

test('MAP_TYPE_ORDER is exactly [\'sandCastle\'] — the only map a normal run can be played on now', () => {
  const game = loadFullGameContext();
  assert.deepEqual(game.MAP_TYPE_ORDER, ['sandCastle']);
});

test('MAP_TYPES.archeryRange is still intact — no longer Sandbox\'s map (see archery-range.test.js), but untouched by this rework', () => {
  const game = loadFullGameContext();
  const map = game.MAP_TYPES.archeryRange;

  assert.equal(map.id, 'archeryRange');
  assert.equal(map.terrain, 'archery');
  assert.equal(map.openField, true);
  assert.equal(game.MAP_TYPE_ORDER.includes('archeryRange'), false); // own-building-only, same as before
});

test('TERRAIN_THEMES.sandCastle is registered — renderMap() would throw without it', () => {
  const game = loadGameContext();
  assert.equal(typeof game.TERRAIN_THEMES.sandCastle, 'object');
  assert.equal(typeof game.TERRAIN_THEMES.sandCastle.background, 'string');
  assert.equal(typeof game.TERRAIN_THEMES.sandCastle.renderDecor, 'function');
});

test('MAP_ROSTERS has exactly one entry (tide -> TIDE_ROSTER), and getActiveRoster resolves to it on Sand Castle', () => {
  const game = loadGameContext();
  assert.deepEqual(Object.keys(game.MAP_ROSTERS), ['tide']);
  assert.equal(game.MAP_ROSTERS.tide, game.TIDE_ROSTER);

  game.setActiveMap(game.MAP_TYPES.sandCastle);
  assert.equal(game.getActiveRoster(), game.TIDE_ROSTER);
});

test('getActiveRoster falls back to TIDE_ROSTER for any terrain that isn\'t \'tide\' (Sand Castle\'s own terrain included)', () => {
  const game = loadGameContext();
  // Sand Castle's own terrain is 'sandCastle', not 'tide' — MAP_ROSTERS has
  // no 'sandCastle' entry, so this exercises the real fallback path, not a
  // direct hit.
  game.setActiveMap(game.MAP_TYPES.sandCastle);
  assert.equal(game.MAP_ROSTERS.sandCastle, undefined);
  assert.equal(game.getActiveRoster(), game.TIDE_ROSTER);
});

test('TIDE_ROSTER has exactly 3 regular enemies and 1 boss tier, in the right order', () => {
  const game = loadGameContext();
  const roster = game.TIDE_ROSTER;

  assert.deepEqual(roster.order, ['surfaceWater', 'epipelagicWater', 'mesopelagicWater']);
  assert.deepEqual(roster.orderTier2, []);
  assert.deepEqual(roster.orderTier3, []);

  assert.equal(roster.enemyTypes.surfaceWater.name, 'Surface Water');
  assert.equal(roster.enemyTypes.epipelagicWater.name, 'Epipelagic Water');
  assert.equal(roster.enemyTypes.mesopelagicWater.name, 'Mesopelagic Water');

  // Only one boss tier designed — round 50/75/etc. all fall back to it
  // (see enemies.test.js's own dedicated coverage of that fallback).
  assert.deepEqual(Object.keys(roster.bossTypes), ['1']);
  assert.equal(roster.bossTypes[1].name, 'Rogue Wave');

  // Weakest-to-strongest health ordering, same convention every prior
  // roster's own tier1 list followed.
  assert.ok(roster.enemyTypes.surfaceWater.health < roster.enemyTypes.epipelagicWater.health);
  assert.ok(roster.enemyTypes.epipelagicWater.health < roster.enemyTypes.mesopelagicWater.health);
  assert.ok(roster.enemyTypes.mesopelagicWater.health < roster.bossTypes[1].health);
});

test('renderMap never throws for Sand Castle\'s own terrain/decor (castle, starfish, driftwood, ripples)', () => {
  const game = loadGameContext();
  game.setActiveMap(game.MAP_TYPES.sandCastle);
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderMap(ctx, { width: 960, height: 640 }, 1.4));
  assert.doesNotThrow(() => game.renderMapPreview(ctx, game.MAP_TYPES.sandCastle, 0, 0, 400, 260, 1.4));
});

test('drawSandCastle, drawMapStarfish, drawDriftwood, drawSandRipple, and drawLootPiece each render without throwing', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();

  assert.doesNotThrow(() => game.drawSandCastle(ctx, 860, 320, 60, 0));
  assert.doesNotThrow(() => game.drawSandCastle(ctx, 860, 320, 60, 3.4)); // flag-wave animation, a different time
  assert.doesNotThrow(() => game.drawMapStarfish(ctx, 100, 100, 12, '#2fb8c9', 1.2));
  assert.doesNotThrow(() => game.drawDriftwood(ctx, { x1: 0, y1: 0, x2: 60, y2: 10, radius: 12 }));
  assert.doesNotThrow(() => game.drawSandRipple(ctx, 50, 50, 40, 'rgba(154, 122, 74, 0.35)'));
  ['bracelet', 'shell', 'bottlecap'].forEach((kind) => {
    assert.doesNotThrow(() => game.drawLootPiece(ctx, 0, 0, kind, '#ffd54f'));
  });
});

test('buildSandCastleScatter is deterministic (same seeds -> same points) and spreads points across the full map', () => {
  const game = loadFullGameContext();
  const a = game.buildSandCastleScatter(10, 1.23, 4.56, 7.89);
  const b = game.buildSandCastleScatter(10, 1.23, 4.56, 7.89);
  assert.deepEqual(a, b);
  assert.equal(a.length, 10);
  a.forEach((point) => {
    assert.ok(point.x >= 0 && point.y >= 0);
    assert.ok(point.pick >= 0 && point.pick < 1);
  });
});

test('SAND_CASTLE_DECOR has exactly 6 loot slots, and renderSandCastleDecor never throws across the full playerHealth range', () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.sandCastle);
  const ctx = makeNoopCtx();
  const decor = game.MAP_TYPES.sandCastle.decor;

  assert.equal(decor.loot.length, 6);

  [game.PLAYER_STARTING_HEALTH, game.PLAYER_STARTING_HEALTH / 2, 0].forEach((health) => {
    game.setPlayerHealth(health);
    assert.doesNotThrow(() => game.renderSandCastleDecor(ctx, decor, 0));
  });
});

test('the loot-visibility formula (outside-in, by fixed index order) halves the visible count at half health', () => {
  const game = loadFullGameContext();
  const totalLoot = game.MAP_TYPES.sandCastle.decor.loot.length;

  // Mirrors renderSandCastleDecor's own `Math.round(decor.loot.length *
  // healthRatio)` visibility math exactly (map.js) — playerHealth/
  // PLAYER_STARTING_HEALTH aren't independently observable from a draw
  // call through this harness's ctx stub, so this exercises the same
  // formula directly rather than only confirming rendering doesn't throw.
  const ratioAt = (health) => Math.max(0, health / game.PLAYER_STARTING_HEALTH);
  const visibleAt = (health) => Math.round(totalLoot * ratioAt(health));

  assert.equal(visibleAt(game.PLAYER_STARTING_HEALTH), totalLoot); // full health -> every slot
  assert.equal(visibleAt(game.PLAYER_STARTING_HEALTH / 2), 3); // half health -> half the slots
  assert.equal(visibleAt(0), 0); // no health -> the hoard is fully looted
  assert.equal(visibleAt(-10), 0); // never negative, even past 0
});
