const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Crab tower (new idea, replacing the sprite-overhaul/Casino/Town-layout
// plan the user scrapped mid-session): a 9th base tower built entirely
// around a user-supplied reference sheet of 5 hand-drawn pixel-art crabs
// at increasing size (cropped into sprites/towers/crab/tier-0.png..
// tier-4.png — see sprites.js's SPRITE_MANIFEST and towers.js's own crab
// comment for the full design rationale). Unlike every other tower, Crab
// has no procedural canvas art at all: every tier is always its own
// sprite, with a flat-circle fallback (same precedent as enemies.js's
// drawFallbackCircle) while an image is still loading.
//
// Real idle/attack animation frames are a followup the user is supplying
// separately — this also covers the generic multi-frame animation
// playback machinery (registerAnimation/getAnimationFrameKey/
// getAnimationDuration/drawAnimatedCenteredSprite, sprites.js) built
// ahead of that, so wiring the real frames in later is additive.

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

test('TOWER_TYPES.crab has sane base stats and a single real upgrade path (Molt Path) with exactly 4 tiers, the other 2 paths not yet designed', () => {
  const game = loadFullGameContext();
  const crab = game.TOWER_TYPES.crab;
  assert.equal(crab.name, 'Crab');
  assert.ok(crab.baseStats.damage > 0);
  assert.ok(crab.baseStats.range > 0);
  assert.ok(crab.baseStats.attackInterval > 0);

  assert.equal(crab.upgradePaths.length, 3);
  assert.equal(crab.upgradePaths[0].name, 'Molt Path');
  assert.equal(crab.upgradePaths[0].upgrades.length, 4);
  assert.equal(crab.upgradePaths[1], null);
  assert.equal(crab.upgradePaths[2], null);

  // Every tier should hit harder than the last — "growing into a bigger,
  // tougher shell" should be a real, monotonic power increase.
  crab.upgradePaths[0].upgrades.forEach((upgrade) => {
    assert.ok(upgrade.effects.damageMultiplier > 1);
  });
});

test("SHOP_ITEMS lists Crab, visible by default (not Barks-gated like Booming Bananas/Thorns)", () => {
  const game = loadFullGameContext();
  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'crab');
  assert.ok(item, 'expected a crab entry in SHOP_ITEMS');
  assert.ok(item.cost > 0);
  assert.ok(game.getVisibleShopItems().some((i) => i.typeKey === 'crab'));
});

test('SPRITE_MANIFEST registers exactly 5 crab tier sprites, each pointing at its own cropped PNG', () => {
  const game = loadFullGameContext();
  const crabKeys = Object.keys(game.SPRITE_MANIFEST).filter((key) => key.startsWith('tower-crab-'));
  assert.deepEqual(crabKeys.sort(), ['tower-crab-0', 'tower-crab-1', 'tower-crab-2', 'tower-crab-3', 'tower-crab-4']);
  crabKeys.forEach((key, i) => {
    assert.equal(game.SPRITE_MANIFEST[key], `sprites/towers/crab/tier-${key.split('-')[2]}.png`);
  });
});

test('CRAB_TIER_VISUAL_SIZE has exactly 5 positive, strictly increasing sizes (matching the reference sheet\'s own growth)', () => {
  const game = loadFullGameContext();
  assert.equal(game.CRAB_TIER_VISUAL_SIZE.length, 5);
  for (let i = 1; i < game.CRAB_TIER_VISUAL_SIZE.length; i += 1) {
    assert.ok(game.CRAB_TIER_VISUAL_SIZE[i] > game.CRAB_TIER_VISUAL_SIZE[i - 1]);
  }
});

test('a Crab tower renders without throwing at every tier (fresh placement through all 4 Molt Path upgrades), falling back to a flat circle since its sprite never finishes loading in this test harness', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  const crab = game.createTower('crab', 300, 300);

  for (let tier = 0; tier <= 4; tier += 1) {
    assert.equal(crab.upgradesPurchased, tier);
    assert.doesNotThrow(() => game.renderTower(ctx, crab, crab.x, crab.y, 1.0), `crab at tier ${tier} threw`);
    if (tier < 4) game.purchaseUpgrade(crab, 0);
  }
  assert.equal(crab.upgradesPurchased, 4);
});

test('Crab gets no procedural walking legs on an open-field map (its sprite already draws its own legs)', () => {
  const game = loadFullGameContext();
  assert.equal(game.getTowerLegCount ? game.getTowerLegCount('crab') : undefined, game.getTowerLegCount ? 0 : undefined);
});

test('drawCenteredSpriteNatural/drawAnimatedCenteredSprite report "not drawn" (false) rather than throwing when a sprite/animation frame is not loaded or not registered', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.equal(game.drawCenteredSpriteNatural(ctx, 'tower-crab-0', 0, 0, 20), false);
  assert.equal(game.drawAnimatedCenteredSprite(ctx, 'not-a-real-animation', 0, 0, 0, 20), false);
});

test('registerAnimation/getAnimationFrameKey/getAnimationDuration: a looping animation wraps, a non-looping one holds its last frame', () => {
  const game = loadFullGameContext();
  game.registerAnimation('test-crab-idle', ['tower-crab-0', 'tower-crab-1'], 2, true);
  game.registerAnimation('test-crab-attack', ['tower-crab-2', 'tower-crab-3', 'tower-crab-4'], 2, false);

  assert.equal(game.getAnimationDuration('test-crab-idle'), 1); // 2 frames / 2fps
  assert.equal(game.getAnimationFrameKey('test-crab-idle', 0), 'tower-crab-0');
  assert.equal(game.getAnimationFrameKey('test-crab-idle', 0.5), 'tower-crab-1');
  assert.equal(game.getAnimationFrameKey('test-crab-idle', 1.0), 'tower-crab-0'); // wraps

  assert.equal(game.getAnimationDuration('test-crab-attack'), 1.5); // 3 frames / 2fps
  assert.equal(game.getAnimationFrameKey('test-crab-attack', 1.4), 'tower-crab-4');
  assert.equal(game.getAnimationFrameKey('test-crab-attack', 5), 'tower-crab-4'); // holds, doesn't wrap

  assert.equal(game.getAnimationFrameKey('not-a-real-animation', 0), null);
});
