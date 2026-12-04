const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Pine Tree (new base tower, relayed from the peer session): an 8th base
// tower, $75, 2 damage/sec baseline needle attack (standard single-target
// projectile, like every other base tower). Its first upgrade path,
// Pinecone Path, gives it a second, independent periodic attack: it throws
// 1-3 explosive pinecones at genuinely random spots within its own range
// (not aimed at any enemy), dealing splash damage to anything caught in
// the blast — reusing Booming Bananas' own boomBursts visual system for
// the landing flash rather than a new effect. See TOWER_TYPES.pineTree and
// drawPineTree (towers.js), updateTowerPinecones/PINECONE_SPLASH_RADIUS
// (game.js). Judgment calls made (flagged back per the request's own
// ask): $75 to place; upgrade costs 50/250/600/1250, matching the existing
// curve; a 65px splash radius (unspecified by the request, constant
// across all 4 tiers since only damage/count/rate were given as
// escalating); "Pinecone Bomb" kept as the tier-4 name; the 5/7/9/12
// numbers read as the pinecone's own splash damage, layered on top of the
// unchanged 2 dps needle attack throughout.

function makeTestEnemy(overrides) {
  return {
    enemyKey: 'tinyIsopod', name: 'Tiny Isopod', color: '#78909c', radius: 12,
    maxHealth: 100000, health: 100000, speed: 0, isBoss: false, bounty: 10,
    waypointIndex: 0, spawnDelay: 0, spawned: true, x: 0, y: 0,
    immobilizedRemaining: 0, isZombie: false, isPurpleZombie: false,
    markedForRemoval: false, zombieExplosionDamage: 0,
    // getEnemiesInRadius (used by updateTowerPinecones, below) requires
    // this to actually be <= 0, unlike findNearestEnemyInRange's own
    // opposite-polarity `> 0` check — a plain object literal (unlike a
    // real createEnemyInstance() enemy, which always sets this to 0)
    // needs it listed explicitly or the splash tests below would silently
    // find no victims at all.
    tunneledRemaining: 0,
    ...overrides,
  };
}

// --- Shop + base tower ------------------------------------------------

test('Pine Tree costs $75 and is visible unconditionally, not gated behind any Barks unlock', () => {
  const game = loadFullGameContext();
  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'pineTree');
  assert.ok(item, 'must actually be in the cash shop');
  assert.equal(item.cost, 75);

  const visible = game.getVisibleShopItems();
  assert.ok(visible.some((i) => i.typeKey === 'pineTree'));
});

test('base Pine Tree deals 2 damage/sec via a standard projectile attack, with no Pinecone Path effects yet', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  assert.equal(tower.stats.damage, 2);
  assert.equal(tower.stats.attackInterval, 1); // 2 once a second = 2 dps, the literal spec
  assert.equal(tower.stats.range, 150);
  assert.equal(tower.attackType, 'projectile');
  assert.equal(tower.pinecone, null);
  assert.equal(tower.pineconeCooldown, 0);
  assert.equal(tower.pineconeVisualCount, 0);
  assert.equal(tower.hasDarkStump, false);
});

test('Pinecone Path (path 0) is designed; the other 2 paths are still null, same "ships with only what was asked" convention', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  assert.ok(game.getAvailableUpgrade(tower, 0)); // Pinecone Path
  assert.equal(game.getAvailableUpgrade(tower, 1), null);
  assert.equal(game.getAvailableUpgrade(tower, 2), null);
});

test('the base needle attack actually fires and damages an enemy in range, via the real spawnProjectile/updateProjectiles flow', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  tower.x = 0;
  tower.y = 0;

  const enemy = makeTestEnemy({ x: 100, y: 0 }); // inside the 150 range
  game.getActiveEnemies().push(enemy);

  game.updateTowerAttack(tower, tower.x, tower.y, tower.stats.attackInterval);
  for (let i = 0; i < 30; i += 1) game.updateProjectiles(1 / 60);

  assert.equal(enemy.health, enemy.maxHealth - 2);
});

// --- Pinecone Path tiers ------------------------------------------------

test('More Pinecones (tier 1): a 2nd attack is born — 1 pinecone every 3s for 5 splash damage, a bit taller, 3 pinecones visible', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  const sizeBefore = tower.stats.size;

  game.purchaseUpgrade(tower, 0);
  assert.deepEqual(tower.pinecone, { count: 1, damage: 5, interval: 3 });
  assert.equal(tower.pineconeCooldown, 3, "doesn't fire instantly on purchase — starts on its own full cooldown");
  assert.equal(tower.pineconeVisualCount, 3);
  assert.equal(tower.hasDarkStump, false);
  assert.ok(Math.abs(tower.stats.size - sizeBefore * 1.1) < 1e-9);
  // The needle attack is untouched by this path.
  assert.equal(tower.stats.damage, 2);
});

