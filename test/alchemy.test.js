const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Alchemy (new secret main-menu feature, relayed from the peer session):
// "a new entry called 'Alchemy'... a secret/hidden game-mode select screen:
// clicking it shows a short list of unusual modifier modes the player can
// pick before starting a run." The user only gave 3 names — Alternating
// Paths, Rotting, Pure Chaos — so every mechanic below is this assistant's
// own read, flagged back rather than silently assumed (see each
// GAME_MODES entry's own comment in game.js for the full reasoning):
//
//   - Alternating Paths: originally planned against MAP_PATHS (the old
//     fixed-waypoint multi-path system some map.js comments described),
//     but every built-in map turned out to be openField: true already —
//     that whole system is dead code now that enemies route via
//     buildOpenFieldRoute() (a per-enemy BFS pathfind from a spawn edge).
//     Redesigned around forcing every spawn in a round onto the same
//     spawn edge/point (alternating both each round) instead — a
//     genuinely different BFS route around the map's own obstacles, with
//     no new pathing code. See setForcedSpawnEdge() (enemies.js) and
//     applyAlternatingPathsForRound() (game.js).
//   - Rotting: a round-based (not real-time) idle clock — a tower's
//     damage/range decay toward a floor the longer it's gone without
//     being placed/upgraded/Cleansed, via touchTowerRot()/applyRotDecay().
//   - Pure Chaos: a fresh modifier rolled every round from
//     PURE_CHAOS_MODIFIERS, reusing every mode's existing health/speed/
//     bounty multiplier levers plus one new one (tower cost).
//
// All 3 are picked on their own secret screen (renderAlchemySelect(),
// reached only via the Town hub's unlabeled cauldron prop, 'start:alchemy')
// and then played on any normal biome map — selectedAlchemyModeKey carries
// the pick through the ordinary map-select carousel, skipping modeSelect
// entirely once a map is clicked. See beginAlchemyRound() for the shared
// per-round hook all 3 mechanics are driven from.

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

function makeTestEnemy(overrides) {
  return {
    enemyKey: 'tinyIsopod', name: 'Tiny Isopod', color: '#78909c', radius: 12,
    maxHealth: 100000, health: 100000, speed: 0, isBoss: false, bounty: 10,
    waypointIndex: 0, spawnDelay: 0, spawned: true, x: 0, y: 0,
    immobilizedRemaining: 0, isZombie: false, isPurpleZombie: false,
    markedForRemoval: false, zombieExplosionDamage: 0, armorThreshold: 0,
    ...overrides,
  };
}

// --- GAME_MODES / ALCHEMY_MODE_ORDER / MENU_MODE_ORDER shape ------------

test('GAME_MODES has all 3 Alchemy modes, each with normal 1x multipliers, sandbox/horde false, and its own boolean flag set', () => {
  const game = loadFullGameContext();
  const { alternatingPaths, rotting, pureChaos } = game.GAME_MODES;

  assert.ok(alternatingPaths && rotting && pureChaos, 'all 3 must exist on GAME_MODES');

  [alternatingPaths, rotting, pureChaos].forEach((mode) => {
    assert.equal(mode.healthMultiplier, 1);
    assert.equal(mode.speedMultiplier, 1);
    assert.equal(mode.bountyMultiplier, 1);
    assert.equal(mode.sandbox, false);
    assert.equal(mode.horde, false);
  });

  assert.equal(alternatingPaths.alternatingPaths, true);
  assert.equal(rotting.rotting, true);
  assert.equal(pureChaos.pureChaos, true);
  assert.equal(alternatingPaths.name, 'Alternating Paths');
  assert.equal(rotting.name, 'Rotting');
  assert.equal(pureChaos.name, 'Pure Chaos');
});

test('ALCHEMY_MODE_ORDER lists exactly the 3 Alchemy modes, in the order the secret screen shows them', () => {
  const game = loadFullGameContext();
  assert.deepEqual(game.ALCHEMY_MODE_ORDER, ['alternatingPaths', 'rotting', 'pureChaos']);
});

test('none of the 3 Alchemy modes show up on the ordinary per-map "Choose a Mode" screen (MENU_MODE_ORDER) — same deliberate exclusion adventure/blizzard already get', () => {
  const game = loadFullGameContext();
  assert.deepEqual(game.MENU_MODE_ORDER, ['medium', 'horde', 'sandbox']);
  game.ALCHEMY_MODE_ORDER.forEach((key) => {
    assert.ok(!game.MENU_MODE_ORDER.includes(key), `${key} must not appear in MENU_MODE_ORDER`);
  });
});

