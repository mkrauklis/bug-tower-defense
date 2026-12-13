const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGameContext } = require('./support/loadGame');

// The generic armor-gate mechanic: damageEnemy() is the one choke point
// every damage source in the game already goes through, so a hit below
// enemy.armorThreshold is fully negated (0 damage, not reduced) with no
// per-effect special-casing — direct hits, projectiles, DoT ticks, AoE
// pulses, root traps, etc. all go through the same gate. Originally
// added for the armored beetles (a since-removed enemy family, along
// with every other old biome roster — see enemies.js's own TIDE_ROSTER
// comment), but the trait itself is plain per-enemy data
// (armorThreshold), not hardcoded to any specific enemy, so it's tested
// here against a synthetic enemy rather than any real roster entry.

function makeTestEnemy(overrides) {
  return {
    enemyKey: 'tinyIsopod',
    health: 1000,
    maxHealth: 1000,
    armorThreshold: 0,
    ...overrides,
  };
}

test('a hit below the armor threshold is fully negated — zero damage, not reduced', () => {
  const game = loadGameContext();
  const enemy = makeTestEnemy({ armorThreshold: 16, health: 100 });
  game.damageEnemy(enemy, 15);
  assert.equal(enemy.health, 100); // completely untouched, not 85
});

test('a hit that exactly meets the threshold applies in full', () => {
  const game = loadGameContext();
  const enemy = makeTestEnemy({ armorThreshold: 16, health: 100 });
  game.damageEnemy(enemy, 16);
  assert.equal(enemy.health, 84);
});

test('a hit above the threshold applies in full, at its real value, not reduced to the threshold', () => {
  const game = loadGameContext();
  const enemy = makeTestEnemy({ armorThreshold: 16, health: 100 });
  game.damageEnemy(enemy, 40);
  assert.equal(enemy.health, 60);
});

test('an enemy with no armor (the default, armorThreshold 0) takes every hit normally', () => {
  const game = loadGameContext();
  const enemy = makeTestEnemy({ armorThreshold: 0, health: 100 });
  game.damageEnemy(enemy, 1); // even a trivially small hit
  assert.equal(enemy.health, 99);
});

test('a persistent DoT tick (burn/puddle/orbit\'s own tiny per-frame damage) is negated the same as any other hit — no death-by-a-thousand-cuts bypass', () => {
  const game = loadGameContext();
  const enemy = makeTestEnemy({ armorThreshold: 16, health: 100 });
  // A burn tick is just damagePerSecond * deltaSeconds — e.g. 10dps over
  // one 60fps frame is ~0.167, nowhere near 16, every single tick.
  for (let i = 0; i < 300; i += 1) game.damageEnemy(enemy, 10 / 60);
  assert.equal(enemy.health, 100); // 5 full seconds of ticking, still untouched
});

