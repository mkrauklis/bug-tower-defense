const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Town hub scene (direct follow-up request, relayed from the peer session):
// replaces the old plain 3-button main-menu list ("Play"/"Events"/
// "Barks Shop") with a small clickable town — a shop stall, a dock with a
// boat, a wandering Guide NPC, and a signpost. Every PRE-EXISTING region id
// ('start:play', 'start:adventure', 'start:barksShop') is unchanged by this
// rework — only the on-screen trigger moved from a button to a town prop —
// so every other test file that drives those ids directly needed zero
// changes. This file replaces the old menu-events-button.test.js, whose
// whole premise (a text BUTTON with its own fancy font/hover color) no
// longer applies now that "Events" is a boat prop, not a button.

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

test('the Town scene renders without throwing, with or without a hovered prop', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderMenu(ctx));
  game.setHoverRegion({ id: 'start:adventure' });
  assert.doesNotThrow(() => game.renderMenu(ctx));
  game.setHoverRegion({ id: 'start:worldMap' });
  assert.doesNotThrow(() => game.renderMenu(ctx));
});

// Front-on sunset-backdrop follow-up (direct request, with a reference
// screenshot of a Bloons-TD-style town hub): a sunset sky (dusk purple at
// the top fading to warm orange at the horizon), a low sun, and distant
// hill silhouettes, behind the same front-on prop layout — built from flat
// color bands, not a real canvas gradient, same reason
// drawHollowSplashMoon's own halo avoids createRadialGradient (so it never
// depends on gradient/addColorStop support existing on whatever ctx it's
// drawn against, this lightweight test stub included).
test('the sunset sky is a real multi-band stack, not a single flat fill, and still renders fine in the narrow/stacked layout', () => {
  const game = loadFullGameContext();
  assert.ok(game.TOWN_SKY_BANDS.length >= 4, 'should be several distinct bands, not just one or two');
  assert.notEqual(
    game.TOWN_SKY_BANDS[0],
    game.TOWN_SKY_BANDS[game.TOWN_SKY_BANDS.length - 1],
    'top and horizon bands should be different colors (dusk -> sunset), not a flat fill'
  );

  game.getWindow().innerWidth = 420;
  game.applyLayout();
  assert.equal(game.getLayoutMode(), 'stacked');
  assert.doesNotThrow(() => game.renderMenu(makeNoopCtx()));
});

test('the Town scene registers all 4 props at their real drawn positions, hit-testable via uiHitTest', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.renderMenu(ctx);

  const width = game.getLogicalWidth();
  const height = game.getLogicalHeight();
  const groundY = height * 0.86;

  assert.equal(game.uiHitTest(width * 0.24, groundY - 60).id, 'start:barksShop');
  assert.equal(game.uiHitTest(width * 0.76, groundY - 60).id, 'start:adventure');
  assert.equal(game.uiHitTest(width * 0.5, groundY - 60).id, 'start:worldMap');
  assert.equal(game.uiHitTest(width * 0.5 + 130, groundY - 60).id, 'start:play');
});

test('the old region ids still do exactly what they did before (Play -> mapSelect, Events -> eventSelect, Barks Shop -> barksShop)', () => {
  const game = loadFullGameContext();

  game.activateRegion({ id: 'start:play' });
  assert.equal(game.getGameState(), 'mapSelect');

  // Events now opens the event-select screen (two parallel event stages),
  // rather than jumping straight into The Hollow Event's own splash screen
  // — see test/the-blizzard-event.test.js for that screen's own coverage.
  game.activateRegion({ id: 'start:adventure' });
  assert.equal(game.getGameState(), 'eventSelect');

  game.activateRegion({ id: 'start:barksShop' });
  assert.equal(game.getGameState(), 'barksShop');
});

test('clicking the Guide NPC opens the World Map, and its Back button returns to town', () => {
  const game = loadFullGameContext();

  game.activateRegion({ id: 'start:worldMap' });
  assert.equal(game.getGameState(), 'worldMap');

  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderWorldMap(ctx));

  game.activateRegion({ id: 'worldmap:back' });
  assert.equal(game.getGameState(), 'menu');
});

test('the World Map renders one pin per real terrain map, and its Play buttons start a normal mode-select flow', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:worldMap' });
  game.renderWorldMap(ctx);

  game.MAP_TYPE_ORDER.forEach((key) => {
    const map = game.MAP_TYPES[key];
    assert.doesNotThrow(() => game.getTooltipLines({ id: `worldmap:play:${map.id}`, data: { map } }));
  });

  const forest = game.MAP_TYPES.deepForest;
  game.activateRegion({ id: `worldmap:play:${forest.id}`, data: { map: forest } });
  assert.equal(game.getGameState(), 'modeSelect');
  assert.equal(game.getSelectedMap(), forest);
});

