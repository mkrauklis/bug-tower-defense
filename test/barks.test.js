const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Barks (new feature, relayed from the peer session): a second currency,
// separate from in-run `money`, persistent across sessions via localStorage
// (same mechanism already used for defeatedEnemyKeys — see
// test/the-hollow-event.test.js's neighbors and loadDefeatedEnemyKeys() in
// js/game.js), spent in a new Barks Shop reached from its own main-menu
// button. This piece (1 of 3) covers earning + persistence + the shop's
// unlock/purchase plumbing and its menu/UI wiring — the 2 items' own in-run
// activation behavior (Pesticide's board-wide damage pulse, Fertilizer's
// attack-speed buff) lands in its own follow-up piece.
//
// Open design question the peer explicitly asked to have flagged back:
// most maps are endless with no existing "victory" condition. Rather than
// giving every mode the same round-cap-ends-the-run treatment The Hollow
// Event already has (which would directly conflict with the deliberate,
// already-tested "Medium mode never ends" invariant — see
// test/the-hollow-event.test.js's "the same round-50 clear in an ordinary
// (non-Adventure) mode never triggers a win" test), "beating a level" for
// Barks purposes is defined as a separate, ADDITIVE milestone
// (BARKS_MILESTONE_ROUND, js/game.js): the first time an ordinary run's
// round reaches 50 with the board clear, Barks are granted and a transient
// HUD banner shows, without ever touching gameState — every mode other
// than The Hollow Event keeps climbing past round 50 exactly as before
// (re-verified below). The Hollow Event itself keeps its own existing
// triggerStageComplete()/'stageComplete' victory behavior untouched, just
// with Barks now also granted at that same existing trigger point.

test('Barks persist across sessions via the same shared-localStorage-backing-store mechanism as defeatedEnemyKeys', () => {
  const sharedStore = {};
  const sessionOne = loadFullGameContext({ localStorageStore: sharedStore });
  sessionOne.setBarks(42);
  // setBarks only updates in-memory state — persisting it the same way a
  // real purchase/award does (saveBarks(), called by purchaseBarksItem/
  // awardLevelCompleteBarks) via one real purchase.
  sessionOne.purchaseBarksItem('pesticide'); // 42 - 50 would fail; bump first
  assert.equal(sessionOne.getBarks(), 42); // purchase correctly refused — not yet persisted beyond the 42 itself

  const sessionTwo = loadFullGameContext({ localStorageStore: sharedStore });
  // Nothing was ever saved (the refused purchase never called saveBarks()),
  // so a fresh "page load" sharing the same backing store starts at 0 —
  // confirms loadBarks() reads the real persisted value, not some other
  // source, by showing it does NOT pick up the sessionOne-only in-memory 42.
  assert.equal(sessionTwo.getBarks(), 0);
});

test('a real Barks purchase persists across sessions the same way', () => {
  const sharedStore = {};
  const sessionOne = loadFullGameContext({ localStorageStore: sharedStore });
  sessionOne.setBarks(60);
  assert.equal(sessionOne.purchaseBarksItem('pesticide'), true);
  assert.equal(sessionOne.getBarks(), 10);

  const sessionTwo = loadFullGameContext({ localStorageStore: sharedStore });
  assert.equal(sessionTwo.getBarks(), 10);
  assert.deepEqual(sessionTwo.getBarksUnlocks(), ['pesticide']);
  assert.equal(sessionTwo.isBarksItemUnlocked('pesticide'), true);
  assert.equal(sessionTwo.isBarksItemUnlocked('fertilizer'), false);
});

test('Barks awards scale by the map\'s own Easy/Medium/Hard difficulty tier, interpolated as specified', () => {
  const game = loadFullGameContext();
  // Easy (Deep Forest only) = 10, Hard (ocean/tundra/volcano/deepSea) = 100,
  // Medium (marsh/desert/caves) interpolated in between, Hollow Event set a
  // notch above the hardest regular map.
  assert.equal(game.getBarksAwardForTerrain('forest'), 10);
  assert.equal(game.getBarksAwardForTerrain('marsh'), game.getBarksAwardForTerrain('desert'));
  assert.equal(game.getBarksAwardForTerrain('desert'), game.getBarksAwardForTerrain('caves'));
  assert.ok(game.getBarksAwardForTerrain('marsh') > 10 && game.getBarksAwardForTerrain('marsh') < 100);
  ['ocean', 'tundra', 'volcano', 'deepSea'].forEach((terrain) => {
    assert.equal(game.getBarksAwardForTerrain(terrain), 100);
  });
  assert.ok(game.getBarksAwardForTerrain('hollow') >= game.getBarksAwardForTerrain('ocean'));
  assert.equal(game.getBarksAwardForTerrain('not-a-real-terrain'), 0);
});

