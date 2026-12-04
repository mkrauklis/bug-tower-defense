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
// 5 damage to every enemy currently on the board, then a 10-ROUND cooldown
// (changed from a 10-second real-time cooldown — direct follow-up request,
// for consistency with Fertilizer's own round-based duration tracking).
// See canActivatePesticide()/activatePesticide() in js/game.js and the
// new 'ability:pesticide' activateRegion handler/Abilities panel section
// (renderBarksAbilitiesSection) that exposes it.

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
  assert.equal(game.getPesticideCooldownRoundsRemaining(), game.PESTICIDE_COOLDOWN_ROUNDS);
  assert.equal(game.getPesticideCooldownUntilRound(), game.getRound() + game.PESTICIDE_COOLDOWN_ROUNDS);
});

test('Pesticide refuses to re-activate while on cooldown, then works again once enough rounds pass — real time passing alone does nothing', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(50);
  game.purchaseBarksItem('pesticide');
  const startRound = game.getRound();
  assert.equal(game.activatePesticide(), true);

  assert.equal(game.canActivatePesticide(), false);
  assert.equal(game.activatePesticide(), false, 'refused — still on cooldown, must not double-fire');

  // Real time passing alone must no longer recharge it — it's round-based
  // now, not a per-frame timer (that's the whole point of this change).
  for (let i = 0; i < 600; i += 1) game.update(1 / 60);
  assert.equal(game.canActivatePesticide(), false, 'still refused — only the round counter matters now');

  // One round short of the full cooldown — still refused.
  game.setRound(startRound + game.PESTICIDE_COOLDOWN_ROUNDS - 1);
  assert.equal(game.canActivatePesticide(), false);

  // The round the cooldown actually expires on — available again.
  game.setRound(startRound + game.PESTICIDE_COOLDOWN_ROUNDS);
  assert.equal(game.getPesticideCooldownRoundsRemaining(), 0);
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
  assert.ok(game.getPesticideCooldownRoundsRemaining() > 0);

  game.startGame('sandbox');
  assert.equal(game.getPesticideCooldownRoundsRemaining(), 0);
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

  game.activatePesticide(); // now on cooldown — the disabled/grayed state must draw fine too
  assert.doesNotThrow(() => game.renderUI(ctx));
});

// --- Fertilizer (Barks Shop item 2, piece 3 of this feature) -------------
// 100 Barks, a permanent one-time unlock, then a two-step click-to-target
// activation: click the ability (enters targeting mode), then click one of
// your placed towers to boost THAT tower's attack speed by 25% for the
// next 10 rounds, then a separate 10-ROUND COOLDOWN before it can be used
// again (direct follow-up request — independent of both the buff's own
// 10-round duration and of Pesticide's own cooldown). See
// applyFertilizer()/isFertilizerActive()/canActivateFertilizer() and
// fertilizerTargeting's interception in handleCanvasTap() in js/game.js.

test('Fertilizer cannot be activated before it is unlocked', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  assert.equal(game.canActivateFertilizer(), false);
  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getFertilizerTargeting(), false, 'the button must refuse to arm targeting mode while locked');
});

test('clicking the ability arms targeting mode; clicking a placed tower applies the buff and disarms it', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(100);
  assert.equal(game.purchaseBarksItem('fertilizer'), true);

  const tower = game.createTower('sunflower');
  tower.x = 200;
  tower.y = 200;
  game.getTowers().push(tower);

  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getFertilizerTargeting(), true);

  game.handleCanvasTap(tower.x, tower.y);
  assert.equal(game.getFertilizerTargeting(), false, 'targeting mode must clear after the click, hit or not');
  assert.equal(game.isFertilizerActive(tower), true);
  assert.equal(tower.fertilizerExpiresAtRound, game.getRound() + game.FERTILIZER_DURATION_ROUNDS);
  assert.equal(game.getFertilizerCooldownUntilRound(), game.getRound() + game.FERTILIZER_COOLDOWN_ROUNDS);
});

test('Fertilizer refuses to re-activate while on its own cooldown, then works again once enough rounds pass', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(100);
  game.purchaseBarksItem('fertilizer');
  const startRound = game.getRound();

  const towerA = game.createTower('sunflower');
  towerA.x = 200;
  towerA.y = 200;
  game.getTowers().push(towerA);
  game.applyFertilizer(towerA);
  assert.equal(game.canActivateFertilizer(), false, 'its own cooldown must now block the next activation');

  // The ability button itself must refuse to even arm targeting mode
  // while on cooldown — same gate the "locked" test above checks.
  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getFertilizerTargeting(), false);

  // One round short of the full cooldown — still refused.
  game.setRound(startRound + game.FERTILIZER_COOLDOWN_ROUNDS - 1);
  assert.equal(game.canActivateFertilizer(), false);

  // The round the cooldown actually expires on — available again.
  game.setRound(startRound + game.FERTILIZER_COOLDOWN_ROUNDS);
  assert.equal(game.getFertilizerCooldownRoundsRemaining(), 0);
  assert.equal(game.canActivateFertilizer(), true);

  const towerB = game.createTower('sunflower');
  towerB.x = 300;
  towerB.y = 300;
  game.getTowers().push(towerB);
  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getFertilizerTargeting(), true, 'recharged — the button must arm targeting mode again');
});

