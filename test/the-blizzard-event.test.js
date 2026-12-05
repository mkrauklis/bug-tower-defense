const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// The Blizzard Event (direct follow-up request, relayed from the peer
// session): a SECOND, parallel Adventure-style event stage alongside The
// Hollow Event — "a frozen ancient dig site," not Tundra reused. Same
// overall shape as Hollow (see test/the-hollow-event.test.js for that
// stage's own dedicated coverage, untouched by this file), reached via the
// new event-select screen rather than its own standalone menu button. See:
//   - js/map.js: MAP_TYPES.theBlizzardEvent / TERRAIN_THEMES.blizzard (a
//     frozen dig-site reskin, open-field from the start).
//   - js/enemies.js: BLIZZARD_ROSTER (3 tier1 + 3 tier2 + a single boss
//     tier, Woolly Mammoth, reused at both round 25 and round 50 — same
//     highest-designed-tier fallback Deep Sea's Marine Iguana already
//     relies on, since the request's own 7-creature list only marked one
//     creature as boss-like).
//   - js/game.js: GAME_MODES.blizzard (adventureRoundCap: 50), the
//     event-select screen ('start:adventure' -> 'eventSelect'), the
//     Blizzard splash screen ('eventselect:blizzard' -> 'blizzardSplash'),
//     and the now-generic renderStageComplete() victory text
//     (getStageBossName()).
// theBlizzardEvent is deliberately left OUT of MAP_TYPE_ORDER —
// reachable only via the event-select screen, never the normal
// "Choose a Map" carousel (the old "Choose a Mode" carousel this comment
// used to also mention was removed entirely once Horde Mode was dropped
// and Sandbox moved to its own building, leaving Medium as the only mode
// a map can be played in).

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

// --- The map/terrain itself ----------------------------------------------

test("MAP_TYPES.theBlizzardEvent is open-field, with its own frozen dig-site terrain/palette", () => {
  const game = loadFullGameContext();
  const map = game.MAP_TYPES.theBlizzardEvent;
  assert.equal(map.terrain, 'blizzard');
  assert.equal(map.pathWidth, 56);
  assert.equal(map.openField, true);
  assert.equal(typeof map.goal, 'object');
  assert.ok(Array.isArray(map.obstacles) && map.obstacles.length > 0);
  assert.equal(typeof map.spawnEdge, 'object');
  assert.notEqual(map.terrain, game.MAP_TYPES.tundra.terrain); // its own dig-site look, not Tundra reused
});

test('The Blizzard Event is NOT in the normal map-select carousel — only reachable via the event-select screen', () => {
  const game = loadFullGameContext();
  assert.equal(game.MAP_TYPE_ORDER.includes('theBlizzardEvent'), false);
  assert.equal(game.listAllMaps().some((m) => m.id === 'theBlizzardEvent'), false);
});

test('TERRAIN_THEMES.blizzard is registered — renderMap() would throw without it', () => {
  const game = loadFullGameContext();
  assert.equal(typeof game.TERRAIN_THEMES.blizzard, 'object');
  assert.equal(typeof game.TERRAIN_THEMES.blizzard.renderDecor, 'function');
});

test("renderMap never throws for The Blizzard Event's own terrain/decor", () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.theBlizzardEvent);
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderMap(ctx, { width: 960, height: 640 }, 0));
});

// --- GAME_MODES.blizzard ----------------------------------------------------

test('GAME_MODES.blizzard is a real mode (standard multipliers) with its own round cap, only reachable through its own dedicated entry point', () => {
  const game = loadFullGameContext();
  const mode = game.GAME_MODES.blizzard;
  assert.equal(mode.adventureRoundCap, 50);
  assert.equal(mode.healthMultiplier, 1);
  assert.equal(mode.speedMultiplier, 1);
  assert.equal(mode.bountyMultiplier, 1);
  assert.equal(mode.sandbox, false);
});

// --- BLIZZARD_ROSTER: the 7 named creatures + single-boss-tier cadence ---

test('BLIZZARD_ROSTER has 3 tier1 + 3 tier2 regular enemies, an empty tier3, and exactly one designed boss tier', () => {
  const game = loadFullGameContext();
  const roster = game.MAP_ROSTERS.blizzard;
  assert.deepEqual(roster.order, ['woolyMice', 'scimitarCat', 'giantBeaver']);
  assert.deepEqual(roster.orderTier2, ['yukonHorse', 'giantShortFacedBear', 'arcticRhino']);
  assert.deepEqual(roster.orderTier3, []);
  assert.deepEqual(Object.keys(roster.bossTypes).map(Number), [2]); // only tier 2 designed — no tier 1 mid-boss
});

test('Woolly Mammoth is the roster\'s sole boss — bigger and tougher than every regular entry', () => {
  const game = loadFullGameContext();
  const roster = game.MAP_ROSTERS.blizzard;
  const mammoth = roster.bossTypes[2];
  assert.equal(mammoth.name, 'Woolly Mammoth');
  assert.ok(mammoth.health > roster.enemyTypes.arcticRhino.health); // tougher than its own strongest regular entry
  assert.ok(mammoth.radius > roster.enemyTypes.arcticRhino.radius);
});

test("round 1 unlocks only the roster's own weakest tier1 entry (Wooly Mice)", () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.theBlizzardEvent);
  assert.deepEqual(game.getUnlockedEnemyTypes(1), ['woolyMice']);
});