// --- Secret menu entry + mode-select screen ------------------------------

test("renderMenu registers 'start:alchemy' as its own clickable region, tucked in the corner away from the other props, with a deliberately vague '???' tooltip (not a real name label)", () => {
  const game = loadFullGameContext();
  const ctx = game.getCanvas().getContext('2d');
  game.renderMenu(ctx);

  const logicalWidth = game.getLogicalWidth();
  const logicalHeight = game.getLogicalHeight();
  const alchemyX = logicalWidth * 0.08;
  const groundY = logicalHeight * 0.86;

  const region = game.uiHitTest(alchemyX, groundY - 36);
  assert.ok(region, 'expected a clickable region near the cauldron prop');
  assert.equal(region.id, 'start:alchemy');
  assert.deepEqual(game.getTooltipLines(region), ['???']);
});

test("clicking 'start:alchemy' opens the Alchemy mode-select screen", () => {
  const game = loadFullGameContext();
  assert.equal(game.getGameState(), 'menu');
  game.activateRegion({ id: 'start:alchemy' });
  assert.equal(game.getGameState(), 'alchemy');
});

test('renderAlchemySelect renders without throwing, with or without a hovered region', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:alchemy' });
  assert.doesNotThrow(() => game.renderAlchemySelect(ctx));
  game.setHoverRegion({ id: 'alchemy:mode:rotting' });
  assert.doesNotThrow(() => game.renderAlchemySelect(ctx));
  game.setHoverRegion({ id: 'alchemy:back' });
  assert.doesNotThrow(() => game.renderAlchemySelect(ctx));
});

test('renderAlchemySelect registers exactly 1 region per ALCHEMY_MODE_ORDER entry plus a Back region, each carrying its own modeKey', () => {
  const game = loadFullGameContext();
  const ctx = game.getCanvas().getContext('2d');
  game.activateRegion({ id: 'start:alchemy' });
  game.renderAlchemySelect(ctx);

  const regions = game.getUiRegions();
  const modeRegionIds = regions.filter((r) => r.id.startsWith('alchemy:mode:')).map((r) => r.id).sort();
  assert.deepEqual(modeRegionIds, game.ALCHEMY_MODE_ORDER.map((key) => `alchemy:mode:${key}`).sort());

  game.ALCHEMY_MODE_ORDER.forEach((key) => {
    const region = regions.find((r) => r.id === `alchemy:mode:${key}`);
    assert.equal(region.data.modeKey, key);
  });

  assert.ok(regions.some((r) => r.id === 'alchemy:back'), 'expected a Back region too');
});

test('alchemy:back clears any pending pick and returns to the Town menu', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:alchemy' });
  game.activateRegion({ id: 'alchemy:mode:rotting', data: { modeKey: 'rotting' } });
  assert.equal(game.getSelectedAlchemyModeKey(), 'rotting');

  game.activateRegion({ id: 'alchemy:back' });
  assert.equal(game.getGameState(), 'menu');
  assert.equal(game.getSelectedAlchemyModeKey(), null);
});

test('each alchemy:mode:<key> click stashes that key in selectedAlchemyModeKey and advances straight to the ordinary map-select carousel', () => {
  const game = loadFullGameContext();
  game.ALCHEMY_MODE_ORDER.forEach((key) => {
    game.activateRegion({ id: 'start:alchemy' });
    game.activateRegion({ id: `alchemy:mode:${key}`, data: { modeKey: key } });
    assert.equal(game.getSelectedAlchemyModeKey(), key);
    assert.equal(game.getGameState(), 'mapSelect');
  });
});

// --- Mode-pick -> map-pick -> direct start flow --------------------------

test('picking a modifier then a map starts the run directly in that mode, skipping modeSelect entirely, and clears the pending pick', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:alchemy' });
  game.activateRegion({ id: 'alchemy:mode:rotting', data: { modeKey: 'rotting' } });

  const map = game.MAP_TYPES.deepForest;
  game.activateRegion({ id: `mapselect:${map.id}`, data: { map } });

  assert.equal(game.getGameState(), 'playing');
  assert.equal(game.getCurrentMode(), game.GAME_MODES.rotting);
  assert.equal(game.getSelectedAlchemyModeKey(), null); // consumed, can't leak into a later pick
});

