const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

test('GAME_MODES has exactly medium, sandbox, adventure, and blizzard, with the expected multipliers/flags (Horde Mode removed per direct request, relayed from the peer session)', () => {
  const game = loadFullGameContext();
  const { medium, sandbox } = game.GAME_MODES;

  // adventure (The Hollow Event / "Adventures," direct request relayed
  // from the peer session) joined this list later — see
  // test/the-hollow-event.test.js for its own dedicated coverage (its
  // round cap, exclusion from the old mode picker, etc.); blizzard (The
  // Blizzard Event) joined the same way — see
  // test/the-blizzard-event.test.js. Horde was removed outright, not
  // folded into anything else — see GAME_MODES's own comment in game.js.
  assert.deepEqual(Object.keys(game.GAME_MODES).sort(), ['adventure', 'blizzard', 'medium', 'sandbox']);

  assert.deepEqual(
    { health: medium.healthMultiplier, speed: medium.speedMultiplier, bounty: medium.bountyMultiplier, sandbox: medium.sandbox },
    { health: 1, speed: 1, bounty: 1, sandbox: false }
  );
  assert.deepEqual(
    { health: sandbox.healthMultiplier, speed: sandbox.speedMultiplier, bounty: sandbox.bountyMultiplier, sandbox: sandbox.sandbox },
    { health: 1, speed: 1, bounty: 1, sandbox: true }
  );
});

test('the game boots into the title screen, not straight into gameplay', () => {
  // Direct follow-up request ("make a new main menu thats pixelated and
  // is just a beach... sand castle siege... below it a play button"):
  // the title screen is the very first thing shown — see js/game.js's
  // own gameState comment.
  const game = loadFullGameContext();
  assert.equal(game.getGameState(), 'titleScreen');
  assert.equal(game.getCurrentMode(), null);
  assert.deepEqual(game.getActiveEnemies(), []); // no auto-spawned wave before a mode is chosen
});

test('the title screen\'s Play button ("start:play") launches a Sand Castle run directly, no intermediate menu', () => {
  // Direct follow-up request ("get rid of the bug tower defense main
  // menu"): Play used to lead into the Town hub ('menu') via its own
  // 'titlescreen:play' handler; now it reuses 'start:play' and launches
  // straight into gameplay, same as clicking it from the Town hub used to.
  const game = loadFullGameContext();
  assert.equal(game.getGameState(), 'titleScreen');
  game.activateRegion({ id: 'start:play' });
  assert.equal(game.getGameState(), 'playing');
});

test('startGame switches to playing, resets run state, and spawns round 1 (Tide\'s Surface Water) for a real mode', () => {
  const game = loadFullGameContext();
  game.startGame('medium');

  assert.equal(game.getGameState(), 'playing');
  assert.equal(game.getCurrentMode(), game.GAME_MODES.medium);
  assert.equal(game.getRound(), 1);
  assert.equal(game.getMoney(), game.STARTING_MONEY);
  assert.deepEqual(game.getTowers(), []);
  assert.ok(game.getActiveEnemies().length > 0);
  assert.equal(game.getActiveEnemies()[0].enemyKey, 'surfaceWater'); // Sand Castle is the default active map
});

test('startGame(sandbox) spawns nothing automatically', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');

  assert.equal(game.getCurrentMode().sandbox, true);
  assert.deepEqual(game.getActiveEnemies(), []);
});

test('applyModeToWaveComposition is a no-op under Medium (all multipliers are 1)', () => {
  const game = loadFullGameContext();
  const fakeComposition = [{ enemyKey: 'ant', health: 100, speedMultiplier: 0.5, count: 3 }];

  game.startGame('medium');
  const result = game.applyModeToWaveComposition(fakeComposition)[0];
  assert.equal(result.health, 100);
  assert.equal(result.speedMultiplier, 0.5);
  assert.equal(result.count, 3);
});

test('applyModeToWaveComposition never rounds health down to 0', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const result = game.applyModeToWaveComposition([{ health: 1, speedMultiplier: 1 }])[0];
  assert.ok(result.health >= 1);
});

test('getAllSpawnableEnemyKeys lists the active map\'s own roster — Tide by default (Sand Castle)', () => {
  const game = loadFullGameContext();
  assert.deepEqual(game.getAllSpawnableEnemyKeys(), [
    'surfaceWater', 'epipelagicWater', 'mesopelagicWater',
    'sandCastle-boss-tier-1',
  ]);
});