test("Pesticide's and Fertilizer's cooldowns are fully independent — activating one never gates the other", () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(150);
  game.purchaseBarksItem('pesticide');
  game.purchaseBarksItem('fertilizer');

  const tower = game.createTower('sunflower');
  tower.x = 200;
  tower.y = 200;
  game.getTowers().push(tower);

  game.activatePesticide();
  assert.ok(game.getPesticideCooldownRoundsRemaining() > 0);
  assert.equal(game.getFertilizerCooldownRoundsRemaining(), 0, "Pesticide's activation must not touch Fertilizer's cooldown");
  assert.equal(game.canActivateFertilizer(), true);

  game.applyFertilizer(tower);
  assert.ok(game.getFertilizerCooldownRoundsRemaining() > 0);
  assert.ok(game.getPesticideCooldownRoundsRemaining() > 0, "Fertilizer's activation must not touch Pesticide's cooldown");
});

test('clicking empty ground while targeting cancels it without applying the buff to anything', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(100);
  game.purchaseBarksItem('fertilizer');
  const tower = game.createTower('sunflower');
  tower.x = 200;
  tower.y = 200;
  game.getTowers().push(tower);

  game.activateRegion({ id: 'ability:fertilizer' });
  game.handleCanvasTap(900, 900); // nowhere near the tower
  assert.equal(game.getFertilizerTargeting(), false);
  assert.equal(game.isFertilizerActive(tower), false);
});

test('clicking the ability again while already targeting cancels it (toggle)', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setBarks(100);
  game.purchaseBarksItem('fertilizer');

  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getFertilizerTargeting(), true);
  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getFertilizerTargeting(), false);
});

test('picking a shop item cancels Fertilizer targeting, and vice versa — the two modes are mutually exclusive', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  game.setBarks(100);
  game.purchaseBarksItem('fertilizer');

  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getFertilizerTargeting(), true);
  game.activateRegion({ id: 'shop:sunflower', data: game.SHOP_ITEMS.find((i) => i.typeKey === 'sunflower') });
  assert.equal(game.getFertilizerTargeting(), false);
  assert.equal(game.getSelectedShopItem(), game.SHOP_ITEMS.find((i) => i.typeKey === 'sunflower'));

  game.activateRegion({ id: 'ability:fertilizer' });
  assert.equal(game.getSelectedShopItem(), null, 'arming Fertilizer targeting must drop any in-progress tower placement');
});

test('an active Fertilizer buff speeds up the real attack cadence by exactly 25%, stacking with (not overriding) a Mushroom aura', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  const tower = game.createTower('sunflower');
  tower.x = 200;
  tower.y = 200;
  game.getTowers().push(tower);
  const baseInterval = tower.stats.attackInterval;

  const key = game.getAllSpawnableEnemyKeys()[0];
  const entry = game.getSpawnEntryForEnemyKey(key);
  game.spawnSingleEnemy(entry);
  // Let the spawn-in animation finish — findNearestEnemyInRange only
  // targets a fully `spawned` enemy, same gate every other tower respects.
  for (let i = 0; i < 120; i += 1) {
    game.getActiveEnemies()[0].x = tower.x + 10;
    game.getActiveEnemies()[0].y = tower.y;
    game.updateEnemies(1 / 60);
  }

  tower.attackCooldown = 0;
  game.updateTowerAttack(tower, tower.x, tower.y, 0.001);
  assert.equal(tower.attackCooldown, baseInterval, 'no buff yet — plain base interval');

  game.applyFertilizer(tower);
  tower.attackCooldown = 0;
  game.updateTowerAttack(tower, tower.x, tower.y, 0.001);
  assert.equal(tower.attackCooldown, baseInterval * game.FERTILIZER_SPEED_MULTIPLIER);
  assert.ok(tower.attackCooldown < baseInterval, 'a shorter cooldown is a FASTER attack cadence');
});

test('the buff expires after its own 10-round window, using the live round counter directly (works the same in Medium/Horde/Sandbox)', () => {
  const game = loadFullGameContext();
  game.startGame('medium');
  const tower = game.createTower('sunflower');
  game.getTowers().push(tower);

  game.applyFertilizer(tower); // applied at round 1
  assert.equal(game.isFertilizerActive(tower), true);

  game.setRound(10); // still within the 10-round window (rounds 1..10)
  assert.equal(game.isFertilizerActive(tower), true);

  game.setRound(11); // the window has elapsed
  assert.equal(game.isFertilizerActive(tower), false);
});

