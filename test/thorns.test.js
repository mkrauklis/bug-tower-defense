const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Thorns (new shop item, relayed from the peer session): a second one-shot,
// consumable placeable, alongside Booming Bananas (see
// test/booming-bananas.test.js) — click-to-place like any other tower (same
// SHOP_ITEMS/selectedShopItem/handleCanvasTap flow), but unlike Booming
// Bananas' timed-fuse AoE, this is a touch trigger: the first enemy that
// steps within its own small radius takes a flat 10 damage and the trap
// disappears — one enemy, not an AoE. Same "step on it, one-shot" shape
// Rose's own Root Path traps already use (see updateTowerRoots() in
// game.js), just as its own standalone shop-bought placeable. See
// TOWER_TYPES.thorns (towers.js) and updateThorns() (game.js) for the
// implementation. Judgment calls made (flagged back per the request's own
// ask): $25 cash cost, same as Booming Bananas; a 16px trigger radius,
// close to Root Path's own 14px ROOT_TRIGGER_RADIUS; and ground-spike art
// (a small dirt mound with a cluster of sharp triangular spikes).
//
// Direct follow-up request ("same treatment as Booming Bananas"): Thorns
// is now ALSO gated behind its own one-time Barks Shop unlock, same shape
// as Booming Bananas' own — see test/barks.test.js's own "Thorns' own
// Barks Shop card" block for that gate's coverage. This file keeps
// testing Thorns' own mechanics directly against SHOP_ITEMS/
// handleCanvasTap (never gated), same as before that follow-up.

test('Thorns is a $25 cash shop item', () => {
  const game = loadFullGameContext();
  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'thorns');
  assert.ok(item, 'must actually be in the cash shop');
  assert.equal(item.cost, 25);
});

test('placing it follows the exact same rules as placing any tower: cost, path, and overlap with other towers', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setMoney(100000);
  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'thorns');

  // Blocked on the goal structure and on an obstacle, same universal
  // (map-agnostic, not gated by MAP_OPEN_FIELD) rules every other tower
  // already follows — see handleCanvasTap()'s own isPointInGoal/
  // isPointInObstacle checks.
  const goal = game.getMapGoal();
  game.setSelectedShopItem(item);
  game.handleCanvasTap(goal.x, goal.y);
  assert.equal(game.getTowers().length, 0, 'must refuse to place on the goal structure');

  const obstacle = game.getMapObstacles()[0];
  game.setSelectedShopItem(item);
  game.handleCanvasTap(obstacle.x1, obstacle.y1);
  assert.equal(game.getTowers().length, 0, 'must refuse to place on an obstacle');

  // A real placement, off both, succeeds and costs real money.
  const moneyBefore = game.getMoney();
  const spot = { x: 300, y: 300 }; // the same known-clear spot other placement tests use
  game.setSelectedShopItem(item);
  game.handleCanvasTap(spot.x, spot.y);
  assert.equal(game.getTowers().length, 1);
  assert.equal(game.getTowers()[0].type, 'thorns');
  assert.equal(game.getMoney(), moneyBefore - item.cost);

  // A 2nd one can't be placed overlapping the first — same tile-occupancy
  // rule as any 2 towers.
  game.setSelectedShopItem(item);
  assert.equal(game.isTowerPlacementBlocked(spot.x + 2, spot.y + 2, 'thorns'), true);
  game.handleCanvasTap(spot.x + 2, spot.y + 2);
  assert.equal(game.getTowers().length, 1, 'refused — overlaps the already-planted thorns');
});

test('sits inert until an enemy steps within its trigger radius, then deals its flat damage and disappears', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const trap = game.createTower('thorns');
  trap.x = 200;
  trap.y = 200;
  game.setTowers([trap]);

  const { damage, range } = game.TOWER_TYPES.thorns.baseStats;
  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);

  // Nothing nearby yet — the trap is a no-op.
  game.updateThorns();
  assert.equal(game.getTowers().length, 1, 'must not trigger with nothing in range');

  game.spawnSingleEnemy(entry);
  const [enemy] = game.getActiveEnemies();
  enemy.x = trap.x + range + 40; // well outside the trigger radius
  enemy.y = trap.y;
  enemy.spawned = true;
  const healthBefore = enemy.health;

  game.updateThorns();
  assert.equal(game.getTowers().length, 1, 'must not trigger while the enemy is still out of range');
  assert.equal(enemy.health, healthBefore);

  // Step onto it.
  enemy.x = trap.x + range - 2;
  enemy.y = trap.y;
  game.updateThorns();

  assert.equal(enemy.health, healthBefore - damage, 'the stepping enemy takes the flat damage, via the real damageEnemy() choke point');
  assert.equal(game.getTowers().length, 0, 'the trap is consumed and removed from the board the instant it triggers');
  assert.equal(game.isTowerPlacementBlocked(trap.x, trap.y, 'thorns'), false, 'its tile is freed immediately');
});

