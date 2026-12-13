const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Crab tower (new idea, replacing the sprite-overhaul/Casino/Town-layout
// plan the user scrapped mid-session): a 9th base tower built entirely
// around real pixel-art reference sheets (Molt/Brawler/Barnacle Path, 4-5
// crabs each at increasing size), cropped into sprites/towers/crab/*.png
// via scripts/pixelate.py -- see sprites.js's SPRITE_MANIFEST and
// towers.js's own crab comment for the full design rationale. Unlike every
// other tower, Crab has no procedural canvas art at every tier it DOES
// have a sprite for; drawFallbackCrabBody (shell/legs/eye stalks) exists
// as a safety net for whenever a sprite isn't loaded yet (which is always
// true in this test harness -- ImageStub, test/support/loadGame.js, never
// reports an image as loaded, so every test below exercises the fallback
// path specifically) rather than a flat circle (direct bug report: "why do
// the crabs just look like ball" — a plain circle read as a ball, not a
// crab), not because Brawler/Barnacle are missing real art in the actual
// game any more.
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

test('TOWER_TYPES.crab has sane base stats and all 3 upgrade paths fully designed (Molt/Brawler/Barnacle), each exactly 4 tiers', () => {
  const game = loadFullGameContext();
  const crab = game.TOWER_TYPES.crab;
  assert.equal(crab.name, 'Crab');
  assert.ok(crab.baseStats.damage > 0);
  assert.ok(crab.baseStats.range > 0);
  assert.ok(crab.baseStats.attackInterval > 0);

  assert.equal(crab.upgradePaths.length, 3);
  const names = ['Molt Path', 'Brawler Path', 'Barnacle Path'];
  crab.upgradePaths.forEach((path, i) => {
    assert.equal(path.name, names[i]);
    assert.equal(path.upgrades.length, 4);
    // Every path's own damage should climb tier over tier — whatever else
    // a path's identity trades away (attack speed, range), it should never
    // regress on its own damage curve.
    path.upgrades.forEach((upgrade) => {
      assert.ok(upgrade.effects.damageMultiplier > 1, `${path.name} upgrade "${upgrade.name}" should hit harder than base`);
    });
  });
});

test('Brawler Path trades attack speed for bigger hits; Barnacle Path trades peak damage for speed + range — each path a distinct playstyle, not just a Molt Path reskin', () => {
  const game = loadFullGameContext();
  const crab = game.TOWER_TYPES.crab;
  const brawler = crab.upgradePaths[1];
  const barnacle = crab.upgradePaths[2];

  // Brawler: every tier slows the attack down (committed, heavy swings).
  brawler.upgrades.forEach((upgrade) => {
    assert.ok(upgrade.effects.attackIntervalMultiplier > 1, `${upgrade.name} should slow the attack down`);
  });

  // Barnacle: every tier speeds the attack up and extends range.
  barnacle.upgrades.forEach((upgrade) => {
    assert.ok(upgrade.effects.attackIntervalMultiplier < 1, `${upgrade.name} should speed the attack up`);
    assert.ok(upgrade.effects.rangeMultiplier > 1, `${upgrade.name} should extend range`);
  });

  // Each path tints the crab's own color on its first upgrade (reusing the
  // generic effects.color plumbing purchaseUpgrade already has) so the
  // claw-swing overlay and flat-circle fallback both read as that path's
  // own identity rather than staying tan forever.
  assert.ok(brawler.upgrades[0].effects.color, 'expected Brawler Path to tint the crab crimson');
  assert.ok(barnacle.upgrades[0].effects.color, 'expected Barnacle Path to tint the crab gold/tan');
});

test("SHOP_ITEMS lists Crab, visible by default (not Barks-gated like Booming Bananas/Thorns)", () => {
  const game = loadFullGameContext();
  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'crab');
  assert.ok(item, 'expected a crab entry in SHOP_ITEMS');
  assert.ok(item.cost > 0);
  assert.ok(game.getVisibleShopItems().some((i) => i.typeKey === 'crab'));
});