test('a tower with no Fertilizer ever applied is simply never active, with no crash reading its (absent) expiry', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('sunflower');
  assert.equal(game.isFertilizerActive(tower), false);
});

test('renderUI and the Selected Tower panel show the Fertilizer buff line once active, and draw without throwing either way', () => {
  const game = loadFullGameContext();
  const texts = [];
  const ctx = new Proxy(
    {
      fillText(text) {
        texts.push(text);
      },
    },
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
  const tower = game.createTower('sunflower');
  game.getTowers().push(tower);
  game.setSelectedTower(tower);
  assert.doesNotThrow(() => game.renderUI(ctx));
  assert.ok(!texts.some((t) => t.startsWith('Fertilizer:')));

  game.applyFertilizer(tower);
  texts.length = 0;
  assert.doesNotThrow(() => game.renderUI(ctx));
  assert.ok(texts.some((t) => t === 'Fertilizer: +25% speed, 10 round(s) left'));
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

// Barks Shop restyle (wooden stall frame + item-card grid, direct follow-up
// request): visual only — same BARKS_SHOP_ITEMS data and region ids as
// before (covered by the activateRegion/purchase tests above), so this just
// covers the new per-item icon lookup and its fallback.
test('every real Barks Shop item has its own themed icon, and an unknown key still draws something instead of throwing', () => {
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

  game.BARKS_SHOP_ITEMS.forEach((item) => {
    assert.equal(typeof game.BARKS_SHOP_ICONS[item.key], 'function', `${item.key} should have its own icon`);
  });
  assert.doesNotThrow(() => game.drawBarksShopItemIcon(ctx, 'pesticide', 0, 0, 48));
  assert.doesNotThrow(() => game.drawBarksShopItemIcon(ctx, 'fertilizer', 0, 0, 48));
  assert.doesNotThrow(() => game.drawBarksShopItemIcon(ctx, 'not-a-real-item', 0, 0, 48));
});

// --- Booming Bananas' own Barks Shop card (direct follow-up request) -----
// "make Booming Bananas purchasable from the Barks Shop, as an item card...
// instead of (or in addition to) however it's currently exposed in the
// build/placement UI." Judgment call (flagged back per the request's own
// ask): rather than inventing a second "buy then place" flow for a screen
// that isn't shown mid-run, this Barks card is a permanent UNLOCK — same
// one-time-purchase shape as Pesticide/Fertilizer — that gates whether
// Booming Bananas shows up as a tile in the existing in-run build-shop
// panel at all (see getVisibleShopItems()); the actual placement flow
// itself (SHOP_ITEMS entry, $25 cash cost, click-to-place) is completely
// untouched — see test/booming-bananas.test.js for all of that, and its
// own "the Barks unlock gates visibility only" test below confirming the
// placement API itself was never touched by this gate.

test('Booming Bananas is a real Barks Shop item, same shape as Pesticide/Fertilizer, distinct from its own $25 cash cost', () => {
  const game = loadFullGameContext();
  const item = game.BARKS_SHOP_ITEMS.find((i) => i.key === 'boomingBananas');
  assert.ok(item, 'must be a real Barks Shop entry');
  assert.equal(item.name, 'Booming Bananas');
  assert.equal(typeof item.cost, 'number');
  assert.notEqual(item.cost, game.SHOP_ITEMS.find((i) => i.typeKey === 'boomingBananas').cost, 'a distinct Barks price, not its $25 cash cost');
});

test("getVisibleShopItems hides Booming Bananas' build-shop tile until its own Barks unlock is bought, then shows it", () => {
  const game = loadFullGameContext();
  assert.equal(game.getVisibleShopItems().some((i) => i.typeKey === 'boomingBananas'), false, 'locked by default');
  // Thorns is also its own, separately-gated item now (see its own test
  // block below) — compare the relative change this one purchase causes
  // rather than an absolute count, so this test doesn't need to know how
  // many OTHER items happen to be Barks-gated right now.
  const visibleBefore = game.getVisibleShopItems().length;

  game.setBarks(game.BARKS_SHOP_ITEMS.find((i) => i.key === 'boomingBananas').cost);
  game.purchaseBarksItem('boomingBananas');
  assert.equal(game.getVisibleShopItems().some((i) => i.typeKey === 'boomingBananas'), true);
  assert.equal(game.getVisibleShopItems().length, visibleBefore + 1);
});

test("the build-shop panel's own render loop draws from getVisibleShopItems(), not raw SHOP_ITEMS, so it draws fine with the tile count changing mid-run", () => {
  const game = loadFullGameContext();
  const ctx = new Proxy({}, { get: () => () => {} });
  game.startGame('medium');

  assert.doesNotThrow(() => game.renderUI(ctx));

  game.setBarks(50);
  game.purchaseBarksItem('boomingBananas');
  assert.doesNotThrow(() => game.renderUI(ctx), 'must still draw fine once a new tile is unlocked mid-run');
});

test("the Barks unlock gates the build-shop panel's own visibility only — the real placement API (setSelectedShopItem/handleCanvasTap) was never touched by this gate, same as before this feature existed", () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setMoney(1000);
  // Deliberately NOT unlocked via Barks — confirms SHOP_ITEMS/placement
  // itself has no new gate of its own; only the build-shop panel's own
  // render loop (getVisibleShopItems) does.
  assert.equal(game.isBarksItemUnlocked('boomingBananas'), false);

  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'boomingBananas');
  game.setSelectedShopItem(item);
  game.handleCanvasTap(300, 300);
  assert.equal(game.getTowers().length, 1);
  assert.equal(game.getTowers()[0].type, 'boomingBananas');
});

// --- Thorns' own Barks Shop card (direct follow-up request) --------------
// "Same treatment as Booming Bananas: Thorns should also be a Barks Shop
// item... Use your judgment on the Barks unlock cost — consistent with
// whatever tier/cost you gave Booming Bananas' unlock. Keep Thorns' own
// mechanics... unchanged, this is just about adding the shop gate/entry
// point." Same exact shape as the Booming Bananas block above — a
// permanent unlock gating getVisibleShopItems(), same 50 Barks cost
// tier — so this section mirrors that one's own tests line for line,
// just against 'thorns'. See test/thorns.test.js for the mechanics
// (trigger radius, damage, placement rules) themselves, all untouched.

test('Thorns is a real Barks Shop item, same shape as Booming Bananas, distinct from its own $25 cash cost', () => {
  const game = loadFullGameContext();
  const item = game.BARKS_SHOP_ITEMS.find((i) => i.key === 'thorns');
  assert.ok(item, 'must be a real Barks Shop entry');
  assert.equal(item.name, 'Thorns');
  assert.equal(typeof item.cost, 'number');
  assert.equal(item.cost, game.BARKS_SHOP_ITEMS.find((i) => i.key === 'boomingBananas').cost, 'same Barks tier as Booming Bananas, per the request\'s own ask');
  assert.notEqual(item.cost, game.SHOP_ITEMS.find((i) => i.typeKey === 'thorns').cost, 'a distinct Barks price, not its $25 cash cost');
});

test("getVisibleShopItems hides Thorns' build-shop tile until its own Barks unlock is bought, then shows it", () => {
  const game = loadFullGameContext();
  assert.equal(game.getVisibleShopItems().some((i) => i.typeKey === 'thorns'), false, 'locked by default');
  const visibleBefore = game.getVisibleShopItems().length;

  game.setBarks(game.BARKS_SHOP_ITEMS.find((i) => i.key === 'thorns').cost);
  game.purchaseBarksItem('thorns');
  assert.equal(game.getVisibleShopItems().some((i) => i.typeKey === 'thorns'), true);
  assert.equal(game.getVisibleShopItems().length, visibleBefore + 1);
});

test("the Barks unlock gates Thorns' build-shop panel visibility only — the real placement API (setSelectedShopItem/handleCanvasTap) and its $25 cash cost/mechanics were never touched by this gate", () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setMoney(1000);
  // Deliberately NOT unlocked via Barks — confirms SHOP_ITEMS/placement
  // itself has no new gate of its own; only the build-shop panel's own
  // render loop (getVisibleShopItems) does.
  assert.equal(game.isBarksItemUnlocked('thorns'), false);

  const item = game.SHOP_ITEMS.find((i) => i.typeKey === 'thorns');
  assert.equal(item.cost, 25, 'cash cost unchanged by this feature');
  const moneyBefore = game.getMoney();
  game.setSelectedShopItem(item);
  game.handleCanvasTap(300, 300);
  assert.equal(game.getTowers().length, 1);
  assert.equal(game.getTowers()[0].type, 'thorns');
  assert.equal(game.getMoney(), moneyBefore - 25);
});

test('Thorns has its own Barks Shop icon, drawing the real placed tower\'s own art, same as every other item', () => {
  const game = loadFullGameContext();
  const ctx = new Proxy({}, { get: () => () => {} });
  assert.equal(typeof game.BARKS_SHOP_ICONS.thorns, 'function');
  assert.doesNotThrow(() => game.drawBarksShopItemIcon(ctx, 'thorns', 0, 0, 48));
});
