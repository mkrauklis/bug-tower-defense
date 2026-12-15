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

// Draws sprite `key` into a `size` x `size` square box centered on
// (x, y) -- for entities (towers, enemies) whose procedural draw
// functions are centered on an (x, y) attack/body origin rather than
// ground-anchored. Each registered centered sprite's own SVG viewBox is
// authored as a square centered on that same origin (possibly with some
// transparent padding on its shorter axis), so a single `size` scales it
// correctly with no separate width/height or aspect-ratio bookkeeping at
// the call site.
//
// `pixelArt` (Crab tower follow-up): every sprite up to this point has
// been hand-authored SVG -- smooth vector art that looks correct at any
// scale with the canvas's default smoothing. A raster PNG (the Crab
// tier sprites, hand-drawn pixel art) looks blurry when canvas smooths it
// up to this tower's much-larger on-screen size, so this flag briefly
// turns smoothing off for just this one drawImage call -- same convention
// as every other per-call ctx.save()-less toggle in this codebase
// (restores the PREVIOUS value afterward rather than assuming it was on,
// so nested/overlapping pixel-art draws can't leave it stuck off for an
// SVG sprite drawn right after).
function drawCenteredSprite(ctx, key, x, y, size, pixelArt = false) {
  if (!isSpriteReady(key)) return false;
  if (pixelArt) {
    const previous = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(spriteImages[key], x - size / 2, y - size / 2, size, size);
    ctx.imageSmoothingEnabled = previous;
  } else {
    ctx.drawImage(spriteImages[key], x - size / 2, y - size / 2, size, size);
  }
  return true;
}

// Like drawCenteredSprite, but preserves the sprite's own natural aspect
// ratio instead of forcing it into a square box -- for a raster sprite
// (the Crab tower's hand-drawn PNGs) whose source image isn't a square,
// origin-centered viewBox the way every hand-authored SVG sprite above
// is. Scales so the LARGER of the image's natural width/height equals
// `targetSize` (same "one number, no separate width/height bookkeeping"
// convention drawCenteredSprite's own square sprites already give
// callers), and centers the result on (x, y).
function drawCenteredSpriteNatural(ctx, key, x, y, targetSize, pixelArt = false) {
  if (!isSpriteReady(key)) return false;
  const img = spriteImages[key];
  const scale = targetSize / Math.max(img.naturalWidth, img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  if (pixelArt) {
    const previous = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
    ctx.imageSmoothingEnabled = previous;
  } else {
    ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
  }
  return true;
}

// Like drawCenteredSpriteNatural, but anchored at its own bottom-center
// (x, groundY) instead of centered on (x, y) -- for a ground-sitting prop
// (the Sand Castle) whose procedural equivalent already treats its own Y
// as a baseline, not a true center, so swapping in a sprite needs the
// same "where's the ground" anchor or it floats/sinks relative to its own
// shadow.
function drawSpriteBottomAnchored(ctx, key, x, groundY, targetHeight, pixelArt = false) {
  if (!isSpriteReady(key)) return false;
  const img = spriteImages[key];
  const scale = targetHeight / img.naturalHeight;
  const w = img.naturalWidth * scale;
  if (pixelArt) {
    const previous = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, x - w / 2, groundY - targetHeight, w, targetHeight);
    ctx.imageSmoothingEnabled = previous;
  } else {
    ctx.drawImage(img, x - w / 2, groundY - targetHeight, w, targetHeight);
  }
  return true;
}

// Multi-frame animation support (Crab tower follow-up): every sprite
// above is exactly one static pose. An "animation" here is just a named,
// ordered list of those same sprite-registry keys played back at a fixed
// rate -- this adds no new drawing primitive, it just picks which
// already-registered image key to hand to drawCenteredSprite for a given
// moment in that animation's own playback clock.
//
// Built ahead of having any real multi-frame art: the Crab tower
// currently has exactly one static pose per tier (see SPRITE_MANIFEST's
// own crab comment below) -- genuine idle/attack animation frames are a
// followup the user is supplying separately. This is the generic
// playback machinery ready to receive them; registering a real
// multi-frame animation (and switching the Crab's own render call over
// to drawAnimatedCenteredSprite) is a small, additive change once those
// frames exist, not a new system.
const spriteAnimations = {};

function registerAnimation(animationId, frameKeys, fps, loop = true) {
  spriteAnimations[animationId] = { frameKeys, fps, loop };
}

// Total playback length in seconds -- 0 for an unregistered animation id,
// so a caller can safely use this to decide "has a one-shot animation
// (e.g. an attack swing) finished yet" without a separate existence check.
function getAnimationDuration(animationId) {
  const anim = spriteAnimations[animationId];
  return anim ? anim.frameKeys.length / anim.fps : 0;
}

