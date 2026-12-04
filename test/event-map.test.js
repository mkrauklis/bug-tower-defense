const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Event Map screen (gameState === 'eventSelect'): 2nd correction to the
// original "Events on the World Map" request, relayed from the peer
// session. The original request's own flag-pin, then small-island,
// treatments of Events both lived on the biome World Map; this correction
// scraps that idea entirely — "The ask is NOT a pin or a small island on
// the existing biome World Map. It's a completely separate map screen,
// visually distinct from the biome World Map entirely, dedicated to
// events... showing two clickable areas... using the same
// click-a-marker-to-play pattern the biome World Map uses for its
// regions, just as its own standalone map." See test/world-map-island.test.js
// for the (reverted) flag-pin coverage, which is unaffected by this change
// — the pin still just opens this same 'eventSelect' screen, now redrawn.
// gameState/region ids ('eventselect:hollow'/'eventselect:blizzard'/
// 'eventselect:menu') are all unchanged from the old 2-card screen — see
// test/the-hollow-event.test.js and test/the-blizzard-event.test.js for
// the region-activation coverage of those, which needed zero changes.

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

test('renderEventSelect renders the new map scene without throwing, with or without a hovered zone', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:adventure' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
  game.setHoverRegion({ id: 'eventselect:hollow' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
  game.setHoverRegion({ id: 'eventselect:blizzard' });
  assert.doesNotThrow(() => game.renderEventSelect(ctx));
});

test('renderEventSelect registers 2 separate, non-overlapping clickable zones, hit-testable via uiHitTest — the same click-a-marker pattern the World Map uses', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:adventure' });
  game.renderEventSelect(ctx);

  const width = game.getLogicalWidth();
  const height = game.getLogicalHeight();
  const areaY = 110;
  const areaHeight = height - areaY - 70;
  const zoneCy = areaY + areaHeight * 0.5;
  const zoneRy = areaHeight * 0.34;
  const cardTop = Math.max(areaY + 4, zoneCy - zoneRy - 76);
  const playY = cardTop + 32 + 13; // vertical center of the Play button

  const hollowCx = 60 + (width - 120) * 0.27;
  const blizzardCx = 60 + (width - 120) * 0.73;

  assert.equal(game.uiHitTest(hollowCx, playY).id, 'eventselect:hollow');
  assert.equal(game.uiHitTest(blizzardCx, playY).id, 'eventselect:blizzard');
});

test('each Event Map zone opens its own splash screen through the real click flow, same destinations as before the rework', () => {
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

test('drawEventMapZone renders a real zone without throwing and registers its own regionId at the drawn Play button', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.uiBeginFrame();
  assert.doesNotThrow(() =>
    game.drawEventMapZone(ctx, {
      cx: 200,
      cy: 200,
      rx: 80,
      ry: 120,
      areaX: 40,
      areaY: 40,
      fillColor: '#241b33',
      strokeColor: '#ff6e14',
      title: 'Test Zone',
      subtitle: 'A test subtitle',
      regionId: 'eventselect:hollow',
      hovered: false,
      drawDecor: () => {},
    })
  );
  assert.equal(game.uiHitTest(200, 200 - 120 - 76 + 32 + 13).id, 'eventselect:hollow');
});

test('the Event Map reuses the Hollow splash screen\'s own starfield (drawHollowSplashStars), not a 3rd bespoke star scatter', () => {
  const game = loadFullGameContext();
  let starArcs = 0;
  // drawHollowSplashStars draws one small ctx.arc() per star, radius
  // 1-2 (1 + (phase % 1) where phase is in [0, 2π) so phase % 1 < 1) —
  // count only arcs in that tiny range so the boss-teaser silhouettes'
  // own (much bigger) arc() calls don't inflate the count.
  const ctx = new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        if (prop === 'arc') return (x, y, radius) => { if (radius >= 1 && radius <= 2) starArcs += 1; };
        return () => {};
      },
      set() {
        return true;
      },
    }
  );
  game.activateRegion({ id: 'start:adventure' });
  game.renderEventSelect(ctx);
  assert.ok(starArcs > 0, 'should draw real stars, not just nothing throwing');
});

test('the 2 zones are drawn with visibly distinct fill colors (Hollow dark, Blizzard icy), not the same art reused twice', () => {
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
  assert.ok(fillStyles.includes('#241b33'), 'the Hollow zone\'s own dark color should get set as a fillStyle');
  assert.ok(fillStyles.includes('#c7e4ef'), 'the Blizzard zone\'s own icy color should get set as a fillStyle');
});
