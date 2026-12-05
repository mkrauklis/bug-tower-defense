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

// The Town hub's five building props (Phase 1 of the sprite overhaul --
// the first, smallest, highest-visibility batch: every player sees these
// on the very first screen, and unlike towers/enemies they have no
// per-run dynamic recoloring, so a single static SVG each is a clean fit).
const SPRITE_MANIFEST = {
  'town-shop-stall': 'sprites/town/shop-stall.svg',
  'town-dock-boat': 'sprites/town/dock-boat.svg',
  'town-guide': 'sprites/town/guide.svg',
  'town-signpost': 'sprites/town/signpost.svg',
  'town-archery-stand': 'sprites/town/archery-stand.svg',
};

registerSprites(SPRITE_MANIFEST);
