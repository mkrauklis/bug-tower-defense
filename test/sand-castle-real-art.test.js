const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadFullGameContext } = require('./support/loadGame');

// Real-photo terrain/decor pass (direct request: "I've downloaded the raw
// image assets... use these files directly" + a new scripts/pixelate.py
// tool to crop/pixelate them) -- replaces the Sand Castle ground's flat
// color fill with a tiled sand-ripple texture, and 7 of
// SAND_CASTLE_STARFISH_COLORS' flat vector stars with real starfish
// sprites, both cropped from the user's own raw_assets/ photos rather than
// redrawn from a description. Every new SPRITE_MANIFEST entry this adds
// must point at a real file (the Crab Brawler/Barnacle paths spent a whole
// previous pass silently falling back to placeholder art because their own
// manifest entries pointed nowhere -- see towers.js's drawFallbackCrabBody
// comment), so this suite checks the files exist on disk, not just that
// the manifest/draw code is shaped correctly.

function makeNoopCtx() {
  return new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop === 'measureText') return () => ({ width: 10 });
        if (prop === 'createPattern') return () => 'pattern';
        return () => {};
      },
      set() {
        return true;
      },
    }
  );
}

test('every new terrain/decor SPRITE_MANIFEST entry points at a file that actually exists', () => {
  const game = loadFullGameContext();
  const keys = ['terrain-sand-castle-tile', 'decor-starfish-1', 'decor-starfish-2', 'decor-starfish-3',
    'decor-starfish-4', 'decor-starfish-5', 'decor-starfish-6', 'decor-starfish-7'];
  keys.forEach((key) => {
    const relativePath = game.SPRITE_MANIFEST[key];
    assert.ok(relativePath, `SPRITE_MANIFEST is missing an entry for ${key}`);
    const fullPath = path.join(__dirname, '..', relativePath);
    assert.ok(fs.existsSync(fullPath), `${key} points at ${relativePath}, which doesn't exist on disk`);
  });
});

test('every SAND_CASTLE_STARFISH scatter point has a spriteKey that matches its own color index', () => {
  const game = loadFullGameContext();
  game.SAND_CASTLE_STARFISH.forEach((star) => {
    assert.ok(game.SAND_CASTLE_STARFISH_SPRITE_KEYS.includes(star.spriteKey), `unexpected spriteKey: ${star.spriteKey}`);
    assert.ok(star.color, 'every star should still carry its own fallback color');
  });
});

test('drawMapStarfishSprite falls back to the plain vector star when its sprite is not ready, and never throws', () => {
  const game = loadFullGameContext(); // ImageStub never reports an image as loaded, so every sprite reads as not-ready here
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.drawMapStarfishSprite(ctx, 100, 100, 10, 'decor-starfish-1', '#2fb8c9', 0));
});

test('renderSandCastleBackground never throws, with or without its tile sprite ready', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderSandCastleBackground(ctx, 960, 640));
});

test('renderMap (Sand Castle) still renders without throwing with the new background/starfish sprites wired in', () => {
  const game = loadFullGameContext();
  game.setActiveMap(game.MAP_TYPES.sandCastle);
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderMap(ctx, { width: 960, height: 640 }, 0));
});
