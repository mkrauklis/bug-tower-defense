const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGameContext, loadFullGameContext } = require('./support/loadGame');

// Dedicated coverage for the balance pass (direct request): "the game
// doesn't get harder late" was diagnosed as enemy health scaling being
// linear (+10% every 3 rounds) while player power (compounding upgrade
// multipliers, more towers over time) grows multiplicatively — see
// getRoundScaling()'s own comment in enemies.js for the full writeup.
// enemies.test.js/towers.test.js cover the individual functions' own
// unit behavior; these tests check the actual real-world property the
// balance pass was meant to restore.

test('a fixed amount of damage-per-hit needs dramatically more hits to kill a round-100 enemy than a round-1 one', () => {
  const game = loadGameContext();
  const round1Health = game.generateWave(1)[0].health;
  const round100Health = game.generateWave(100)[0].health;
  const fixedDamagePerHit = 10; // a representative, unchanging hit — the enemy side is what should move

  const hitsRound1 = Math.ceil(round1Health / fixedDamagePerHit);
  const hitsRound100 = Math.ceil(round100Health / fixedDamagePerHit);

  // Under the old linear curve this ratio was ~4.3x; the whole point of
  // the balance pass is that it's now dramatically more than that.
  assert.ok(hitsRound100 / hitsRound1 > 10);
});

test('wave size keeps growing past round 25 too, not just health — a second, independent axis of late-game pressure', () => {
  const game = loadGameContext();
  const round25Size = game.getTotalWaveSize(25);
  const round100Size = game.getTotalWaveSize(100);
  const round200Size = game.getTotalWaveSize(200);
  assert.ok(round100Size > round25Size);
  assert.ok(round200Size > round100Size || round200Size === game.getTotalWaveSize(10000)); // may have hit the ceiling by 200
});

test('bounty tracks the same round-scaling multiplier as health, for both regular enemies and bosses', () => {
  const game = loadGameContext();

  const scaling60 = game.getRoundScaling(60).healthMultiplier;
  const regular = game.generateWave(60)[0];
  const baseSurfaceWater = game.TIDE_ROSTER.enemyTypes.surfaceWater;
  assert.equal(regular.bounty, Math.round(baseSurfaceWater.bounty * scaling60));
  assert.equal(regular.health, Math.round(baseSurfaceWater.health * scaling60));

  const bossScaling = game.getRoundScaling(25).healthMultiplier;
  const boss = game.generateWave(25)[0];
  const baseBoss = game.TIDE_ROSTER.bossTypes[1]; // Rogue Wave, round 25
  assert.equal(boss.bounty, Math.round(baseBoss.bounty * bossScaling));
  assert.equal(boss.health, Math.round(baseBoss.health * bossScaling));
});