test('SPRITE_MANIFEST registers 5 Molt-tier sprites plus 4 Brawler and 4 Barnacle tier sprites (tier 0 is shared, so those 2 paths start at tier 1)', () => {
  const game = loadFullGameContext();
  const crabKeys = Object.keys(game.SPRITE_MANIFEST).filter((key) => key.startsWith('tower-crab-'));
  assert.deepEqual(crabKeys.sort(), [
    'tower-crab-0', 'tower-crab-1', 'tower-crab-2', 'tower-crab-3', 'tower-crab-4',
    'tower-crab-barnacle-1', 'tower-crab-barnacle-2', 'tower-crab-barnacle-3', 'tower-crab-barnacle-4',
    'tower-crab-brawler-1', 'tower-crab-brawler-2', 'tower-crab-brawler-3', 'tower-crab-brawler-4',
  ]);
  assert.equal(game.SPRITE_MANIFEST['tower-crab-0'], 'sprites/towers/crab/tier-0.png');
  assert.equal(game.SPRITE_MANIFEST['tower-crab-brawler-2'], 'sprites/towers/crab/brawler-2.png');
  assert.equal(game.SPRITE_MANIFEST['tower-crab-barnacle-3'], 'sprites/towers/crab/barnacle-3.png');
});

test('every crab SPRITE_MANIFEST entry points at a file that actually exists on disk (Brawler/Barnacle used to 404 and silently fall back)', () => {
  const game = loadFullGameContext();
  const fs = require('node:fs');
  const path = require('node:path');
  Object.keys(game.SPRITE_MANIFEST)
    .filter((key) => key.startsWith('tower-crab-'))
    .forEach((key) => {
      const fullPath = path.join(__dirname, '..', game.SPRITE_MANIFEST[key]);
      assert.ok(fs.existsSync(fullPath), `${key} points at ${game.SPRITE_MANIFEST[key]}, which doesn't exist on disk`);
    });
});

test('getCrabSpriteKey picks the shared base look before a path is chosen, then follows whichever path got bought first', () => {
  const game = loadFullGameContext();
  const crab = game.createTower('crab');

  assert.equal(game.getCrabSpriteKey(crab), 'tower-crab-0');

  game.purchaseUpgrade(crab, 1); // commits to Brawler Path (index 1)
  assert.equal(crab.chosenPath, 1);
  assert.equal(game.getCrabSpriteKey(crab), 'tower-crab-brawler-1');
  game.purchaseUpgrade(crab, 1);
  assert.equal(game.getCrabSpriteKey(crab), 'tower-crab-brawler-2');

  const barnacleCrab = game.createTower('crab');
  game.purchaseUpgrade(barnacleCrab, 2); // commits to Barnacle Path (index 2)
  assert.equal(game.getCrabSpriteKey(barnacleCrab), 'tower-crab-barnacle-1');

  const moltCrab = game.createTower('crab');
  game.purchaseUpgrade(moltCrab, 0); // commits to Molt Path (index 0) -- keeps the original key scheme
  assert.equal(game.getCrabSpriteKey(moltCrab), 'tower-crab-1');
});

test('CRAB_TIER_VISUAL_SIZE has exactly 5 positive, strictly increasing sizes (matching the reference sheet\'s own growth)', () => {
  const game = loadFullGameContext();
  assert.equal(game.CRAB_TIER_VISUAL_SIZE.length, 5);
  for (let i = 1; i < game.CRAB_TIER_VISUAL_SIZE.length; i += 1) {
    assert.ok(game.CRAB_TIER_VISUAL_SIZE[i] > game.CRAB_TIER_VISUAL_SIZE[i - 1]);
  }
});

