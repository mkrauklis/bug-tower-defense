const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGameContext } = require('./support/loadGame');

// Water rework (direct request: "get rid of all the enemies and replace
// them with the water, like water TD") — every old per-biome roster
// (FOREST_ROSTER/MARSH_ROSTER/etc.) and the armored-beetle/millipede-
// trail/hop-cycle side systems that only served them are gone, replaced
// by a single TIDE_ROSTER (see enemies.js's own comment). What's left
// here is the generic engine behavior (round scaling, wave composition,
// movement/combat primitives) that still applies regardless of roster.

test('getTotalWaveSize scales from 5 at round 1 up to 25 at round 25, then keeps trickling up (not flat) to a hard ceiling', () => {
  const game = loadGameContext();
  assert.equal(game.getTotalWaveSize(1), 5);
  assert.equal(game.getTotalWaveSize(25), 25);
  assert.ok(game.getTotalWaveSize(13) > game.getTotalWaveSize(1) && game.getTotalWaveSize(13) < game.getTotalWaveSize(25));

  // Balance pass (direct request): past round 25 this used to hold flat
  // at 25 forever — now it keeps climbing, just much more slowly
  // (+1 enemy every 5 rounds) up to a hard ceiling, so the back half of
  // a long game isn't left with zero count pressure.
  assert.equal(game.getTotalWaveSize(60), 25 + Math.floor((60 - 25) / 5)); // 32, still climbing
  assert.ok(game.getTotalWaveSize(60) > game.getTotalWaveSize(25));
  assert.equal(game.getTotalWaveSize(10000), 50); // ceilinged, not unbounded
});

test('getRoundScaling compounds 4.5% EVERY round on top of a 1.5x base (3rd balance pass), so round 1 is already harder than baseline', () => {
  const game = loadGameContext();
  // Sand Castle (Medium, map multiplier 1.3x — see
  // MAP_DIFFICULTY_MULTIPLIER's own comment in enemies.js) is the default
  // active map, so round 1 is BASE_HEALTH_MULTIPLIER x 1.3, not a bare 1x
  // no-op the way the pre-3rd-pass curve left it — the whole point of
  // adding a flat base multiplier was that even the very first enemies a
  // player faces are tougher now, not just "the curve eventually gets
  // there."
  assert.ok(Math.abs(game.getRoundScaling(1).healthMultiplier - 1.5 * 1.3) < 1e-9);
  assert.ok(game.getRoundScaling(10).healthMultiplier > game.getRoundScaling(1).healthMultiplier);
  // Round 2 must already be strictly ahead of round 1 — no flat plateau.
  assert.ok(game.getRoundScaling(2).healthMultiplier > game.getRoundScaling(1).healthMultiplier);

  // Compounding growth, not linear, so it diverges sharply the further a
  // run goes. Spot-check the exact curve (1.5 base x 4.5% compounding x
  // Sand Castle's own 1.3x map multiplier).
  assert.ok(Math.abs(game.getRoundScaling(25).healthMultiplier - 1.5 * 1.045 ** 24 * 1.3) < 1e-9);
  assert.ok(Math.abs(game.getRoundScaling(100).healthMultiplier - 1.5 * 1.045 ** 99 * 1.3) < 1e-9);
  // Round 100 should be dramatically harder than round 25 — not just a
  // little, which is exactly what a linear curve would get wrong.
  assert.ok(game.getRoundScaling(100).healthMultiplier / game.getRoundScaling(25).healthMultiplier > 10);
});

test('getRoundScaling applies a per-terrain difficulty multiplier, keyed off MAP_DIFFICULTY_MULTIPLIER directly', () => {
  const game = loadGameContext();
  // Sand Castle itself now carries the explicit entry (Medium, 1.3x) —
  // bug fix: this used to be keyed 'tide' (the Tide ROSTER's own name,
  // not any real map's terrain), so the only real map in the game was
  // silently falling back to the default 1x (Easy) instead. A terrain
  // with no entry at all (exercised here via a synthetic map object, same
  // convention test/multipath-engine.test.js's own FAKE_TWO_PATH_MAP
  // uses, rather than a real MAP_TYPES entry) still falls back to Easy.
  const mediumMultiplier = game.getRoundScaling(10).healthMultiplier; // Sand Castle, default active map
  game.setActiveMap({ ...game.MAP_TYPES.sandCastle, terrain: 'not-a-real-terrain' });
  const easyMultiplier = game.getRoundScaling(10).healthMultiplier;

  assert.ok(Math.abs(mediumMultiplier / easyMultiplier - 1.3) < 1e-9);
});

test('an undesigned boss tier (beyond the highest designed one) falls back, not a new boss', () => {
  const game = loadGameContext();
  // TIDE_ROSTER has only one designed boss tier (Rogue Wave, round 25) —
  // round 50/75/etc. all fall back to it rather than crashing on a tier
  // that doesn't exist yet.
  const round25Boss = game.generateWave(25)[0];
  const round50Boss = game.generateWave(50)[0];
  assert.equal(round25Boss.name, 'Rogue Wave');
  assert.equal(round50Boss.name, 'Rogue Wave');
  assert.equal(round25Boss.enemyKey, round50Boss.enemyKey);
});

test('a round-75 rematch of the round-25 boss actually hits harder, not a verbatim replay (balance pass)', () => {
  const game = loadGameContext();
  const round25Boss = game.generateWave(25)[0];
  const round75Boss = game.generateWave(75)[0];
  assert.equal(round25Boss.enemyKey, round75Boss.enemyKey); // same fallback tier...
  assert.ok(round75Boss.health > round25Boss.health); // ...but not the same stats
  assert.ok(round75Boss.bounty > round25Boss.bounty);
});

