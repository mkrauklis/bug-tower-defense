const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGameContext } = require('./support/loadGame');

// Archery Range reference-photo follow-up (peer-relayed): the user shared
// a real outdoor archery field photo and wants the map to look like it —
// a long row of many standard circular targets across the back of the
// field, backed by a tree line, under a more muted/overcast field tone.
// Purely visual ("doesn't need to change the open-field pathing/obstacle
// logic underneath, just what's drawn") — ARCHERY_TARGET (the one real,
// functional goal wired into enemy pathing/attack detection) is
// untouched; everything here is the purely-decorative row added around
// it (ARCHERY_DECOR.decorativeTargets) plus the extra tree-line trees and
// the muted background tone.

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

test("the real goal (ARCHERY_TARGET) keeps its exact original position/size/radius — only decoration was added around it", () => {
  const game = loadGameContext();
  assert.deepEqual(game.ARCHERY_TARGET, { x: 860, y: 320, size: 46, radius: 56 });
});

test('ARCHERY_DECOR.decorativeTargets forms a row of 6 purely-visual targets, evenly spaced with the real goal, mixing in a couple of non-standard face styles', () => {
  const game = loadGameContext();
  const row = game.ARCHERY_DECOR.decorativeTargets;
  assert.equal(row.length, 6);

  // Every decorative target plus the real goal (at y 320) should fall on
  // the same even 86.67px spacing along the back edge.
  const allY = [...row.map((t) => t.y), game.ARCHERY_TARGET.y].sort((a, b) => a - b);
  for (let i = 1; i < allY.length; i += 1) {
    assert.ok(Math.abs(allY[i] - allY[i - 1] - 86.67) < 0.01, `gap ${i} was ${allY[i] - allY[i - 1]}, not ~86.67`);
  }

  const styles = row.map((t) => t.faceStyle);
  assert.ok(styles.includes('black'), 'expected at least one solid-black face in the row');
  assert.ok(styles.includes('gold'), 'expected at least one solid-gold face in the row');
  assert.ok(styles.filter((s) => s === 'standard').length >= 3, 'expected mostly standard faces');
});

test('drawArcheryTarget renders every face style (standard/black/gold) without throwing', () => {
  const game = loadGameContext();
  const ctx = makeNoopCtx();
  ['standard', 'black', 'gold'].forEach((faceStyle) => {
    assert.doesNotThrow(() => game.drawArcheryTarget(ctx, 400, 300, 46, faceStyle));
  });
  // No faceStyle arg at all (every existing call site before this
  // follow-up) must still default to the original standard face.
  assert.doesNotThrow(() => game.drawArcheryTarget(ctx, 400, 300, 46));
});

test('the back-edge tree line has more entries than before, filling the gaps between the target row', () => {
  const game = loadGameContext();
  const backEdgeTrees = game.ARCHERY_DECOR.trees.filter((t) => t.x > 890);
  assert.ok(backEdgeTrees.length >= 8, 'expected the back edge to read as a continuous tree line, not just 2 corner trees');
});

test('renderMap still never throws for the Archery Range with the expanded decor (row of targets + extra trees)', () => {
  const game = loadGameContext();
  game.setActiveMap(game.MAP_TYPES.archeryRange);
  const ctx = makeNoopCtx();
  assert.doesNotThrow(() => game.renderMap(ctx, { width: 960, height: 640 }, 1.4));
});
