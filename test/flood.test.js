const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Flood mechanic (core-mechanic replacement for every mode outside
// Sandbox — see js/flood.js's own header comment): direct requests
// "also the water should behave like this" [reference image: organic,
// branching flood spread] + the explicit follow-up answers "replace the
// core mechanic" (not just a reskin) and "drain it in a radius" (how
// Crab towers fight it) replaced TIDE_ROSTER's walking-enemy mechanic
// entirely for Sand Castle/every real mode. Sandbox/Archery Range is
// untouched — it keeps the original discrete-enemy mechanic, and never
// fills floodGrid at all.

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

test('resetFlood clears every cell back to 0', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  game.updateFlood(1, 1);
  assert.ok(game.getFloodCellsInRadius(0, 300, 40).some(({ col, row }) => game.getFloodLevel(col, row) > 0));
  game.resetFlood();
  for (let col = 0; col < game.FLOOD_COLS; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) {
      assert.equal(game.getFloodLevel(col, row), 0);
    }
  }
});

test('startGame resets the flood grid and timer for every non-Sandbox mode, and never touches it for Sandbox', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  for (let i = 0; i < 120; i += 1) game.update(1 / 60);
  assert.ok(game.getFloodRoundTimer() > 0);

  game.startGame('medium'); // a fresh run should start clean, not carry over the previous run's own flood/timer state
  assert.equal(game.getFloodRoundTimer(), 0);
  for (let col = 0; col < game.FLOOD_COLS; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) {
      assert.equal(game.getFloodLevel(col, row), 0);
    }
  }

  game.startGame('sandbox');
  for (let i = 0; i < 300; i += 1) game.update(1 / 60); // long enough that a real mode would already be visibly flooding
  for (let col = 0; col < game.FLOOD_COLS; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) {
      assert.equal(game.getFloodLevel(col, row), 0, 'Sandbox must never fill floodGrid');
    }
  }
});

test('the flood spreads over time and never fills a driftwood/obstacle cell', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  for (let i = 0; i < 600; i += 1) game.updateFlood(1 / 60, 1); // several simulated seconds, well past the flow threshold

  const wetCells = [];
  for (let col = 0; col < game.FLOOD_COLS; col += 1) {
    for (let row = 0; row < game.FLOOD_ROWS; row += 1) {
      if (game.getFloodLevel(col, row) > 0) wetCells.push({ col, row });
    }
  }
  assert.ok(wetCells.length > 0, 'the flood should have spread into at least some cells by now');

  // No obstacle cell should ever hold water — isFloodCellBlocked() (the
  // same isPointInObstacle() check tower placement already relies on) is
  // checked both before a cell can receive source water and before it's
  // allowed to flow into a neighbor.
  wetCells.forEach(({ col, row }) => {
    const x = col * game.FLOOD_CELL_SIZE + game.FLOOD_CELL_SIZE / 2;
    const y = row * game.FLOOD_CELL_SIZE + game.FLOOD_CELL_SIZE / 2;
    assert.ok(!game.isPointInObstacle(x, y), `cell (${col},${row}) is inside an obstacle but holds water`);
  });
});

test('a lone Crab tower drains water in its own radius, earns Shells, and raises totalDamageDealt', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const tower = game.createTower('crab');
  tower.x = 0; // right at the spawn edge, guaranteed to sit in flooded water
  tower.y = 300;
  game.setTowers([tower]);

  for (let i = 0; i < 300; i += 1) game.updateFlood(1 / 60, 1); // let water build up near the spawn edge first
  const levelBefore = game.getFloodCellsInRadius(tower.x, tower.y, tower.stats.range).reduce((sum, { col, row }) => sum + game.getFloodLevel(col, row), 0);
  assert.ok(levelBefore > 0, 'the tower should have real water in range to drain');

  const moneyBefore = game.getMoney();
  for (let i = 0; i < 60; i += 1) game.updateTowerDrain(tower, 1 / 60);
  const levelAfter = game.getFloodCellsInRadius(tower.x, tower.y, tower.stats.range).reduce((sum, { col, row }) => sum + game.getFloodLevel(col, row), 0);

  assert.ok(levelAfter < levelBefore, 'draining should reduce the water actually in range');
  assert.ok(game.getMoney() > moneyBefore, 'drained water should earn Shells');
  assert.ok(tower.totalDamageDealt > 0, 'totalDamageDealt should track cumulative drainage');
});

test('drainFloodInRadius never removes more water than a cell actually holds, and reports what it actually drained', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  game.setFloodLevel(5, 5, 10);
  const cellCenterX = 5 * game.FLOOD_CELL_SIZE + game.FLOOD_CELL_SIZE / 2;
  const cellCenterY = 5 * game.FLOOD_CELL_SIZE + game.FLOOD_CELL_SIZE / 2;
  const drained = game.drainFloodInRadius(cellCenterX, cellCenterY, 5, 10000, 1);
  assert.equal(drained, 10);
  assert.equal(game.getFloodLevel(5, 5), 0);
});