test('mapselect:back returns to the Alchemy screen (not Town) while a pick is pending, and clears it — to the ordinary menu when nothing is pending', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:alchemy' });
  game.activateRegion({ id: 'alchemy:mode:pureChaos', data: { modeKey: 'pureChaos' } });

  game.activateRegion({ id: 'mapselect:back' });
  assert.equal(game.getGameState(), 'alchemy');
  assert.equal(game.getSelectedAlchemyModeKey(), null);

  // No pending pick this time — ordinary map-select (e.g. reached via the
  // World Map or Signpost) still goes all the way back to Town.
  const game2 = loadFullGameContext();
  game2.activateRegion({ id: 'mapselect:back' });
  assert.equal(game2.getGameState(), 'menu');
});

test("worldmap:play:<map> — a 2nd, independent route into map-select — defensively drops any pending Alchemy pick rather than surprise-starting a modifier mode, and still goes to the ordinary modeSelect", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:alchemy' });
  game.activateRegion({ id: 'alchemy:mode:alternatingPaths', data: { modeKey: 'alternatingPaths' } });
  assert.equal(game.getSelectedAlchemyModeKey(), 'alternatingPaths');

  game.activateRegion({ id: 'start:worldMap' });
  game.activateRegion({ id: 'worldmap:play:deepForest', data: { map: game.MAP_TYPES.deepForest } });

  assert.equal(game.getSelectedAlchemyModeKey(), null);
  assert.equal(game.getGameState(), 'modeSelect'); // not a direct start
});

// --- Alternating Paths ----------------------------------------------------
// Whirlpool is used here specifically because it's the one built-in map
// with more than one spawn edge (spawnEdges, 4 of them) — the only map
// where "which edge" alternating is actually observable; every other map
// only has alternation of "which end of the (single) edge" to show.

test('Alternating Paths forces every spawn in a round onto the same edge and the same end of it, alternating both each round', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.whirlpool);
  game.startGame('alternatingPaths'); // round 1

  const edges = game.getMapSpawnEdges();
  assert.equal(edges.length, 4, 'Whirlpool should expose all 4 of its spawn edges');

  const expectedPoint = (edgeIndex, t) => {
    const edge = edges[edgeIndex];
    return { x: edge.x1 + (edge.x2 - edge.x1) * t, y: edge.y1 + (edge.y2 - edge.y1) * t };
  };

  // round 1 (odd): edgeIndex = 1 % 4 = 1, side = 0.88 (round % 2 !== 0)
  const round1 = expectedPoint(1 % edges.length, 0.88);
  const round1Enemies = game.getActiveEnemies();
  assert.ok(round1Enemies.length > 0);
  round1Enemies.forEach((enemy) => {
    assert.equal(enemy.path[0].x, round1.x);
    assert.equal(enemy.path[0].y, round1.y);
  });

  game.startNextRound(); // round 2
  const round2 = expectedPoint(2 % edges.length, 0.12); // round % 2 === 0
  const round2Enemies = game.getActiveEnemies();
  assert.ok(round2Enemies.length > 0);
  round2Enemies.forEach((enemy) => {
    assert.equal(enemy.path[0].x, round2.x);
    assert.equal(enemy.path[0].y, round2.y);
  });
});

test('applyAlternatingPathsForRound is a no-op outside Alternating Paths — clears any leftover forced spawn edge back to the normal per-wave round-robin spread', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.whirlpool);
  game.startGame('rotting'); // not Alternating Paths

  game.setForcedSpawnEdge(1, 0.5); // simulate a forced edge leftover from an earlier run
  game.applyAlternatingPathsForRound(); // currentMode.alternatingPaths is falsy -> should clear it right back out
  game.startNextRound(); // round 2's wave spawns under whatever applyAlternatingPathsForRound left behind

  const edges = game.MAP_TYPES.whirlpool.spawnEdges;
  const onEdge = (point, edge) => {
    const minX = Math.min(edge.x1, edge.x2) - 1;
    const maxX = Math.max(edge.x1, edge.x2) + 1;
    const minY = Math.min(edge.y1, edge.y2) - 1;
    const maxY = Math.max(edge.y1, edge.y2) + 1;
    return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY;
  };
  const edgeCounts = edges.map(() => 0);
  game.getActiveEnemies().forEach((enemy) => {
    const matches = edges.map((edge) => onEdge(enemy.path[0], edge));
    edgeCounts[matches.indexOf(true)] += 1;
  });

  // If the forced edge had leaked through, every enemy would be on index 1
  // alone — instead they should be spread (round-robin) across more than
  // just that one edge.
  const edgesUsed = edgeCounts.filter((count) => count > 0).length;
  assert.ok(edgesUsed > 1, `expected spawns spread across multiple edges, got counts ${JSON.stringify(edgeCounts)}`);
});

