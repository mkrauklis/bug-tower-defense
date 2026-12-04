const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Booming Bananas (new feature, relayed from the peer session): a one-shot,
// consumable placeable, NOT a persistent tower. Click-to-place like any
// other tower (same SHOP_ITEMS/selectedShopItem/handleCanvasTap flow, so it
// automatically follows every existing placement rule), but 0.5s after
// being placed it detonates for a flat 10 damage to everything within its
// own blast radius, then removes itself from the board. See
// TOWER_TYPES.boomingBananas (towers.js) and updateBoomingBananas() /
// updateTowerAttack()'s own early-return (game.js) for the implementation.
// Judgment calls made (flagged back per the request's own ask): $25 cash
// cost (well under Sunflower's $50, the cheapest PERSISTENT tower), an
// 80px blast radius (in line with Banana Plant's own small-AoE effects —
// Toxic Bloom's pollenCloud radius 70, Root Pulse's 110), and banana-
// cluster art themed off Banana Plant but ripe yellow, bundled, and lit
// with a fuse rather than growing from a stem.
//
// Direct follow-up request: now ALSO sold as a one-time Barks Shop unlock
// (same screen as Pesticide/Fertilizer) that gates whether it shows up as
// a tile in the in-run build-shop panel at all — see test/barks.test.js
// for that gate's own coverage. Nothing below this comment changed: the
// SHOP_ITEMS entry/cost/placement flow this file covers are untouched,
// and (deliberately) still reachable directly via setSelectedShopItem
// regardless of the Barks unlock — only the build-shop panel's own
// render loop reads the gate.

test('Booming Bananas is a $25 cash shop item, cheaper than every persistent tower', () => {
  const game = loadFullGameContext();
  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'boomingBananas');
  assert.ok(item, 'must actually be in the cash shop, not the Barks shop');
  assert.equal(item.cost, 25);
  game.SHOP_ITEMS.filter((i) => i.typeKey !== 'boomingBananas').forEach((persistentItem) => {
    assert.ok(item.cost < persistentItem.cost, `should be cheaper than ${persistentItem.name}`);
  });
});

test('placing it follows the exact same rules as placing any tower: cost, path, and overlap with other towers', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setMoney(100000);
  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'boomingBananas');

  // Blocked on the path, same as any tower.
  const waypoints = game.getMapPaths()[0];
  game.setSelectedShopItem(item);
  game.handleCanvasTap(waypoints[1].x, waypoints[1].y);
  assert.equal(game.getTowers().length, 0, 'must refuse to place directly on the path');

  // A real placement, off the path, succeeds and costs real money.
  const moneyBefore = game.getMoney();
  const spot = { x: 300, y: 300 }; // the same known-clear spot other placement tests use
  game.setSelectedShopItem(item);
  game.handleCanvasTap(spot.x, spot.y);
  assert.equal(game.getTowers().length, 1);
  assert.equal(game.getTowers()[0].type, 'boomingBananas');
  assert.equal(game.getMoney(), moneyBefore - item.cost);

  // A 2nd one can't be placed overlapping the first — same tile-occupancy
  // rule as any 2 towers.
  game.setSelectedShopItem(item);
  assert.equal(game.isTowerPlacementBlocked(spot.x + 2, spot.y + 2, 'boomingBananas'), true);
  game.handleCanvasTap(spot.x + 2, spot.y + 2);
  assert.equal(game.getTowers().length, 1, 'refused — overlaps the already-planted bomb');
});

test('its own fuse burns for exactly 0.5s, then it detonates and is removed from the board (freeing its tile)', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const bomb = game.createTower('boomingBananas');
  bomb.x = 200;
  bomb.y = 200;
  bomb.homeX = 200;
  bomb.homeY = 200;
  game.setTowers([bomb]);

  // Just under the fuse — still planted, still blocking its own tile.
  game.updateBoomingBananas(game.BOOMING_BANANAS_FUSE_SECONDS - 0.01);
  assert.equal(game.getTowers().length, 1, 'must not detonate early');
  assert.ok(game.getTowers()[0].fuseProgress < 1);
  assert.equal(game.isTowerPlacementBlocked(200, 200, 'boomingBananas'), true, 'still occupying its own tile');

  // The rest of the way — detonates.
  game.updateBoomingBananas(0.02);
  assert.equal(game.getTowers().length, 0, 'removed from the board the instant it detonates');
  assert.equal(game.isTowerPlacementBlocked(200, 200, 'boomingBananas'), false, 'its tile is freed immediately');
});

test('detonation deals its flat damage, via the real damageEnemy() choke point, to everything in radius and nothing outside it', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const bomb = game.createTower('boomingBananas');
  bomb.x = 300;
  bomb.y = 300;
  game.setTowers([bomb]);

  const { damage, range } = game.TOWER_TYPES.boomingBananas.baseStats;
  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);

  game.spawnSingleEnemy(entry);
  game.spawnSingleEnemy(entry);
  const [inRange, outOfRange] = game.getActiveEnemies();
  inRange.x = bomb.x + range - 5; // just inside the blast
  inRange.y = bomb.y;
  inRange.spawned = true; // getEnemiesInRadius ignores not-yet-spawned enemies
  outOfRange.x = bomb.x + range + 40; // well outside it
  outOfRange.y = bomb.y;
  outOfRange.spawned = true;
  const healthBefore = { inRange: inRange.health, outOfRange: outOfRange.health };

  game.updateBoomingBananas(game.BOOMING_BANANAS_FUSE_SECONDS);

  assert.equal(inRange.health, healthBefore.inRange - damage, 'everything inside the blast radius takes the flat damage');
  assert.equal(outOfRange.health, healthBefore.outOfRange, 'nothing outside the blast radius is touched');
});