test('only the one enemy that stepped on it is hit — a 2nd enemy also in range at the same tick is untouched (single-target, not an AoE)', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const trap = game.createTower('thorns');
  trap.x = 300;
  trap.y = 300;
  game.setTowers([trap]);

  const { damage, range } = game.TOWER_TYPES.thorns.baseStats;
  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);

  game.spawnSingleEnemy(entry);
  game.spawnSingleEnemy(entry);
  const [first, second] = game.getActiveEnemies();
  first.x = trap.x;
  first.y = trap.y;
  first.spawned = true;
  second.x = trap.x + range - 2;
  second.y = trap.y;
  second.spawned = true;
  const secondHealthBefore = second.health;

  game.updateThorns();

  assert.equal(first.health, first.maxHealth - damage);
  assert.equal(second.health, secondHealthBefore, 'a 2nd enemy in range at the same moment is untouched — only one trap, one trigger, one victim');
  assert.equal(game.getTowers().length, 0);
});

test('it never attacks on its own — updateTowerAttack() is a no-op for it even called directly, forever', () => {
  const game = loadFullGameContext();
  const trap = game.createTower('thorns');
  trap.x = 200;
  trap.y = 200;
  const before = JSON.stringify(trap);
  game.updateTowerAttack(trap, trap.x, trap.y, 1);
  assert.equal(JSON.stringify(trap), before, 'nothing about the trap should change from calling the attack update on it');
});

test('it has no upgrade paths, same [null, null, null] shape the consumables/Prodigies already use, and the panel still draws fine', () => {
  const game = loadFullGameContext();
  assert.deepEqual(game.TOWER_TYPES.thorns.upgradePaths, [null, null, null]);

  game.startGame('medium');
  const trap = game.createTower('thorns');
  trap.x = 200;
  trap.y = 200;
  game.setTowers([trap]);
  game.setSelectedTower(trap);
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

  const trap = game.createTower('thorns');
  trap.x = 400;
  trap.y = 400;
  trap.homeX = 400;
  trap.homeY = 400;
  game.setTowers([trap]);

  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);
  game.spawnSingleEnemy(entry);
  game.getActiveEnemies()[0].x = 900; // far away, which would normally pull a walking tower toward it
  game.getActiveEnemies()[0].y = 900;
  game.getActiveEnemies()[0].spawned = true;

  for (let i = 0; i < 10; i += 1) game.update(1 / 60); // a few frames

  assert.equal(game.getTowers()[0].x, 400, 'must not have walked at all');
  assert.equal(game.getTowers()[0].y, 400);
});

test('a trigger kill is swept up and pays its bounty, via the real update() loop, same as any other kill', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const trap = game.createTower('thorns');
  trap.x = 150;
  trap.y = 150;
  game.setTowers([trap]);

  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);
  game.spawnSingleEnemy(entry);
  game.getActiveEnemies()[0].x = trap.x;
  game.getActiveEnemies()[0].y = trap.y;
  game.getActiveEnemies()[0].speed = 0;
  game.getActiveEnemies()[0].health = game.TOWER_TYPES.thorns.baseStats.damage; // dies to exactly one trigger
  const moneyBefore = game.getMoney();

  // A couple of frames: one for updateThorns() to trigger and zero the
  // enemy's health, the next for update()'s own death-sweep (which runs
  // before updateThorns() within a single frame) to actually remove it
  // and pay out — same reason Booming Bananas' own equivalent test loops
  // several frames rather than just one.
  for (let i = 0; i < 5; i += 1) game.update(1 / 60);

  assert.equal(game.getActiveEnemies().length, 0);
  assert.ok(game.getMoney() > moneyBefore, 'the kill should still pay its usual bounty');
  assert.equal(game.getTowers().length, 0, 'the trap itself is gone too');
});

test('renders without throwing at a few sizes', () => {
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

  [10, 14, 20].forEach((size) => {
    assert.doesNotThrow(() => game.drawThorns(ctx, 100, 100, size, '#6d4c3a'));
  });

  game.startGame('sandbox');
  const trap = game.createTower('thorns');
  trap.x = 250;
  trap.y = 250;
  game.setTowers([trap]);
  assert.doesNotThrow(() => game.renderTower(ctx, trap, trap.x, trap.y, 0));
});