// --- Rotting ----------------------------------------------------------------

test('a freshly created tower starts with no rot: lastTouchedRound 0, rotBaseStats null, rotLevel 0', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('sunflower');
  assert.equal(tower.lastTouchedRound, 0);
  assert.equal(tower.rotBaseStats, null);
  assert.equal(tower.rotLevel, 0);
});

test('touchTowerRot restores a rotted tower\'s stats from its snapshot and resets its clock; harmless no-op on a fresh/clean tower', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('sunflower');
  const baseDamage = tower.stats.damage;
  const baseRange = tower.stats.range;

  // Clean tower: touchTowerRot should just reset the clock, nothing to restore.
  game.touchTowerRot(tower);
  assert.equal(tower.rotBaseStats, null);
  assert.equal(tower.rotLevel, 0);
  assert.equal(tower.stats.damage, baseDamage);

  // Simulate a rotted tower (as applyRotDecay would leave it).
  tower.rotBaseStats = { damage: baseDamage, range: baseRange };
  tower.stats.damage = baseDamage * 0.4;
  tower.stats.range = baseRange * 0.4;
  tower.rotLevel = 0.6;

  game.touchTowerRot(tower);
  assert.equal(tower.stats.damage, baseDamage);
  assert.equal(tower.stats.range, baseRange);
  assert.equal(tower.rotBaseStats, null);
  assert.equal(tower.rotLevel, 0);
});

test('applyRotDecay: no decay inside the grace period, then a flat per-round step up to the cap, never compounding across repeated calls at the same round', () => {
  const game = loadFullGameContext();
  game.startGame('rotting');
  const tower = game.createTower('sunflower');
  const baseDamage = tower.stats.damage;
  const baseRange = tower.stats.range;
  tower.lastTouchedRound = 0;
  game.setTowers([tower]);

  // Still round 1 (never advanced) — idleRounds stays well inside the
  // ROT_GRACE_ROUNDS=4 grace window no matter how many times this runs.
  for (let i = 0; i < game.ROT_GRACE_ROUNDS; i += 1) {
    game.applyRotDecay();
  }
  assert.equal(tower.rotLevel, 0);
  assert.equal(tower.stats.damage, baseDamage);

  // Advance the round counter well past the grace window and decay once.
  for (let i = 0; i < 6; i += 1) game.startNextRound(); // round now 7; idleRounds = 7
  game.applyRotDecay();
  const expectedDecay = Math.min(game.ROT_MAX_DECAY, (7 - game.ROT_GRACE_ROUNDS) * game.ROT_DECAY_PER_ROUND);
  assert.ok(expectedDecay > 0 && expectedDecay < game.ROT_MAX_DECAY);
  assert.equal(tower.rotLevel, expectedDecay / game.ROT_MAX_DECAY);
  assert.ok(Math.abs(tower.stats.damage - baseDamage * (1 - expectedDecay)) < 1e-9);
  assert.ok(Math.abs(tower.stats.range - baseRange * (1 - expectedDecay)) < 1e-9); // range decays too, not just damage

  // Calling it again at the exact same round must not compound further.
  const damageAfterFirstDecay = tower.stats.damage;
  game.applyRotDecay();
  assert.equal(tower.stats.damage, damageAfterFirstDecay);
  assert.equal(tower.rotLevel, expectedDecay / game.ROT_MAX_DECAY);

  // Way past the cap: decay clamps at ROT_MAX_DECAY, tower never hits 0.
  for (let i = 0; i < 40; i += 1) game.startNextRound();
  game.applyRotDecay();
  assert.equal(tower.rotLevel, 1); // decay/ROT_MAX_DECAY === 1 at the cap
  assert.ok(Math.abs(tower.stats.damage - baseDamage * (1 - game.ROT_MAX_DECAY)) < 1e-9);
  assert.ok(tower.stats.damage > 0, 'a rotted tower is weakened, never made useless');
});

