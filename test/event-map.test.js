const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Event Map screen (gameState === 'eventSelect'): 3rd pass on the original
// "Events should have its own map" request, relayed from the peer session.
// The first 2 corrections (a flag-pin, then a small island, both living on
// the biome World Map) were scrapped in favor of a standalone 2-zone
// screen with its own dark-void art; THIS correction keeps the "standalone
// screen" part but scraps that art direction too — "it should look like
// the normal World Map — same island/landmass art style and construction
// ... just populated with the event biomes instead of the regular ones
// ... basically a second island map built the same way as the main one."
// See test/world-map-island.test.js for the (reverted, unaffected) flag-pin
// coverage and test/world-map.test.js for the biome island this one now
// mirrors structurally. gameState/region ids
// ('eventselect:hollow'/'eventselect:blizzard'/'eventselect:menu') are all
// unchanged from both earlier versions — see test/the-hollow-event.test.js
// and test/the-blizzard-event.test.js for the region-activation coverage
// of those, which needed zero changes across any of these 3 passes.
//
// 4th pass (direct follow-up, relayed from the peer session): the two
// islands' own decor — originally each event's own boss creature drawn
// large (Hollow Crow / Woolly Mammoth) — is replaced with terrain
// matching each event's theme instead: willow trees + rocks for The
// Hollow, snowy pine trees + mountains for The Blizzard. Only the
// island's own background decor changed; the name/marker-dot/Play-button
// card and every region-activation path above are untouched.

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

test('renderEventSelect renders the island map without throwing, with or without a hovered region', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:adventure' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
  game.setHoverRegion({ id: 'eventselect:hollow' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
  game.setHoverRegion({ id: 'eventselect:blizzard' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
});

test('renderEventSelect registers 2 separate, non-overlapping clickable regions, hit-testable via uiHitTest — the same click-a-marker pattern the World Map uses', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:adventure' });
  game.renderEventSelect(ctx);

  const areaX = 44;
  const areaY = 108;
  const areaWidth = game.getLogicalWidth() - areaX * 2;
  const areaHeight = game.getLogicalHeight() - areaY - 70;
  const cx = areaX + areaWidth / 2;
  const cy = areaY + areaHeight / 2;
  const islandRx = areaWidth * 0.3;
  const islandRy = areaHeight * 0.4;

  const hollow = game.EVENT_MAP_REGION_LAYOUT.hollow;
  const blizzard = game.EVENT_MAP_REGION_LAYOUT.blizzard;
  const hollowSpotY = cy + hollow.fy * islandRy;
  const blizzardSpotY = cy + blizzard.fy * islandRy;
  const hollowCardTop = Math.max(areaY + 4, hollowSpotY - 76);
  const blizzardCardTop = Math.max(areaY + 4, blizzardSpotY - 76);
  const hollowPlayY = hollowCardTop + 32 + 13; // vertical center of the Play button
  const blizzardPlayY = blizzardCardTop + 32 + 13;

  const hollowCx = cx + hollow.fx * islandRx;
  const blizzardCx = cx + blizzard.fx * islandRx;

  assert.equal(game.uiHitTest(hollowCx, hollowPlayY).id, 'eventselect:hollow');
  assert.equal(game.uiHitTest(blizzardCx, blizzardPlayY).id, 'eventselect:blizzard');
});

test('each Event Map region opens its own splash screen through the real click flow, same destinations as before the rework', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure' });
  assert.equal(game.getGameState(), 'eventSelect');

  game.activateRegion({ id: 'eventselect:hollow' });
  assert.equal(game.getGameState(), 'hollowSplash');

  game.activateRegion({ id: 'start:adventure' });
  game.activateRegion({ id: 'eventselect:blizzard' });
  assert.equal(game.getGameState(), 'blizzardSplash');
});

test("the dock/boat and World Map's own pin both land on the exact same Event Map screen", () => {
  const game = loadFullGameContext();

  game.activateRegion({ id: 'start:adventure' });
  assert.equal(game.getGameState(), 'eventSelect');

  game.activateRegion({ id: 'start:worldMap' });
  game.activateRegion({ id: 'worldmap:events' });
  assert.equal(game.getGameState(), 'eventSelect');
});

test('drawEventMapIsland renders the real island (ocean, beach fringe, both land regions) without throwing', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.uiBeginFrame();
  assert.doesNotThrow(() => game.drawEventMapIsland(ctx, 44, 108, 700, 400, 0));
});

