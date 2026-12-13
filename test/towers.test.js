const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGameContext } = require('./support/loadGame');

// Crab-game replacement: every other tower (Sunflower/Rose/Mushroom/etc.)
// and its own per-path mechanics (Solar/Fire/Storm, Thorn/Root/Projectile,
// Decay, ...) is gone along with the old roster — see towers.js's own
// TOWER_TYPES comment. What's left here is the generic upgrade-path engine
// behavior (purchaseUpgrade/getAvailableUpgrade's own path-locking/
// ordering rules), which still applies to Crab's own 3 paths unchanged.

test('createTower returns the type\'s base stats and no upgrades chosen', () => {
  const game = loadGameContext();
  const tower = game.createTower('crab');

  assert.equal(tower.type, 'crab');
  assert.equal(tower.chosenPath, null);
  assert.equal(tower.upgradesPurchased, 0);
  assert.equal(tower.attackType, 'projectile');
  assert.deepEqual(tower.stats, game.TOWER_TYPES.crab.baseStats);
});

test('createTower throws for an unknown tower type', () => {
  const game = loadGameContext();
  assert.throws(() => game.createTower('nope'));
});

test('getAvailableUpgrade returns null for an undesigned path (generic engine behavior)', () => {
  const game = loadGameContext();
  // Crab's own three paths (Molt, Brawler, Barnacle) are all designed —
  // synthesize a minimal type with an undesigned path so the engine's
  // generic null-path handling still has direct coverage.
  game.TOWER_TYPES.__testType = {
    name: 'Test Tower',
    baseStats: { damage: 1, size: 1, color: '#fff', range: 1, attackInterval: 1 },
    upgradePaths: [null, null, null],
  };
  const tower = game.createTower('__testType');
  assert.equal(game.getAvailableUpgrade(tower, 0), null);
});

test('purchasing a path\'s first upgrade locks out the other two paths', () => {
  const game = loadGameContext();
  const tower = game.createTower('crab');

  assert.equal(game.purchaseUpgrade(tower, 0), true);
  assert.equal(tower.chosenPath, 0);
  assert.equal(game.getAvailableUpgrade(tower, 1), null); // Brawler Path locked out
  assert.equal(game.purchaseUpgrade(tower, 1), false);
});

test('upgrades within a path must be bought in order, one at a time', () => {
  const game = loadGameContext();
  const tower = game.createTower('crab');

  game.purchaseUpgrade(tower, 0); // First Molt
  assert.equal(tower.upgradesPurchased, 1);
  const next = game.getAvailableUpgrade(tower, 0);
  assert.equal(next.name, 'Second Molt');
});

test('a maxed-out path has no further available upgrade', () => {
  const game = loadGameContext();
  const tower = game.createTower('crab');

  for (let i = 0; i < 4; i += 1) assert.equal(game.purchaseUpgrade(tower, 0), true);
  assert.equal(game.getAvailableUpgrade(tower, 0), null);
  assert.equal(game.purchaseUpgrade(tower, 0), false);
});