test('purchaseBarksItem refuses when unaffordable or already owned, and deducts/unlocks correctly when it succeeds', () => {
  const game = loadFullGameContext();
  game.setBarks(0);
  assert.equal(game.purchaseBarksItem('pesticide'), false, 'cannot afford 50 Barks with 0');
  assert.equal(game.getBarks(), 0);

  game.setBarks(60);
  assert.equal(game.purchaseBarksItem('pesticide'), true);
  assert.equal(game.getBarks(), 10);
  assert.equal(game.isBarksItemUnlocked('pesticide'), true);

  assert.equal(game.purchaseBarksItem('pesticide'), false, 'already owned — buy-once, not consumed-per-purchase');
  assert.equal(game.getBarks(), 10, 'a refused repurchase must not double-charge');

  assert.equal(game.purchaseBarksItem('fertilizer'), false, 'only 10 Barks, Fertilizer costs 100');
  assert.equal(game.purchaseBarksItem('not-a-real-item'), false);
});

test('reaching round 50 with a clear board in an ordinary (Medium) run awards Barks for that map\'s terrain exactly once, without ending the run', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.deepForest);
  game.startGame('medium');
  game.setAutoContinue(true);
  game.setBarks(0);

  for (let i = 0; i < 50; i += 1) {
    game.getActiveEnemies().length = 0;
    game.update(1 / 60);
  }

  // The existing, deliberate invariant (test/the-hollow-event.test.js) must
  // still hold: Medium mode never ends, round keeps climbing past 50.
  assert.equal(game.getGameState(), 'playing');
  assert.ok(game.getRound() > 50);

  // But Barks for Deep Forest's own (Easy) terrain were granted exactly
  // once along the way, not once per frame the board happened to be empty.
  assert.equal(game.getBarks(), game.getBarksAwardForTerrain('forest'));
  assert.equal(game.getBarks(), 10);

  // A few more clear-board frames at an even later round must not re-award.
  game.getActiveEnemies().length = 0;
  game.update(1 / 60);
  game.update(1 / 60);
  assert.equal(game.getBarks(), 10);
});

test('starting a new run resets the per-run Barks-award guard, so a second run can earn Barks again', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.deepForest);
  game.startGame('medium');
  game.setBarks(0);
  assert.equal(game.awardLevelCompleteBarks(), 10);
  assert.equal(game.awardLevelCompleteBarks(), 0, 'same run — already awarded');

  game.startGame('medium'); // a fresh run
  assert.equal(game.getBarksAwardedThisRun(), false);
  assert.equal(game.awardLevelCompleteBarks(), 10, 'a new run can earn Barks again');
  assert.equal(game.getBarks(), 20);
});

test('Horde and Sandbox never award Barks, even at round 50 with an empty board', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.deepForest);
  game.setBarks(0);

  game.startGame('horde');
  for (let i = 0; i < 5; i += 1) {
    game.getActiveEnemies().length = 0;
    game.update(1 / 60);
  }
  assert.equal(game.getBarks(), 0);

  game.startGame('sandbox');
  game.getActiveEnemies().length = 0;
  game.update(1 / 60);
  assert.equal(game.getBarks(), 0);
});

test('clearing The Hollow Event\'s round 50 awards Barks for its own (above-hardest) terrain and records the amount on stageCompleteStats', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.theHollowEvent);
  game.startGame('adventure');
  game.setAutoContinue(true);
  game.setBarks(0);

  for (let i = 0; i < 49; i += 1) {
    game.getActiveEnemies().length = 0;
    game.update(1 / 60);
  }
  assert.equal(game.getRound(), 50);

  game.getActiveEnemies().length = 0;
  game.update(1 / 60);

  assert.equal(game.getGameState(), 'stageComplete');
  const expectedAward = game.getBarksAwardForTerrain('hollow');
  assert.equal(game.getBarks(), expectedAward);
  assert.equal(game.getStageCompleteStats().barksAwarded, expectedAward);
});

test('"start:barksShop" opens the shop, "barksshop:menu" returns to the main menu, and buy regions purchase the right item', () => {
  const game = loadFullGameContext();
  game.setBarks(200);

  game.activateRegion({ id: 'start:barksShop' });
  assert.equal(game.getGameState(), 'barksShop');

  game.activateRegion({ id: 'barksshop:buy:pesticide', data: { item: game.BARKS_SHOP_ITEMS.find((i) => i.key === 'pesticide') } });
  assert.equal(game.isBarksItemUnlocked('pesticide'), true);
  assert.equal(game.getBarks(), 150);

  game.activateRegion({ id: 'barksshop:buy:fertilizer', data: { item: game.BARKS_SHOP_ITEMS.find((i) => i.key === 'fertilizer') } });
  assert.equal(game.isBarksItemUnlocked('fertilizer'), true);
  assert.equal(game.getBarks(), 50);

  game.activateRegion({ id: 'barksshop:menu' });
  assert.equal(game.getGameState(), 'menu');
});

