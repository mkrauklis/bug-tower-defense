const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Title screen (direct request: "make a new main menu thats pixelated
// and is just a beach with waves washing up and going back and there
// should be a sunset and it should say sand castle siege and below it
// should be a play button") -- the game's first screen. Its Play/Shop/
// Sandbox buttons reuse the existing 'start:play'/'start:barksShop'/
// 'start:archery' region ids (see game-modes.test.js and barks.test.js
// for coverage of the actual state transitions those ids trigger) --
// the old Town hub ('menu', js/game.js's own renderMenu) they used to
// belong to was removed outright per a later direct follow-up request
// ("get rid of the bug tower defense main menu"); see git history for
// that screen and its own 'titlescreen:play' intermediate handler.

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

test('renderTitleScreen never throws, at the start of a wave cycle, mid-cycle, and well past it', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  [0, 1, 2.1, 4.2, 50].forEach((time) => {
    game.setTitleScreenTime(time);
    assert.doesNotThrow(() => game.renderTitleScreen(ctx));
  });
});

test('the Play button sits centered under the title, and hit-tests to start:play at its own center', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.renderTitleScreen(ctx);

  // Registered with buttonX/buttonY/buttonWidth/buttonHeight centered
  // on logicalWidth (see renderTitleScreen, js/game.js) -- hit-test its
  // own known center rather than hardcoding game.js's own layout numbers.
  const centerX = 1280 / 2; // logicalWidth in side layout (WORLD_WIDTH 960 + PANEL_WIDTH_SIDE 320)
  const centerY = 760 * 0.5 + 26; // logicalHeight * 0.5 + half of buttonHeight(52)
  const hit = game.uiHitTest(centerX, centerY);
  assert.ok(hit, 'expected a region at the Play button\'s own center');
  assert.equal(hit.id, 'start:play');
});

test('the Shop and Sandbox buttons sit side by side below Play, hit-testing to start:barksShop/start:archery', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  game.renderTitleScreen(ctx);

  // Same layout math as renderTitleScreen's own secondaryY/shopX/sandboxX.
  const secondaryY = 760 * 0.5 + 52 + 20 + 20; // buttonY + buttonHeight + gap + half of secondaryHeight(40)
  const shopCenterX = 1280 / 2 - 8 - 70; // logicalWidth/2 - secondaryGap/2 - secondaryWidth/2
  const sandboxCenterX = 1280 / 2 + 8 + 70; // logicalWidth/2 + secondaryGap/2 + secondaryWidth/2

  const shopHit = game.uiHitTest(shopCenterX, secondaryY);
  assert.ok(shopHit, 'expected a region at the Shop button\'s own center');
  assert.equal(shopHit.id, 'start:barksShop');

  const sandboxHit = game.uiHitTest(sandboxCenterX, secondaryY);
  assert.ok(sandboxHit, 'expected a region at the Sandbox button\'s own center');
  assert.equal(sandboxHit.id, 'start:archery');
});

test('renderTitleScreenScene never throws at every phase of the wash-up-and-recede wave cycle', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  [0, 1.05, 2.1, 3.15, 4.2].forEach((time) => {
    assert.doesNotThrow(() => game.renderTitleScreenScene(ctx, game.TITLE_SCREEN_PIXEL_WIDTH, game.TITLE_SCREEN_PIXEL_HEIGHT, time));
  });
});