// The sprite-registry key to draw for `animationId` at `elapsed` seconds
// into its own playback clock. A looping animation (idle) wraps back to
// its first frame; a non-looping one (an attack swing) holds on its last
// frame once `elapsed` runs past the end, rather than wrapping into a
// repeat the caller didn't ask for -- the caller is expected to compare
// `elapsed` against getAnimationDuration() itself to notice "finished"
// and switch back to idle, same as every attackFlash/fuseProgress-style
// timer elsewhere in this codebase.
function getAnimationFrameKey(animationId, elapsed) {
  const anim = spriteAnimations[animationId];
  if (!anim || anim.frameKeys.length === 0) return null;
  const frameIndex = Math.floor(elapsed * anim.fps);
  return anim.loop
    ? anim.frameKeys[frameIndex % anim.frameKeys.length]
    : anim.frameKeys[Math.min(frameIndex, anim.frameKeys.length - 1)];
}

// Convenience wrapper combining the two steps above with drawCenteredSprite
// -- resolves `animationId`'s own frame at `elapsed`, then draws it exactly
// like a plain static drawCenteredSprite call. Returns false (same meaning
// as drawCenteredSprite: caller should fall back) if the animation id
// isn't registered or its current frame's image isn't loaded yet.
function drawAnimatedCenteredSprite(ctx, animationId, elapsed, x, y, size, pixelArt = false) {
  const frameKey = getAnimationFrameKey(animationId, elapsed);
  if (!frameKey) return false;
  return drawCenteredSprite(ctx, frameKey, x, y, size, pixelArt);
}

// Crab tower (new idea, user-supplied hand-drawn pixel
// art -- 5 PNGs cropped from the single reference sheet the user shared,
// one per upgrade tier: tier 0 is the tiny tan base crab, tiers 1-4 the
// same crab growing bigger and darker/more purple with each molt). There
// is no procedural "drawCrab" to fall back to at all -- Crab is
// sprite-only, every tier, for its whole lifetime (see CRAB_TIER_VISUAL_
// SIZE/renderTower's own crab handling in towers.js for the flat-circle
// fallback it draws instead while an image is still loading). `pixelArt:
// true` on every draw call (see drawCenteredSprite/drawCenteredSpriteNatural
// above) keeps these crisp rather than blurred by canvas's default
// smoothing when scaled up.
//
// Brawler/Barnacle Path follow-up: 2 more user-supplied reference sheets,
// same 5-crab tiny-to-huge layout, one path each (tier 0 is shared with
// Molt Path's own tower-crab-0 -- see getCrabSpriteKey in towers.js --
// so only tiers 1-4 need their own entries here).
const SPRITE_MANIFEST = {
  'tower-crab-0': 'sprites/towers/crab/tier-0.png',
  'tower-crab-1': 'sprites/towers/crab/tier-1.png',
  'tower-crab-2': 'sprites/towers/crab/tier-2.png',
  'tower-crab-3': 'sprites/towers/crab/tier-3.png',
  'tower-crab-4': 'sprites/towers/crab/tier-4.png',
  'tower-crab-brawler-1': 'sprites/towers/crab/brawler-1.png',
  'tower-crab-brawler-2': 'sprites/towers/crab/brawler-2.png',
  'tower-crab-brawler-3': 'sprites/towers/crab/brawler-3.png',
  'tower-crab-brawler-4': 'sprites/towers/crab/brawler-4.png',
  'tower-crab-barnacle-1': 'sprites/towers/crab/barnacle-1.png',
  'tower-crab-barnacle-2': 'sprites/towers/crab/barnacle-2.png',
  'tower-crab-barnacle-3': 'sprites/towers/crab/barnacle-3.png',
  'tower-crab-barnacle-4': 'sprites/towers/crab/barnacle-4.png',
  // Sand Castle terrain pass: real photo-sourced art, pixelated via
  // scripts/pixelate.py (direct request: manipulate the actual raw_assets
  // files rather than redrawing them from a description) instead of
  // procedural shapes. 'terrain-sand-castle-tile' is a small tileable
  // ripple swatch drawn as a repeating ctx.createPattern (fillThemeBackground,
  // map.js); the 'decor-starfish-N' keys replace 7 of
  // SAND_CASTLE_STARFISH_COLORS' flat-color starfish with real ones cropped
  // from the user's own reference photo, same color order (cyan,
  // salmon/pink, yellow-green, orange, purple, teal, gold) so the existing
  // deterministic scatter's color choice still lines up with a sprite choice.
  'terrain-sand-castle-tile': 'sprites/terrain/sand-castle-tile.png',
  // The castle structure itself (direct follow-up, replacing the
  // procedural placeholder drawSandCastle (map.js) used to draw --
  // manipulated from the user's own raw_assets/sandcastle.png via
  // pixelate.py rather than redrawn from a description).
  'sandCastle': 'sprites/terrain/sand-castle.png',
  'decor-starfish-1': 'sprites/decor/starfish-1.png',
  'decor-starfish-2': 'sprites/decor/starfish-2.png',
  'decor-starfish-3': 'sprites/decor/starfish-3.png',
  'decor-starfish-4': 'sprites/decor/starfish-4.png',
  'decor-starfish-5': 'sprites/decor/starfish-5.png',
  'decor-starfish-6': 'sprites/decor/starfish-6.png',
  'decor-starfish-7': 'sprites/decor/starfish-7.png',
};

registerSprites(SPRITE_MANIFEST);