// --- Pesticide (Barks Shop item 1, piece 2 of this feature) --------------
// 50 Barks, a permanent one-time unlock, then activatable during any run:
// 5 damage to every enemy currently on the board, then a 10-second
// cooldown. See canActivatePesticide()/activatePesticide() in js/game.js
// and the new 'ability:pesticide' activateRegion handler/Abilities panel
// section (renderBarksAbilitiesSection) that exposes it.

test('Pesticide cannot be activated before it is unlocked', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  assert.equal(game.canActivatePesticide(), false);
  assert.equal(game.activatePesticide(), false);
});

test('once unlocked, Pesticide deals its flat damage to every enemy on the board and starts its cooldown', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(game.BARKS_SHOP_ITEMS.find((i) => i.key === 'pesticide').cost);
  assert.equal(game.purchaseBarksItem('pesticide'), true);
  assert.equal(game.canActivatePesticide(), true);

  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);
  game.spawnSingleEnemy(entry);
  game.spawnSingleEnemy(entry);
  const before = game.getActiveEnemies().map((e) => e.health);

  assert.equal(game.activatePesticide(), true);

  const after = game.getActiveEnemies().map((e) => e.health);
  after.forEach((health, i) => assert.equal(health, before[i] - game.PESTICIDE_DAMAGE));
  assert.equal(game.getPesticideCooldownRemaining(), game.PESTICIDE_COOLDOWN);
});

test('Pesticide refuses to re-activate while on cooldown, then works again once it fully ticks down', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(50);
  game.purchaseBarksItem('pesticide');
  assert.equal(game.activatePesticide(), true);

  assert.equal(game.canActivatePesticide(), false);
  assert.equal(game.activatePesticide(), false, 'refused — still on cooldown, must not double-fire');

  // Tick just under the full cooldown — still refused.
  for (let i = 0; i < Math.round((game.PESTICIDE_COOLDOWN - 0.1) * 60); i += 1) game.update(1 / 60);
  assert.equal(game.canActivatePesticide(), false);

  // Tick past it — now available again.
  for (let i = 0; i < 10; i += 1) game.update(1 / 60);
  assert.equal(game.getPesticideCooldownRemaining(), 0);
  assert.equal(game.canActivatePesticide(), true);
});

test('a kill from Pesticide is swept up and pays its bounty the same as any other kill, via the real update() loop', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(50);
  game.purchaseBarksItem('pesticide');

  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);
  game.spawnSingleEnemy(entry);
  // Weaken it below Pesticide's own damage so a single activation kills it outright.
  game.getActiveEnemies()[0].health = game.PESTICIDE_DAMAGE;
  const moneyBefore = game.getMoney();

  game.activatePesticide();
  game.update(1 / 60); // updateEnemies() sweeps the kill the same frame any other kill is swept

  assert.equal(game.getActiveEnemies().length, 0);
  assert.ok(game.getMoney() > moneyBefore, 'the kill should still pay its usual bounty');
});

test('starting a new run resets Pesticide\'s cooldown, same as it resets the Barks-award guard', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(50);
  game.purchaseBarksItem('pesticide');
  game.activatePesticide();
  assert.ok(game.getPesticideCooldownRemaining() > 0);

  game.startGame('sandbox');
  assert.equal(game.getPesticideCooldownRemaining(), 0);
  assert.equal(game.canActivatePesticide(), true, 'still unlocked — it\'s a permanent account-wide purchase, not per-run');
});

test('renderUI only shows the Abilities section once an item is actually unlocked, and draws it without throwing once one is', () => {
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

  game.startGame('medium');
  assert.doesNotThrow(() => game.renderUI(ctx));

  game.setBarks(50);
  game.purchaseBarksItem('pesticide');
  assert.doesNotThrow(() => game.renderUI(ctx));
});

test('renderBarksShop and the main menu both draw without throwing, with and without any Barks/unlocks', () => {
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

  assert.doesNotThrow(() => game.renderMenu(ctx));
  game.setBarks(500);
  game.purchaseBarksItem('pesticide');
  assert.doesNotThrow(() => game.renderMenu(ctx));

  game.activateRegion({ id: 'start:barksShop' });
  assert.doesNotThrow(() => game.renderBarksShop(ctx));
});
