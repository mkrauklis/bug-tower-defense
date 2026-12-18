// The game's map system: a small data-driven MAP_TYPES registry (same spirit
// as TOWER_TYPES/ENEMY_TYPES) instead of one hardcoded map. Each map entry
// has an id, display name, its own path waypoints, its own terrain theme
// (which owns the decorative rendering — trees/bushes for forest, puddles/
// lily pads/mangroves for marsh), and can be rendered full-size or as a
// bigger map-select preview (see renderMapPreview) with full decor.
//
// Gameplay (combat/towers/waves/economy) doesn't vary by map — only the
// path shape and terrain differ. Everything else in the game (enemies.js's
// movement, towers.js's root-trap placement, game.js's zombie backward
// walk, isPointOnPath's placement check) reads the *currently active* map
// through two module-level bindings, MAP_PATH_WAYPOINTS and MAP_PATH_WIDTH
// — these used to be the one hardcoded map's own `const`s; they're now `let`
// bindings reassigned by setActiveMap() below. Every other file already
// just reads these two names at call time (never captures them up front),
// so switching maps is a one-line reassignment here with zero changes
// needed anywhere else — the key reason this refactor stays this small.

const MAP_WORLD_WIDTH = 960;
const MAP_WORLD_HEIGHT = 640;

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  const closestX = ax + t * dx;
  const closestY = ay + t * dy;
  return Math.hypot(px - closestX, py - closestY);
}