test('a kill from the blast is swept up and pays its bounty, via the real update() loop, same as any other kill', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const bomb = game.createTower('boomingBananas');
  bomb.x = 150;
  bomb.y = 150;
  game.setTowers([bomb]);

  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);
  game.spawnSingleEnemy(entry);
  game.getActiveEnemies()[0].x = bomb.x;
  game.getActiveEnemies()[0].y = bomb.y;
  game.getActiveEnemies()[0].speed = 0; // stay put — this test is about the bounty sweep, not path movement
  game.getActiveEnemies()[0].health = game.TOWER_TYPES.boomingBananas.baseStats.damage; // dies to exactly one blast
  const moneyBefore = game.getMoney();

  for (let i = 0; i < 40; i += 1) game.update(1 / 60); // well past the 0.5s fuse

  assert.equal(game.getActiveEnemies().length, 0);
  assert.ok(game.getMoney() > moneyBefore, 'the kill should still pay its usual bounty');
  assert.equal(game.getTowers().length, 0, 'the bomb itself is gone too');
});

test('it never attacks on its own — updateTowerAttack() is a no-op for it even called directly, forever', () => {
  const game = loadFullGameContext();
  const bomb = game.createTower('boomingBananas');
  bomb.x = 200;
  bomb.y = 200;
  const before = JSON.stringify(bomb);
  game.updateTowerAttack(bomb, bomb.x, bomb.y, 1);
  assert.equal(JSON.stringify(bomb), before, 'nothing about the tower should change from calling the attack update on it');
});

test('it has no upgrade paths, same [null, null, null] shape the Prodigies already use, and the panel still draws fine', () => {
  const game = loadFullGameContext();
  assert.deepEqual(game.TOWER_TYPES.boomingBananas.upgradePaths, [null, null, null]);

  game.startGame('medium');
  const bomb = game.createTower('boomingBananas');
  bomb.x = 200;
  bomb.y = 200;
  game.setTowers([bomb]);
  game.setSelectedTower(bomb);
  const ctx = new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop in obj) return obj[prop];
        return (..._args) => true;
      },
      set(obj, prop, value) {
        obj[prop] = value;
        return true;
      },
    }
  );
  assert.doesNotThrow(() => game.renderUI(ctx));
});

test('on an open-field map it stays planted — it never walks like a real tower would', () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.deepForest);
  assert.equal(game.getIsOpenField(), true, 'sanity: Deep Forest is the open-field map');

  const bomb = game.createTower('boomingBananas');
  bomb.x = 400;
  bomb.y = 400;
  bomb.homeX = 400;
  bomb.homeY = 400;
  game.setTowers([bomb]);

  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);
  game.spawnSingleEnemy(entry);
  game.getActiveEnemies()[0].x = 900; // far away, which would normally pull a walking tower toward it
  game.getActiveEnemies()[0].y = 900;
  game.getActiveEnemies()[0].spawned = true;

  for (let i = 0; i < 10; i += 1) game.update(1 / 60); // a few frames, still well under the 0.5s fuse

  assert.equal(game.getTowers()[0].x, 400, 'must not have walked at all');
  assert.equal(game.getTowers()[0].y, 400);
});

test('the shop placement hover preview shows the real blast radius, not a targeting range (reuses the existing range-circle preview code for free)', () => {
  const game = loadFullGameContext();
  assert.equal(game.TOWER_TYPES.boomingBananas.baseStats.range, 80, 'the blast radius IS baseStats.range, by design — see its own comment in towers.js');
});

test('renders without throwing at every point in its own fuse, and its detonation burst renders and fades out on its own schedule', () => {
  const game = loadFullGameContext();
  const ctx = new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop in obj) return obj[prop];
        return (..._args) => true;
      },
      set(obj, prop, value) {
        obj[prop] = value;
        return true;
      },
    }
  );

  [0, 0.25, 0.5, 1].forEach((fuseProgress) => {
    assert.doesNotThrow(() => game.drawBoomingBananas(ctx, 100, 100, 18, '#f4d03f', fuseProgress, 0));
  });

  game.startGame('sandbox');
  const bomb = game.createTower('boomingBananas');
  bomb.x = 250;
  bomb.y = 250;
  game.setTowers([bomb]);
  game.updateBoomingBananas(game.BOOMING_BANANAS_FUSE_SECONDS);
  assert.equal(game.getBoomBursts().length, 1, 'detonating creates one visual burst');
  assert.doesNotThrow(() => game.renderBoomBursts(ctx));

  game.updateBoomBursts(game.BOOM_BURST_DURATION + 0.01);
  assert.equal(game.getBoomBursts().length, 0, 'the burst itself fades out and is cleaned up after its own duration');
});