test('upgrading a rotted tower un-rots it BEFORE the upgrade applies — a damageMultiplier lands on the clean baseline, not the currently-decayed value', () => {
  const game = loadFullGameContext();
  game.startGame('rotting');
  const tower = game.createTower('sunflower'); // base damage 5
  game.setTowers([tower]);
  game.setSelectedTower(tower);
  game.setMoney(1000);

  // Manually simulate heavy rot (as applyRotDecay would have produced).
  tower.rotBaseStats = { damage: 5, range: tower.stats.range };
  tower.stats.damage = 5 * 0.2; // decayed to 1
  tower.rotLevel = 0.8;

  const upgrade = game.getAvailableUpgrade(tower, 0); // Solar Path tier 1 "Glare": damageMultiplier 2
  assert.equal(upgrade.effects.damageMultiplier, 2);

  game.activateRegion({ id: 'upgrade:0', data: { pathIndex: 0, upgrade, isNextInLine: true } });

  assert.equal(tower.stats.damage, 10); // 5 (clean baseline) * 2, not 1 * 2 = 2
  assert.equal(tower.rotLevel, 0);
  assert.equal(tower.rotBaseStats, null);
});

test("cleanse-tower costs CLEANSE_COST, requires an affordable selected tower, and un-rots it", () => {
  const game = loadFullGameContext();
  game.startGame('rotting');
  const tower = game.createTower('sunflower');
  tower.rotBaseStats = { damage: 5, range: tower.stats.range };
  tower.stats.damage = 1;
  tower.rotLevel = 0.8;
  game.setTowers([tower]);

  // No selected tower: no-op.
  game.setSelectedTower(null);
  game.setMoney(1000);
  game.activateRegion({ id: 'cleanse-tower' });
  assert.equal(game.getMoney(), 1000);
  assert.equal(tower.rotLevel, 0.8);

  // Can't afford it: no-op.
  game.setSelectedTower(tower);
  game.setMoney(game.CLEANSE_COST - 1);
  game.activateRegion({ id: 'cleanse-tower' });
  assert.equal(tower.rotLevel, 0.8);

  // Affordable and selected: pays the flat cost and un-rots.
  game.setMoney(1000);
  game.activateRegion({ id: 'cleanse-tower' });
  assert.equal(game.getMoney(), 1000 - game.CLEANSE_COST);
  assert.equal(tower.stats.damage, 5);
  assert.equal(tower.rotLevel, 0);
});

// --- Pure Chaos --------------------------------------------------------------

test('PURE_CHAOS_MODIFIERS is a pool of 6 named modifiers, each with all 4 multiplier levers (health/speed/bounty/cost)', () => {
  const game = loadFullGameContext();
  assert.equal(game.PURE_CHAOS_MODIFIERS.length, 6);
  const keys = game.PURE_CHAOS_MODIFIERS.map((m) => m.key).sort();
  assert.deepEqual(keys, ['doubleHealth', 'doubleSpeed', 'freeTowers', 'halfCost', 'halfHealth', 'tripleBounty']);
  game.PURE_CHAOS_MODIFIERS.forEach((modifier) => {
    assert.equal(typeof modifier.label, 'string');
    assert.equal(typeof modifier.healthMultiplier, 'number');
    assert.equal(typeof modifier.speedMultiplier, 'number');
    assert.equal(typeof modifier.bountyMultiplier, 'number');
    assert.equal(typeof modifier.costMultiplier, 'number');
  });
});

test('rollPureChaosModifier always lands on a real pool member', () => {
  const game = loadFullGameContext();
  for (let i = 0; i < 20; i += 1) {
    game.rollPureChaosModifier();
    assert.ok(game.PURE_CHAOS_MODIFIERS.includes(game.getPureChaosModifier()));
  }
});

test('getShopItemCost applies the rolled modifier\'s costMultiplier only in Pure Chaos mode, and is a pass-through everywhere else', () => {
  const game = loadFullGameContext();
  const item = { cost: 100 };

  // No mode at all yet (menu state) — pass-through.
  assert.equal(game.getShopItemCost(item), 100);

  game.startGame('medium');
  assert.equal(game.getShopItemCost(item), 100); // ordinary mode, no chaos roll to read

  game.startGame('pureChaos');
  game.setPureChaosModifier(game.PURE_CHAOS_MODIFIERS.find((m) => m.key === 'freeTowers'));
  assert.equal(game.getShopItemCost(item), 0);

  game.setPureChaosModifier(game.PURE_CHAOS_MODIFIERS.find((m) => m.key === 'halfCost'));
  assert.equal(game.getShopItemCost(item), 50);

  game.setPureChaosModifier(game.PURE_CHAOS_MODIFIERS.find((m) => m.key === 'doubleSpeed')); // costMultiplier 1
  assert.equal(game.getShopItemCost(item), 100);

  // Pure Chaos mode but nothing rolled yet (shouldn't normally happen post-
  // beginAlchemyRound, but getShopItemCost must still degrade gracefully).
  game.setPureChaosModifier(null);
  assert.equal(game.getShopItemCost(item), 100);
});