test('getSpawnEntryForEnemyKey resolves the active map\'s own regular enemies and bosses, null for an unknown key', () => {
  const game = loadFullGameContext();

  const surfaceWater = game.getSpawnEntryForEnemyKey('surfaceWater');
  assert.equal(surfaceWater.name, 'Surface Water');
  assert.equal(surfaceWater.isBoss, false);

  const rogueWave = game.getSpawnEntryForEnemyKey('sandCastle-boss-tier-1');
  assert.equal(rogueWave.name, 'Rogue Wave');
  assert.equal(rogueWave.isBoss, true);

  assert.equal(game.getSpawnEntryForEnemyKey('not-a-real-key'), null);
  assert.equal(game.getSpawnEntryForEnemyKey('sandCastle-boss-tier-99'), null);
});

test('spawnSingleEnemy appends one enemy without clearing what\'s already alive', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');

  const antEntry = { enemyKey: 'ant', name: 'Ant', color: '#000', radius: 8, health: 2, speedMultiplier: 1, isBoss: false, bounty: 2 };
  const wormEntry = { enemyKey: 'worm', name: 'Worm', color: '#000', radius: 10, health: 10, speedMultiplier: 0.6, isBoss: false, bounty: 5 };

  game.spawnSingleEnemy(antEntry);
  assert.equal(game.getActiveEnemies().length, 1);

  game.spawnSingleEnemy(wormEntry);
  assert.equal(game.getActiveEnemies().length, 2); // appended, not replaced
  assert.deepEqual(
    game.getActiveEnemies().map((e) => e.enemyKey).sort(),
    ['ant', 'worm']
  );
});

test('spawnSingleEnemy spawns immediately, no stagger delay', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.spawnSingleEnemy({ enemyKey: 'ant', name: 'Ant', color: '#000', radius: 8, health: 2, speedMultiplier: 1, isBoss: false, bounty: 2 });
  assert.equal(game.getActiveEnemies()[0].spawnDelay, 0);
});

test('defeated-enemy tracking: recording is idempotent and only happens for real kills', () => {
  const game = loadFullGameContext();
  assert.deepEqual(game.getDefeatedEnemyKeys(), []);

  game.recordDefeatedEnemy('ant');
  assert.deepEqual(game.getDefeatedEnemyKeys(), ['ant']);

  game.recordDefeatedEnemy('ant'); // no duplicate
  assert.deepEqual(game.getDefeatedEnemyKeys(), ['ant']);

  game.recordDefeatedEnemy('worm');
  assert.deepEqual(game.getDefeatedEnemyKeys().sort(), ['ant', 'worm']);
});

test('defeated-enemy set persists across sessions via the shared localStorage backing store', () => {
  const sharedStore = {};

  const sessionOne = loadFullGameContext({ localStorageStore: sharedStore });
  sessionOne.recordDefeatedEnemy('tinyIsopod');

  // A brand-new context, standing in for a fresh page load — should pick
  // up what the previous "session" persisted, via the same backing store.
  const sessionTwo = loadFullGameContext({ localStorageStore: sharedStore });
  assert.deepEqual(sessionTwo.getDefeatedEnemyKeys(), ['tinyIsopod']);
});

test('a kill in a real mode pays the bounty and records the enemy as defeated', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const moneyBefore = game.getMoney();

  game.getActiveEnemies().length = 0; // clear round 1's auto-spawned wave
  game.getActiveEnemies().push({
    enemyKey: 'worm', name: 'Worm', color: '#000', radius: 10,
    maxHealth: 1, health: -1, speed: 0, isBoss: false, bounty: 10,
    waypointIndex: 0, spawnDelay: 0, spawned: true, x: 0, y: 0, immobilizedRemaining: 0,
  });

  game.update(1 / 60);

  assert.equal(game.getMoney(), moneyBefore + 10);
  assert.ok(game.getDefeatedEnemyKeys().includes('worm'));
});

test('a kill in Sandbox still pays its bounty but is never recorded as defeated', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const moneyBefore = game.getMoney();

  game.spawnSingleEnemy({ enemyKey: 'fly', name: 'Fly', color: '#000', radius: 6, health: 3, speedMultiplier: 1, isBoss: false, bounty: 2 });
  game.getActiveEnemies()[0].health = -1;

  game.update(1 / 60);

  assert.equal(game.getMoney(), moneyBefore + 2); // normal economy still active in Sandbox
  assert.ok(!game.getDefeatedEnemyKeys().includes('fly')); // but it doesn't unlock itself
});
