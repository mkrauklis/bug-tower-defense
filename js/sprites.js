// Generic SVG sprite loading + draw-with-fallback helper.
//
// Direct request: "work on all the sprites and get them imported into the
// game" -> "generate new sprite art with SVG". Until now the whole game
// was 100% procedural canvas-vector art (ctx.arc/ctx.fillRect/ctx.beginPath
// calls) with zero image/sprite-sheet infrastructure anywhere. This file
// adds just enough of that infrastructure to let individual draw functions
// opt in one at a time: each sprite loads asynchronously in the
// background (a plain <img>-style load, same as any other web image), and
// every draw function that has a sprite registered for it tries that
// first, falling back to its own existing procedural drawing whenever the
// sprite isn't loaded yet (or doesn't have one registered at all). That
// makes adopting sprite art for one more entity a small, additive, no-
// regression change instead of an all-or-nothing rewrite -- the game stays
// fully playable and correctly rendered throughout the whole migration.

const spriteImages = {};

function registerSprite(key, path) {
  const img = new Image();
  img.src = path;
  spriteImages[key] = img;
}

function registerSprites(entries) {
  Object.keys(entries).forEach((key) => registerSprite(key, entries[key]));
}

function isSpriteReady(key) {
  const img = spriteImages[key];
  return !!img && img.complete && img.naturalWidth > 0;
}

// Draws sprite `key` into a `width` x `height` box, horizontally centered
// on `x` and bottom-anchored at `groundY` -- matches the (ctx, x, groundY)
// convention every Town-building draw function already uses. Returns true
// if it drew (sprite loaded), false if the caller should fall back to its
// own procedural art.
function drawGroundSprite(ctx, key, x, groundY, width, height) {
  if (!isSpriteReady(key)) return false;
  ctx.drawImage(spriteImages[key], x - width / 2, groundY - height, width, height);
  return true;
}

// Draws sprite `key` into a `size` x `size` square box centered on
// (x, y) -- for entities (towers, enemies) whose procedural draw
// functions are centered on an (x, y) attack/body origin rather than
// ground-anchored. Each registered centered sprite's own SVG viewBox is
// authored as a square centered on that same origin (possibly with some
// transparent padding on its shorter axis), so a single `size` scales it
// correctly with no separate width/height or aspect-ratio bookkeeping at
// the call site.
function drawCenteredSprite(ctx, key, x, y, size) {
  if (!isSpriteReady(key)) return false;
  ctx.drawImage(spriteImages[key], x - size / 2, y - size / 2, size, size);
  return true;
}

// The Town hub's five building props (Phase 1 of the sprite overhaul --
// the first, smallest, highest-visibility batch: every player sees these
// on the very first screen, and unlike towers/enemies they have no
// per-run dynamic recoloring, so a single static SVG each is a clean fit).
// Phase 2: the first 8 of 14 towers. Picked specifically for having a
// genuinely static base-tier appearance: Sunflower/Rose/Mushroom/Corpse
// Flower/Arctic Willow/Banana Plant/Pine Tree all have real upgrade paths
// whose tiers bake extra shape detail directly into their own draw
// function's parameters (not drawn as separate overlay calls) -- so a
// static sprite is only ever accurate at upgradesPurchased === 0 (see the
// gating in renderTower, towers.js), after which the tower permanently
// (for its own remaining lifetime -- upgrades are one-way) switches back
// to full procedural art. Thorns has no upgrade path at all and no
// per-frame animation of its own, so it always uses its sprite. The
// other 6 towers (Booming Bananas' continuously burning fuse; the 5
// Prodigies' permanent signature animations -- a rotating sun backdrop,
// writhing grab vines, swirling mist, etc., none of which are gated by
// upgradesPurchased since Prodigies have no upgrade paths of their own)
// are deliberately excluded from sprite art entirely: they're defined by
// constant motion, not a static base shape, so a still image would be a
// permanent, not just a tier-0-only, regression for them.
const SPRITE_MANIFEST = {
  'town-shop-stall': 'sprites/town/shop-stall.svg',
  'town-dock-boat': 'sprites/town/dock-boat.svg',
  'town-guide': 'sprites/town/guide.svg',
  'town-signpost': 'sprites/town/signpost.svg',
  'town-archery-stand': 'sprites/town/archery-stand.svg',
  'tower-sunflower': 'sprites/towers/sunflower.svg',
  'tower-rose': 'sprites/towers/rose.svg',
  'tower-mushroom': 'sprites/towers/mushroom.svg',
  'tower-corpseFlower': 'sprites/towers/corpse-flower.svg',
  'tower-arcticWillow': 'sprites/towers/arctic-willow.svg',
  'tower-bananaPlant': 'sprites/towers/banana-plant.svg',
  'tower-pineTree': 'sprites/towers/pine-tree.svg',
  'tower-thorns': 'sprites/towers/thorns.svg',
};

registerSprites(SPRITE_MANIFEST);
