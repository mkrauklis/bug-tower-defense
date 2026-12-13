const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Sprite art overhaul, Phase 2 (towers). Only 8 of the 14 tower types get
// sprites here: Sunflower/Rose/Mushroom/Corpse Flower/Arctic Willow/
// Banana Plant/Pine Tree (real upgrade paths, but a genuinely static
// base-tier body -- their own tier-driven extra shape detail is baked
// directly into their draw function's own parameters, so a static sprite
// is only accurate at upgradesPurchased === 0) and Thorns (no upgrade
// path, no per-frame animation -- always static). Booming Bananas (a
// continuously burning fuse) and the 5 Prodigies (permanent signature
// animations with no upgrade path of their own to gate on) are
// deliberately excluded -- see SPRITE_MANIFEST's own comment in
// js/sprites.js.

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

const SPRITE_ELIGIBLE_UPGRADABLE_TYPES = [
  'sunflower',
  'rose',
  'mushroom',
  'corpseFlower',
  'arcticWillow',
  'bananaPlant',
  'pineTree',
];

test('SPRITE_MANIFEST registers all 8 Phase-2 tower sprites, each pointing at its own SVG under sprites/towers/', () => {
  const game = loadFullGameContext();
  const towerKeys = Object.keys(game.SPRITE_MANIFEST).filter((key) => key.startsWith('tower-'));
  assert.deepEqual(towerKeys.sort(), [
    'tower-arcticWillow',
    'tower-bananaPlant',
    'tower-corpseFlower',
    'tower-mushroom',
    'tower-pineTree',
    'tower-rose',
    'tower-sunflower',
    'tower-thorns',
  ]);
  towerKeys.forEach((key) => {
    assert.match(game.SPRITE_MANIFEST[key], /^sprites\/towers\/[a-z-]+\.svg$/);
  });
});

test('TOWER_SPRITE_SCALE has exactly one positive scale ratio per sprite-eligible tower type, and no entry for an excluded one', () => {
  const game = loadFullGameContext();
  assert.deepEqual(Object.keys(game.TOWER_SPRITE_SCALE).sort(), [
    'arcticWillow',
    'bananaPlant',
    'corpseFlower',
    'mushroom',
    'pineTree',
    'rose',
    'sunflower',
    'thorns',
  ]);
  Object.values(game.TOWER_SPRITE_SCALE).forEach((ratio) => {
    assert.ok(typeof ratio === 'number' && ratio > 0);
  });
  // Continuously-animated/excluded types never get a scale entry.
  ['boomingBananas', 'sunlitConductor', 'mangler', 'fungalMess', 'amorphophallusTitanum', 'salixAlaxensis'].forEach(
    (type) => {
      assert.equal(game.TOWER_SPRITE_SCALE[type], undefined);
    }
  );
});

test('every sprite-eligible upgradable tower still renders without throwing, both freshly placed (upgradesPurchased 0, the sprite-gated state) and after its first upgrade (permanently back to procedural)', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();

  SPRITE_ELIGIBLE_UPGRADABLE_TYPES.forEach((type) => {
    const tower = game.createTower(type, 300, 300);
    assert.equal(tower.upgradesPurchased, 0);
    assert.doesNotThrow(() => game.renderTower(ctx, tower, tower.x, tower.y, 1.2), `${type} at tier 0 threw`);

    game.purchaseUpgrade(tower, 0);
    assert.ok(tower.upgradesPurchased > 0);
    assert.doesNotThrow(() => game.renderTower(ctx, tower, tower.x, tower.y, 1.2), `${type} after 1 upgrade threw`);
  });
});

test('Thorns renders without throwing (it has no upgrade path at all, so it stays sprite-gated-true for its whole lifetime)', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  const thorns = game.createTower('thorns', 150, 150);
  assert.doesNotThrow(() => game.renderTower(ctx, thorns, thorns.x, thorns.y, 0.5));
});

test('excluded continuously-animated towers (Booming Bananas, a Prodigy) still render fine via their own, unaffected procedural art', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  const bananas = game.createTower('boomingBananas', 200, 200);
  assert.doesNotThrow(() => game.renderTower(ctx, bananas, bananas.x, bananas.y, 0.5));

  const sunflower = game.createTower('sunflower', 250, 250);
  for (let i = 0; i < 4; i += 1) game.purchaseUpgrade(sunflower, 0);
  const prodigy = game.createTower('sunlitConductor', sunflower.x, sunflower.y);
  assert.equal(prodigy.upgradesPurchased, 0);
  assert.doesNotThrow(() => game.renderTower(ctx, prodigy, prodigy.x, prodigy.y, 0.5));
});