test('a regular enemy\'s bounty scales with the round, same multiplier as its health (balance pass)', () => {
  const game = loadGameContext();
  const round1 = game.generateWave(1)[0];
  const round40 = game.generateWave(40)[0];
  const scaling40 = game.getRoundScaling(40).healthMultiplier;
  assert.equal(round40.health, Math.round(round1.health * scaling40));
  assert.equal(round40.bounty, Math.round(round1.bounty * scaling40));
  assert.ok(round40.bounty > round1.bounty); // reward keeps pace with difficulty
});

test('generateWave degrades to an empty wave, not a crash, if a roster ever has nothing unlocked/designed', () => {
  const game = loadGameContext();
  // Simulates what a brand-new/blank roster would look like.
  game.TIDE_ROSTER.order.length = 0;
  game.TIDE_ROSTER.orderTier2.length = 0;
  game.TIDE_ROSTER.orderTier3.length = 0;
  delete game.TIDE_ROSTER.bossTypes[1];

  assert.deepEqual(game.generateWave(1), []);
  assert.deepEqual(game.generateWave(25), []); // boss round, no boss designed
  assert.equal(game.getBossForRound(25), null);
});

test('spawnWave lays out the right number of enemy instances from a manual composition, staggered', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 5, health: 2, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);
  const active = game.getActiveEnemies();

  assert.equal(active.length, 5);
  assert.equal(active[0].spawnDelay, 0);
  assert.ok(active[1].spawnDelay > active[0].spawnDelay);
});

test('updateEnemies moves a spawned enemy toward the next waypoint', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 1, health: 1, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);
  const [enemy] = game.getActiveEnemies();
  const startX = enemy.x;

  game.updateEnemies(0.1); // enemy.speed = BASE_SPEED * 1 = 60px/s -> 6px this tick
  assert.ok(enemy.x > startX);
});

test('an immobilized enemy (Rose Root Path\'s grab) does not move, but still takes burn damage', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 1, health: 1000, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);
  const [enemy] = game.getActiveEnemies();
  enemy.spawned = true;
  enemy.immobilizedRemaining = 2;
  enemy.burn = { damagePerSecond: 10, remaining: 5 };
  const startX = enemy.x;

  game.updateEnemies(1);

  assert.equal(enemy.x, startX); // held in place — movement is skipped entirely
  assert.equal(enemy.health, 990); // burn still ticks while immobilized
  assert.equal(enemy.immobilizedRemaining, 1); // counts down toward 0
});

test('an already-dead enemy does not move or take further burn damage before being swept up', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 1, health: 1000, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);
  const [enemy] = game.getActiveEnemies();
  enemy.spawned = true;
  enemy.health = -1;
  enemy.burn = { damagePerSecond: 999, remaining: 5 };
  const xBefore = enemy.x;

  const killed = game.updateEnemies(1); // a full second — plenty to move or burn-tick if allowed to

  assert.equal(enemy.x, xBefore); // didn't move
  assert.equal(enemy.health, -1); // no extra burn damage either
  assert.equal(killed.length, 1);
});

test('updateEnemies returns enemies that died, separately from ones that reached the goal', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 1, health: 1, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);
  const [enemy] = game.getActiveEnemies();

  game.damageEnemy(enemy, 999); // kill it without moving it
  const killed = game.updateEnemies(0.0001);

  assert.equal(killed.length, 1);
  assert.equal(killed[0], enemy);
  assert.equal(game.getActiveEnemies().length, 0);
});

test('an enemy that reaches the final waypoint is removed but not reported as killed', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 1, health: 1000, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);

  // Push it straight past the end of the path in one giant tick rather
  // than simulating the whole walk.
  const killed = game.updateEnemies(1000);

  assert.equal(killed.length, 0); // reached the goal, not killed
  assert.equal(game.getActiveEnemies().length, 0);
});

test('findNearestEnemyInRange ignores unspawned, dead, and out-of-range enemies', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 3, health: 1, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);
  const [a, b, c] = game.getActiveEnemies();
  a.spawned = true; a.x = 0; a.y = 0;
  b.spawned = true; b.x = 5; b.y = 0; b.health = 0; // dead
  c.spawned = false; c.x = 1; c.y = 0; // not spawned yet

  const found = game.findNearestEnemyInRange(0, 0, 100);
  assert.equal(found, a);
});

test('getEnemiesInRadius returns every live enemy within range, not just the nearest', () => {
  const game = loadGameContext();
  game.spawnWave([
    { enemyKey: 'testBug', name: 'Test Bug', color: '#000', radius: 8, count: 2, health: 1, speedMultiplier: 1, isBoss: false, bounty: 2 },
  ]);
  const [a, b] = game.getActiveEnemies();
  a.spawned = true; a.x = 0; a.y = 0;
  b.spawned = true; b.x = 10; b.y = 0;

  assert.equal(game.getEnemiesInRadius(0, 0, 20).length, 2);
  assert.equal(game.getEnemiesInRadius(0, 0, 5).length, 1);
});

test('applyBurn sets a fresh damage-over-time window on the enemy', () => {
  const game = loadGameContext();
  const enemy = { health: 100 };
  game.applyBurn(enemy, { damagePerSecond: 10, duration: 5 });
  assert.deepEqual(enemy.burn, { damagePerSecond: 10, duration: 5 });
});