test('Pineconades (tier 2): twice the throw rate, more damage, more pinecones, and the stump darkens', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  game.purchaseUpgrade(tower, 0); // More Pinecones

  game.purchaseUpgrade(tower, 0); // Pineconades
  assert.deepEqual(tower.pinecone, { count: 1, damage: 7, interval: 1.5 });
  assert.equal(tower.pineconeVisualCount, 5);
  assert.equal(tower.hasDarkStump, true);
  assert.equal(tower.stats.damage, 2);
});

test('Pine Field (tier 3): 2 pinecones per cycle, more damage, more pinecones, taller again', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  const sizeBefore = tower.stats.size;
  game.purchaseUpgrade(tower, 0); // More Pinecones
  game.purchaseUpgrade(tower, 0); // Pineconades

  game.purchaseUpgrade(tower, 0); // Pine Field
  assert.deepEqual(tower.pinecone, { count: 2, damage: 9, interval: 1.5 });
  assert.equal(tower.pineconeVisualCount, 7);
  assert.equal(tower.hasDarkStump, true); // unchanged — Pine Field never mentions the stump
  assert.ok(Math.abs(tower.stats.size - sizeBefore * 1.1 * 1.15) < 1e-9);
});

test('Pinecone Bomb (tier 4): 3 pinecones per cycle, heaviest damage, the biggest jump in height, the most pinecones', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  const sizeBefore = tower.stats.size;
  game.purchaseUpgrade(tower, 0); // More Pinecones
  game.purchaseUpgrade(tower, 0); // Pineconades
  game.purchaseUpgrade(tower, 0); // Pine Field

  game.purchaseUpgrade(tower, 0); // Pinecone Bomb
  assert.deepEqual(tower.pinecone, { count: 3, damage: 12, interval: 1.5 });
  assert.equal(tower.pineconeVisualCount, 9);
  assert.ok(Math.abs(tower.stats.size - sizeBefore * 1.1 * 1.15 * 1.35) < 1e-9);
});

// --- updateTowerPinecones (the random-landing-spot splash attack) ------

test('updateTowerPinecones is a no-op until its own cooldown reaches zero, independent of the needle attack\'s own cooldown', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  tower.x = 0;
  tower.y = 0;
  game.purchaseUpgrade(tower, 0); // More Pinecones: interval 3

  game.updateTowerPinecones(tower, tower.x, tower.y, 1);
  assert.ok(Math.abs(tower.pineconeCooldown - 2) < 1e-9, 'just ticks down, 3 - 1 = 2');
  assert.equal(game.getBoomBursts().length, 0, 'not due yet — no throw');
});

test('when it fires, it deals splash damage via the real damageEnemy() choke point, lands within the tower\'s own range, and resets on its own interval', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  tower.x = 500;
  tower.y = 500;
  game.purchaseUpgrade(tower, 0); // More Pinecones: 1 pinecone / 3s / 5 dmg
  // Force the landing spot to be exactly the tower's own position,
  // regardless of the random draw — Math.sqrt(random()) * range collapses
  // to 0 when range is 0, deterministically landing on top of the tower.
  tower.stats.range = 0;

  const victim = makeTestEnemy({ x: 500, y: 500 });
  game.getActiveEnemies().push(victim);

  tower.pineconeCooldown = 0;
  game.updateTowerPinecones(tower, tower.x, tower.y, 0);

  assert.equal(victim.health, victim.maxHealth - 5, 'the pinecone\'s splash hit the victim standing at the landing spot');
  assert.ok(Math.abs(tower.pineconeCooldown - 3) < 1e-9, 'resets to its own full interval, not the needle attack\'s');

  const bursts = game.getBoomBursts();
  assert.equal(bursts.length, 1);
  assert.equal(bursts[0].x, 500);
  assert.equal(bursts[0].y, 500);
  assert.equal(bursts[0].radius, game.PINECONE_SPLASH_RADIUS);
});

