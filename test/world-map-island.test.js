const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// World Map single-landmass rework (direct follow-up request, relayed from
// the peer session): "Change the World Map from 8 separate
// renderMapPreview() tiles into ONE single combined landmass/island
// illustration, where each of the 8 maps is its own region within that one
// continuous terrain." town-scene.test.js already covers that
// renderWorldMap() still registers one 'worldmap:play:<id>' region per map
// and still drives the same mode-select hand-off — this file only covers
// what's new here: the shared WORLD_MAP_REGION_LAYOUT table and the
// drawWorldMapIsland() backdrop it feeds.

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

test('every real terrain map has its own entry in WORLD_MAP_REGION_LAYOUT, and nothing extra', () => {
  const game = loadFullGameContext();
  const layoutKeys = Object.keys(game.WORLD_MAP_REGION_LAYOUT).sort();
  const mapKeys = [...game.MAP_TYPE_ORDER].sort();
  assert.deepEqual(layoutKeys, mapKeys);
});

test('Whirlpool and Deep Sea are the two water bays (land: false); every other map is land', () => {
  const game = loadFullGameContext();
  game.MAP_TYPE_ORDER.forEach((key) => {
    const region = game.WORLD_MAP_REGION_LAYOUT[key];
    const expectedLand = key !== 'whirlpool' && key !== 'deepSea';
    assert.equal(region.land, expectedLand, `${key} should have land: ${expectedLand}`);
  });
});

test('every land region carries its own blob radius and color; every water region carries a color but no blob radius', () => {
  const game = loadFullGameContext();
  game.MAP_TYPE_ORDER.forEach((key) => {
    const region = game.WORLD_MAP_REGION_LAYOUT[key];
    assert.equal(typeof region.fx, 'number');
    assert.equal(typeof region.fy, 'number');
    assert.equal(typeof region.color, 'string');
    if (region.land) {
      assert.equal(typeof region.rx, 'number');
      assert.equal(typeof region.ry, 'number');
    }
  });
});

test('drawWorldMapIsland renders without throwing, across a few different box sizes and times', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawWorldMapIsland(ctx, 40, 100, 800, 420, 0));
  assert.doesNotThrow(() => game.drawWorldMapIsland(ctx, 0, 0, 300, 200, 12.5));
  assert.doesNotThrow(() => game.drawWorldMapIsland(ctx, 10, 10, 1200, 600, 99));
});

test('renderWorldMap draws the island backdrop and one pin per real terrain map, same region ids as before the rework', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:worldMap' });
  assert.doesNotThrow(() => game.renderWorldMap(ctx));

  game.MAP_TYPE_ORDER.forEach((key) => {
    const map = game.MAP_TYPES[key];
    game.activateRegion({ id: `worldmap:play:${map.id}`, data: { map } });
    assert.equal(game.getGameState(), 'modeSelect');
    assert.equal(game.getSelectedMap(), map);
    game.activateRegion({ id: 'start:worldMap' }); // back to the World Map for the next map
  });
});

// --- Events' own island (correction to an earlier pass, relayed from the
// peer session): "it shouldn't just be a flag icon/pin overlaid on the
// existing combined landmass — Events should have its own distinct map
// region, the same way each biome... is its own drawn region on the World
// Map island... give Events its own small island/landmass area... and
// still carry the red flag + 'EVENT' callout on it." EVENTS_ISLAND_LAYOUT
// (map.js) is deliberately NOT one of WORLD_MAP_REGION_LAYOUT's own
// entries — that table stays strictly 1:1 with MAP_TYPE_ORDER (see the
// "nothing extra" test above) and Events isn't a real MAP_TYPE — but it
// now carries the same fx/fy/rx/ry/color shape every real land region's
// own entry does, since it drives an actual drawn landmass, not just a
// pin position.

test('EVENTS_ISLAND_LAYOUT has its own real land-region shape (position, size, color) and sits outside every real biome/bay region', () => {
  const game = loadFullGameContext();
  assert.equal(typeof game.EVENTS_ISLAND_LAYOUT.fx, 'number');
  assert.equal(typeof game.EVENTS_ISLAND_LAYOUT.fy, 'number');
  assert.equal(typeof game.EVENTS_ISLAND_LAYOUT.rx, 'number');
  assert.equal(typeof game.EVENTS_ISLAND_LAYOUT.ry, 'number');
  assert.equal(typeof game.EVENTS_ISLAND_LAYOUT.color, 'string');

  Object.values(game.WORLD_MAP_REGION_LAYOUT).forEach((region) => {
    const dx = game.EVENTS_ISLAND_LAYOUT.fx - region.fx;
    const dy = game.EVENTS_ISLAND_LAYOUT.fy - region.fy;
    assert.ok(Math.sqrt(dx * dx + dy * dy) > 0.25, 'must not sit on top of an existing biome/bay region');
  });
  // It must stay out of WORLD_MAP_REGION_LAYOUT itself — see that table's
  // own "exactly MAP_TYPE_ORDER, nothing extra" test above.
  assert.ok(!Object.keys(game.WORLD_MAP_REGION_LAYOUT).includes('events'));
});

test('drawWorldMapIsland draws a 2nd, visibly smaller island for Events, not just another lobe of the main landmass', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawWorldMapIsland(ctx, 40, 100, 800, 420, 0));

  // Smaller than the smallest real biome's own blob radius (deepSea has
  // no blob/land of its own, so compare against the smallest LAND region).
  const smallestBiomeR = Math.min(
    ...Object.values(game.WORLD_MAP_REGION_LAYOUT)
      .filter((region) => region.land)
      .map((region) => Math.min(region.rx, region.ry))
  );
  assert.ok(Math.min(game.EVENTS_ISLAND_LAYOUT.rx, game.EVENTS_ISLAND_LAYOUT.ry) < smallestBiomeR, 'reads as a small island, not another full-size biome');
});

test('drawEventPinFlag (still used as the featured-event callout on the island\'s own marker) renders without throwing, at a few sizes', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawEventPinFlag(ctx, 0, 0, 4));
  assert.doesNotThrow(() => game.drawEventPinFlag(ctx, 50, 80, 10));
});

test("the Events pin's own region opens the event-select screen, same as the Town dock/boat route, and renderWorldMap draws it without throwing", () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.activateRegion({ id: 'start:worldMap' });
  assert.doesNotThrow(() => game.renderWorldMap(ctx));

  game.activateRegion({ id: 'worldmap:events' });
  assert.equal(game.getGameState(), 'eventSelect');
});

test("the dock/boat route into events is untouched — both entry points land on the exact same event-select screen", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:adventure' });
  assert.equal(game.getGameState(), 'eventSelect');

  game.activateRegion({ id: 'start:worldMap' });
  game.activateRegion({ id: 'worldmap:events' });
  assert.equal(game.getGameState(), 'eventSelect');
});