test('EVENT_MAP_REGION_LAYOUT defines exactly the Hollow and Blizzard regions, land-colored and on opposite sides of the island (not the same spot)', () => {
  const game = loadFullGameContext();
  const { hollow, blizzard } = game.EVENT_MAP_REGION_LAYOUT;
  assert.ok(hollow, 'must have a Hollow region');
  assert.ok(blizzard, 'must have a Blizzard region');
  assert.equal(Object.keys(game.EVENT_MAP_REGION_LAYOUT).length, 2, 'only these 2 regions — not a 3rd neutral one');
  assert.ok(hollow.fx < 0 && blizzard.fx > 0, 'the 2 regions sit on opposite sides of the island, not stacked on each other');
  assert.notEqual(hollow.color, blizzard.color, 'visibly distinct colors, not the same art reused twice');
});

test('the island is built from the same shared primitives the biome World Map island uses (drawSmoothBlobPath/buildRingPoints/applyBlobShading/drawGrain), not a bespoke 2nd art pipeline', () => {
  const game = loadFullGameContext();
  let blobPaths = 0;
  let shadingCalls = 0;
  const ctx = new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        if (prop === 'beginPath') return () => { blobPaths += 1; };
        if (prop === 'createRadialGradient') {
          shadingCalls += 1;
          return () => ({ addColorStop: () => {} });
        }
        return () => {};
      },
      set() {
        return true;
      },
    }
  );
  game.uiBeginFrame();
  game.drawEventMapIsland(ctx, 44, 108, 700, 400, 0);
  assert.ok(blobPaths > 0, 'should draw real blob/outline paths via drawSmoothBlobPath, not just nothing throwing');
  assert.ok(shadingCalls > 0, 'should apply the same radial-gradient blob shading (applyBlobShading) every other island region uses');
});

test('the 2 regions are drawn with visibly distinct fill colors (Hollow dark, Blizzard icy), not the same art reused twice', () => {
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
  game.activateRegion({ id: 'start:adventure' });
  game.renderEventSelect(ctx);
  assert.ok(fillStyles.includes('#241b33'), "the Hollow region's own dark color should get set as a fillStyle");
  assert.ok(fillStyles.includes('#c7e4ef'), "the Blizzard region's own icy color should get set as a fillStyle");
});

test("each region's own drawDecor points at its themed-terrain function, not the old boss-silhouette draw calls", () => {
  const game = loadFullGameContext();
  assert.equal(game.EVENT_MAP_REGION_LAYOUT.hollow.drawDecor, game.drawHollowIslandDecor);
  assert.equal(game.EVENT_MAP_REGION_LAYOUT.blizzard.drawDecor, game.drawBlizzardIslandDecor);
});

test('drawHollowIslandDecor and drawBlizzardIslandDecor render without throwing, at a few radii', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawHollowIslandDecor(ctx, 100, 100, 60));
  assert.doesNotThrow(() => game.drawHollowIslandDecor(ctx, 0, 0, 1));
  assert.doesNotThrow(() => game.drawBlizzardIslandDecor(ctx, 100, 100, 60));
  assert.doesNotThrow(() => game.drawBlizzardIslandDecor(ctx, 0, 0, 1));
});

test("drawEventMapIsland's per-region decor pass calls each region's own themed-terrain function, not the boss-silhouette draw calls", () => {
  const game = loadFullGameContext();
  let hollowDecorCalls = 0;
  let blizzardDecorCalls = 0;
  const originalHollowDecor = game.EVENT_MAP_REGION_LAYOUT.hollow.drawDecor;
  const originalBlizzardDecor = game.EVENT_MAP_REGION_LAYOUT.blizzard.drawDecor;
  game.EVENT_MAP_REGION_LAYOUT.hollow.drawDecor = (...args) => {
    hollowDecorCalls += 1;
    return originalHollowDecor(...args);
  };
  game.EVENT_MAP_REGION_LAYOUT.blizzard.drawDecor = (...args) => {
    blizzardDecorCalls += 1;
    return originalBlizzardDecor(...args);
  };

  game.uiBeginFrame();
  game.drawEventMapIsland(makeNoopCtx(), 44, 108, 700, 400, 0);

  game.EVENT_MAP_REGION_LAYOUT.hollow.drawDecor = originalHollowDecor;
  game.EVENT_MAP_REGION_LAYOUT.blizzard.drawDecor = originalBlizzardDecor;

  assert.equal(hollowDecorCalls, 1);
  assert.equal(blizzardDecorCalls, 1);
});