test('getMapDifficultyLabel mirrors the existing MAP_DIFFICULTY_MULTIPLIER tiers, not a second hardcoded table', () => {
  const game = loadFullGameContext();

  assert.equal(game.getMapDifficultyLabel('forest').label, 'Easy');
  assert.equal(game.getMapDifficultyLabel('marsh').label, 'Medium');
  assert.equal(game.getMapDifficultyLabel('desert').label, 'Medium');
  assert.equal(game.getMapDifficultyLabel('caves').label, 'Medium');
  assert.equal(game.getMapDifficultyLabel('ocean').label, 'Hard');
  assert.equal(game.getMapDifficultyLabel('tundra').label, 'Hard');
  assert.equal(game.getMapDifficultyLabel('volcano').label, 'Hard');
  assert.equal(game.getMapDifficultyLabel('deepSea').label, 'Hard');

  // Every real map's terrain actually resolves to one of the 3 known
  // tiers (guards against a future map adding a terrain key this helper
  // doesn't recognize and silently falling through to "Easy").
  game.MAP_TYPE_ORDER.forEach((key) => {
    const map = game.MAP_TYPES[key];
    const multiplier = game.MAP_DIFFICULTY_MULTIPLIER[map.terrain];
    assert.ok(multiplier !== undefined, `${map.terrain} should be a real MAP_DIFFICULTY_MULTIPLIER key`);
  });
});

// --- Winter follow-up (direct request, relayed from the peer session) ----
// "1. grass -> snow ground. 2. a snowing effect over the whole scene.
// 3. the Guide now also wears a scarf. 4. the safari hat rigged to the
// head's own transform, so it moves with the head if it ever
// bobs/sways." Ground/snow covered here; the Guide's own scarf+hat
// rigging is covered just below.

test('the ground is snow-colored, not the old grass green, and renderTownBackdrop still renders fine', () => {
  const game = loadFullGameContext();
  const fillStyles = [];
  const ctx = new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        return () => {};
      },
      set(obj, prop, value) {
        if (prop === 'fillStyle') fillStyles.push(value);
        return true;
      },
    }
  );
  assert.doesNotThrow(() => game.renderTownBackdrop(ctx));
  assert.ok(fillStyles.includes('#e4edf3'), 'the new pale snow ground color should actually get set as a fillStyle');
  assert.ok(!fillStyles.includes('#42582c'), 'the old grass green should be gone');
});

test('falling snow is drawn over the whole Town scene, reusing the Blizzard Event\'s own snow drawer', () => {
  const game = loadFullGameContext();
  let snowFlakeCalls = 0;
  // drawBlizzardSplashSnow draws one small ctx.arc() per flake, radius
  // 1.4-2.6 — count only arcs in that tiny range so the sun/bushes' own
  // (much bigger) arc() calls don't make this test pass for free.
  const ctx = new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        if (prop === 'arc') return (x, y, radius) => { if (radius >= 1.4 && radius <= 2.6) snowFlakeCalls += 1; };
        return () => {};
      },
      set() {
        return true;
      },
    }
  );
  game.renderTownBackdrop(ctx);
  assert.ok(snowFlakeCalls > 0, 'renderTownBackdrop should draw real falling snowflakes, not just nothing throwing');
});

test('drawTownScarf renders without throwing, at a few sizes', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawTownScarf(ctx, 100, 100, 46));
  assert.doesNotThrow(() => game.drawTownScarf(ctx, 0, 0, 10));
});

test("the Guide's hat and scarf are rigged to the head: drawSunflower's own accessoryDraw hook fires inside its sway transform, not as a separately-positioned static overlay", () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();

  // drawTownGuide itself renders fine with the new hat+scarf hook wired up.
  assert.doesNotThrow(() => game.drawTownGuide(ctx, 100, 200, 1.23));

  // The accessoryDraw hook passed into drawSunflower is actually invoked
  // (not just accepted and ignored), and receives the real head position.
  let received = null;
  game.drawSunflower(ctx, 50, 60, 46, '#ffd54f', null, 0, 0, (accCtx, hx, hy, hsize) => {
    received = { hx, hy, hsize };
  });
  assert.deepEqual(received, { hx: 50, hy: 60, hsize: 46 });

  // Calling drawSunflower with no accessoryDraw at all (every other call
  // site — the real Sunflower tower, its Prodigy) is still a no-op, same
  // as before this hook existed.
  assert.doesNotThrow(() => game.drawSunflower(ctx, 50, 60, 46, '#ffd54f', null, 0, 0));
});

test('the signpost keeps Sandbox and Horde reachable in one click, same as the old Play button', () => {
  const game = loadFullGameContext();

  // The signpost is still 'start:play' (unchanged) -> mapSelect -> any map's
  // modeSelect, where Sandbox/Horde have always lived; this just confirms
  // that flow (and those two modes) weren't disturbed by the town rework.
  game.activateRegion({ id: 'start:play' });
  assert.equal(game.getGameState(), 'mapSelect');
  assert.ok(game.MENU_MODE_ORDER.includes('sandbox'));
  assert.ok(game.MENU_MODE_ORDER.includes('horde'));
});