test('a Crab tower renders without throwing at every tier (fresh placement through all 4 Molt Path upgrades), falling back to the procedural crab body since its sprite never finishes loading in this test harness', () => {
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

test('Crab gets no procedural walking legs and never wanders on an open-field map (its sprite already draws its own legs, and it is a fixed-position defender, not a potted plant that drifts off its own spot)', () => {
  const game = loadFullGameContext();
  // Both lookups must use `??`, not `||` -- these are explicit 0 entries,
  // and `||` would treat 0 as "missing" and silently fall through to the
  // 4-leg/walk-speed-14 defaults instead (the actual bug behind the
  // "crab has roots and wanders off leaving a plant pot behind" report).
  assert.equal(game.getTowerLegCount('crab'), 0);
  assert.equal(game.getTowerWalkSpeed('crab'), 0);
});

test("updateTowerAttack sets tower.attackAngle toward whatever it actually just fired at, for the claw-swing animation to aim at", () => {
  const game = loadFullGameContext();
  const crab = game.createTower('crab');
  crab.x = 0;
  crab.y = 0;
  const target = {
    enemyKey: 'testTarget', name: 'Test Target', color: '#78909c', radius: 12,
    maxHealth: 1000, health: 1000, speed: 0, isBoss: false, bounty: 10,
    waypointIndex: 0, spawnDelay: 0, spawned: true, x: 100, y: 0,
  };
  game.getActiveEnemies().push(target);

  game.updateTowerAttack(crab, crab.x, crab.y, 1 / 60);
  assert.ok(crab.attackCooldown > 0, 'expected the crab to have fired at the enemy directly to its right');
  assert.ok(Math.abs(crab.attackAngle - 0) < 1e-6, `expected attackAngle ~0 (straight right), got ${crab.attackAngle}`);
});

test('drawCrabClaw renders without throwing across its full rest-to-full-swing range, at every attack angle', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  [0, 0.25, 0.5, 0.75, 1].forEach((swing) => {
    [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((angle) => {
      assert.doesNotThrow(() => game.drawCrabClaw(ctx, 300, 300, 40, '#c87a4a', angle, swing));
    });
  });
});

test('drawCrabClaw draws nothing at rest (swing 0) -- direct bug report: an idle crab was showing a permanent "stick" poking out near its head', () => {
  const game = loadFullGameContext();
  const drawCalls = [];
  const ctx = new Proxy({}, {
    get(obj, prop) {
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'beginPath' || prop === 'stroke' || prop === 'fill') return () => drawCalls.push(prop);
      return () => {};
    },
    set() { return true; },
  });
  game.drawCrabClaw(ctx, 300, 300, 40, '#c87a4a', Math.PI / 2, 0);
  assert.deepEqual(drawCalls, [], 'expected no drawing calls at all when swing is 0');
});

test('Brawler and Barnacle Path crabs render without throwing at every tier, same as Molt Path, via the drawFallbackCrabBody fallback', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();

  [1, 2].forEach((pathIndex) => {
    const crab = game.createTower('crab', 300, 300);
    for (let tier = 0; tier <= 4; tier += 1) {
      assert.doesNotThrow(
        () => game.renderTower(ctx, crab, crab.x, crab.y, 1.0),
        `path ${pathIndex} crab at tier ${tier} threw`
      );
      if (tier < 4) game.purchaseUpgrade(crab, pathIndex);
    }
  });
});

test('drawFallbackCrabBody draws an actual crab shape (shell + legs + eye stalks), not a single flat circle -- direct bug report: "why do the crabs just look like ball"', () => {
  const game = loadFullGameContext();
  const shapeCalls = [];
  const ctx = new Proxy({}, {
    get(obj, prop) {
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'ellipse' || prop === 'arc') return () => shapeCalls.push(prop);
      if (prop === 'beginPath' || prop === 'stroke' || prop === 'fill' || prop === 'moveTo' || prop === 'lineTo') return () => {};
      return () => {};
    },
    set() { return true; },
  });

  game.drawFallbackCrabBody(ctx, 300, 300, 40, '#b43a2a');

  // A single flat-circle fallback (the old "looks like a ball" shape) would
  // only ever call arc() once for the body and nothing else. The real
  // fallback body draws one ellipse (the shell) plus 2 arc() calls (the eye
  // stalk tips) -- legs are drawn as strokes, not separate shape primitives.
  assert.equal(shapeCalls.filter((c) => c === 'ellipse').length, 1, 'expected exactly one ellipse (the shell)');
  assert.equal(shapeCalls.filter((c) => c === 'arc').length, 2, 'expected exactly 2 arcs (the 2 eye stalk tips)');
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
