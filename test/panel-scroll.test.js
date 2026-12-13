const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Side-panel scroll (direct request: "make it so you can scroll down on
// the side bar while in any game"): the panel's own content has always
// been able to grow past PANEL_HEIGHT's fixed budget (see that constant's
// own comment on the Auto-Continue button silently drawing itself off the
// bottom of the canvas once that happened) — renderUI() now clips to the
// panel and shifts its scrollable body up by panelScrollY instead of
// relying on the canvas's own pixel buffer to hide the overflow. The
// "← Menu" button stays a sticky header, drawn and registered BEFORE the
// scroll clip, so it's always reachable regardless of scroll position.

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

test('clipRegionsToViewport drops a region fully outside [top, bottom) and shrinks one straddling an edge to just its visible slice', () => {
  const game = loadFullGameContext();
  game.uiBeginFrame();
  game.uiRegisterRegion('above', 0, 0, 50, 10, {}); // 0..10, fully above [20, 100)
  game.uiRegisterRegion('straddleTop', 0, 15, 50, 10, {}); // 15..25
  game.uiRegisterRegion('inside', 0, 50, 50, 10, {}); // 50..60, fully inside
  game.uiRegisterRegion('straddleBottom', 0, 95, 50, 10, {}); // 95..105
  game.uiRegisterRegion('below', 0, 110, 50, 10, {}); // 110..120, fully below

  game.clipRegionsToViewport(0, 20, 100);

  assert.equal(game.uiHitTest(10, 5), null); // 'above' dropped entirely
  assert.equal(game.uiHitTest(10, 115), null); // 'below' dropped entirely
  assert.equal(game.uiHitTest(10, 55).id, 'inside'); // untouched

  // straddleTop should only be hit-testable from y=20 (the viewport's own
  // top) down to its own original bottom (25) — not from its original top
  // (15), which is now outside the viewport.
  assert.equal(game.uiHitTest(10, 17), null);
  assert.equal(game.uiHitTest(10, 22).id, 'straddleTop');

  // straddleBottom should only be hit-testable up to y=100 (the
  // viewport's own bottom), not into its original 100..105 tail.
  assert.equal(game.uiHitTest(10, 102), null);
  assert.equal(game.uiHitTest(10, 97).id, 'straddleBottom');
});

test("Sandbox's spawn palette (now every enemy in the game, not just one biome) genuinely overflows the panel, giving panelScrollMax a real, non-zero value", () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:archery' }); // starts Sandbox directly on the Sand Castle map
  assert.equal(game.getCurrentMode().sandbox, true);

  game.renderUI(makeNoopCtx());
  assert.ok(game.getPanelScrollMax() > 0, 'the full cross-biome enemy list should overflow a single fixed-height panel');
});

test('panelScrollY is clamped to panelScrollMax on the very next renderUI() call, even if set past it directly', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:archery' });
  game.renderUI(makeNoopCtx()); // establish a real panelScrollMax first

  const max = game.getPanelScrollMax();
  assert.ok(max > 0);

  game.setPanelScrollY(max + 99999);
  game.renderUI(makeNoopCtx());
  assert.equal(game.getPanelScrollY(), max);

  game.setPanelScrollY(-500);
  game.renderUI(makeNoopCtx());
  assert.equal(game.getPanelScrollY(), 0);
});

test('the "← Menu" button is a sticky header: hit-testable at the exact same spot whether the panel is scrolled to the top or all the way to the bottom', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:archery' });
  game.renderUI(makeNoopCtx());
  const max = game.getPanelScrollMax();
  assert.ok(max > 0);

  const menuX = game.getPanelX() + game.PANEL_PADDING + 5;
  const menuY = game.getPanelY() + game.PANEL_PADDING + 10; // mid-height of its own 20px-tall button

  game.setPanelScrollY(0);
  game.renderUI(makeNoopCtx());
  assert.equal(game.uiHitTest(menuX, menuY).id, 'menu-return');

  game.setPanelScrollY(max);
  game.renderUI(makeNoopCtx());
  assert.equal(game.getPanelScrollY(), max);
  assert.equal(game.uiHitTest(menuX, menuY).id, 'menu-return');
});

test('starting a new run resets panelScrollY back to the top', () => {
  const game = loadFullGameContext();
  game.activateRegion({ id: 'start:archery' });
  game.renderUI(makeNoopCtx());
  game.setPanelScrollY(game.getPanelScrollMax());
  assert.ok(game.getPanelScrollY() > 0);

  game.startGame('medium');
  assert.equal(game.getPanelScrollY(), 0);
});

test('renderUI never throws while scrolled partway down, on both the Wave panel and the Sandbox panel', () => {
  const game = loadFullGameContext();

  game.startGame('medium');
  game.renderUI(makeNoopCtx());
  game.setPanelScrollY(Math.min(40, game.getPanelScrollMax()));
  assert.doesNotThrow(() => game.renderUI(makeNoopCtx()));

  game.activateRegion({ id: 'start:archery' });
  game.renderUI(makeNoopCtx());
  game.setPanelScrollY(Math.floor(game.getPanelScrollMax() / 2));
  assert.doesNotThrow(() => game.renderUI(makeNoopCtx()));
});
