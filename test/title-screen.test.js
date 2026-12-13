const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// New title screen (direct request: "make a new main menu thats
// pixelated and is just a beach with waves washing up and going back and
// there should be a sunset and it should say sand castle siege and below
// it should be a play button") -- the game's new first screen, shown
// ahead of the existing Town hub ('menu', js/game.js's own renderMenu),
// which is otherwise completely unchanged (see game-modes.test.js for
// "the game boots into..."/"titlescreen:play leads to..." coverage of the
// actual state transition).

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

test('the Play button sits centered under the title, and hit-tests to titlescreen:play at its own center', () => {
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
  assert.equal(hit.id, 'titlescreen:play');
});

test('renderTitleScreenScene never throws at every phase of the wash-up-and-recede wave cycle', () => {
  const game = loadFullGameContext();
  const ctx = makeNoopCtx();
  [0, 1.05, 2.1, 3.15, 4.2].forEach((time) => {
    assert.doesNotThrow(() => game.renderTitleScreenScene(ctx, game.TITLE_SCREEN_PIXEL_WIDTH, game.TITLE_SCREEN_PIXEL_HEIGHT, time));
  });
});