test("applyModeToWaveComposition layers Pure Chaos's own rolled health/speed multiplier on top of the mode's own (1x for Pure Chaos itself)", () => {
  const game = loadFullGameContext();
  game.startGame('pureChaos');
  const composition = [{ health: 100, speedMultiplier: 1 }];

  game.setPureChaosModifier(game.PURE_CHAOS_MODIFIERS.find((m) => m.key === 'doubleHealth'));
  let result = game.applyModeToWaveComposition(composition)[0];
  assert.equal(result.health, 200);
  assert.equal(result.speedMultiplier, 1);

  game.setPureChaosModifier(game.PURE_CHAOS_MODIFIERS.find((m) => m.key === 'doubleSpeed'));
  result = game.applyModeToWaveComposition(composition)[0];
  assert.equal(result.health, 100);
  assert.equal(result.speedMultiplier, 2);

  game.setPureChaosModifier(game.PURE_CHAOS_MODIFIERS.find((m) => m.key === 'halfHealth'));
  result = game.applyModeToWaveComposition([{ health: 3, speedMultiplier: 1 }])[0];
  assert.ok(result.health >= 1); // health multiplier never rounds down to 0
});

test("a kill's bounty payout is multiplied by Pure Chaos's own rolled bountyMultiplier, on top of the mode's own 1x", () => {
  const game = loadFullGameContext();
  game.startGame('pureChaos');
  game.setPureChaosModifier(game.PURE_CHAOS_MODIFIERS.find((m) => m.key === 'tripleBounty'));
  const moneyBefore = game.getMoney();

  game.getActiveEnemies().length = 0;
  game.getActiveEnemies().push(makeTestEnemy({ bounty: 10, health: -1 }));
  game.update(1 / 60);

  assert.equal(game.getMoney(), moneyBefore + 30); // 10 * currentMode.bountyMultiplier(1) * 3
});

test('beginAlchemyRound rolls a fresh Pure Chaos modifier only in Pure Chaos mode, and clears it to null in every other mode (including the other 2 Alchemy modes)', () => {
  const game = loadFullGameContext();
  game.startGame('pureChaos');
  assert.ok(game.getPureChaosModifier() !== null, 'round 1 should already have rolled one');

  game.startNextRound();
  assert.ok(game.getPureChaosModifier() !== null);

  const rottingGame = loadFullGameContext();
  rottingGame.startGame('rotting');
  assert.equal(rottingGame.getPureChaosModifier(), null);

  const alternatingGame = loadFullGameContext();
  alternatingGame.startGame('alternatingPaths');
  assert.equal(alternatingGame.getPureChaosModifier(), null);
});

test('startGame unconditionally clears Alchemy state left over from a previous run (forced spawn edge, rolled Pure Chaos modifier), even when the new run is Sandbox/Horde (which never call beginAlchemyRound)', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.whirlpool);
  game.startGame('alternatingPaths');
  game.startGame('pureChaos');
  assert.ok(game.getPureChaosModifier() !== null);

  game.startGame('sandbox'); // never calls beginAlchemyRound
  assert.equal(game.getPureChaosModifier(), null);

  // Spawn edge leak check: a fresh sandbox-spawned enemy should follow the
  // normal round-robin, not a forced edge left over from Alternating Paths.
  const entry = game.getSpawnEntryForEnemyKey(game.getAllSpawnableEnemyKeys()[0]);
  game.spawnSingleEnemy(entry);
  // Just confirming this doesn't throw and produces a real route is enough
  // here — the forced-edge leak itself is covered directly by the
  // "applyAlternatingPathsForRound is a no-op outside Alternating Paths"
  // test above.
  assert.ok(Array.isArray(game.getActiveEnemies()[0].path));
});

// --- Smoke tests: real drawing/rendering paths never throw ----------------

test('drawTownAlchemyCauldron and drawRotOverlay render without throwing, at a few sizes/levels', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawTownAlchemyCauldron(ctx, 100, 400, 0));
  assert.doesNotThrow(() => game.drawTownAlchemyCauldron(ctx, 0, 0, 12.5));

  const tower = game.createTower('sunflower');
  tower.rotLevel = 0.8;
  assert.doesNotThrow(() => game.renderTower(ctx, tower, 100, 100, 0));
});