function strokeMapPath(ctx, waypoints) {
  ctx.beginPath();
  ctx.moveTo(waypoints[0].x, waypoints[0].y);
  waypoints.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Terrain: Deep Forest (the game's original and still-only hand-tuned map —
// same decoration arrays/drawing code as before the map system existed,
// just regrouped under a terrain theme rather than being the only map).
// ---------------------------------------------------------------------------

// Texture pass, part 3 (direct request, relayed from the peer session:
// "Trees/bushes/rock formations/stalagmites on every map: more depth —
// shading/highlight variation within the shape instead of one flat color
// per foliage blob, so they read as having volume" — in the same
// pixelated-chunky-block style the rest of this pass uses, per the
// direct follow-up that landed before this part was built). A small
// cluster of light blocks on the upper-left + dark blocks on the
// lower-right of any roughly round/blob decor shape — trees, bushes,
// rock formations, stalagmites across every map — standing in for a
// directional light source without a real gradient. Cheap (6 fillRect
// calls) and reused everywhere rather than a bespoke shading pass per
// decor function.
function applyBlobShading(ctx, x, y, r) {
  const blockSize = Math.max(1.5, r * 0.12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  [[-0.3, -0.35], [-0.15, -0.5], [-0.45, -0.18]].forEach(([dx, dy]) => {
    ctx.fillRect(x + dx * r - blockSize / 2, y + dy * r - blockSize / 2, blockSize, blockSize);
  });
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  [[0.3, 0.35], [0.45, 0.18], [0.15, 0.5]].forEach(([dx, dy]) => {
    ctx.fillRect(x + dx * r - blockSize / 2, y + dy * r - blockSize / 2, blockSize, blockSize);
  });
}

function drawMapTree(ctx, x, y, r) {
  ctx.fillStyle = '#2e1f14';
  ctx.fillRect(x - r * 0.15, y, r * 0.3, r * 0.9);

  ctx.fillStyle = '#132b17';
  ctx.beginPath();
  ctx.arc(x, y - r * 0.4, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x - r * 0.5, y - r * 0.1, r * 0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + r * 0.5, y - r * 0.1, r * 0.7, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#1a3a1f';
  ctx.beginPath();
  ctx.arc(x - r * 0.3, y - r * 0.6, r * 0.35, 0, Math.PI * 2);
  ctx.fill();

  applyBlobShading(ctx, x, y - r * 0.4, r);
}

function drawMapBush(ctx, x, y, r) {
  ctx.fillStyle = '#17331b';
  ctx.beginPath();
  ctx.arc(x - r * 0.4, y, r * 0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + r * 0.4, y, r * 0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y - r * 0.3, r * 0.75, 0, Math.PI * 2);
  ctx.fill();

  applyBlobShading(ctx, x, y - r * 0.1, r);
}

function drawGrassTuft(ctx, x, y) {
  ctx.strokeStyle = '#1f4023';
  ctx.lineWidth = 2;
  [-4, 0, 4].forEach((dx) => {
    ctx.beginPath();
    ctx.moveTo(x + dx, y + 6);
    ctx.quadraticCurveTo(x + dx * 1.5, y - 2, x + dx * 0.5, y - 8);
    ctx.stroke();
  });
}

// ---------------------------------------------------------------------------
// Pixel-grain texture pass (direct request, relayed from the peer
// session: "make the textures better... ground/terrain on every map:
// add subtle color variation, noise/grain, or small detail marks...
// should read as actual ground, not a solid rectangle" — then refined by
// a direct follow-up: "make it slightly pixelated... render those
// texture elements as small chunky square blocks (quantized to a coarse
// pixel grid, e.g. draw with fillRect in a grid of ~2-4px cells instead
// of soft gradients/blurred noise)"). One shared primitive, reused by
// every terrain's own ground fill below rather than inventing a
// different texture technique per map.
//
// buildGrainSpecks() scatters a fixed, deterministic set of small square
// "grain" marks across a given area ONCE at module load — the same
// sine-hash technique buildFallenLeafPositions (below) already uses for
// its own decor scatter, and for the same reason: this is pure
// decoration with no gameplay RNG involved, so it must NOT touch the
// game's own seeded random() (random.js), or ground texture would shift
// on every `?seed=`-reproduced run. Each speck's own (x, y) is snapped to
// `cellSize` — the follow-up's own explicit "coarse pixel grid" ask —
// and gets a light/dark shade variant plus its own modest alpha, so the
// scatter reads as grain rather than a uniform dot pattern.
function buildGrainSpecks(count, areaWidth, areaHeight, cellSize, seedX, seedY, seedShade) {
  const specks = [];
  for (let i = 0; i < count; i += 1) {
    const hashX = Math.sin(i * seedX) * 43758.5453;
    const hashY = Math.sin(i * seedY) * 12543.123;
    const hashShade = Math.sin(i * seedShade) * 7853.254;
    const fracX = hashX - Math.floor(hashX);
    const fracY = hashY - Math.floor(hashY);
    const fracShade = hashShade - Math.floor(hashShade);
    specks.push({
      x: Math.floor((fracX * areaWidth) / cellSize) * cellSize,
      y: Math.floor((fracY * areaHeight) / cellSize) * cellSize,
      shade: fracShade > 0.5 ? 1 : -1,
      alpha: 0.07 + fracShade * 0.09,
    });
  }
  return specks;
}

// Draws a precomputed grain layer over a rectangular area, tinted
// lighter/darker than `baseColor` — sharp-edged square fillRect blocks
// (never arcs/soft shapes, per the follow-up's own "chunky blocks, not
// anti-aliased smooth variation" instruction), each already snapped to
// its own coarse grid cell by buildGrainSpecks above. Cheap: a plain
// `specks.length`-call loop of fillRect, no gradients/blur/shadow —
// drawn fresh every frame since this project has no persistent/offscreen
// canvas layer to cache it on, same as every other per-frame decor pass
// in this file.
function drawGrain(ctx, specks, originX, originY, baseColor, cellSize) {
  ctx.save();
  specks.forEach((speck) => {
    ctx.fillStyle = shadeColor(baseColor, speck.shade * 22);
    ctx.globalAlpha = speck.alpha;
    ctx.fillRect(originX + speck.x, originY + speck.y, cellSize, cellSize);
  });
  ctx.restore();
}

// One shared scatter, reused by every terrain's own ground — the (x, y)
// positions are terrain-agnostic (just a grid of grain marks across the
// world), only the tint color passed to drawGrain() at render time
// differs per theme. Sized for the real MAP_WORLD_WIDTH x
// MAP_WORLD_HEIGHT play area; renderMapPreview() below draws this same
// layer pre-scaled along with everything else in its own transform, so
// it still lines up correctly at preview size.
const GROUND_GRAIN_SPECKS = buildGrainSpecks(280, MAP_WORLD_WIDTH, MAP_WORLD_HEIGHT, 3, 12.9898, 78.233, 45.164);

// ---------------------------------------------------------------------------
// Terrain: Archery Range (new built-in map — direct new-direction request,
// relayed from the peer session, replacing the earlier "Alchemy" secret-
// mode-select detour entirely): "instead for gamemodes they each have
// their own building... sandbox will just be archery and the map will
// look like an archery map." Sandbox is now reached only through its own
// dedicated Town-hub building (see drawTownArcheryStand/'start:archery'
// in game.js) rather than the ordinary map-select carousel, so this map
// is deliberately left OUT of MAP_TYPE_ORDER below — same "own-building-
// only" treatment The Hollow/Blizzard Events already get. A bright, open
// grass clearing (deliberately lighter than Deep Forest's own dark
// canopy green — a real archery range is an open field, not dense
// woods), ringed by a few trees rather than filled with them.
// ---------------------------------------------------------------------------

const ARCHERY_TARGET = { x: 860, y: 320, size: 46, radius: 56 };

const ARCHERY_SPAWN_EDGE = { x1: -10, y1: 60, x2: -10, y2: 580 };

// Hay bales — a short, nearly-round capsule (length only ~2.3x its own
// radius, vs. a fallen log's much longer/thinner proportions) so the
// same {x1,y1,x2,y2,radius} obstacle shape every open-field map already
// uses still reads as a squat round bale rather than a log reskinned.
const ARCHERY_HAY_BALES = [
  { x1: 110, y1: 100, x2: 190, y2: 100, radius: 26 },
  { x1: 440, y1: 70, x2: 500, y2: 70, radius: 24 },
  { x1: 140, y1: 330, x2: 210, y2: 330, radius: 26 },
  { x1: 380, y1: 230, x2: 440, y2: 230, radius: 24 },
  { x1: 310, y1: 500, x2: 380, y2: 500, radius: 26 },
  { x1: 610, y1: 520, x2: 670, y2: 520, radius: 24 },
];

// Reference-photo follow-up (peer-relayed): the user shared a real
// outdoor archery field photo and wants this map to look like it — an
// open field with a long ROW of many standard circular targets lined up
// across the back, backed by a tree line. Purely visual (the peer's own
// words: "doesn't need to change the open-field pathing/obstacle logic
// underneath, just what's drawn") — ARCHERY_TARGET above is untouched
// and still the one real, functional goal (its exact x/y/size/radius are
// wired into enemy pathing/attack detection); these are everything else
// in the row around it, decoration only. The 7 slots (6 here + the real
// goal) are evenly spaced top-to-bottom at this same back-edge x so the
// real goal sits seamlessly in the row rather than looking like a
// special case — y = 60, 146.67, 233.33, [320, the real goal], 406.67,
// 493.33, 580 (every 86.67px). Mostly standard faces with a couple of
// solid black/gold ones mixed in for variety, matching a real
// tournament field's own mix of face styles down the line.
const ARCHERY_DECORATIVE_TARGETS = [
  { x: 900, y: 60, size: 46, faceStyle: 'standard' },
  { x: 900, y: 146.67, size: 46, faceStyle: 'standard' },
  { x: 900, y: 233.33, size: 46, faceStyle: 'black' },
  { x: 900, y: 406.67, size: 46, faceStyle: 'standard' },
  { x: 900, y: 493.33, size: 46, faceStyle: 'gold' },
  { x: 900, y: 580, size: 46, faceStyle: 'standard' },
];

const ARCHERY_DECOR = {
  target: ARCHERY_TARGET,
  decorativeTargets: ARCHERY_DECORATIVE_TARGETS,
  bales: ARCHERY_HAY_BALES,
  // A tree line around the field's edges — reads as a clearing bounded
  // by woods rather than a forest with trees removed. The back edge
  // (x ~ 915-925, just behind the target row above) got several more
  // entries filling the gaps between the row's own y-slots, so the
  // targets now read as backed by a continuous tree line (the
  // reference photo's own "tree line along the back horizon") rather
  // than just the 2 corner trees that were there before.
  trees: [
    { x: 40, y: 60, r: 24 }, { x: 40, y: 320, r: 26 }, { x: 40, y: 580, r: 24 },
    { x: 480, y: 20, r: 20 }, { x: 480, y: 610, r: 20 },
    { x: 900, y: 60, r: 22 }, { x: 900, y: 580, r: 26 },
    { x: 925, y: 103, r: 18 }, { x: 925, y: 190, r: 20 }, { x: 925, y: 277, r: 18 },
    { x: 925, y: 363, r: 20 }, { x: 925, y: 450, r: 18 }, { x: 925, y: 537, r: 20 },
  ],
  grassTufts: [
    { x: 150, y: 110 }, { x: 260, y: 230 }, { x: 460, y: 260 }, { x: 560, y: 340 },
    { x: 700, y: 540 }, { x: 830, y: 220 }, { x: 70, y: 420 }, { x: 320, y: 410 },
    { x: 600, y: 120 }, { x: 870, y: 480 }, { x: 200, y: 500 }, { x: 740, y: 260 },
  ],
};

// A hay bale obstacle — same capsule collision/art technique
// drawFallenLog (Deep Forest, above) uses, just painted as straw rather
// than wood: a gold fill, a few curved twine ties wrapped around the
// bale's own rounded cross-section (rather than straight bark-tick
// lines, since a real bale's ties follow its curve), and a couple of
// loose straw-grain strokes for texture.
function drawHayBale(ctx, obstacle) {
  const { x1, y1, x2, y2, radius } = obstacle;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  ctx.fillStyle = '#c9a227';
  ctx.beginPath();
  ctx.moveTo(-length / 2, -radius);
  ctx.lineTo(length / 2, -radius);
  ctx.arc(length / 2, 0, radius, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(-length / 2, radius);
  ctx.arc(-length / 2, 0, radius, Math.PI / 2, -Math.PI / 2);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#7a5a1e';
  ctx.lineWidth = Math.max(1.5, radius * 0.12);
  [-length * 0.28, 0, length * 0.28].forEach((tx) => {
    ctx.beginPath();
    ctx.ellipse(tx, 0, radius * 0.22, radius, 0, 0, Math.PI * 2);
    ctx.stroke();
  });

  ctx.strokeStyle = shadeColor('#c9a227', -18);
  ctx.lineWidth = Math.max(1, radius * 0.08);
  for (let i = 0; i < 4; i += 1) {
    const tx = -length / 2 + (i / 3) * length;
    ctx.beginPath();
    ctx.moveTo(tx, -radius * 0.6);
    ctx.lineTo(tx + radius * 0.3, radius * 0.6);
    ctx.stroke();
  }

  applyBlobShading(ctx, 0, 0, Math.max(length / 2, radius));
  ctx.restore();
}

// Reference-photo follow-up (peer-relayed, visual-only — see
// ARCHERY_DECORATIVE_TARGETS' own comment below): real tournament fields
// mix in a couple of solid-color "boss" target faces (all-black, all-
// gold) alongside the standard white/black/blue/red/gold face for
// variety down the line. `faceStyle` picks which; every other part of
// the target (stand, backing, arrows) is identical regardless.
const ARCHERY_TARGET_FACE_STYLES = {
  standard: ['#f4f4f4', '#2a2a2a', '#2f7a9c', '#c23b2e', '#ffcc33'],
  black: ['#2a2a2a', '#2a2a2a', '#2a2a2a', '#2a2a2a', '#2a2a2a'],
  gold: ['#ffcc33', '#ffcc33', '#ffcc33', '#ffcc33', '#ffcc33'],
};

// The goal structure: a standard 5-ring archery target (white/black/
// blue/red/gold, outside in, the real World Archery color order) on a
// 3-legged wooden stand, with a couple of arrows stuck in the face — the
// thing enemies are attacking, so it reads as an active, defended range
// rather than a plain prop, same "goal reads as inhabited" role
// drawForestCabin's own lit doorway plays for Deep Forest. Also reused
// as-is for every purely-decorative target in the background row
// (ARCHERY_DECORATIVE_TARGETS) — a real field is lined with many
// individually-used targets, not one special one and a row of blanks, so
// the same stand+face+arrows art applies to all of them; only
// `faceStyle` (standard/black/gold) ever varies between them.
function drawArcheryTarget(ctx, x, y, size, faceStyle = 'standard') {
  ctx.save();
  const faceY = y - size * 0.15;

  ctx.strokeStyle = '#5a3c22';
  ctx.lineWidth = Math.max(2, size * 0.07);
  ctx.lineCap = 'round';
  [-0.5, 0, 0.5].forEach((dx) => {
    ctx.beginPath();
    ctx.moveTo(x, y - size * 0.15);
    ctx.lineTo(x + dx * size * 0.9, y + size * 0.75);
    ctx.stroke();
  });

  ctx.fillStyle = '#d8c389';
  ctx.beginPath();
  ctx.arc(x, faceY, size * 0.72, 0, Math.PI * 2);
  ctx.fill();

  const ringColors = ARCHERY_TARGET_FACE_STYLES[faceStyle] || ARCHERY_TARGET_FACE_STYLES.standard;
  ringColors.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, faceY, size * 0.68 * (1 - i / ringColors.length), 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.strokeStyle = '#3a2a1a';
  ctx.lineWidth = Math.max(1.5, size * 0.05);
  [[-0.18, -0.1], [0.12, 0.05]].forEach(([dx, dy]) => {
    const ax = x + dx * size;
    const ay = faceY + dy * size;
    ctx.beginPath();
    ctx.moveTo(ax - size * 0.3, ay + size * 0.4);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.fillStyle = '#c23b2e';
    ctx.beginPath();
    ctx.moveTo(ax - size * 0.32, ay + size * 0.44);
    ctx.lineTo(ax - size * 0.22, ay + size * 0.36);
    ctx.lineTo(ax - size * 0.28, ay + size * 0.52);
    ctx.closePath();
    ctx.fill();
  });

  applyBlobShading(ctx, x, faceY, size * 0.68);
  ctx.restore();
}

function renderArcheryDecor(ctx, decor) {
  decor.grassTufts.forEach((tuft) => drawGrassTuft(ctx, tuft.x, tuft.y));
  decor.trees.forEach((tree) => drawMapTree(ctx, tree.x, tree.y, tree.r));
  if (decor.bales) decor.bales.forEach((bale) => drawHayBale(ctx, bale));
  // Decorative row drawn before the real goal (so the real one — always
  // drawn last — never gets visually buried under a neighbor if two ever
  // sat close enough to overlap).
  if (decor.decorativeTargets) {
    decor.decorativeTargets.forEach((target) =>
      drawArcheryTarget(ctx, target.x, target.y, target.size, target.faceStyle)
    );
  }
  if (decor.target) drawArcheryTarget(ctx, decor.target.x, decor.target.y, decor.target.size);
}

// ---------------------------------------------------------------------------
// Terrain theme registry — each theme owns a background color plus a decor
// renderer taking that map's own `decor` object. renderMap()/
// renderMapPreview() below both dispatch through this rather than
// special-casing map ids.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Terrain: Sand Castle (direct request: "get rid of all the enemies and
// replace them with the water, like water TD" -- the single built-in map
// now that every other biome has been retired, replacing the old roster of
// Deep Forest/Marshland/Savanah/Whirlpool/Tundra/Volcanic/Caves/Deep Sea/the
// 2 Events entirely). A sand-castle fortress sits on a sand mound at the
// back of an open beach; the Tide roster's own water enemies (enemies.js)
// approach across the sand and leak health away, visualized here as the
// castle's own scattered loot (bracelets/shells/bottle caps) visibly
// disappearing as playerHealth drops.
//
// The user's own 2 reference images (the castle itself: 3 crenellated
// turrets, a taller center tower with its own pointed roof/small arched
// doorway/red flag, a larger arched doorway at the base, on an irregular
// sand mound -- and a rippled tan/beige sand-dune texture) couldn't be read
// as files this turn -- a harness limitation with mid-conversation image
// attachments, confirmed by repeated failed lookups -- so both the castle
// and the ground texture below are this assistant's own procedural
// interpretation of the DESCRIBED look, same "ship the logic now, swap in
// the real art later" convention Crab's own tier sprites started with. The
// starfish scatter below (direct follow-up: "add random starfish around
// using these sprites") is procedural for the same reason -- not yet the
// user's own uploaded sprite sheet.
// ---------------------------------------------------------------------------

const SAND_CASTLE_GOAL = { x: 860, y: 320, size: 60, radius: 70 };

const SAND_CASTLE_SPAWN_EDGE = { x1: -10, y1: 60, x2: -10, y2: 580 };

// The flood's own stream bed (direct request: "make the water follow a
// stream that eventually connects to the sand castle") -- a winding
// polyline from the spawn edge to the castle, read by flood.js's
// buildFloodTerrain() to carve a shallow channel into the flood's own
// terrain heightmap (lower ground along this line, rising away from it),
// so water naturally pools and flows along this path under real
// downhill-flow rules rather than needing a hand-tuned "bias toward the
// goal" hack. Winds through the open middle band of the beach (y
// 250-350ish) so it reads as a real meander and doesn't cut straight
// through SAND_CASTLE_DRIFTWOOD's own clusters near the top/bottom edges.
//
// Direct report: "way too narrow now and too zigzaggy" -- this used to
// alternate direction every ~160px (7 points, 5 bends) which read as a
// tight zigzag rather than a real river meander, especially now that
// FLOOD_CHANNEL_WIDTH (below) is wider -- a wide channel snapping
// direction every 160px looked more like a chain of diamonds than a
// sweeping curve. Down to 2 broad bends over the same span instead.
const SAND_CASTLE_STREAM = [
  { x: 0, y: 300 },
  { x: 280, y: 210 },
  { x: 560, y: 390 },
  { x: SAND_CASTLE_GOAL.x, y: SAND_CASTLE_GOAL.y },
];

// A few driftwood "logs" (same capsule obstacle shape every open-field map
// already used) scattered on the approach, so the beach isn't completely
// featureless -- enemies route around them exactly like every other map's
// obstacles.
const SAND_CASTLE_DRIFTWOOD = [
  { x1: 260, y1: 140, x2: 330, y2: 150, radius: 14 },
  { x1: 180, y1: 420, x2: 250, y2: 440, radius: 13 },
  { x1: 480, y1: 500, x2: 540, y2: 515, radius: 12 },
  { x1: 520, y1: 110, x2: 460, y2: 95, radius: 12 },
];

// Deterministic sine-hash scatter, same technique buildGrainSpecks above
// uses -- pure decoration, must NOT touch the game's own seeded random()
// (random.js), or the beach would shift look on every ?seed=-reproduced
// run. `pick` is a second independent [0,1) value per point (varied size/
// color/rotation) so callers don't need their own separate hash pass.
function buildSandCastleScatter(count, seedX, seedY, seedPick) {
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const hashX = Math.sin(i * seedX) * 43758.5453;
    const hashY = Math.sin(i * seedY) * 12543.123;
    const hashPick = Math.sin(i * seedPick) * 7853.102;
    points.push({
      x: 40 + (hashX - Math.floor(hashX)) * (MAP_WORLD_WIDTH - 80),
      y: 40 + (hashY - Math.floor(hashY)) * (MAP_WORLD_HEIGHT - 80),
      pick: hashPick - Math.floor(hashPick),
    });
  }
  return points;
}

// Random starfish scatter (direct follow-up request: "add random starfish
// around using these sprites") -- colors sampled from the user's own
// reference sheet (a grid of ~24 small pixel-art starfish in varied bright
// colors: cyan, salmon/pink, yellow-green, orange, purple, teal, gold), 14
// of them scattered across the open sand.
const SAND_CASTLE_STARFISH_COLORS = ['#2fb8c9', '#e8738a', '#b7cf3e', '#f0902f', '#9a5fc9', '#3ecf9e', '#e8b43a'];
// Real starfish sprites (pixelated from the user's own reference photo via
// scripts/pixelate.py), same order as SAND_CASTLE_STARFISH_COLORS above so
// a given scatter point's color index and sprite index always agree --
// 'color' is kept as the fallback drawMapStarfishSprite() below draws
// whenever a sprite isn't loaded yet.
const SAND_CASTLE_STARFISH_SPRITE_KEYS = [
  'decor-starfish-1', 'decor-starfish-2', 'decor-starfish-3', 'decor-starfish-4',
  'decor-starfish-5', 'decor-starfish-6', 'decor-starfish-7',
];
const SAND_CASTLE_STARFISH = buildSandCastleScatter(14, 19.11, 71.84, 53.27).map((point) => {
  const colorIndex = Math.floor(point.pick * 97) % SAND_CASTLE_STARFISH_COLORS.length;
  return {
    x: point.x,
    y: point.y,
    size: 8 + point.pick * 7,
    color: SAND_CASTLE_STARFISH_COLORS[colorIndex],
    spriteKey: SAND_CASTLE_STARFISH_SPRITE_KEYS[colorIndex],
    rotation: point.pick * Math.PI * 2,
  };
});

// Background dune-ripple texture (direct request: "this should be the sand
// texture" -- a rippled tan/beige dune surface). Same sine-hash
// deterministic scatter as the starfish above, drawn first so everything
// else layers on top of it.
const SAND_CASTLE_RIPPLES = buildSandCastleScatter(60, 7.231, 91.73, 3.91).map((point) => ({
  x: point.x,
  y: point.y,
  width: 30 + point.pick * 50,
}));

// Loot scattered around the castle base (direct design: visualize
// playerHealth, read live each frame in renderSandCastleDecor below, as
// treasure that's visibly BEEN STOLEN as health drops rather than a
// separate health bar element) -- bracelets, shells, and bottle caps, a
// fixed set of slots that disappear outside-in as playerHealth falls, so
// the castle's own hoard visibly empties out as the tide wins ground.
const SAND_CASTLE_LOOT = [
  { x: 770, y: 380, kind: 'bracelet', color: '#ffd54f' },
  { x: 940, y: 375, kind: 'shell', color: '#f3b2c0' },
  { x: 800, y: 260, kind: 'bottlecap', color: '#8bd8d0' },
  { x: 930, y: 270, kind: 'bracelet', color: '#c9a227' },
  { x: 740, y: 320, kind: 'shell', color: '#f7e6c4' },
  { x: 970, y: 320, kind: 'bottlecap', color: '#e67e52' },
];

function drawDriftwood(ctx, obstacle) {
  const { x1, y1, x2, y2, radius } = obstacle;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  ctx.fillStyle = '#a88868';
  ctx.beginPath();
  ctx.moveTo(-length / 2, -radius);
  ctx.lineTo(length / 2, -radius);
  ctx.arc(length / 2, 0, radius, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(-length / 2, radius);
  ctx.arc(-length / 2, 0, radius, Math.PI / 2, -Math.PI / 2);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = shadeColor('#a88868', -22);
  ctx.lineWidth = Math.max(1, radius * 0.2);
  for (let i = 0; i < 3; i += 1) {
    const tx = -length / 2 + (i / 2) * length;
    ctx.beginPath();
    ctx.moveTo(tx, -radius * 0.7);
    ctx.lineTo(tx, radius * 0.7);
    ctx.stroke();
  }

  applyBlobShading(ctx, 0, 0, Math.max(length / 2, radius));
  ctx.restore();
}

function drawSandRipple(ctx, x, y, width, tint) {
  ctx.save();
  ctx.strokeStyle = tint;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - width / 2, y);
  ctx.quadraticCurveTo(x, y - 5, x + width / 2, y);
  ctx.stroke();
  ctx.restore();
}

function drawMapStarfish(ctx, x, y, size, color, rotation) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 5; i += 1) {
    const outerAngle = (i / 5) * Math.PI * 2 - Math.PI / 2;
    const innerAngle = outerAngle + Math.PI / 5;
    const ox = Math.cos(outerAngle) * size;
    const oy = Math.sin(outerAngle) * size;
    const ix = Math.cos(innerAngle) * size * 0.42;
    const iy = Math.sin(innerAngle) * size * 0.42;
    if (i === 0) ctx.moveTo(ox, oy);
    else ctx.lineTo(ox, oy);
    ctx.lineTo(ix, iy);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = shadeColor(color, -25);
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Real-sprite starfish (replaces the flat procedural shape above wherever
// its own sprite has loaded) -- rotation isn't something
// drawCenteredSpriteNatural itself knows how to do, so it's applied the
// same way drawDriftwood/drawTownSignpost already rotate a sprite: a
// ctx.translate/rotate around the origin before drawing at (0, 0).
// Falls back to the plain vector star (same call, same args) the instant
// a sprite isn't ready, so nothing ever renders blank.
function drawMapStarfishSprite(ctx, x, y, size, spriteKey, color, rotation) {
  if (!isSpriteReady(spriteKey)) {
    drawMapStarfish(ctx, x, y, size, color, rotation);
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  drawCenteredSpriteNatural(ctx, spriteKey, 0, 0, size * 2.2, true);
  ctx.restore();
}

// One loot slot's own draw -- 3 simplified flat shapes (a ring, a fanned
// shell, a small disc) rather than bespoke art per kind: legible at this
// map's small decor scale, same "flat shape reads fine" precedent
// drawFallbackCircle (enemies.js) already established for the water
// enemies.
function drawLootPiece(ctx, x, y, kind, color) {
  ctx.save();
  if (kind === 'bracelet') {
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'shell') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - 9);
    for (let i = -2; i <= 2; i += 1) {
      ctx.lineTo(x + i * 4, y + 7);
    }
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shadeColor(color, -30);
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// Direct follow-up: "please use the new sandcastle sprite for the end" --
// raw_assets/sandcastle.png pixelated into sprites/terrain/sand-castle.png
// (SPRITE_MANIFEST, sprites.js) replaces the procedural placeholder below.
// Same "sprite first, fall back to the hand-drawn version while it's
// still loading" pattern as every other sprite in this file -- the
// ground shadow ellipse stays either way, drawn first so the sprite
// photo-composites onto it the same way the procedural castle's own base
// always has. Original reference-image comment, now describing the
// fallback only: a sand mound base, 2 flanking crenellated turrets, a
// smaller crenellated turret tucked behind center, a taller center tower
// with its own conical roof/small arched doorway/red flag, and one larger
// arched doorway at the base. Procedural placeholder -- every proportion
// below is this assistant's own judgment call, not measured off the
// reference.
function drawSandCastle(ctx, x, y, size, time = 0) {
  const sandShadow = shadeColor('#d9c192', -18);
  const stone = '#cdb27e';
  const stoneShadow = shadeColor(stone, -24);

  ctx.save();

  ctx.fillStyle = sandShadow;
  ctx.beginPath();
  ctx.ellipse(x, y + size * 0.55, size * 1.25, size * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isSpriteReady('sandCastle')) {
    drawSpriteBottomAnchored(ctx, 'sandCastle', x, y + size * 0.55, size * 2.2, true);
    ctx.restore();
    return;
  }

  const drawTurret = (tx, ty, theight, twidth) => {
    ctx.fillStyle = stone;
    ctx.fillRect(tx - twidth / 2, ty - theight, twidth, theight);
    const teeth = 4;
    for (let i = 0; i < teeth; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? stone : stoneShadow;
      ctx.fillRect(tx - twidth / 2 + (i * twidth) / teeth, ty - theight - twidth * 0.22, twidth / teeth, twidth * 0.22);
    }
    applyBlobShading(ctx, tx, ty - theight / 2, twidth * 0.8);
  };

  // 3 crenellated turrets: 2 flanking, 1 smaller one tucked behind center.
  drawTurret(x - size * 0.55, y + size * 0.1, size * 0.75, size * 0.34);
  drawTurret(x + size * 0.55, y + size * 0.1, size * 0.75, size * 0.34);
  drawTurret(x, y - size * 0.15, size * 0.5, size * 0.26);

  // The taller center tower, its own conical roof, small doorway, flag.
  const towerW = size * 0.42;
  const towerH = size * 1.2;
  const towerX = x;
  const towerY = y + size * 0.18;
  ctx.fillStyle = stone;
  ctx.fillRect(towerX - towerW / 2, towerY - towerH, towerW, towerH);
  applyBlobShading(ctx, towerX, towerY - towerH / 2, towerW * 0.9);

  ctx.fillStyle = '#b5472e';
  ctx.beginPath();
  ctx.moveTo(towerX - towerW * 0.65, towerY - towerH);
  ctx.lineTo(towerX + towerW * 0.65, towerY - towerH);
  ctx.lineTo(towerX, towerY - towerH - size * 0.55);
  ctx.closePath();
  ctx.fill();

  const flagWave = Math.sin(time * 2) * size * 0.08;
  ctx.strokeStyle = '#5a3c22';
  ctx.lineWidth = Math.max(1.5, size * 0.03);
  ctx.beginPath();
  ctx.moveTo(towerX, towerY - towerH - size * 0.55);
  ctx.lineTo(towerX, towerY - towerH - size * 0.8);
  ctx.stroke();
  ctx.fillStyle = '#d6372a';
  ctx.beginPath();
  ctx.moveTo(towerX, towerY - towerH - size * 0.8);
  ctx.lineTo(towerX + size * 0.26 + flagWave, towerY - towerH - size * 0.74);
  ctx.lineTo(towerX, towerY - towerH - size * 0.66);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = sandShadow;
  ctx.beginPath();
  ctx.arc(towerX, towerY - towerH * 0.28, towerW * 0.3, Math.PI, 0);
  ctx.lineTo(towerX + towerW * 0.3, towerY);
  ctx.lineTo(towerX - towerW * 0.3, towerY);
  ctx.closePath();
  ctx.fill();

  // The larger base-center arched doorway.
  const doorW = size * 0.5;
  const doorH = size * 0.55;
  ctx.fillStyle = sandShadow;
  ctx.beginPath();
  ctx.arc(x, y + size * 0.55 - doorH, doorW / 2, Math.PI, 0);
  ctx.lineTo(x + doorW / 2, y + size * 0.55);
  ctx.lineTo(x - doorW / 2, y + size * 0.55);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function renderSandCastleDecor(ctx, decor, time = 0) {
  decor.ripples.forEach((ripple) => drawSandRipple(ctx, ripple.x, ripple.y, ripple.width, 'rgba(154, 122, 74, 0.35)'));
  decor.starfish.forEach((star) => drawMapStarfishSprite(ctx, star.x, star.y, star.size, star.spriteKey, star.color, star.rotation));
  decor.driftwood.forEach((log) => drawDriftwood(ctx, log));

  // Castle's own hoard, visualized as playerHealth itself (direct design:
  // "splashing at the castle" should visibly cost the castle something) --
  // a healthy run shows every loot slot; as playerHealth falls, slots
  // disappear outside-in (index order, not random) so the loss reads as
  // steady erosion rather than a flicker. playerHealth/PLAYER_STARTING_
  // HEALTH are plain globals declared in game.js (loaded after this
  // file), read here at RENDER time, long after both scripts have
  // finished loading -- same cross-file-global pattern MAP_PATHS/MAP_GOAL
  // already rely on (see this file's own header comment).
  const healthRatio = Math.max(0, playerHealth / PLAYER_STARTING_HEALTH);
  const visibleLootCount = Math.round(decor.loot.length * healthRatio);
  decor.loot.slice(0, visibleLootCount).forEach((piece) => drawLootPiece(ctx, piece.x, piece.y, piece.kind, piece.color));

  if (decor.goal) drawSandCastle(ctx, decor.goal.x, decor.goal.y, decor.goal.size, time);
}

// Direct report (comparing the real game against water-lab's own editor
// side by side): "get rid of the textures in the real levels, just use
// the color scheme of the editor... we can fix that [decoration] later."
// A deliberately stripped-down pass for the flood maps specifically --
// same castle/loot (the actual goal/game-state, not surface decoration)
// but no sand photo texture, no grain, and no driftwood/starfish/ripple
// scatter, so the terrain+water rendering itself is what's being judged
// right now. renderSandCastleDecor/renderSandCastleBackground above are
// untouched for any other mode that still wants the full decorated look.
function renderFloodCleanDecor(ctx, decor, time = 0) {
  // Driftwood stays drawn -- unlike starfish/ripples it's not pure
  // decoration, it's also a physical flood obstacle (MAP_OBSTACLES,
  // isPointInObstacle); drawing it is what makes "the water flows around
  // it" actually readable instead of an unexplained dimple in the water.
  decor.driftwood.forEach((log) => drawDriftwood(ctx, log));

  const healthRatio = Math.max(0, playerHealth / PLAYER_STARTING_HEALTH);
  const visibleLootCount = Math.round(decor.loot.length * healthRatio);
  decor.loot.slice(0, visibleLootCount).forEach((piece) => drawLootPiece(ctx, piece.x, piece.y, piece.kind, piece.color));
  if (decor.goal) drawSandCastle(ctx, decor.goal.x, decor.goal.y, decor.goal.size, time);
}

function renderFloodCleanBackground(ctx, width, height) {
  ctx.fillStyle = TERRAIN_THEMES.sandCastleFlood.background;
  ctx.fillRect(0, 0, width, height);
}

const SAND_CASTLE_DECOR = {
  goal: SAND_CASTLE_GOAL,
  driftwood: SAND_CASTLE_DRIFTWOOD,
  starfish: SAND_CASTLE_STARFISH,
  ripples: SAND_CASTLE_RIPPLES,
  loot: SAND_CASTLE_LOOT,
};

// ---------------------------------------------------------------------------
// Serpentine Cove -- direct request: "create a new map with these water
// physics, part of the real game." Reuses Sand Castle's entire flood
// mechanic, rendering theme, and decor system as-is (buildFloodTerrain()
// in flood.js already carves its channel from whatever `stream` polyline
// the ACTIVE map provides, and renderSandCastleDecor() already draws
// purely from a map's own `decor` object -- neither one is Sand-Castle-
// specific despite the name). What's actually new is the one thing that
// changes how the water itself plays: a long, switchbacked stream instead
// of one gentle lengthwise meander, so the flood has to fill each hairpin
// bend before it crests into the next one, rather than spreading along a
// single straight-ish lane -- the same kind of winding shape water-lab's
// own river/canyon presets explore, now actually in a playable level.
// ---------------------------------------------------------------------------

const SERPENTINE_COVE_GOAL = { x: 860, y: 480, size: 60, radius: 70 };

const SERPENTINE_COVE_SPAWN_EDGE = { x1: -10, y1: 60, x2: -10, y2: 580 };

// 4 hairpin bends top-to-bottom-to-top-to-bottom before reaching the
// castle, instead of Sand Castle's single shallow wave -- each bend's
// inside corner is where water pools deepest while the outer bank stays
// dry, the one dynamic a single-meander stream never shows off.
const SERPENTINE_COVE_STREAM = [
  { x: 0, y: 320 },
  { x: 150, y: 150 },
  { x: 300, y: 170 },
  { x: 360, y: 470 },
  { x: 520, y: 460 },
  { x: 580, y: 160 },
  { x: 740, y: 150 },
  { x: 800, y: 420 },
  { x: SERPENTINE_COVE_GOAL.x, y: SERPENTINE_COVE_GOAL.y },
];

// Driftwood parked on each hairpin's outer bank (clear of the channel
// itself), same capsule shape/role as SAND_CASTLE_DRIFTWOOD.
const SERPENTINE_COVE_DRIFTWOOD = [
  { x1: 250, y1: 55, x2: 310, y2: 65, radius: 13 },
  { x1: 420, y1: 565, x2: 480, y2: 580, radius: 13 },
  { x1: 645, y1: 55, x2: 705, y2: 45, radius: 12 },
  { x1: 885, y1: 580, x2: 935, y2: 565, radius: 12 },
];

// Same deterministic scatter as Sand Castle's own starfish/ripples, just
// different seed triples so the two maps don't look like carbon copies.
const SERPENTINE_COVE_STARFISH = buildSandCastleScatter(14, 33.71, 59.13, 21.37).map((point) => {
  const colorIndex = Math.floor(point.pick * 97) % SAND_CASTLE_STARFISH_COLORS.length;
  return {
    x: point.x,
    y: point.y,
    size: 8 + point.pick * 7,
    color: SAND_CASTLE_STARFISH_COLORS[colorIndex],
    spriteKey: SAND_CASTLE_STARFISH_SPRITE_KEYS[colorIndex],
    rotation: point.pick * Math.PI * 2,
  };
});

const SERPENTINE_COVE_RIPPLES = buildSandCastleScatter(60, 17.91, 44.27, 8.53).map((point) => ({
  x: point.x,
  y: point.y,
  width: 30 + point.pick * 50,
}));

const SERPENTINE_COVE_LOOT = [
  { x: 770, y: 510, kind: 'bracelet', color: '#ffd54f' },
  { x: 940, y: 505, kind: 'shell', color: '#f3b2c0' },
  { x: 800, y: 420, kind: 'bottlecap', color: '#8bd8d0' },
  { x: 930, y: 430, kind: 'bracelet', color: '#c9a227' },
  { x: 740, y: 460, kind: 'shell', color: '#f7e6c4' },
  { x: 970, y: 460, kind: 'bottlecap', color: '#e67e52' },
];

const SERPENTINE_COVE_DECOR = {
  goal: SERPENTINE_COVE_GOAL,
  driftwood: SERPENTINE_COVE_DRIFTWOOD,
  starfish: SERPENTINE_COVE_STARFISH,
  ripples: SERPENTINE_COVE_RIPPLES,
  loot: SERPENTINE_COVE_LOOT,
};

// ---------------------------------------------------------------------------
// River Bend -- a showcase map built to prove out the clean flood-terrain
// rendering + faster flow: one big, dramatic hairpin bend (not several
// small switchbacks like Serpentine Cove) with a couple of driftwood
// obstacles sitting IN the channel for the water to visibly flow around,
// while staying contained within its own banks despite the faster
// FLOOD_GLOBAL_TILT (flood.js) and the obstacles' local blockage.
// ---------------------------------------------------------------------------

const RIVER_BEND_GOAL = { x: 240, y: 580, size: 60, radius: 70 };

const RIVER_BEND_SPAWN_EDGE = { x1: -10, y1: 40, x2: -10, y2: 220 };

// Direct report (first attempt): a closed hexagon-ish loop reads as a
// maze, not "a big, dramatic bend." Redrawn as one true open C -- enters
// top-left, sweeps right then down the right side, then back left along
// the bottom to a goal placed bottom-LEFT (not looping back toward the
// entry), so the path never has to double back near itself at all; the
// top leg (y~100-120) and bottom leg (y~560-600) are 400+ px apart.
const RIVER_BEND_STREAM = [
  { x: 0, y: 120 },
  { x: 450, y: 100 },
  { x: 750, y: 220 },
  { x: 820, y: 430 },
  { x: 700, y: 580 },
  { x: 450, y: 600 },
  { x: RIVER_BEND_GOAL.x, y: RIVER_BEND_GOAL.y },
];

// Two logs sitting right in the channel (not parked on a dry bank like
// every other map's own driftwood) -- one on the right-side bend, one on
// the bottom stretch, each offset to one side of the stream's own
// centerline so there's clearly more open channel on one side than the
// other, same way a real river splits around a snag.
const RIVER_BEND_DRIFTWOOD = [
  { x1: 775, y1: 300, x2: 810, y2: 335, radius: 14 },
  { x1: 570, y1: 570, x2: 605, y2: 595, radius: 13 },
];

const RIVER_BEND_STARFISH = buildSandCastleScatter(10, 41.17, 67.31, 12.59).map((point) => {
  const colorIndex = Math.floor(point.pick * 97) % SAND_CASTLE_STARFISH_COLORS.length;
  return {
    x: point.x,
    y: point.y,
    size: 8 + point.pick * 7,
    color: SAND_CASTLE_STARFISH_COLORS[colorIndex],
    spriteKey: SAND_CASTLE_STARFISH_SPRITE_KEYS[colorIndex],
    rotation: point.pick * Math.PI * 2,
  };
});

const RIVER_BEND_RIPPLES = buildSandCastleScatter(40, 9.47, 51.83, 19.71).map((point) => ({
  x: point.x,
  y: point.y,
  width: 30 + point.pick * 50,
}));

const RIVER_BEND_LOOT = [
  { x: 180, y: 510, kind: 'bracelet', color: '#ffd54f' },
  { x: 300, y: 540, kind: 'shell', color: '#f3b2c0' },
  { x: 320, y: 630, kind: 'bottlecap', color: '#8bd8d0' },
  { x: 180, y: 640, kind: 'bracelet', color: '#c9a227' },
];

const RIVER_BEND_DECOR = {
  goal: RIVER_BEND_GOAL,
  driftwood: RIVER_BEND_DRIFTWOOD,
  starfish: RIVER_BEND_STARFISH,
  ripples: RIVER_BEND_RIPPLES,
  loot: RIVER_BEND_LOOT,
};

// ---------------------------------------------------------------------------
// Terrain theme registry — each theme owns a background color plus a decor
// renderer taking that map's own `decor` object. renderMap()/
// renderMapPreview() below both dispatch through this rather than
// special-casing map ids.
// ---------------------------------------------------------------------------

// Direct report: "get rid of the textures in the real levels, just use
// the color scheme of the editor" (water-lab's own drawWaterTopology,
// water-lab/render.js -- a flat brown-for-land/grey-for-seafloor split,
// no photo texture). A mid-tone brown close to that ramp's low end, since
// Sand Castle/Serpentine Cove's dry ground sits at or near its own
// terrain's "sea level" already (see flood.js's own buildFloodTerrain).
const FLOOD_CLEAN_LAND_COLOR = '#8a6d45';

const TERRAIN_THEMES = {
  // Archery Range (Sandbox's own testing map, see its own section above).
  archery: { background: '#5c7356', renderDecor: renderArcheryDecor },
  // Sand Castle (the one real map now -- see its own section above).
  // Deliberately desaturated/overcast tan rather than a bright sunny
  // yellow, matching the user's own reference sand-texture image.
  sandCastle: { background: '#d9c192', renderDecor: renderSandCastleDecor, renderBackground: renderSandCastleBackground },
  // Direct report: "get rid of the textures in the real levels, just use
  // the color scheme of the editor" -- flat fill (no photo tile, no grain
  // pass -- skipGrain below), minimal decor (renderFloodCleanDecor above).
  // Both flood maps (Sand Castle, Serpentine Cove) point their own
  // `terrain` field at this instead of 'sandCastle' now; that theme entry
  // is untouched in case anything else still wants the fully decorated
  // look. Color is FLOOD_CLEAN_LAND_COLOR (flood.js) so the one dry-
  // ground color and the wet-channel/water colors it sits next to are
  // all tuned together in one place.
  sandCastleFlood: { background: FLOOD_CLEAN_LAND_COLOR, renderDecor: renderFloodCleanDecor, renderBackground: renderFloodCleanBackground, skipGrain: true },
};

// Tiled real-photo sand texture (pixelated via scripts/pixelate.py from the
// user's own reference photo), repeating as a ctx.createPattern rather than
// one single stretched image -- the source tile is small (64x64) and the
// world is much bigger, so a pattern is what keeps it looking like sand
// grain instead of one visibly blurred/stretched photo. Falls back to the
// theme's own flat background color (the same fillRect fillThemeBackground
// already does for every other theme) until the tile sprite has loaded.
function renderSandCastleBackground(ctx, width, height) {
  if (!isSpriteReady('terrain-sand-castle-tile')) {
    ctx.fillStyle = TERRAIN_THEMES.sandCastle.background;
    ctx.fillRect(0, 0, width, height);
    return;
  }
  const pattern = ctx.createPattern(spriteImages['terrain-sand-castle-tile'], 'repeat');
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
}

// Fills the world background for the active theme — a flat
// ctx.fillRect(theme.background) for every terrain. Shared by renderMap()
// and renderMapPreview() so both stay in sync without duplicating this
// dispatch.
function fillThemeBackground(ctx, theme, width, height) {
  if (theme.renderBackground) {
    theme.renderBackground(ctx, width, height);
  } else {
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, width, height);
  }
  // Pixel-grain texture pass: every terrain's own ground gets this same
  // grain layer, tinted off its own background color -- except a theme
  // that opts out (skipGrain), since "no decorative texture clutter" was
  // the explicit ask for the flood maps' own clean theme.
  if (!theme.skipGrain) drawGrain(ctx, GROUND_GRAIN_SPECKS, 0, 0, theme.background, 3);
}

// ---------------------------------------------------------------------------
// MAP_TYPES — the built-in maps. Only 2 now: Sand Castle (the one real map
// a round is ever played on) and Archery Range (Sandbox's own dedicated
// testing map, reached only through its own Town-hub building, never the
// normal play flow — see drawTownArcheryStand/'start:archery' in game.js).
// ---------------------------------------------------------------------------

const MAP_TYPES = {
  sandCastle: {
    id: 'sandCastle',
    name: 'Sand Castle',
    builtin: true,
    // Harmless unused placeholder, same "never actually drawn since
    // MAP_OPEN_FIELD skips the path-stroke step" convention every prior
    // open-field map's own kept fallback used.
    paths: [[
      { x: SAND_CASTLE_SPAWN_EDGE.x1, y: (SAND_CASTLE_SPAWN_EDGE.y1 + SAND_CASTLE_SPAWN_EDGE.y2) / 2 },
      { x: SAND_CASTLE_GOAL.x, y: SAND_CASTLE_GOAL.y },
    ]],
    pathWidth: 56,
    pathColors: { outline: '#9a7a4a', fill: '#d9c192' },
    terrain: 'sandCastleFlood',
    decor: SAND_CASTLE_DECOR,
    openField: true,
    goal: SAND_CASTLE_GOAL,
    obstacles: SAND_CASTLE_DRIFTWOOD,
    spawnEdge: SAND_CASTLE_SPAWN_EDGE,
    stream: SAND_CASTLE_STREAM,
  },
  serpentineCove: {
    id: 'serpentineCove',
    name: 'Serpentine Cove',
    builtin: true,
    // Same unused-placeholder convention as sandCastle's own `paths` --
    // MAP_OPEN_FIELD means this is never actually stroked/walked.
    paths: [[
      { x: SERPENTINE_COVE_SPAWN_EDGE.x1, y: (SERPENTINE_COVE_SPAWN_EDGE.y1 + SERPENTINE_COVE_SPAWN_EDGE.y2) / 2 },
      { x: SERPENTINE_COVE_GOAL.x, y: SERPENTINE_COVE_GOAL.y },
    ]],
    pathWidth: 56,
    pathColors: { outline: '#9a7a4a', fill: '#d9c192' },
    terrain: 'sandCastleFlood',
    decor: SERPENTINE_COVE_DECOR,
    openField: true,
    goal: SERPENTINE_COVE_GOAL,
    obstacles: SERPENTINE_COVE_DRIFTWOOD,
    spawnEdge: SERPENTINE_COVE_SPAWN_EDGE,
    stream: SERPENTINE_COVE_STREAM,
  },
  riverBend: {
    id: 'riverBend',
    name: 'River Bend',
    builtin: true,
    // Same unused-placeholder convention as the other flood maps' own
    // `paths` -- MAP_OPEN_FIELD means this is never actually stroked.
    paths: [[
      { x: RIVER_BEND_SPAWN_EDGE.x1, y: (RIVER_BEND_SPAWN_EDGE.y1 + RIVER_BEND_SPAWN_EDGE.y2) / 2 },
      { x: RIVER_BEND_GOAL.x, y: RIVER_BEND_GOAL.y },
    ]],
    pathWidth: 56,
    pathColors: { outline: '#9a7a4a', fill: '#d9c192' },
    terrain: 'sandCastleFlood',
    decor: RIVER_BEND_DECOR,
    openField: true,
    goal: RIVER_BEND_GOAL,
    obstacles: RIVER_BEND_DRIFTWOOD,
    spawnEdge: RIVER_BEND_SPAWN_EDGE,
    stream: RIVER_BEND_STREAM,
  },
  archeryRange: {
    id: 'archeryRange',
    name: 'Archery Range',
    builtin: true,
    paths: [[
      { x: ARCHERY_SPAWN_EDGE.x1, y: (ARCHERY_SPAWN_EDGE.y1 + ARCHERY_SPAWN_EDGE.y2) / 2 },
      { x: ARCHERY_TARGET.x, y: ARCHERY_TARGET.y },
    ]],
    pathWidth: 56,
    pathColors: { outline: '#7a5a1e', fill: '#c9a227' },
    terrain: 'archery',
    decor: ARCHERY_DECOR,
    openField: true,
    goal: ARCHERY_TARGET,
    obstacles: ARCHERY_HAY_BALES,
    spawnEdge: ARCHERY_SPAWN_EDGE,
  },
};

// Direct request: "create a new map with these water physics, part of the
// real game" added Serpentine Cove as a second entry here -- both now show
// up on the map-select screen (listAllMaps(), game.js). Archery Range stays
// out of this, same as it always was, reached only through its own
// Town-hub building.
const MAP_TYPE_ORDER = ['sandCastle', 'serpentineCove', 'riverBend'];

// ---------------------------------------------------------------------------
// Active-map state. MAP_PATHS/MAP_PATH_WIDTH are what every other file
// (enemies.js movement, towers.js root-trap placement, game.js's zombie
// backward walk, isPointOnPath below) actually reads — see the file header
// for why reassigning these bindings is the whole refactor. MAP_PATHS is an
// array of paths (each itself an array of {x,y} waypoints) rather than one
// flat array, so a map can have more than one — see Savanah. Every enemy
// instance remembers which path it was spawned onto (enemy.pathIndex,
// enemies.js) and reads MAP_PATHS[enemy.pathIndex] for its own movement;
// nothing that isn't an enemy needs to care which path is "active," since
// placement/root-traps/rendering all just iterate every path in MAP_PATHS.
// MAP_PATH_WAYPOINTS is kept as a back-compat alias for MAP_PATHS[0] — the
// game's two original single-path maps only ever had the one, so nothing
// that already read MAP_PATH_WAYPOINTS directly needed to change.
// ---------------------------------------------------------------------------

let activeMap = MAP_TYPES.sandCastle;
let MAP_PATHS = activeMap.paths;
let MAP_PATH_WAYPOINTS = MAP_PATHS[0];
let MAP_PATH_WIDTH = activeMap.pathWidth;
// Open-field rework: 4 more "read at call time, reassigned by
// setActiveMap()" bindings, same convention as the 3 above — MAP_OPEN_FIELD
// is what every other file checks before treating a map as open-field at
// all (enemies.js's createEnemyInstance/updateEnemies, game.js's tower-
// movement update and placement checks); MAP_GOAL/MAP_OBSTACLES/
// MAP_SPAWN_EDGE default to null/[]/null for every map that doesn't set
// them (every map except Deep Forest, for now), so nothing needs to
// special-case "this map has none of this" beyond that default.
let MAP_OPEN_FIELD = Boolean(activeMap.openField);
let MAP_GOAL = activeMap.goal || null;
let MAP_OBSTACLES = activeMap.obstacles || [];
let MAP_SPAWN_EDGE = activeMap.spawnEdge || null;
// Spawn-from-all-sides follow-up (Whirlpool): the list of edges an
// open-field enemy can actually spawn from, read by createEnemyInstance
// (enemies.js) instead of MAP_SPAWN_EDGE directly. Defaults to a
// 1-element array wrapping the map's own single `spawnEdge` for every
// map that doesn't set `spawnEdges` itself, so nothing about any other
// map's spawn behavior changes.
let MAP_SPAWN_EDGES = activeMap.spawnEdges || (activeMap.spawnEdge ? [activeMap.spawnEdge] : []);
// Island/rock placement surfaces follow-up (Whirlpool/Deep Sea, relayed
// from the peer session): MAP_ISLANDS is the list of placement-ENABLING
// capsule shapes (same {x1,y1,x2,y2,radius} shape every obstacle already
// uses, with x1===x2/y1===y2 so they read as plain circles — see
// isPointOnIsland()/the WHIRLPOOL_ISLANDS/DEEP_SEA_ISLANDS own comments
// below) a tower CAN be placed on. MAP_REQUIRES_LAND_PLACEMENT gates the
// new rule itself — only Whirlpool/Deep Sea set `requiresLandPlacement:
// true`, so every other map's own tower placement is completely
// unaffected (game.js only even checks isPointOnIsland()/the related
// checks below when this is true).
//
// Widened in a direct follow-up (relayed from the peer session): MAP_
// OBSTACLES (rafts/ruins) now ALSO counts as valid placement ground on
// these 2 maps (isOnValidTowerGround(), game.js) — they still block
// MOVEMENT exactly as before (isPointInObstacle()/buildOpenFieldRoute()
// are completely untouched by this), this only widens what a tower can
// be placed ON. MAP_PLACEMENT_SURFACES covers the rest: terrain that was
// never an obstacle at all (never blocked movement, never blocked
// placement) but should now count as valid ground too — Deep Sea's sand
// dunes are the only thing in that category so far (see
// isPointOnPlacementSurface()'s own comment for why they get their own
// array instead of MAP_ISLANDS/MAP_OBSTACLES); Whirlpool has none, so
// this defaults to [] there, a no-op.
let MAP_ISLANDS = activeMap.islands || [];
let MAP_REQUIRES_LAND_PLACEMENT = Boolean(activeMap.requiresLandPlacement);
let MAP_PLACEMENT_SURFACES = activeMap.placementSurfaces || [];

function setActiveMap(map) {
  activeMap = map;
  MAP_PATHS = map.paths;
  MAP_PATH_WAYPOINTS = MAP_PATHS[0];
  MAP_PATH_WIDTH = map.pathWidth;
  MAP_OPEN_FIELD = Boolean(map.openField);
  MAP_GOAL = map.goal || null;
  MAP_OBSTACLES = map.obstacles || [];
  MAP_SPAWN_EDGE = map.spawnEdge || null;
  MAP_SPAWN_EDGES = map.spawnEdges || (map.spawnEdge ? [map.spawnEdge] : []);
  MAP_ISLANDS = map.islands || [];
  MAP_REQUIRES_LAND_PLACEMENT = Boolean(map.requiresLandPlacement);
  MAP_PLACEMENT_SURFACES = map.placementSurfaces || [];
}

function getActiveMap() {
  return activeMap;
}

// Whether a point is on (or within `margin` of) ANY of the active map's
// paths — used to keep towers off the path when placing them. Checking
// every path (not just the first) is what makes Savanah's two paths both
// correctly block tower placement; for a single-path map this is exactly
// the same check as before.
function isPointOnPath(x, y, margin = 0) {
  // Open-field maps have no meaningful fixed path to block placement
  // against — MAP_PATHS still technically holds a harmless placeholder
  // waypoint list (see MAP_TYPES.sandCastle's own `paths` comment), but
  // it no longer means anything gameplay-wise once
  // MAP_OPEN_FIELD is true, so this always reads as "clear" here;
  // isPointInObstacle()/isPointInGoal() below are what actually restrict
  // placement on an open-field map instead.
  if (MAP_OPEN_FIELD) return false;
  const halfWidth = MAP_PATH_WIDTH / 2 + margin;
  return MAP_PATHS.some((path) => {
    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i];
      const b = path[i + 1];
      if (distanceToSegment(x, y, a.x, a.y, b.x, b.y) <= halfWidth) return true;
    }
    return false;
  });
}

// Open-field rework: the distance from a point to one obstacle's own
// capsule shape (a straight segment plus a radius — see drawFallenLog()'s
// own comment for why every obstacle, regardless of map, shares this one
// {x1,y1,x2,y2,radius} shape) — negative once the point is inside it.
// Reuses distanceToSegment() exactly like isPointOnPath() above does for
// the old path-width check, just against a single short segment instead
// of a whole waypoint chain.
function distanceToObstacle(x, y, obstacle) {
  return distanceToSegment(x, y, obstacle.x1, obstacle.y1, obstacle.x2, obstacle.y2) - obstacle.radius;
}

// Whether a point sits inside (or within `margin` of) any of the active
// map's obstacles — used to keep towers off fallen logs (and whatever
// obstacle type each later map gets) when placing them, same
// "defaults to an empty array, zero special-casing for maps without any"
// convention isPointInMagmaPool() above already established for magma
// pools.
function isPointInObstacle(x, y, margin = 0) {
  return MAP_OBSTACLES.some((obstacle) => distanceToObstacle(x, y, obstacle) <= margin);
}

// Whether a point sits inside (or within `margin` of) the active map's
// own goal structure — keeps a tower from being placed directly on top
// of the cabin itself. null-safe (MAP_GOAL is null on every map that
// hasn't been converted to the open-field system yet).
function isPointInGoal(x, y, margin = 0) {
  return Boolean(MAP_GOAL) && Math.hypot(MAP_GOAL.x - x, MAP_GOAL.y - y) < MAP_GOAL.radius + margin;
}

// Island/rock placement surfaces follow-up: whether a point sits on (or
// inside) any of the active map's own placement-enabling islands —
// game.js checks this (only when MAP_REQUIRES_LAND_PLACEMENT is true)
// before allowing a non-water-type tower to be placed. Reuses
// distanceToObstacle() directly (an island is the exact same
// {x1,y1,x2,y2,radius} capsule shape every obstacle already is, just a
// degenerate point-radius "capsule" rather than an elongated one) rather
// than a second distance formula — `<= 0` is "inside," the same meaning
// distanceToObstacle's own negative-when-inside convention already gives
// isPointInObstacle() above. Defaults to false on every map (MAP_ISLANDS
// is [] everywhere except Whirlpool/Deep Sea), so this is a safe no-op
// everywhere else.
function isPointOnIsland(x, y) {
  return MAP_ISLANDS.some((island) => distanceToObstacle(x, y, island) <= 0);
}

// Island placement follow-up #2 (relayed from the peer session): "ANY
// existing non-water terrain object should be valid placement ground...
// plus anything else solid." Obstacles already get this widening for
// free (isOnValidTowerGround(), game.js, checks isPointInObstacle()
// directly) since they're genuinely solid — but Deep Sea's sand dunes
// were never obstacles at all (purely decorative, {x,y,r} shapes that
// never blocked movement OR placement), so they need their own array
// rather than joining MAP_ISLANDS (which would wrongly make them start
// blocking enemy movement too — explicitly NOT asked for: "keep the
// existing impassable-to-movement behavior... exactly as it is") or
// MAP_OBSTACLES (ditto). MAP_PLACEMENT_SURFACES is placement-ENABLING
// only, with zero movement/routing side effects. Plain {x,y,radius}
// circles (not the capsule shape) since there's no routing math to
// share here — distanceToObstacle() would work but a straight
// Math.hypot() comparison is simpler for a plain circle with nothing
// else reusing its shape.
function isPointOnPlacementSurface(x, y) {
  return MAP_PLACEMENT_SURFACES.some((surface) => Math.hypot(surface.x - x, surface.y - y) <= surface.radius);
}

// Open-field rework: builds one enemy's own route from its spawn point to
// the map's goal, routed around every obstacle by a grid+BFS pathfind —
// NOT the per-frame steering/avoidance the follow-up's own phrasing
// suggested, after 3 different geometric "detour around the obstacles
// the direct line crosses" attempts (a single fixed detour per obstacle;
// detours re-derived per blocked segment; a bounding-circle vs. a real-
// capsule-shape too-close test) each got caught live clipping an
// obstacle, oscillating into 100+ near-duplicate waypoints, or getting
// stuck in a correction loop that grew a waypoint's offset by hundreds
// of pixels with zero effect because the segment actually at fault
// didn't even touch that waypoint. A grid+BFS pathfind has none of that
// risk — it's the standard, unconditionally-terminating way to solve
// "a route around static obstacles" — and is still computed ONCE per
// enemy at spawn time, not a per-frame force, so it stays cheap despite
// being more thorough: a ~40x27 cell grid (cellSize 24 over the
// 960x640 world) with 8-directional BFS is on the order of a few
// thousand cheap operations, once, when an enemy is created.
//
// A cell counts as blocked if its own center sits within `enemyRadius +
// a flat margin` of any obstacle's REAL capsule shape (distanceToObstacle()
// — not a bounding circle, which over-approximates an elongated log
// badly enough to wall off routes that had plenty of real room). BFS
// then finds any shortest (by cell-step count) path from the spawn
// cell to the goal cell; a "string pulling" pass afterward drops any
// waypoint a later one is already in a straight, obstacle-clear line
// from, which turns the grid's natural staircase into a small number of
// clean, direct segments — the same "fewer, straighter waypoints read
// better than a dense zigzag" idea a hand-authored path would already
// have. If somehow no path exists at all (every map before Deep Forest
// never exercises this; even here, obstacles are too sparse to ever
// wall off the field), this falls back to a plain straight line rather
// than throwing.
//
// The result is an ordinary waypoint array — exactly the same shape
// MAP_PATHS' own hand-authored paths already are — so enemies.js's
// entire existing waypoint-follow/zombie-backward-walk/leak-detection
// machinery keeps working completely unchanged; see enemies.js's
// getEnemyPath() for the one small read-site change that makes an enemy
// prefer its own route (enemy.path) over a shared MAP_PATHS entry when
// it has one.
function buildOpenFieldRoute(spawnX, spawnY, goalX, goalY, obstacles, enemyRadius = 10) {
  const cellSize = 24;
  const cols = Math.ceil(MAP_WORLD_WIDTH / cellSize);
  const rows = Math.ceil(MAP_WORLD_HEIGHT / cellSize);
  const requiredClearance = enemyRadius + 14;
  const key = (col, row) => row * cols + col;

  function isCellBlocked(col, row) {
    const cx = col * cellSize + cellSize / 2;
    const cy = row * cellSize + cellSize / 2;
    return obstacles.some((obstacle) => distanceToObstacle(cx, cy, obstacle) < requiredClearance);
  }

  const startCol = Math.max(0, Math.min(cols - 1, Math.floor(spawnX / cellSize)));
  const startRow = Math.max(0, Math.min(rows - 1, Math.floor(spawnY / cellSize)));
  const goalCol = Math.max(0, Math.min(cols - 1, Math.floor(goalX / cellSize)));
  const goalRow = Math.max(0, Math.min(rows - 1, Math.floor(goalY / cellSize)));

  const DIRECTIONS = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];
  const cameFrom = new Array(cols * rows).fill(-1);
  const visited = new Array(cols * rows).fill(false);
  const queue = [[startCol, startRow]];
  visited[key(startCol, startRow)] = true;
  let reached = startCol === goalCol && startRow === goalRow;

  for (let head = 0; head < queue.length && !reached; head += 1) {
    const [col, row] = queue[head];
    for (let d = 0; d < DIRECTIONS.length && !reached; d += 1) {
      const nextCol = col + DIRECTIONS[d][0];
      const nextRow = row + DIRECTIONS[d][1];
      if (nextCol < 0 || nextCol >= cols || nextRow < 0 || nextRow >= rows) continue;
      const nextKey = key(nextCol, nextRow);
      if (visited[nextKey] || isCellBlocked(nextCol, nextRow)) continue;
      visited[nextKey] = true;
      cameFrom[nextKey] = key(col, row);
      queue.push([nextCol, nextRow]);
      if (nextCol === goalCol && nextRow === goalRow) reached = true;
    }
  }

  if (!reached) return [{ x: spawnX, y: spawnY }, { x: goalX, y: goalY }]; // no path found — straight line beats throwing

  const cellPath = [];
  for (let cur = key(goalCol, goalRow); cur !== -1; cur = cameFrom[cur]) {
    const col = cur % cols;
    const row = Math.floor(cur / cols);
    cellPath.push({ x: col * cellSize + cellSize / 2, y: row * cellSize + cellSize / 2 });
    if (col === startCol && row === startRow) break;
  }
  cellPath.reverse();
  cellPath[0] = { x: spawnX, y: spawnY };
  cellPath[cellPath.length - 1] = { x: goalX, y: goalY };

  function segmentClearsEveryObstacle(a, b) {
    for (let s = 0; s <= 12; s += 1) {
      const t = s / 12;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      if (obstacles.some((obstacle) => distanceToObstacle(px, py, obstacle) < requiredClearance)) return false;
    }
    return true;
  }

  // String pulling: from each anchor, jump straight to the FARTHEST
  // later waypoint still reachable in a clear straight line, skipping
  // every grid waypoint in between.
  const simplified = [cellPath[0]];
  let anchor = 0;
  while (anchor < cellPath.length - 1) {
    let farthest = anchor + 1;
    for (let candidate = cellPath.length - 1; candidate > anchor + 1; candidate -= 1) {
      if (segmentClearsEveryObstacle(cellPath[anchor], cellPath[candidate])) {
        farthest = candidate;
        break;
      }
    }
    simplified.push(cellPath[farthest]);
    anchor = farthest;
  }

  return simplified;
}

// Whether a point sits inside any of the ACTIVE map's magma pools — an
// open-ground hazard (Volcanic, direct request: "magma pools where
// towers cant be placed for the enemies") that's off-limits for tower
// placement despite not being part of the enemy path at all, unlike the
// isPointOnPath() check above. Reads activeMap.decor.magmaPools live on
// every call rather than capturing it once, the same convention
// isPointOnPath/MAP_PATHS use — and defaults to an empty array so every
// map before Volcanic (none of which define decor.magmaPools at all)
// just always returns false here, with zero special-casing needed.
function isPointInMagmaPool(x, y) {
  const pools = activeMap.decor.magmaPools || [];
  return pools.some((pool) => Math.hypot(pool.x - x, pool.y - y) < pool.r);
}

// `time` (the game's own animation clock, game.js's animationTime) is a
// new, OPTIONAL third parameter — forwarded straight through to
// theme.renderDecor so a theme can animate its own decor (Whirlpool's
// swirling vortex/swaying seaweed/bobbing bubbles). Every existing decor
// renderer takes just (ctx, decor) and simply ignores the extra argument,
// so this is backward-compatible with Forest/Marsh/Desert's own static
// decor unchanged. Defaults to 0 so a caller that still only passes
// (ctx, canvas) — none left in this codebase, but cheap insurance — gets
// a stable, non-animated first frame instead of NaN-driven drawing.
function renderMap(ctx, canvas, time = 0) {
  const theme = TERRAIN_THEMES[activeMap.terrain];

  fillThemeBackground(ctx, theme, canvas.width, canvas.height);
  if (theme.renderWaterEffects) theme.renderWaterEffects(ctx, canvas.width, canvas.height, time);

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Open-field maps have no fixed dirt-path geometry worth drawing
  // (MAP_PATHS still technically holds a harmless placeholder waypoint
  // list — see MAP_TYPES.sandCastle's own `paths` comment — but it no
  // longer means anything gameplay-wise once MAP_OPEN_FIELD is true), so
  // this whole
  // path-stroke block is skipped entirely; the obstacles/goal structure
  // drawn by theme.renderDecor below carry the terrain's own shape
  // instead.
  if (!MAP_OPEN_FIELD) {
    // All paths' outlines first, then all paths' fills — rather than each
    // path's outline+fill one after another — so that where two paths
    // overlap or converge (Savanah's temple goal), the fill layer always
    // wins over any path's outline there instead of however the paths
    // happen to be ordered in the array. For a single-path map this is
    // pixel-identical to the old two-call sequence.
    const colors = activeMap.pathColors;
    MAP_PATHS.forEach((path) => {
      ctx.strokeStyle = colors.outline;
      ctx.lineWidth = MAP_PATH_WIDTH + 10;
      strokeMapPath(ctx, path);
    });
    MAP_PATHS.forEach((path) => {
      ctx.strokeStyle = colors.fill;
      ctx.lineWidth = MAP_PATH_WIDTH;
      strokeMapPath(ctx, path);
    });
    if (theme.renderPathEffects) theme.renderPathEffects(ctx, MAP_PATHS, MAP_PATH_WIDTH, time);
  }

  theme.renderDecor(ctx, activeMap.decor, time);
}

// The map-select carousel's own big preview (direct request: "much bigger
// map preview images... actually render that map's real terrain and
// detail... basically a proper screenshot-quality look," preferring
// "reusing the actual map-drawing code, just bigger" over hand-drawn
// preview art). Draws FULL decor, unlike the old small map-select tile
// icon this replaced (that one skipped decor entirely — tiny trees/
// puddles just read as noise at icon size — and stretched non-uniformly
// to fill a square tile, both fine for a 40px icon but not for something
// this size): preserves the world's real 3:2 aspect ratio instead (a
// single uniform scale), so nothing looks distorted at this much larger,
// more scrutinized size. Letterboxes (centers within `width`x`height`
// without stretching) if the box's own aspect ratio doesn't exactly
// match 960:640.
function renderMapPreview(ctx, map, x, y, width, height, time = 0) {
  const theme = TERRAIN_THEMES[map.terrain];
  const scale = Math.min(width / MAP_WORLD_WIDTH, height / MAP_WORLD_HEIGHT);
  const drawWidth = MAP_WORLD_WIDTH * scale;
  const drawHeight = MAP_WORLD_HEIGHT * scale;
  const offsetX = x + (width - drawWidth) / 2;
  const offsetY = y + (height - drawHeight) / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();

  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  fillThemeBackground(ctx, theme, MAP_WORLD_WIDTH, MAP_WORLD_HEIGHT);
  if (theme.renderWaterEffects) theme.renderWaterEffects(ctx, MAP_WORLD_WIDTH, MAP_WORLD_HEIGHT, time);

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Same "skip the path stroke on an open-field map" guard renderMap()
  // itself uses, and for the same reason — see its own comment.
  if (!map.openField) {
    // Same all-outlines-then-all-fills ordering as renderMap(), and for the
    // same reason — see its own comment.
    map.paths.forEach((path) => {
      ctx.strokeStyle = map.pathColors.outline;
      ctx.lineWidth = map.pathWidth + 10;
      strokeMapPath(ctx, path);
    });
    map.paths.forEach((path) => {
      ctx.strokeStyle = map.pathColors.fill;
      ctx.lineWidth = map.pathWidth;
      strokeMapPath(ctx, path);
    });
    if (theme.renderPathEffects) theme.renderPathEffects(ctx, map.paths, map.pathWidth, time);
  }

  theme.renderDecor(ctx, map.decor, time);

  ctx.restore();
}

// ---------------------------------------------------------------------------
// World Map rework (direct follow-up request, relayed from the peer
// session): "Change the World Map from 8 separate renderMapPreview() tiles
// into ONE single combined landmass/island illustration, where each of the
// 8 maps is its own region within that one continuous terrain instead of
// an isolated preview box." This replaces the old per-map grid-of-tiles
// backdrop with a single drawWorldMapIsland() illustration below — one
// irregular island, surrounded by ocean, with each real map as its own
// themed region blended into the coastline (not a literal recreation of
// the reference image's realistic painted-map look; same flat-shape,
// grain-texture pixelated style as everything else in this file).
// renderWorldMap() in game.js is the only caller: it still draws the same
// pin stack (name/difficulty/Play button) and registers the same
// 'worldmap:play:<id>' region per map it always did — this file only
// supplies the backdrop art, plus WORLD_MAP_REGION_LAYOUT below so the pin
// stacks and the regions they label are read from one shared source of
// truth instead of two separately-maintained layouts drifting apart.
// ---------------------------------------------------------------------------

// Each entry is a fractional offset from the island's own center (fx, fy),
// scaled at draw time by the island's own half-width/half-height — not
// raw pixels, so this one layout works at whatever box renderWorldMap()
// happens to pass in. Six are real land regions with their own blob (rx/
// ry, also fractional); Whirlpool and Deep Sea carry `land: false` and no
// blob at all — per the request, these two are coastal water BAYS carved
// directly into the island's own coastline (see ISLAND_OUTLINE_FACTORS
// below, which dips well under 1 at each one's own angle) rather than
// land, so the surrounding ocean shows straight through them; they get
// only a tinted water patch + icon once the island itself is drawn.
const WORLD_MAP_REGION_LAYOUT = {
  deepForest: { fx: 0, fy: 0.03, rx: 0.34, ry: 0.34, land: true, color: '#3f6b35' },
  tundra: { fx: 0, fy: -0.66, rx: 0.27, ry: 0.24, land: true, color: '#dde8ef' },
  volcanic: { fx: 0.52, fy: -0.46, rx: 0.25, ry: 0.23, land: true, color: '#4a2318' },
  caves: { fx: 0.7, fy: 0.05, rx: 0.23, ry: 0.25, land: true, color: '#5c5c5c' },
  savanah: { fx: 0.03, fy: 0.68, rx: 0.26, ry: 0.23, land: true, color: '#c8a35a' },
  marshland: { fx: -0.55, fy: 0.46, rx: 0.25, ry: 0.22, land: true, color: '#43431f' },
  whirlpool: { fx: -0.74, fy: -0.06, land: false, color: '#2f7a9c' },
  deepSea: { fx: 0.56, fy: 0.62, land: false, color: '#0b1f33' },
};

// Coastline radius multiplier at 16 points around the island, index 0 due
// north and increasing clockwise in 22.5-degree steps (see
// buildRingPoints below for how an index maps to an actual angle). Bulges
// (>1) sit at each land region's own direction (tundra north, volcanic
// northeast, caves east, savanah south, marshland southwest); the two
// deep dips (<1) at index 6 (southeast) and index 12 (west) are the
// Deep Sea and Whirlpool bays respectively — the coastline itself is what
// actually carves those two regions out of the landmass, not a fill color.
const ISLAND_OUTLINE_FACTORS = [
  1.18, 1.05, 1.22, 1.05, 1.12, 0.9, 0.55, 0.85,
  1.1, 1.05, 1.0, 0.75, 0.52, 0.8, 0.95, 1.05,
];

// Reused for every land region's own blob silhouette — a single mild
// zigzag ring is enough that six differently-sized/differently-proportioned
// ellipses (each region has its own rx/ry) each still come out looking
// like a distinct hand-drawn landmass rather than a perfect ellipse,
// without needing a bespoke point list per region.
const LAND_BLOB_FACTORS = [1, 0.86, 1.1, 0.9, 1.06, 0.84, 1.08, 0.92];

// World Map's own grain scatter — same buildGrainSpecks()/drawGrain()
// primitive every terrain/tower/UI-panel texture pass already uses (see
// GROUND_GRAIN_SPECKS above and drawUIPanelGrain in ui.js), just with its
// own seeds so this layer's own speckle positions don't line up with
// either of theirs.
const WORLD_MAP_GRAIN_SPECKS = buildGrainSpecks(240, 900, 420, 3, 33.1, 61.7, 19.4);

// Classic "smooth blob through control points" technique: each point in
// `points` is a quadratic-curve CONTROL point, with the path actually
// passing through the midpoint between each consecutive pair — the same
// shape every hand-drawn organic blob in vector art tooling uses, which
// is what turns a ring of raw polygon vertices into a soft, rounded
// coastline/region edge instead of a faceted one. Shared by the island
// outline and every land region's own blob below.
function drawSmoothBlobPath(ctx, points) {
  const n = points.length;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const start = mid(points[n - 1], points[0]);
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  for (let i = 0; i < n; i += 1) {
    const cur = points[i];
    const next = points[(i + 1) % n];
    const m = mid(cur, next);
    ctx.quadraticCurveTo(cur.x, cur.y, m.x, m.y);
  }
  ctx.closePath();
}

// Builds the control-point ring drawSmoothBlobPath above needs: `factors`
// is read clockwise starting due north (index 0 = straight up), matching
// ISLAND_OUTLINE_FACTORS/LAND_BLOB_FACTORS's own documented convention.
function buildRingPoints(cx, cy, rx, ry, factors) {
  const n = factors.length;
  const points = [];
  for (let i = 0; i < n; i += 1) {
    const angle = (i / n) * Math.PI * 2;
    const dx = Math.sin(angle);
    const dy = -Math.cos(angle);
    const f = factors[i];
    points.push({ x: cx + dx * rx * f, y: cy + dy * ry * f });
  }
  return points;
}

// Small flat-shape, grain-style accent per region — deliberately light
// (2-4 tiny primitives each), just enough that each patch reads as its
// own biome at a glance before a player ever reads its name label:
// forest gets pines, tundra a snow-capped rise, volcanic a glowing lava
// cone, caves a cluster of rock humps, savanah a dune + cactus, marshland
// a couple of reeds over a dark puddle, and the two water bays a slow
// rotating whirlpool spiral / a few wave chevrons respectively.
function drawWorldMapRegionDecor(ctx, id, cx, cy, r, time) {
  ctx.save();
  if (id === 'deepForest') {
    [[-0.5, 0.1], [0.3, -0.25], [0.05, 0.35]].forEach(([dx, dy]) => {
      const px = cx + dx * r;
      const py = cy + dy * r;
      const h = r * 0.5;
      ctx.fillStyle = '#5a3b22';
      ctx.fillRect(px - h * 0.07, py, h * 0.14, h * 0.3);
      ctx.fillStyle = '#2d4f22';
      ctx.beginPath();
      ctx.moveTo(px, py - h * 0.9);
      ctx.lineTo(px - h * 0.4, py + h * 0.05);
      ctx.lineTo(px + h * 0.4, py + h * 0.05);
      ctx.closePath();
      ctx.fill();
    });
  } else if (id === 'tundra') {
    ctx.fillStyle = '#b9d3e0';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.7);
    ctx.lineTo(cx - r * 0.55, cy + r * 0.3);
    ctx.lineTo(cx + r * 0.55, cy + r * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f4fbff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.7);
    ctx.lineTo(cx - r * 0.2, cy - r * 0.2);
    ctx.lineTo(cx + r * 0.2, cy - r * 0.2);
    ctx.closePath();
    ctx.fill();
  } else if (id === 'volcanic') {
    ctx.fillStyle = '#2a1510';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.75);
    ctx.lineTo(cx - r * 0.5, cy + r * 0.3);
    ctx.lineTo(cx + r * 0.5, cy + r * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = `rgba(255, 110, 20, ${0.55 + Math.sin(time * 2) * 0.2})`;
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.68, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'caves') {
    [[-0.3, 0.1, 1], [0.25, -0.1, 0.8], [0.0, 0.3, 0.65]].forEach(([dx, dy, s]) => {
      ctx.fillStyle = '#4a4a4a';
      ctx.beginPath();
      ctx.ellipse(cx + dx * r, cy + dy * r, r * 0.3 * s, r * 0.22 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      applyBlobShading(ctx, cx + dx * r, cy + dy * r, r * 0.25 * s);
    });
  } else if (id === 'savanah') {
    ctx.strokeStyle = '#a37f3f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx - r * 0.1, cy + r * 0.35, r * 0.5, Math.PI * 1.05, Math.PI * 1.75);
    ctx.stroke();
    const px = cx + r * 0.3;
    const py = cy - r * 0.15;
    ctx.strokeStyle = '#3f6b2e';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px, py + r * 0.35);
    ctx.lineTo(px, py - r * 0.3);
    ctx.moveTo(px, py - r * 0.05);
    ctx.lineTo(px - r * 0.18, py - r * 0.22);
    ctx.moveTo(px, py - r * 0.15);
    ctx.lineTo(px + r * 0.18, py - r * 0.32);
    ctx.stroke();
  } else if (id === 'marshland') {
    ctx.fillStyle = 'rgba(10, 20, 15, 0.5)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.25, r * 0.4, r * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6b7a3f';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    [-0.25, 0, 0.25].forEach((dx) => {
      ctx.beginPath();
      ctx.moveTo(cx + dx * r, cy + r * 0.2);
      ctx.quadraticCurveTo(cx + dx * r + r * 0.08, cy - r * 0.1, cx + dx * r + r * 0.03, cy - r * 0.45);
      ctx.stroke();
    });
  } else if (id === 'whirlpool') {
    ctx.strokeStyle = 'rgba(180, 230, 245, 0.8)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i += 1) {
      const spin = time * 1.4 + i * 1.3;
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.2 + i * 0.22), spin, spin + Math.PI * 1.3);
      ctx.stroke();
    }
  } else if (id === 'deepSea') {
    ctx.strokeStyle = 'rgba(150, 200, 230, 0.7)';
    ctx.lineWidth = 2;
    [-0.3, 0, 0.3].forEach((dy, i) => {
      const bob = Math.sin(time * 1.6 + i) * 2;
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.35, cy + dy * r + bob);
      ctx.lineTo(cx, cy + dy * r - r * 0.12 + bob);
      ctx.lineTo(cx + r * 0.35, cy + dy * r + bob);
      ctx.stroke();
    });
  }
  ctx.restore();
}