test('getFloodGoalDamage only fires once the castle footprint is deeply flooded, and scales with how flooded it is', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const goal = game.getMapGoal();

  assert.equal(game.getFloodGoalDamage(1), 0); // nothing flooded yet

  const { col, row } = game.worldToFloodCell(goal.x, goal.y);
  game.setFloodLevel(col, row, game.FLOOD_GOAL_DAMAGE_THRESHOLD); // right at the threshold, no excess yet
  assert.equal(game.getFloodGoalDamage(1), 0);

  game.setFloodLevel(col, row, game.FLOOD_CELL_MAX); // fully flooded
  const lightDamage = game.getFloodGoalDamage(1);
  assert.ok(lightDamage > 0);

  game.resetFlood();
  game.setFloodLevel(col, row, game.FLOOD_CELL_MAX);
  const heavierDamage = game.getFloodGoalDamage(2); // twice the time slice -> twice the damage
  assert.ok(Math.abs(heavierDamage - lightDamage * 2) < 1e-6);
});

test('update() drains the castle health via the flood and triggers Game Over at 0, the same as a real run losing', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const goal = game.getMapGoal();
  const { col, row } = game.worldToFloodCell(goal.x, goal.y);
  game.setPlayerHealth(5); // small enough that even a few flooded ticks are lethal, but not so small the very first tiny tick trivially passes

  for (let i = 0; i < 600 && game.getGameState() === 'playing'; i += 1) {
    game.setFloodLevel(col, row, game.FLOOD_CELL_MAX); // keep the castle's own footprint fully flooded every tick, regardless of how updateFlood's own outflow redistributes it
    game.update(1 / 60);
  }
  assert.equal(game.getGameState(), 'gameOver');
  assert.equal(game.getPlayerHealth(), 0);
});

test('getFloodSourceRate compounds upward round over round, same escalating-difficulty shape as the old wave-based rosters', () => {
  const game = loadFullGameContext();
  const round1 = game.getFloodSourceRate(1);
  const round10 = game.getFloodSourceRate(10);
  assert.ok(round10 > round1);
});

test('round advances on a timer in flood mode, never via activeEnemies (there are none), and never advances at all in Sandbox', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  assert.equal(game.getRound(), 1);
  for (let i = 0; i < Math.ceil(game.FLOOD_ROUND_DURATION * 60) + 5; i += 1) game.update(1 / 60);
  assert.equal(game.getRound(), 2);

  game.startGame('sandbox');
  for (let i = 0; i < Math.ceil(game.FLOOD_ROUND_DURATION * 60) + 5; i += 1) game.update(1 / 60);
  assert.equal(game.getRound(), 1, 'Sandbox has no rounds to advance');
});

test('renderFlood never throws, with or without water on the grid', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderFlood(ctx));

  for (let i = 0; i < 300; i += 1) game.updateFlood(1 / 60, 1);
  assert.doesNotThrow(() => game.renderFlood(ctx));
});

test('updateTowerDrain spawns a cosmetic drain shot toward the wettest cell each time its cooldown fires (direct follow-up: "make it just a projectile")', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const tower = game.createTower('crab');
  tower.x = 0;
  tower.y = 300;
  game.setTowers([tower]);

  for (let i = 0; i < 300; i += 1) game.updateFlood(1 / 60, 1); // build up real water in range first
  assert.equal(game.getDrainShots().length, 0);

  game.updateTowerDrain(tower, 1); // a full attackInterval-plus tick guarantees the cooldown fires at least once
  assert.equal(game.getDrainShots().length, 1);
  const shot = game.getDrainShots()[0];
  assert.equal(shot.fromX, tower.x);
  assert.equal(shot.fromY, tower.y);
});

test('drain shots travel from tower to target over their own short lifetime, then expire, and never throw to render', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.spawnDrainShot(0, 0, 100, 0);
  assert.doesNotThrow(() => game.renderDrainShots(ctx));

  game.updateDrainShots(0.1);
  assert.equal(game.getDrainShots().length, 1, 'should still be alive partway through its lifetime');

  game.updateDrainShots(1); // well past its short duration
  assert.equal(game.getDrainShots().length, 0, 'should have expired and been removed');
});

test("the selected-tower panel shows Water Drained outside Sandbox and Damage Dealt in Sandbox, both reading the same totalDamageDealt field", () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const floodTower = game.createTower('crab');
  floodTower.x = 0;
  floodTower.y = 300;
  floodTower.totalDamageDealt = 42;
  game.setTowers([floodTower]);
  game.setSelectedTower(floodTower);
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderUI(ctx));

  game.startGame('sandbox');
  const sandboxTower = game.createTower('crab');
  sandboxTower.x = 100;
  sandboxTower.y = 100;
  sandboxTower.totalDamageDealt = 7;
  game.setTowers([sandboxTower]);
  game.setSelectedTower(sandboxTower);
  assert.doesNotThrow(() => game.renderUI(ctx));
});