test('throws tier.count pinecones per cycle, each independently landing within range and each pushing its own boomBurst', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  tower.x = 0;
  tower.y = 0;
  game.purchaseUpgrade(tower, 0); // More Pinecones
  game.purchaseUpgrade(tower, 0); // Pineconades
  game.purchaseUpgrade(tower, 0); // Pine Field: count 2

  tower.pineconeCooldown = 0;
  game.updateTowerPinecones(tower, tower.x, tower.y, 0);

  const bursts = game.getBoomBursts();
  assert.equal(bursts.length, 2, 'Pine Field throws 2 pinecones per cycle');
  bursts.forEach((burst) => {
    const dist = Math.hypot(burst.x - tower.x, burst.y - tower.y);
    assert.ok(dist <= tower.stats.range + 1e-6, 'every landing spot stays within the tower\'s own range');
  });
});

test('landing spots are genuinely randomized, not aimed at the nearest/strongest enemy and not always the same point', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  tower.x = 0;
  tower.y = 0;
  game.purchaseUpgrade(tower, 0); // More Pinecones

  const seen = new Set();
  for (let i = 0; i < 20; i += 1) {
    tower.pineconeCooldown = 0;
    game.updateTowerPinecones(tower, tower.x, tower.y, 0);
  }
  game.getBoomBursts().forEach((burst) => {
    seen.add(`${burst.x.toFixed(3)},${burst.y.toFixed(3)}`);
    const dist = Math.hypot(burst.x - tower.x, burst.y - tower.y);
    assert.ok(dist <= tower.stats.range + 1e-6);
  });
  assert.ok(seen.size > 1, 'across 20 throws, landing spots should actually vary rather than clustering on one fixed point');
});

test('a 2nd enemy standing well outside the splash radius of where the pinecone actually lands is untouched', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  tower.x = 1000;
  tower.y = 1000;
  game.purchaseUpgrade(tower, 0); // More Pinecones
  tower.stats.range = 0; // forces the landing spot to (1000, 1000)

  const farAway = makeTestEnemy({ x: 1000 + game.PINECONE_SPLASH_RADIUS + 50, y: 1000 });
  game.getActiveEnemies().push(farAway);
  const healthBefore = farAway.health;

  tower.pineconeCooldown = 0;
  game.updateTowerPinecones(tower, tower.x, tower.y, 0);

  assert.equal(farAway.health, healthBefore, 'well outside the actual blast radius — untouched');
});

test('the needle attack and the pinecone attack fire independently of each other, on their own separate cooldowns', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('pineTree');
  tower.x = 0;
  tower.y = 0;
  game.purchaseUpgrade(tower, 0); // More Pinecones: 1 pinecone / 3s
  tower.stats.range = 0;

  const enemy = makeTestEnemy({ x: 0, y: 0 });
  game.getActiveEnemies().push(enemy);

  tower.pineconeCooldown = 0; // pinecone due now; needle's own attackCooldown starts at 0 too (fresh tower)
  game.updateTowerAttack(tower, tower.x, tower.y, 0);
  for (let i = 0; i < 30; i += 1) game.updateProjectiles(1 / 60);

  // Needle hit (2) landed via the projectile resolving over those frames,
  // and the pinecone's own splash (5) landed instantly the same tick —
  // both attacks fired from the single updateTowerAttack() call.
  assert.equal(enemy.health, enemy.maxHealth - 2 - 5);
  assert.ok(tower.attackCooldown > 0, 'needle attack is now on its own cooldown');
  assert.ok(Math.abs(tower.pineconeCooldown - 3) < 1e-9, 'pinecone is now on its own, separate cooldown');
});

// --- Rendering -----------------------------------------------------------

test('drawPineTree renders without throwing, at a few sizes and every tier\'s visual state', () => {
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

  [10, 20, 30].forEach((size) => {
    [0, 3, 5, 7, 9].forEach((pineconeVisualCount) => {
      [false, true].forEach((hasDarkStump) => {
        assert.doesNotThrow(() =>
          game.drawPineTree(ctx, 100, 100, size, '#2e6b3e', null, 0, 0, pineconeVisualCount, hasDarkStump)
        );
      });
    });
  });

  game.startGame('sandbox');
  const tower = game.createTower('pineTree');
  tower.x = 250;
  tower.y = 250;
  game.setTowers([tower]);
  assert.doesNotThrow(() => game.renderTower(ctx, tower, tower.x, tower.y, 0));

  game.purchaseUpgrade(tower, 0);
  game.purchaseUpgrade(tower, 0);
  game.purchaseUpgrade(tower, 0);
  game.purchaseUpgrade(tower, 0);
  assert.doesNotThrow(() => game.renderTower(ctx, tower, tower.x, tower.y, 0));
});