test('round 26 unlocks the first tier2 entry (Yukon Horse), the round right after the round-25 boss', () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.theBlizzardEvent);
  const unlocked = game.getUnlockedEnemyTypes(26);
  assert.ok(unlocked.includes('yukonHorse'));
  assert.equal(unlocked.includes('giantShortFacedBear'), false); // not yet — one every 5 rounds
});

test('round 25 AND round 50 both spawn Woolly Mammoth — the same single designed boss tier reused at each checkpoint, same precedent as Deep Sea\'s Marine Iguana', () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.theBlizzardEvent);

  const midBossWave = game.generateWave(25);
  assert.equal(midBossWave.length, 1);
  assert.equal(midBossWave[0].enemyKey, 'blizzard-boss-tier-2');
  assert.equal(midBossWave[0].name, 'Woolly Mammoth');

  const finalBossWave = game.generateWave(50);
  assert.equal(finalBossWave.length, 1);
  assert.equal(finalBossWave[0].enemyKey, 'blizzard-boss-tier-2');
  assert.equal(finalBossWave[0].name, 'Woolly Mammoth');

  // Round 50's own compounding health-scaling curve makes the same boss
  // feel appropriately harder at the later checkpoint, with no extra code.
  assert.ok(finalBossWave[0].health > midBossWave[0].health);
});

// --- The round-50 win condition -------------------------------------------

test("clearing round 50's own wave reaches triggerStageComplete, via the exact same path a real run takes", () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.theBlizzardEvent);
  game.startGame('blizzard');
  game.setAutoContinue(true);

  for (let i = 0; i < 49; i += 1) {
    game.getActiveEnemies().length = 0;
    game.update(1 / 60);
  }
  assert.equal(game.getRound(), 50);
  assert.equal(game.getGameState(), 'playing'); // round 50's own wave (Woolly Mammoth) just spawned, not cleared yet

  game.getActiveEnemies().length = 0; // defeat it
  game.update(1 / 60);

  assert.equal(game.getGameState(), 'stageComplete');
  assert.equal(game.getStageCompleteStats().round, 50);
  assert.equal(game.getStageCompleteStats().modeName, 'The Blizzard Event');
  assert.equal(game.getStageCompleteStats().bossName, 'Woolly Mammoth');
});

test('Barks are awarded on completion, same tier as The Hollow Event', () => {
  const game = loadFullGameContext();
  assert.equal(game.BARKS_AWARD_BY_TERRAIN.blizzard, game.BARKS_AWARD_BY_TERRAIN.hollow);
});

// --- Event-select screen ----------------------------------------------------
// Direct follow-up request: "since there are now two events, the boat
// (dock) should open an event-select screen listing both The Hollow Event
// and The Blizzard Event."

test("'start:adventure' now opens the event-select screen, listing both events", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  assert.equal(game.getGameState(), 'eventSelect');
});

// renderEventSelect now draws the Event Map scene (2 clickable zones)
// rather than the old 2-card list — see test/event-map.test.js for that
// screen's own dedicated coverage; this is just the pre-existing smoke
// test confirming it still renders fine either way.
test('renderEventSelect never throws, with or without a hovered zone', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
  game.setHoverRegion({ id: 'eventselect:hollow' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
  game.setHoverRegion({ id: 'eventselect:blizzard' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
});

test("'eventselect:menu' returns to the main menu", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  game.activateRegion({ id: 'eventselect:menu', data: {} });
  assert.equal(game.getGameState(), 'menu');
});

// --- The Blizzard Event's own title/cover screen ---------------------------

test("'eventselect:blizzard' opens the Blizzard splash screen, instead of starting the run directly", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  game.activateRegion({ id: 'eventselect:blizzard', data: {} });

  assert.equal(game.getGameState(), 'blizzardSplash');
  assert.equal(game.getMoney(), game.STARTING_MONEY);
  assert.equal(game.getRound(), 1);
  assert.equal(game.getCurrentMode(), null);
});

test('entering the Blizzard splash screen resets its own cosmetic clock back to 0', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  game.activateRegion({ id: 'eventselect:blizzard', data: {} });
  assert.equal(game.getBlizzardSplashTime(), 0);
});

test("the Blizzard splash screen's own Play button ('blizzardsplash:play') is what actually starts the run", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  game.activateRegion({ id: 'eventselect:blizzard', data: {} });
  game.activateRegion({ id: 'blizzardsplash:play', data: {} });

  assert.equal(game.getGameState(), 'playing');
  assert.equal(game.getSelectedMap().id, 'theBlizzardEvent');
  assert.equal(game.getCurrentMode().name, 'The Blizzard Event');
  assert.equal(game.getRound(), 1);
});

test("the Blizzard splash screen's own back button ('blizzardsplash:menu') returns to the event-select screen, without starting anything", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  game.activateRegion({ id: 'eventselect:blizzard', data: {} });
  game.activateRegion({ id: 'blizzardsplash:menu', data: {} });

  assert.equal(game.getGameState(), 'eventSelect');
  assert.equal(game.getCurrentMode(), null);
});

test('renderBlizzardSplash never throws, at any point along its own cosmetic clock', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure', data: {} });
  game.activateRegion({ id: 'eventselect:blizzard', data: {} });
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderBlizzardSplash(ctx));
});

// --- Generic UI safety ------------------------------------------------------

test('renderUI never throws during a Blizzard run, including right at round 50', () => {
  const game = loadFullGameContext();
  game.setSelectedMap(game.MAP_TYPES.theBlizzardEvent);
  game.startGame('blizzard');
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderUI(ctx));

  game.triggerStageComplete();
  assert.equal(game.getGameState(), 'stageComplete');
  assert.doesNotThrow(() => game.renderStageComplete(ctx));
});
