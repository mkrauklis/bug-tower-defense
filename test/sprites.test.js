const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Sprite-art overhaul, Phase 1 (direct request: "work on all the sprites
// and get them imported into the game" -> "generate new sprite art with
// SVG"). Until now the game was 100% procedural canvas-vector art with no
// image/sprite-sheet infrastructure anywhere. js/sprites.js adds a small,
// generic loader + a draw-with-fallback helper (drawGroundSprite): each
// sprite loads asynchronously, and the five Town-building draw functions
// (the first, smallest, highest-visibility batch — no per-run dynamic
// recoloring, unlike towers/enemies) now try their own sprite first,
// falling back to their existing procedural drawing whenever it isn't
// loaded yet.
//
// The test harness's ImageStub (support/loadGame.js) never reports an
// image as loaded (no real network fetch happens in Node), so every
// drawTownX() call here is exercising the procedural fallback branch —
// the same branch every real player sees on their very first frame too,
// before any sprite has finished loading over the network. That's the
// one branch with real logic worth testing; the sprite-drawn branch
// itself is a single ctx.drawImage call with nothing to verify beyond
// "doesn't throw", which test/town-scene.test.js already covers.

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

test('SPRITE_MANIFEST registers all five Town-building sprites, each pointing at its own SVG under sprites/town/', () => {
  const game = loadFullGameContext();
  assert.deepEqual(Object.keys(game.SPRITE_MANIFEST).sort(), [
    'town-archery-stand',
    'town-dock-boat',
    'town-guide',
    'town-shop-stall',
    'town-signpost',
  ]);
  Object.values(game.SPRITE_MANIFEST).forEach((path) => {
    assert.match(path, /^sprites\/town\/[a-z-]+\.svg$/);
  });
});

test('isSpriteReady is false for every registered sprite before its image has finished loading (the real game\'s own first-frame state)', () => {
  const game = loadFullGameContext();
  Object.keys(game.SPRITE_MANIFEST).forEach((key) => {
    assert.equal(game.isSpriteReady(key), false);
  });
  assert.equal(game.isSpriteReady('not-a-registered-key'), false);
});

test('every Town building still renders via its procedural fallback (sprite not loaded) without throwing', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawTownShopStall(ctx, 100, 300));
  assert.doesNotThrow(() => game.drawTownDockAndBoat(ctx, 100, 300, 1.5));
  assert.doesNotThrow(() => game.drawTownGuide(ctx, 100, 300, 1.5));
  assert.doesNotThrow(() => game.drawTownSignpost(ctx, 100, 300));
  assert.doesNotThrow(() => game.drawTownArcheryStand(ctx, 100, 300));
});