// The island illustration itself. `x, y, width, height` is just the
// screen area renderWorldMap() wants it drawn into (title/back-button
// chrome stays in game.js) — everything here is computed relative to
// that box, so it has no fixed pixel assumptions of its own.
function drawWorldMapIsland(ctx, x, y, width, height, time) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const islandRx = width * 0.33;
  const islandRy = height * 0.42;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();

  // Open ocean, plus a handful of drifting wave-crest arcs for texture —
  // same flat-shape convention as everything else, nothing photographic.
  ctx.fillStyle = '#0c2234';
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 14; i += 1) {
    const wx = x + ((i * 97 + time * 10) % width);
    const wy = y + ((i * 53) % height);
    ctx.beginPath();
    ctx.arc(wx, wy, 9 + (i % 3) * 4, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  }

  const islandPoints = buildRingPoints(cx, cy, islandRx, islandRy, ISLAND_OUTLINE_FACTORS);

  // Sandy beach fringe: the same outline shape drawn slightly larger
  // first, so a thin sandy ring peeks out from under the land fill at
  // the actual coastline all the way around.
  ctx.fillStyle = '#d8c389';
  drawSmoothBlobPath(ctx, buildRingPoints(cx, cy, islandRx * 1.045, islandRy * 1.045, ISLAND_OUTLINE_FACTORS));
  ctx.fill();

  ctx.save();
  drawSmoothBlobPath(ctx, islandPoints);
  ctx.clip();

  // Base land fill underneath every region, so there's never a gap
  // between two regions' own blobs even where neither quite reaches.
  ctx.fillStyle = '#4a6a38';
  ctx.fillRect(x, y, width, height);

  // deepForest first (central, the biggest single region) so the 5
  // outer regions can each paint over its own edge on top of it with no
  // visible seam between neighboring biomes.
  ['deepForest', 'tundra', 'volcanic', 'caves', 'savanah', 'marshland'].forEach((id) => {
    const region = WORLD_MAP_REGION_LAYOUT[id];
    const rcx = cx + region.fx * islandRx;
    const rcy = cy + region.fy * islandRy;
    const blobRx = region.rx * islandRx * 1.5;
    const blobRy = region.ry * islandRy * 1.5;
    const blobR = Math.min(blobRx, blobRy);

    ctx.save();
    drawSmoothBlobPath(ctx, buildRingPoints(rcx, rcy, blobRx, blobRy, LAND_BLOB_FACTORS));
    ctx.clip();
    ctx.fillStyle = region.color;
    ctx.fillRect(x, y, width, height);
    applyBlobShading(ctx, rcx, rcy, blobR);
    drawGrain(ctx, WORLD_MAP_GRAIN_SPECKS, x, y, region.color, 3);
    drawWorldMapRegionDecor(ctx, id, rcx, rcy, blobR, time);
    ctx.restore();
  });

  ctx.restore(); // end island-shape clip

  ctx.strokeStyle = '#2c4a24';
  ctx.lineWidth = 2;
  drawSmoothBlobPath(ctx, islandPoints);
  ctx.stroke();

  // Whirlpool/Deep Sea: a tinted water patch + icon sitting right in the
  // open-ocean bay the coastline above already carved out for each one —
  // see WORLD_MAP_REGION_LAYOUT's own comment for why these two carry no
  // land blob of their own.
  ['whirlpool', 'deepSea'].forEach((id) => {
    const region = WORLD_MAP_REGION_LAYOUT[id];
    const wx = cx + region.fx * islandRx * 1.2;
    const wy = cy + region.fy * islandRy * 1.2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(wx, wy, 36, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = region.color;
    ctx.globalAlpha = 0.6;
    ctx.fillRect(x, y, width, height);
    ctx.restore();
    drawWorldMapRegionDecor(ctx, id, wx, wy, 32, time);
  });

  ctx.restore(); // end outer box clip
}

// The map editor (and the procedural per-custom-map decor generator it
// needed, since a custom path's shape was unknown ahead of time unlike the
// two built-ins' hand-placed decor above) was removed per direct request —
// see git history. Deep Forest/Marshland and everything above this line
// are untouched.
