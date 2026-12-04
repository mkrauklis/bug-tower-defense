const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// The game world (map/towers/enemies) is always WORLD_WIDTH x WORLD_HEIGHT —
// unrelated to the canvas's own size, which also has to fit the control
// panel (Shop/Selected Tower/Wave) now that the panel is drawn on canvas
// instead of being separate DOM elements (see js/ui.js). The panel sits
// beside the world on a wide screen, or below it (full-width, same content)
// on a narrow one — applyLayout() below picks which and resizes the canvas
// to match. Only js/map.js/js/wildlife.js use WORLD_WIDTH/WORLD_HEIGHT
// (their own MAP_PATH_WAYPOINTS/WILDLIFE_BOUNDS are defined in world space
// and untouched by this file).
const WORLD_WIDTH = 960;
const WORLD_HEIGHT = 640;
const PANEL_WIDTH_SIDE = 320;
const PANEL_PADDING = 14;
// Fixed height budget for the panel's content (Shop + Selected Tower incl.
// both upgrade columns + Wave incl. both buttons, the Back-to-Menu button,
// and Auto-Continue) — the same in both layouts since neither saves much
// room by being wider: most of the panel's height comes from fixed-size
// rows (shop tiles, upgrade tiers, buttons), not text wrapping. This is a
// hard limit, not just a starting guess with a safety net — canvas.height
// is derived from it (see applyLayout() below), so content drawn past it
// is genuinely clipped by the canvas's own pixel buffer, not just scrolled
// out of view (confirmed directly: Auto-Continue's button silently drew
// itself off the bottom of the canvas here once the panel grew past this
// value, with no error or visual sign anything was wrong). Bump this
// whenever a new panel section is added, rather than assuming there's
// slack — verify there actually is some left, live, after adding one.
const PANEL_HEIGHT = 760;
const NARROW_BREAKPOINT = 820;

let layoutMode = 'side'; // 'side' | 'stacked'
let panelX = WORLD_WIDTH;
let panelY = 0;
let panelWidth = PANEL_WIDTH_SIDE;
let panelHeight = PANEL_HEIGHT;
// The pixel space every render/layout function in this file is written
// in — independent of canvas.width/canvas.height themselves, which on a
// narrow phone are now scaled up by devicePixelRatio (see applyLayout()'s
// own comment below) so on-canvas buttons keep their real intended
// physical size instead of shrinking along with the whole canvas. Every
// existing reference to canvas.width/canvas.height for LAYOUT math (menu
// centering, map-select grid columns, tooltip clamping, etc.) was swapped
// to these two instead — canvas.width/height are now purely "how big is
// the backing store," not "how big is the game," and the two stopped
// being interchangeable the moment stacked mode started scaling them
// independently.
let logicalWidth = WORLD_WIDTH + PANEL_WIDTH_SIDE;
let logicalHeight = Math.max(WORLD_HEIGHT, PANEL_HEIGHT);

// Resizes the canvas and repositions the panel for the current viewport.
// Narrow screens get the world and panel stacked (both full WORLD_WIDTH in
// logical units, so every button keeps the same LOGICAL size as the
// already-shipped mobile support for the world itself) instead of shrunk
// side by side.
function applyLayout() {
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : WORLD_WIDTH + PANEL_WIDTH_SIDE;
  layoutMode = viewportWidth < NARROW_BREAKPOINT ? 'stacked' : 'side';

  if (layoutMode === 'stacked') {
    panelX = 0;
    panelY = WORLD_HEIGHT;
    panelWidth = WORLD_WIDTH;
    panelHeight = PANEL_HEIGHT;
    logicalWidth = WORLD_WIDTH;
    logicalHeight = WORLD_HEIGHT + PANEL_HEIGHT;
  } else {
    panelX = WORLD_WIDTH;
    panelY = 0;
    panelWidth = PANEL_WIDTH_SIDE;
    panelHeight = PANEL_HEIGHT;
    logicalWidth = WORLD_WIDTH + PANEL_WIDTH_SIDE;
    logicalHeight = Math.max(WORLD_HEIGHT, PANEL_HEIGHT);
  }

  // Mobile bug fix (user report: touch controls/UI feel broken/awkward on
  // a phone). Root cause: style.css's canvas rule (max-width:100%;
  // height:auto) shrinks this logically-960px-wide canvas down to fit a
  // real phone's much narrower CSS viewport (~375-430px is typical) —
  // around a 0.4x shrink — and that shrinks every on-canvas button by the
  // exact same ratio, since logical pixels ARE the canvas's backing-store
  // pixels today. A 44px Sandbox tile (SANDBOX_TILE_SIZE) reads as ~18px
  // on an actual phone screen, well under any usable tap-target size —
  // this is a real, physical-size bug, not just "things look small."
  //
  // Fix: in stacked mode only, stop letting the browser's own CSS auto-
  // shrink the canvas's display size — pin canvas.style.width/height to
  // the real viewport width directly in JS instead, and make the backing
  // store that many devicePixelRatio-scaled pixels. Every render function
  // below still draws in plain logicalWidth/logicalHeight units via the
  // ctx.setTransform() scale factor applied here, so nothing about their
  // own drawing code needed to change — only the handful of places that
  // read canvas.width/canvas.height directly for LAYOUT math (not drawing)
  // were swapped to logicalWidth/logicalHeight below, since those two
  // stopped being the same number the moment this scaling was introduced.
  // Side (desktop) layout is intentionally untouched — this wasn't
  // reported as broken there, and desktop viewports are normally wide
  // enough that the canvas was never being shrunk in the first place.
  if (layoutMode === 'stacked' && typeof window !== 'undefined') {
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(1, viewportWidth / logicalWidth);
    canvas.style.width = `${Math.round(logicalWidth * scale)}px`;
    canvas.style.height = `${Math.round(logicalHeight * scale)}px`;
    canvas.width = Math.round(logicalWidth * scale * dpr);
    canvas.height = Math.round(logicalHeight * scale * dpr);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  } else {
    canvas.style.width = '';
    canvas.style.height = '';
    canvas.width = logicalWidth;
    canvas.height = logicalHeight;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

applyLayout();
if (typeof window !== 'undefined') window.addEventListener('resize', applyLayout);

// Whether (x, y) in canvas-pixel space falls inside the game world (as
// opposed to the panel) — depends on layoutMode, since the panel moves from
// "beside" to "below" the world.
function isWorldPoint(x, y) {
  return layoutMode === 'stacked' ? y < WORLD_HEIGHT : x < WORLD_WIDTH;
}

// 'menu' (canvas-drawn mode-select screen, see renderMenu()) or 'playing'
// (the existing gameplay) — the game boots into the menu and only starts
// simulating once a mode is chosen (see startGame() below). gameSpeed/
// lastTime/accumulator keep running regardless of state (see loop()), but
// update() is only ever called while 'playing', so nothing advances while
// the menu is up.
let gameState = 'menu';
let currentModeKey = null;
let currentMode = null;

// Game modes — Easy/Hard (plain stat-multiplier tiers) were removed on
// direct request, leaving Medium as the one standard-rules mode alongside
// Sandbox and the new Horde Mode below. "Difficulty" was the old framing
// for this picker (three tiers of the same game); "game modes" is the
// current one (several different ways to play), so user-facing text calls
// it that now — see renderModeSelect()'s "Choose a Mode" title and the
// MENU_MODE_ORDER comment below.
//
// Multipliers of 1 / flags of false are deliberate no-ops (kept explicit
// rather than omitted) so every mode lists the same shape and nothing is
// "missing" by omission. `horde` parallels `sandbox`: a mode-specific flag
// the rest of the game checks rather than inferring from the mode key.
const GAME_MODES = {
  medium: {
    name: 'Medium',
    description: 'Standard rules. No modifiers.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: false,
    horde: false,
  },
  horde: {
    name: 'Horde Mode',
    description: 'Enemies never stop coming — no "Next Round" to wait for. 2x as many enemies as the normal count curve.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: false,
    horde: true,
  },
  sandbox: {
    name: 'Sandbox',
    description:
      'No waves or rounds. Freely spawn any enemy type, no matter what you’ve defeated before, to test builds. ' +
      'Unlimited money — place, upgrade, and sell towers freely.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: true,
    horde: false,
  },
  // "Adventures" (direct request, relayed from the peer session): a
  // single, fixed special-event stage (The Hollow Event), not a mode a
  // player picks for any map — deliberately left OUT of MENU_MODE_ORDER
  // below, so it never shows up on the normal per-map "Choose a Mode"
  // screen. Only reachable via its own dedicated main-menu button (see
  // renderMenu()'s own 'start:adventure' entry and
  // activateRegion()'s handler), which sets selectedMap to
  // MAP_TYPES.theHollowEvent and starts this mode directly. Otherwise
  // plays exactly like Medium (standard health/speed/bounty, real
  // economy, waits for "Next Round") — adventureRoundCap is the one
  // thing that makes it genuinely different: round 50 is this stage's
  // own fixed, climactic final-boss round, not an endless climb, so once
  // that round's own wave clears, the run ends in a dedicated victory
  // state (see triggerStageComplete()/the round-cap check in update())
  // instead of ever offering a "round 51."
  adventure: {
    name: 'The Hollow Event',
    description: 'A single continuous run to round 50 — The Hollow Crow awaits.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: false,
    horde: false,
    adventureRoundCap: 50,
  },
  // Second parallel event stage, same shape as `adventure` above (own
  // fixed map/roster, own round-50 boss climax) — reachable only via the
  // event-select screen (see 'eventselect:blizzard' in activateRegion()),
  // also deliberately left out of MENU_MODE_ORDER.
  blizzard: {
    name: 'The Blizzard Event',
    description: 'A single continuous run to round 50 — the Woolly Mammoth awaits.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: false,
    horde: false,
    adventureRoundCap: 50,
  },
  // Alchemy (new secret main-menu feature, relayed from the peer session):
  // "a new entry called 'Alchemy' — a secret/hidden game-mode select
  // screen: clicking it shows a short list of unusual modifier modes the
  // player can pick before starting a run." The user only gave 3 names;
  // everything else below is this assistant's own read on each,
  // deliberately flagged back rather than silently assumed. All 3 are
  // picked on their own secret screen (renderAlchemySelect()) and then
  // played on any normal biome map, same "pick a map, modifier already
  // chosen" flow a World Map/Signpost run would otherwise reach
  // modeSelect for — see ALCHEMY_MODE_ORDER and selectedAlchemyModeKey's
  // own comments. Deliberately left out of MENU_MODE_ORDER, same
  // "reachable only through its own dedicated entry point" treatment
  // adventure/blizzard above already get.
  alternatingPaths: {
    name: 'Alternating Paths',
    description:
      'Every round, enemies enter from a different point and route themselves differently around the terrain. No committing your whole defense to just one lane.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: false,
    horde: false,
    // Judgment call (flagged back): every built-in map is openField: true
    // as of the Caves conversion — enemies no longer walk a fixed,
    // hand-authored MAP_PATHS waypoint list at all; each one gets its own
    // route computed fresh at spawn time by buildOpenFieldRoute() (map.js,
    // a grid+BFS pathfind from its own spawn point to the goal, threaded
    // around that map's obstacles). So "enemies switch which route they
    // take" is implemented against THAT system instead of the older,
    // now-effectively-dead MAP_PATHS/pathIndex one (see
    // createEnemyInstance()'s own comment in enemies.js): every round,
    // ALL of that round's spawns are forced onto the same spawn edge (on
    // a map with more than one, e.g. Whirlpool) and the same end of it
    // (every map) — alternating both each round — instead of each enemy
    // independently rolling its own edge/point. A different entry point
    // feeds a genuinely different BFS route around the map's own
    // obstacles, without this needing any new pathing code of its own —
    // see setForcedSpawnEdge() (enemies.js) and
    // applyAlternatingPathsForRound() (below) for the mechanism.
    alternatingPaths: true,
  },
  rotting: {
    name: 'Rotting',
    description:
      'Towers decay the longer they go untouched — upgrade or Cleanse one periodically to keep it in fighting shape.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: false,
    horde: false,
    // Judgment call (flagged back): "decay pressure... some cheap
    // refresh/cleanse action to reset a tower's rot timer" read on as a
    // round-based idle clock (not real time, since a player might pause
    // to think — rounds are the game's own existing unit of pacing
    // everywhere else) rather than mutating tower.stats permanently. See
    // touchTowerRot()/applyRotDecay() (below) for the mechanism: a
    // tower's damage/range decay toward a floor the longer it goes
    // without being placed/upgraded/Cleansed, visually dulling to a
    // moldy grey-green (drawRotOverlay(), towers.js) as it does.
    rotting: true,
  },
  pureChaos: {
    name: 'Pure Chaos',
    description: 'A random modifier rolls fresh every round — anything from a free round of towers to doubled enemy speed.',
    healthMultiplier: 1,
    speedMultiplier: 1,
    bountyMultiplier: 1,
    sandbox: false,
    horde: false,
    // Judgment call (flagged back): the exact modifier pool
    // (PURE_CHAOS_MODIFIERS, below) is this assistant's own pick of "an
    // anything-goes roguelite-modifier mode" — reusing the 3 numeric
    // levers every other mode already has (health/speed/bounty
    // multipliers) plus one new one (tower cost), rather than one-off
    // scripted events (e.g. "all towers free this round" literally is
    // just costMultiplier: 0), so it rides the exact same choke points
    // (applyModeToWaveComposition, getShopItemCost, the bounty payout
    // line) instead of a parallel effects system.
    pureChaos: true,
  },
};

// Alchemy's own secret mode-select screen (renderAlchemySelect()) lists
// exactly these 3, in this order — same "explicit order list, not every
// GAME_MODES key" convention MENU_MODE_ORDER already uses for the
// ordinary mode-select screen, and for the same reason: adventure/
// blizzard live in GAME_MODES too but must never show up on ANY mode
// list automatically.
const ALCHEMY_MODE_ORDER = ['alternatingPaths', 'rotting', 'pureChaos'];

// Every placed tower lives here, including the first one bought — there's
// no special "demo" tower anymore. The Upgrades panel always follows
// `selectedTower`, which the player sets by clicking a tower on the map.
let towers = [];
let selectedTower = null;

let round = 1;
let currentWave = [];

// Starting money — same in every mode; nothing about starting money
// differing per mode was ever asked for, so this doesn't vary. Bumped
// from $50 to $75 (direct request, part of the same balance pass that
// doubled every tower's base placement cost — see SHOP_ITEMS) so the
// player can still afford an opening tower or two under the new prices
// without feeling too pinched in the first couple of rounds.
const STARTING_MONEY = 75;
let money = STARTING_MONEY;

// Player/base health — starts at 500, loses an enemy's own max HP (not
// whatever partial HP it had left after tower damage — a tougher enemy
// that gets through should punish more; the user's phrasing was a little
// ambiguous, this is the reading taken) every time that enemy reaches the
// goal instead of dying first. Hitting 0 ends the run (see triggerGameOver
// below). Sandbox deliberately never touches this at all — consistent
// with its existing "no-consequence testing space" philosophy (same
// reasoning as its unlimited money) rather than tracking loss but
// clamping it at some floor above 0.
const PLAYER_STARTING_HEALTH = 500;
let playerHealth = PLAYER_STARTING_HEALTH;

// Sandbox gets unlimited money: every affordability check below goes
// through this instead of a raw `money >= cost` comparison. `money` itself
// is left completely alone (still earns bounties, still gets spent) — it's
// just never checked or displayed as a real number while in Sandbox, so it
// can't go "weird" (overflow, drift) no matter how it changes underneath.
function canAfford(cost) {
  return Boolean(currentMode && currentMode.sandbox) || money >= cost;
}

// Buyable towers. Scaffolded as a list so more towers can be added later;
// only the Sunflower is a real purchasable option for now.
// Base placement costs doubled across the board (direct request, part of
// the same balance pass as the $75 starting money above) — just the shop
// price to place a brand new tower, not any upgrade cost.
const SHOP_ITEMS = [
  { typeKey: 'sunflower', name: 'Sunflower', cost: 50 }, // was 25
  { typeKey: 'rose', name: 'Rose', cost: 90 }, // was 45
  { typeKey: 'mushroom', name: 'Mushroom', cost: 150 }, // was 75
  { typeKey: 'corpseFlower', name: 'Corpse Flower', cost: 750 }, // direct request — a brand-new 5th base tower
  { typeKey: 'arcticWillow', name: 'Arctic Willow', cost: 80 }, // direct request — a brand-new 6th base tower
  { typeKey: 'bananaPlant', name: 'Banana Plant', cost: 70 }, // direct request — a brand-new 7th base tower, the first waterType: true tower
  { typeKey: 'pineTree', name: 'Pine Tree', cost: 75 }, // direct request — a brand-new 8th base tower, between Arctic Willow's $80 and Banana Plant's $70
  // Booming Bananas (new feature, relayed from the peer session): a
  // one-shot, consumable placeable (not a persistent tower) — see
  // TOWER_TYPES.boomingBananas (towers.js) for why it still goes through
  // this same SHOP_ITEMS/selectedShopItem flow despite being consumable,
  // and updateBoomingBananas() below for its fuse/detonation logic. $25 —
  // a cash cost, same currency every other shop item uses (not Barks),
  // deliberately well under Sunflower's $50 (the cheapest PERSISTENT
  // tower) since this is spent once per use, not a standing investment.
  // Direct follow-up request: now also sold as a one-time Barks Shop
  // unlock (BARKS_SHOP_ITEMS, same screen as Pesticide/Fertilizer) —
  // this entry/cost/behavior are completely unchanged by that; only
  // whether it shows up as a clickable tile here is gated, by
  // getVisibleShopItems() below, until that one-time unlock is bought.
  { typeKey: 'boomingBananas', name: 'Booming Bananas', cost: 25 },
  // Thorns (new shop item, relayed from the peer session): a second
  // one-shot consumable placeable, same shape as Booming Bananas above —
  // click-to-place, $25 cash. See TOWER_TYPES.thorns (towers.js) for the
  // touch-trigger mechanic and updateThorns() below for the trigger
  // logic. Direct follow-up request: "same treatment as Booming
  // Bananas" — now also sold as a one-time Barks Shop unlock
  // (BARKS_SHOP_ITEMS below); this entry/cost/behavior are completely
  // unchanged by that, only whether it shows up as a clickable tile here
  // is gated, by getVisibleShopItems() below, until that unlock is
  // bought.
  { typeKey: 'thorns', name: 'Thorns', cost: 25 },
];

function getShopItemCost(item) {
  // Pure Chaos (Alchemy): the only one of its 3 rolled modifiers that
  // changes a cost rather than a combat number — see PURE_CHAOS_MODIFIERS'
  // own comment. Every other mode's costMultiplier is implicitly 1 (there's
  // nothing to read outside Pure Chaos), so this is a no-op everywhere else.
  if (currentMode && currentMode.pureChaos && pureChaosModifier) {
    return Math.max(0, Math.round(item.cost * pureChaosModifier.costMultiplier));
  }
  return item.cost;
}

// Which SHOP_ITEMS entries actually show up as clickable tiles in the
// in-run build-shop panel (see its own render loop below). Every item is
// visible by default — Booming Bananas and Thorns are the exceptions,
// each gated behind its own Barks Shop unlock (see BARKS_SHOP_ITEMS' own
// comments on those items for why: a Barks purchase here just gates
// whether an item shows up at all, not a second purchase flow). A plain
// Set of gated typeKeys, rather than one `||` clause per item, so a 3rd
// gated item is a one-line addition here instead of a growing boolean
// expression. SHOP_ITEMS itself, and every other lookup against it
// (cost, placement, tests), is untouched.
const BARKS_GATED_SHOP_ITEM_KEYS = new Set(['boomingBananas', 'thorns']);
function getVisibleShopItems() {
  return SHOP_ITEMS.filter((item) => !BARKS_GATED_SHOP_ITEM_KEYS.has(item.typeKey) || isBarksItemUnlocked(item.typeKey));
}

// Booming Bananas (new feature, relayed from the peer session): a one-shot
// consumable placed exactly like a tower (see handleCanvasTap()'s existing
// selectedShopItem placement flow — completely unmodified for this; it
// already treats "any TOWER_TYPES entry" generically) but with none of a
// real tower's ongoing behavior. Rather than inventing a parallel
// placement/blocking system, it's a genuine TOWER_TYPES entry (so it gets
// placement-blocking/valid-ground/visual-size for free, the exact
// "follows the same placement rules" the request asked for) with
// TOWER_TYPES.boomingBananas.consumable === true as the one flag that
// opts it out of the parts that don't apply: updateTowerAttack() and the
// open-field movement loop both skip it (see their own call
// sites/early-returns), and its upgradePaths are [null, null, null], the
// same "no upgrades" shape the Prodigies already use.
const BOOMING_BANANAS_FUSE_SECONDS = 0.5;

// Ticked every frame (like updateTowerAttack) rather than only while armed
// for placement — once placed, a bomb's own fuse must keep burning
// regardless of what the player does next. Collects detonations first,
// then removes them from `towers` in one pass after the loop, rather than
// mutating `towers` while iterating it.
function updateBoomingBananas(deltaSeconds) {
  const detonated = [];
  towers.forEach((tower) => {
    if (tower.type !== 'boomingBananas') return;
    tower.fuseTimer += deltaSeconds;
    tower.fuseProgress = Math.min(1, tower.fuseTimer / BOOMING_BANANAS_FUSE_SECONDS);
    if (tower.fuseTimer >= BOOMING_BANANAS_FUSE_SECONDS) detonated.push(tower);
  });
  if (detonated.length === 0) return;

  detonated.forEach((tower) => {
    const { damage, range } = TOWER_TYPES.boomingBananas.baseStats;
    // Same "retarget damageEnemy() generically" AoE approach every other
    // radius effect in the game already uses — see applyAvalancheSplash's
    // own comment above for the fuller explanation.
    getEnemiesInRadius(tower.x, tower.y, range).forEach((enemy) => damageEnemy(enemy, damage, tower));
    boomBursts.push({ x: tower.x, y: tower.y, radius: range, timeRemaining: BOOM_BURST_DURATION });
    if (selectedTower === tower) selectedTower = null; // same cleanup the sell-tower handler does
  });
  towers = towers.filter((tower) => !detonated.includes(tower));
}

// Thorns (new shop item, relayed from the peer session): a touch-trigger
// one-shot trap, not a timed fuse — the FIRST enemy found within its own
// small trigger radius takes a flat hit and the trap is consumed, the
// exact same "step on it, single enemy, one-shot" shape Rose's own Root
// Path traps already use (see updateTowerRoots()/ROOT_TRIGGER_RADIUS
// above), just filtering the standalone `towers` array directly instead
// of a per-tower `.roots` sub-list. No deltaSeconds needed — there's no
// timer, just a proximity check — ticked every frame regardless.
function updateThorns() {
  towers = towers.filter((tower) => {
    if (tower.type !== 'thorns') return true;
    const [victim] = getEnemiesInRadius(tower.x, tower.y, TOWER_TYPES.thorns.baseStats.range);
    if (!victim) return true;
    damageEnemy(victim, TOWER_TYPES.thorns.baseStats.damage, tower);
    if (selectedTower === tower) selectedTower = null; // same cleanup the sell-tower handler does
    return false; // consumed either way — a one-shot trap, same as a root
  });
}

// Visual-only detonation flashes (new feature) — same small standalone
// effect-array shape dirtTrailMarks/floatingTexts already use, so a burst
// can keep animating for BOOM_BURST_DURATION after the bomb itself (and
// its tile) is already gone from `towers`, instead of coupling the visual
// to the tower object's own (very short) lifetime.
let boomBursts = [];
const BOOM_BURST_DURATION = 0.4;

function updateBoomBursts(deltaSeconds) {
  boomBursts.forEach((burst) => {
    burst.timeRemaining -= deltaSeconds;
  });
  boomBursts = boomBursts.filter((burst) => burst.timeRemaining > 0);
}

function renderBoomBursts(ctx) {
  boomBursts.forEach((burst) => {
    const progress = 1 - burst.timeRemaining / BOOM_BURST_DURATION;
    drawBoomBurst(ctx, burst.x, burst.y, burst.radius, progress);
  });
}

// The Fungal Mess's reanimated purple zombie deals this flat amount when it
// reaches the goal, replacing (not adding to) the usual maxHealth-based
// leak damage every other enemy deals — see update()'s leaked-enemy block.
const PURPLE_ZOMBIE_LEAK_DAMAGE = 20;

// Prodigies (reworked per direct request: an upgrade on an already-maxed
// tower, not a separate standalone tower bought from the shop). Once a
// base tower reaches tier 4 on its own chosen path, it can be upgraded ONE
// MORE TIME into its ultimate "Prodigy" form — see activateRegion()'s
// 'prodigy-upgrade' branch, which replaces the tower in place (same spot
// on the field) rather than requiring a brand-new placement. Looked up by
// base type -> Prodigy typeKey; the inverse of PRODIGY_BASE_TYPE
// (towers.js), computed on demand rather than hand-maintained as a second
// mapping that could drift out of sync with it.
function getProdigyTypeKeyFor(baseTypeKey) {
  return Object.keys(PRODIGY_BASE_TYPE).find((key) => PRODIGY_BASE_TYPE[key] === baseTypeKey) || null;
}

// The Prodigy option available for a specific tower right now, or null if
// none applies — re-checked fresh every call (not cached), same as every
// other live UI-gating function in this file. null covers every reason a
// tower might not have one: it's not maxed yet, its base type doesn't have
// a Prodigy at all (Corpse Flower), or that Prodigy is already capped at 1
// on the field (independent per type — a maxed Rose never blocks a maxed
// Sunflower's own option, and vice versa).
function getProdigyOption(tower) {
  if (!tower || tower.upgradesPurchased < 4) return null;
  const prodigyTypeKey = getProdigyTypeKeyFor(tower.type);
  if (!prodigyTypeKey) return null;
  if (towers.some((other) => other.type === prodigyTypeKey)) return null;
  const prodigyType = TOWER_TYPES[prodigyTypeKey];
  return { typeKey: prodigyTypeKey, name: prodigyType.name, cost: prodigyType.cost };
}

// How far a placed tower's center must stay from the path's centerline,
// on top of the path's own half-width — keeps towers clear of the lane
// instead of just touching its edge.
const PLACEMENT_PATH_MARGIN = 20;

// Minimum click-hit radius for selecting a tower, so a tiny (shrunk) tower
// is still easy to click.
const MIN_SELECT_RADIUS = 18;

let selectedShopItem = null;
let mouseX = null;
let mouseY = null;

// The map chosen on the map-select screen, carried into mode-select and
// then into startGame() below. Stays set after a game starts (so "← Menu"
// followed by picking a mode again defaults back to the same map — see
// renderMapSelect) until a different map is explicitly chosen.
let selectedMap = MAP_TYPES.deepForest;

// Alchemy (new secret main-menu feature, relayed from the peer session):
// which of the 3 modifier modes (see ALCHEMY_MODE_ORDER/GAME_MODES below)
// was picked on the secret 'alchemy' screen, carried through the ordinary
// map-select carousel exactly like selectedMap above — set when a card on
// renderAlchemySelect() is clicked, read (and cleared) the moment a map is
// then picked (see the 'mapselect:' handler in activateRegion()), which
// skips the normal 'modeSelect' screen entirely and starts the game
// directly in this mode. null whenever the player reached mapSelect via
// the ordinary Signpost/World Map routes instead.
let selectedAlchemyModeKey = null;

// Which enemy types (ENEMY_TYPES/BOSS_TYPES keys) the player has ever
// killed at least once in a real (non-Sandbox) game — persisted across
// sessions via localStorage, since this is what gates Sandbox's spawn
// palette (see renderSandboxSpawnSection()). Wrapped in try/catch: a
// private-browsing tab or a blocked/disabled localStorage shouldn't crash
// the game, it just won't remember between visits.
const DEFEATED_ENEMIES_STORAGE_KEY = 'bugTowerDefense.defeatedEnemies';

function loadDefeatedEnemyKeys() {
  try {
    const raw = localStorage.getItem(DEFEATED_ENEMIES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch (error) {
    return new Set();
  }
}

function saveDefeatedEnemyKeys() {
  try {
    localStorage.setItem(DEFEATED_ENEMIES_STORAGE_KEY, JSON.stringify([...defeatedEnemyKeys]));
  } catch (error) {
    // Nothing to do — this run just won't persist.
  }
}

let defeatedEnemyKeys = loadDefeatedEnemyKeys();

// Called on every real kill (see update()) — Sandbox kills never call this,
// so Sandbox itself can't be used to unlock its own spawn palette.
function recordDefeatedEnemy(enemyKey) {
  if (defeatedEnemyKeys.has(enemyKey)) return;
  defeatedEnemyKeys.add(enemyKey);
  saveDefeatedEnemyKeys();
  menuTrophyEnemies = null; // invalidate — the main menu's trophy trail rebuilds next time it's shown
}

// Barks (new feature, relayed from the peer session): a second currency,
// separate from in-run `money` — persists across sessions the same way
// defeatedEnemyKeys does above (localStorage, wrapped in try/catch so a
// private-browsing tab or blocked storage can't crash the game, it just
// won't remember between visits), and is spent in its own Barks Shop
// (BARKS_SHOP_ITEMS below) on permanent, account-wide unlocks rather than
// anything tied to a single run.
const BARKS_STORAGE_KEY = 'bugTowerDefense.barks';
const BARKS_UNLOCKS_STORAGE_KEY = 'bugTowerDefense.barksUnlocks';

function loadBarks() {
  try {
    const raw = localStorage.getItem(BARKS_STORAGE_KEY);
    const parsed = raw === null ? 0 : JSON.parse(raw);
    return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0;
  } catch (error) {
    return 0;
  }
}

function saveBarks() {
  try {
    localStorage.setItem(BARKS_STORAGE_KEY, JSON.stringify(barks));
  } catch (error) {
    // Nothing to do — this run just won't persist.
  }
}

let barks = loadBarks();

function loadBarksUnlocks() {
  try {
    const raw = localStorage.getItem(BARKS_UNLOCKS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch (error) {
    return new Set();
  }
}

function saveBarksUnlocks() {
  try {
    localStorage.setItem(BARKS_UNLOCKS_STORAGE_KEY, JSON.stringify([...barksUnlocks]));
  } catch (error) {
    // Nothing to do — this run just won't persist.
  }
}

let barksUnlocks = loadBarksUnlocks();

// How many Barks a map/mode's own "level clear" (see BARKS_MILESTONE_ROUND
// below) awards, scaled by that map's existing Easy/Medium/Hard difficulty
// tier (MAP_DIFFICULTY_MULTIPLIER, enemies.js) — keyed by terrain rather
// than by GAME_MODES key, since the award is about which MAP was cleared,
// not which mode it was cleared in. Deep Forest (Easy) is the floor, the
// Hard-tier ocean/tundra/volcano/deepSea terrains the ceiling, Medium-tier
// marsh/desert/caves interpolated between them, and hollow (The Hollow
// Event) set a notch above the hardest regular map given its length and
// real round-50 boss fight.
const BARKS_AWARD_BY_TERRAIN = {
  forest: 10,
  marsh: 35,
  desert: 35,
  caves: 35,
  ocean: 100,
  tundra: 100,
  volcano: 100,
  deepSea: 100,
  hollow: 120,
  blizzard: 120, // same tier as Hollow Event — its own parallel round-50 event stage
};

function getBarksAwardForTerrain(terrain) {
  return BARKS_AWARD_BY_TERRAIN[terrain] || 0;
}

// Most maps are endless with no existing "victory" condition — only The
// Hollow Event has one (round 50, see adventureRoundCap above). Rather than
// giving every mode that same round-cap-ends-the-run treatment (which would
// break the deliberate "Medium mode never ends" behavior locked in by
// test/the-hollow-event.test.js), "beating a level" for Barks purposes is
// defined as a separate, additive milestone: the first time an ordinary
// run's round reaches BARKS_MILESTONE_ROUND with the board fully clear, it
// grants Barks and shows a transient on-screen banner — see the dedicated
// check in update() — without ever touching gameState, so every mode that
// isn't The Hollow Event keeps climbing past round 50 exactly as before.
const BARKS_MILESTONE_ROUND = 50;
const BARKS_BANNER_DURATION = 3; // seconds the "+N Barks" HUD banner stays up

// Guards against re-awarding every single frame once round >= 50 with an
// empty board (which stays true for many frames in an endless mode) — reset
// on every new run by startGame().
let barksAwardedThisRun = false;
let barksAwardBanner = null; // { amount, remaining } while the HUD banner is showing

function awardLevelCompleteBarks() {
  if (barksAwardedThisRun) return 0;
  barksAwardedThisRun = true;
  const amount = getBarksAwardForTerrain(getActiveMap().terrain);
  if (amount <= 0) return 0;
  barks += amount;
  saveBarks();
  barksAwardBanner = { amount, remaining: BARKS_BANNER_DURATION };
  return amount;
}

function updateBarksAwardBanner(deltaSeconds) {
  if (!barksAwardBanner) return;
  barksAwardBanner.remaining -= deltaSeconds;
  if (barksAwardBanner.remaining <= 0) barksAwardBanner = null;
}

function renderBarksAwardBanner(ctx) {
  if (!barksAwardBanner) return;
  ctx.save();
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(255, 213, 79, 0.8)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#ffd54f';
  ctx.fillText(`+${barksAwardBanner.amount} Barks!`, WORLD_WIDTH / 2, 34);
  ctx.restore();
}

// The Barks Shop's own catalog — 2 items for now (direct request, relayed
// from the peer session). Both are permanent, one-time unlocks (not
// consumed on use): once bought, the ability is available to activate in
// every future run, any number of times, same as how an upgrade-path
// unlock behaves. Piece 1 (this commit) only wires up the currency/shop
// plumbing — the actual in-run activation behavior for each (Pesticide's
// board-wide damage pulse + cooldown, Fertilizer's click-a-tower attack-
// speed buff) lands in its own follow-up piece.
const BARKS_SHOP_ITEMS = [
  {
    key: 'pesticide',
    name: 'Pesticide',
    cost: 50,
    description: 'Activatable in any run: deals 5 damage to every enemy on the board, then a 10-round cooldown.',
  },
  {
    key: 'fertilizer',
    name: 'Fertilizer',
    cost: 100,
    description: 'Activatable in any run: click a placed tower to boost its attack speed by 25% for the next 10 rounds.',
  },
  // Booming Bananas (new feature, relayed from the peer session): "make
  // Booming Bananas purchasable from the Barks Shop, as an item card...
  // instead of (or in addition to) however it's currently exposed in the
  // build/placement UI." Unlike Pesticide/Fertilizer, Booming Bananas was
  // ALREADY a real SHOP_ITEMS entry (the in-run build-shop panel), with
  // its own $25 cash cost and click-to-place flow, unchanged by this —
  // see this file's own "Booming Bananas" comment above SHOP_ITEMS. Judgment
  // call on "buy then place": rather than inventing a second purchase
  // flow (this screen can't "arm a placement cursor" — it isn't shown
  // mid-run), this Barks card is a permanent UNLOCK, same shape as
  // Pesticide/Fertilizer's own one-time purchase — it gates whether
  // Booming Bananas appears in the in-run build-shop panel at all (see
  // the `isBarksItemUnlocked('boomingBananas')` filter on SHOP_ITEMS'
  // own render loop below), while the actual "buy then place" flow stays
  // exactly the existing tower-placement click-to-place interaction,
  // $25 cash per bomb, same as before. 50 Barks (same tier as Pesticide,
  // not Fertilizer) since — like Pesticide — nothing about using it is
  // cooldown-gated once unlocked, just cash-gated, same as any other
  // shop item. Flagging this back per the request's own ask.
  {
    key: 'boomingBananas',
    name: 'Booming Bananas',
    cost: 50,
    description: 'Unlocks Booming Bananas in the build Shop: a $25 one-shot placeable that explodes after 0.5s for 10 damage in its blast radius.',
  },
  // Thorns (direct follow-up request, relayed from the peer session):
  // "same treatment as Booming Bananas" — same shape as that item's own
  // card just above (a permanent unlock gating SHOP_ITEMS' own visibility
  // via BARKS_GATED_SHOP_ITEM_KEYS, not a 2nd purchase flow), same 50
  // Barks cost tier, per the request's own "consistent with whatever
  // tier/cost you gave Booming Bananas' unlock." Thorns' own mechanics
  // ($25 cash, one-shot 10 dmg touch trap) are completely unchanged.
  {
    key: 'thorns',
    name: 'Thorns',
    cost: 50,
    description: 'Unlocks Thorns in the build Shop: a $25 one-shot trap that deals 10 damage to the first enemy that steps on it.',
  },
];

function isBarksItemUnlocked(key) {
  return barksUnlocks.has(key);
}

function purchaseBarksItem(key) {
  const item = BARKS_SHOP_ITEMS.find((entry) => entry.key === key);
  if (!item) return false;
  if (barksUnlocks.has(key)) return false;
  if (barks < item.cost) return false;
  barks -= item.cost;
  barksUnlocks.add(key);
  saveBarks();
  saveBarksUnlocks();
  return true;
}

// Pesticide (Barks Shop item 2 of 2, piece 2 of this feature): once
// unlocked, activatable during any run — see the new "Abilities" panel
// section (renderBarksAbilitiesSection) and its 'ability:pesticide'
// activateRegion handler below — for a flat 5 damage to every enemy
// currently on the board, then a 10-ROUND cooldown before it can fire
// again. Direct follow-up request: changed from a 10-SECOND real-time
// cooldown to a round-based one, for consistency with Fertilizer's own
// round-based duration tracking below — tracked the same way
// (pesticideCooldownUntilRound, an absolute expiry round compared against
// the live `round` global) rather than a per-frame countdown, which is why
// update() no longer needs to tick anything for this every frame. Reset
// per-run by startGame().
const PESTICIDE_DAMAGE = 5;
const PESTICIDE_COOLDOWN_ROUNDS = 10;
let pesticideCooldownUntilRound = 0;

function canActivatePesticide() {
  return gameState === 'playing' && isBarksItemUnlocked('pesticide') && round >= pesticideCooldownUntilRound;
}

function getPesticideCooldownRoundsRemaining() {
  return Math.max(0, pesticideCooldownUntilRound - round);
}

function activatePesticide() {
  if (!canActivatePesticide()) return false;
  // Goes through the same damageEnemy() choke point every other damage
  // source does (no sourceTower — this isn't attributed to any tower's own
  // totalDamageDealt) — any armor-shred/threshold interaction an enemy
  // already has applies exactly as it would to a tower's hit, and
  // update()'s own updateEnemies() call (already running every frame)
  // picks up any kills/bounty the very next frame, same as it already does
  // for every other damage source.
  activeEnemies.forEach((enemy) => damageEnemy(enemy, PESTICIDE_DAMAGE));
  pesticideCooldownUntilRound = round + PESTICIDE_COOLDOWN_ROUNDS;
  return true;
}

// Fertilizer (Barks Shop item 2 of 2, piece 3 of this feature): once
// unlocked, a two-step click-to-target activation — click the ability
// button (which enters "pick a tower" mode, see fertilizerTargeting below
// and its handleCanvasTap() interception) then click one of your placed
// towers to boost THAT tower's attack speed by 25% for the next 10 rounds.
// Direct follow-up request: Fertilizer now also has its own 10-round
// cooldown, independent of Pesticide's (using one never gates the other)
// and independent of the buff's own 10-round duration on the targeted
// tower — tracked the exact same absolute-expiry-round way as both of
// those, via fertilizerCooldownUntilRound below.
const FERTILIZER_SPEED_MULTIPLIER = 1 / 1.25; // a 25% faster attack cadence = a 20% shorter interval
const FERTILIZER_DURATION_ROUNDS = 10;
const FERTILIZER_COOLDOWN_ROUNDS = 10;
let fertilizerCooldownUntilRound = 0;

// True while the player has clicked the Fertilizer button and is now
// expected to click a placed tower to apply it to (or click empty
// ground/anything else to cancel) — same "armed, waiting for a world
// click" shape selectedShopItem already uses for tower placement, kept as
// its own separate flag since the two targeting modes are mutually
// exclusive (see activateRegion's 'shop:'/'ability:fertilizer' handlers)
// rather than reusing selectedShopItem's own placement-specific logic.
let fertilizerTargeting = false;

function canActivateFertilizer() {
  return gameState === 'playing' && isBarksItemUnlocked('fertilizer') && round >= fertilizerCooldownUntilRound;
}

function getFertilizerCooldownRoundsRemaining() {
  return Math.max(0, fertilizerCooldownUntilRound - round);
}

// `round + FERTILIZER_DURATION_ROUNDS` rather than a plain countdown
// ticked on every round-advance call site: comparing directly against the
// live `round` global works identically in every mode (Medium's
// startNextRound(), Horde's own manual `round += 1`, even Sandbox where
// round never advances at all — there the buff is simply permanent, the
// same "no real consequences" spirit Sandbox already has elsewhere) with
// no extra bookkeeping needed anywhere else. Starting the cooldown here
// (rather than in activateRegion's 'ability:fertilizer' handler, which
// only enters targeting mode) keeps it tied to an actual application
// landing on a tower, same moment the buff itself starts.
function applyFertilizer(tower) {
  tower.fertilizerExpiresAtRound = round + FERTILIZER_DURATION_ROUNDS;
  fertilizerCooldownUntilRound = round + FERTILIZER_COOLDOWN_ROUNDS;
}

function isFertilizerActive(tower) {
  return Boolean(tower.fertilizerExpiresAtRound) && round < tower.fertilizerExpiresAtRound;
}

// Every map the map-select screen can offer. The map editor (and the
// custom/imported maps it produced) was removed — this now just lists the
// built-ins, but stays its own function since renderMapSelect() already
// calls it and shouldn't care whether the list is built-ins-only or not.
function listAllMaps() {
  return MAP_TYPE_ORDER.map((key) => MAP_TYPES[key]);
}

// Pure Chaos (Alchemy): the pool a fresh modifier is rolled from at the
// start of every round (see rollPureChaosModifier()/beginAlchemyRound()
// below) — this assistant's own pick of "an anything-goes roguelite-
// modifier mode," reusing the 3 numeric levers every other mode already
// has (health/speed/bounty multipliers, read at the exact same choke
// points — applyModeToWaveComposition/the bounty payout line in update())
// plus one new one (costMultiplier, read by getShopItemCost) rather than
// one-off scripted events; "all towers free this round" is simply
// costMultiplier: 0, not a special case. `label` is shown in the Wave
// panel (renderWaveSection) for the whole round it's active, so the
// player always knows what's currently in effect.
const PURE_CHAOS_MODIFIERS = [
  { key: 'freeTowers', label: 'Chaos: towers are free this round!', healthMultiplier: 1, speedMultiplier: 1, bountyMultiplier: 1, costMultiplier: 0 },
  { key: 'halfCost', label: 'Chaos: towers cost half this round!', healthMultiplier: 1, speedMultiplier: 1, bountyMultiplier: 1, costMultiplier: 0.5 },
  { key: 'doubleSpeed', label: 'Chaos: enemies move 2x speed this round!', healthMultiplier: 1, speedMultiplier: 2, bountyMultiplier: 1, costMultiplier: 1 },
  { key: 'doubleHealth', label: 'Chaos: enemies have 2x health this round!', healthMultiplier: 2, speedMultiplier: 1, bountyMultiplier: 1, costMultiplier: 1 },
  { key: 'halfHealth', label: 'Chaos: enemies have half health this round!', healthMultiplier: 0.5, speedMultiplier: 1, bountyMultiplier: 1, costMultiplier: 1 },
  { key: 'tripleBounty', label: 'Chaos: triple bounty this round!', healthMultiplier: 1, speedMultiplier: 1, bountyMultiplier: 3, costMultiplier: 1 },
];

// This round's rolled modifier (one of PURE_CHAOS_MODIFIERS, or null
// outside Pure Chaos / before the first round rolls one) — read by
// applyModeToWaveComposition, getShopItemCost, update()'s own bounty
// payout line, and renderWaveSection's own status line.
let pureChaosModifier = null;

function rollPureChaosModifier() {
  pureChaosModifier = PURE_CHAOS_MODIFIERS[Math.floor(random() * PURE_CHAOS_MODIFIERS.length)];
}

// Rotting (Alchemy): a tower's damage/range decay toward a floor the
// longer it goes without being placed/upgraded/Cleansed — see
// touchTowerRot()/applyRotDecay() below. Grace period first (no decay at
// all for the first few idle rounds, so a perfectly good early build
// isn't punished for not being touched every single round), then a flat
// per-round step up to a cap — a rotted tower is weakened, never made
// useless, so it's always still worth Cleansing/upgrading rather than
// just selling.
const ROT_GRACE_ROUNDS = 4;
const ROT_DECAY_PER_ROUND = 0.08;
const ROT_MAX_DECAY = 0.6;
// Flat price for the Cleanse button in the Selected Tower panel — cheap
// on purpose ("some cheap refresh/cleanse action," the request's own
// words), deliberately not scaled to the tower's own cost the way a real
// upgrade tier is, since its only job is resetting the clock, not adding
// power.
const CLEANSE_COST = 15;

// Un-rots a tower back to its last clean (pre-decay) stats, if currently
// rotted, and resets its idle clock to the current round — shared by
// tower placement (handleCanvasTap), a successful upgrade purchase, and
// the Cleanse button, so all 3 "I touched this tower" moments can't drift
// apart on what resetting the clock actually does. A harmless no-op
// outside Rotting mode (rotBaseStats stays null, rotLevel stays 0), so it
// needs no mode check at any of its call sites.
function touchTowerRot(tower) {
  if (tower.rotBaseStats) {
    tower.stats.damage = tower.rotBaseStats.damage;
    tower.stats.range = tower.rotBaseStats.range;
    tower.rotBaseStats = null;
  }
  tower.rotLevel = 0;
  tower.lastTouchedRound = round;
}

// Called once per round (Rotting mode only, see beginAlchemyRound()
// below) to age every placed tower. `rotBaseStats` is snapshotted exactly
// once, the moment a tower first crosses the grace period — its own last
// CLEAN damage/range, not whatever the stats currently read — so decay is
// always computed as a fraction of that one fixed baseline (never
// compounding round over round) and touchTowerRot() above always has an
// exact, undistorted value to restore.
function applyRotDecay() {
  towers.forEach((tower) => {
    const idleRounds = round - tower.lastTouchedRound;
    const decay = Math.min(ROT_MAX_DECAY, Math.max(0, idleRounds - ROT_GRACE_ROUNDS) * ROT_DECAY_PER_ROUND);
    if (decay <= 0) {
      tower.rotLevel = 0;
      return;
    }
    if (!tower.rotBaseStats) {
      tower.rotBaseStats = { damage: tower.stats.damage, range: tower.stats.range };
    }
    tower.stats.damage = tower.rotBaseStats.damage * (1 - decay);
    tower.stats.range = tower.rotBaseStats.range * (1 - decay);
    tower.rotLevel = decay / ROT_MAX_DECAY;
  });
}

// Applies the current mode's health/speed multipliers to a wave composition
// generated by enemies.js's generateWave() — kept entirely in game.js so
// enemies.js itself stays mode-agnostic (it only knows about rounds/health
// scaling, not game modes). Bosses go through the exact same map() as
// regular entries; nothing in the brief exempted them.
//
// Pure Chaos (Alchemy) follow-up: layers that round's own rolled
// health/speed multiplier on top of currentMode's own (1 outside Pure
// Chaos, or whenever nothing's been rolled yet) — same combined-multiplier
// shape, just two factors instead of one, so every mode keeps reading as
// "the current mode's numbers," Pure Chaos included.
function applyModeToWaveComposition(composition) {
  const chaos = currentMode.pureChaos && pureChaosModifier ? pureChaosModifier : null;
  const healthMultiplier = currentMode.healthMultiplier * (chaos ? chaos.healthMultiplier : 1);
  const speedMultiplier = currentMode.speedMultiplier * (chaos ? chaos.speedMultiplier : 1);
  return composition.map((entry) => ({
    ...entry,
    health: Math.max(1, Math.round(entry.health * healthMultiplier)),
    speedMultiplier: entry.speedMultiplier * speedMultiplier,
  }));
}

// Alchemy's "Alternating Paths" mode: forces every spawn in the round
// about to start from the same spawn edge (alternating which one, on a
// map with more than one) and the same end of it (alternating every
// round, 12%/88% along it rather than a true 0/1 extreme so the forced
// point still sits comfortably inside the edge, never right on its own
// corner), instead of each enemy independently rolling its own edge/point
// — see setForcedSpawnEdge()/createEnemyInstance() (enemies.js). A no-op
// (forces nothing, falls back to the original per-enemy roll) outside
// that mode — see GAME_MODES.alternatingPaths' own comment for why this,
// not the older MAP_PATHS/pathIndex system, is the real mechanism now
// that every built-in map is open-field.
function applyAlternatingPathsForRound() {
  if (currentMode.alternatingPaths) {
    const edgeIndex = round % MAP_SPAWN_EDGES.length;
    const side = round % 2 === 0 ? 0.12 : 0.88;
    setForcedSpawnEdge(edgeIndex, side);
  } else {
    setForcedSpawnEdge(null, null);
  }
}

// Shared round-start hook for all 3 Alchemy modes — called once per round,
// right before that round's wave composition is generated, by both
// startGame()'s own round-1 hand-off and startNextRound() below, so the
// 3 mechanics can't drift apart between "the first round" and "every round
// after." Each mode's own flag gates its own piece; a run in any other
// mode (including Sandbox/Horde, which never call this at all — see their
// own branches in startGame()) touches none of this.
function beginAlchemyRound() {
  applyAlternatingPathsForRound();
  if (currentMode.rotting) applyRotDecay();
  if (currentMode.pureChaos) {
    rollPureChaosModifier();
  } else {
    pureChaosModifier = null;
  }
}

// Resets every piece of run state and starts a fresh game in the chosen
// mode — the only place any of this state gets initialized now that it's
// not run unconditionally at module load (the player has to pick a mode
// on the menu first). Sandbox never auto-spawns a wave; every other mode
// spawns round 1 immediately, same as the game always has.
function startGame(modeKey) {
  setActiveMap(selectedMap);
  currentModeKey = modeKey;
  currentMode = GAME_MODES[modeKey];
  gameState = 'playing';

  towers = [];
  selectedTower = null;
  selectedShopItem = null;
  dirtTrailMarks = [];
  boomBursts = [];
  lanternfishActive = false;
  lanternfishTimer = 0;
  lanternfishTriggeredRound = 0;
  projectiles = [];
  round = 1;
  barksAwardedThisRun = false;
  barksAwardBanner = null;
  pesticideCooldownUntilRound = 0;
  fertilizerCooldownUntilRound = 0;
  fertilizerTargeting = false;
  money = STARTING_MONEY;
  playerHealth = PLAYER_STARTING_HEALTH;
  wildlife = createWildlifeSwarm(getActiveMap());
  // Alchemy state, reset unconditionally — defensive against a leftover
  // forced spawn edge/rolled modifier surviving from a PREVIOUS run into a
  // fresh one in a completely different (non-Alchemy) mode, since
  // Sandbox/Horde below never call beginAlchemyRound() at all to
  // naturally clear it.
  setForcedSpawnEdge(null, null);
  pureChaosModifier = null;

  if (currentMode.sandbox) {
    currentWave = [];
    spawnWave([]); // clears activeEnemies without duplicating that logic here
  } else if (currentMode.horde) {
    spawnWave([]); // same "clear activeEnemies" starting point as every other mode
    startHordeBatch();
  } else {
    beginAlchemyRound();
    currentWave = applyModeToWaveComposition(generateWave(round));
    spawnWave(currentWave);
  }
}

// Snapshot of a couple of stats at the moment the run ended, so the Game
// Over screen can show them after gameState has moved on from 'playing'
// (round/currentMode themselves keep changing/reset on the next game).
let gameOverStats = { round: 0, modeName: '' };

function triggerGameOver() {
  gameOverStats = { round, modeName: currentMode ? currentMode.name : '' };
  gameState = 'gameOver';
}

// The Hollow Event ("Adventures," direct request): same snapshot-stats
// shape as gameOverStats above, for the dedicated victory screen reached
// once round 50's own wave (The Hollow Crow) is fully cleared — see the
// round-cap check in update() for where this actually fires.
let stageCompleteStats = { round: 0, modeName: '', barksAwarded: 0, bossName: '' };

// Reads the active map's own roster for whichever boss tier is highest
// (same designed-tier lookup getBossForRound() uses, enemies.js) so the
// victory screen's text names the right boss for whichever event stage
// just finished, rather than hardcoding one event's boss — generic across
// any number of future event stages, not just Hollow/Blizzard.
function getStageBossName() {
  const roster = getActiveRoster();
  const tiers = Object.keys(roster.bossTypes).map(Number);
  if (tiers.length === 0) return 'The boss';
  return roster.bossTypes[Math.max(...tiers)].name;
}

function triggerStageComplete() {
  const barksAwarded = awardLevelCompleteBarks();
  stageCompleteStats = { round, modeName: currentMode ? currentMode.name : '', barksAwarded, bossName: getStageBossName() };
  gameState = 'stageComplete';
}

// The game's own simulation clock, advanced in update() rather than read
// from the wall clock — idle animation (sway, pulses) stays tied to game
// speed/determinism instead of real time.
let animationTime = 0;

// Purely decorative fireflies/frogs (js/wildlife.js) — ladybugs (and the
// click-for-+50%-damage power-up that came with them) were removed per
// direct request; see git history. Regenerated per game start (see
// startGame()) since which critters spawn depends on the active map
// (frogs only where there are lily pads to hop between) — the initial
// value here only matters before any mode is chosen, while the menu is up.
let wildlife = createWildlifeSwarm(getActiveMap());

// Visible, damage-carrying projectiles for the attack types that don't
// already have their own always-on visual (the ray beam draws itself
// straight to the target every frame and hits instantly — it's a
// continuous beam, not a thrown object, so instant-hit is correct for it
// and it never spawns one of these). A petal/fireball instead carries its
// damage (and burn, if any) with it and only actually hits on arrival —
// simple, no real physics: it flies in a straight line toward where the
// target was at the moment it was fired and does not home in, so a target
// that moves, dies, or leaves range mid-flight can cause a miss:
// - Target already dead by the time the projectile arrives: it fizzles,
//   no damage (there's nothing left to hit).
// - Target still alive but has wandered away from the aimed-at point by
//   more than HIT_TOLERANCE: also fizzles, treated as a miss rather than
//   homing in — it only needs to have drifted a little to still land,
//   since enemies are far slower than projectiles.
const PROJECTILE_SPEED = 400; // px/second, baseline pick — fast but visible
const PROJECTILE_HIT_TOLERANCE = 20; // px of target drift still counted as a hit
let projectiles = [];

// Neurological's one-time tower-consumption (see consumeTowersInRange()
// below) needs some feedback at each consumed tower's former position —
// an expanding, fading dark ring — so it doesn't look like towers just
// silently vanished. One entry per consumed tower, independent of the
// infectStun mechanic's own per-frame state.
const CONSUMED_EFFECT_DURATION = 0.6;
let consumedTowerEffects = [];

function updateConsumedTowerEffects(deltaSeconds) {
  consumedTowerEffects.forEach((effect) => {
    effect.remaining -= deltaSeconds;
  });
  consumedTowerEffects = consumedTowerEffects.filter((effect) => effect.remaining > 0);
}

function renderConsumedTowerEffects(ctx) {
  consumedTowerEffects.forEach((effect) => {
    const progress = 1 - effect.remaining / CONSUMED_EFFECT_DURATION; // 0 -> 1 as it expands/fades
    ctx.strokeStyle = `rgba(123, 31, 162, ${1 - progress})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(effect.x, effect.y, 10 + progress * 40, 0, Math.PI * 2);
    ctx.stroke();
  });
}

// A small, generic floating-text popup system — originally built for the
// (since-removed) Coneflower's "+$X" income ticks, kept as reusable,
// genuinely generic infrastructure rather than deleted outright: anything
// that wants a brief rising/fading label (a damage number, a bonus-effect
// callout, etc.) can call spawnFloatingText() without building its own
// one-off version of this. Each entry rises a fixed distance and fades
// out linearly over FLOATING_TEXT_DURATION; `color` is a full
// ctx.fillStyle-ready string (so callers can pass rgba() directly if they
// want their own fade curve, though the default alpha fade here covers
// the common case).
const FLOATING_TEXT_DURATION = 1;
const FLOATING_TEXT_RISE = 30; // px risen over its full lifetime
let floatingTexts = [];

function spawnFloatingText(x, y, text, color = '#8bc34a') {
  floatingTexts.push({ x, y, text, color, remaining: FLOATING_TEXT_DURATION });
}

function updateFloatingTexts(deltaSeconds) {
  floatingTexts.forEach((entry) => {
    entry.remaining -= deltaSeconds;
  });
  floatingTexts = floatingTexts.filter((entry) => entry.remaining > 0);
}

function renderFloatingTexts(ctx) {
  floatingTexts.forEach((entry) => {
    const progress = 1 - entry.remaining / FLOATING_TEXT_DURATION; // 0 -> 1 as it rises/fades
    ctx.save();
    ctx.globalAlpha = 1 - progress;
    ctx.fillStyle = entry.color;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(entry.text, entry.x, entry.y - progress * FLOATING_TEXT_RISE);
    ctx.restore();
  });
}

function spawnProjectile(tower, target, damageMultiplier = 1) {
  const dx = target.x - tower.x;
  const dy = target.y - tower.y;
  const distance = Math.hypot(dx, dy) || 1;
  projectiles.push({
    x: tower.x,
    y: tower.y,
    vx: (dx / distance) * PROJECTILE_SPEED,
    vy: (dy / distance) * PROJECTILE_SPEED,
    distanceLeft: distance,
    aimX: target.x,
    aimY: target.y,
    target,
    sourceTower: tower, // per-tower damage-dealt counter — see damageEnemy() in enemies.js
    damage: tower.stats.damage * damageMultiplier,
    burn: tower.burn,
    // Arctic Willow's Frosted Path (direct request: "makes enemies when
    // hit slow down"): generalizes the same projectile.slow/applySlow()
    // pipeline Corpse Flower's own dedicated acid projectile already uses
    // (see spawnAcidProjectile() below and resolveProjectile()'s own
    // `if (projectile.slow)` branch, unchanged) to the ordinary base
    // attack every tower already fires — tower.slow is null for every
    // tower without it, so this is a no-op for everyone else.
    slow: tower.slow || null,
    // Arctic Willow's Avalanche Path: the exact same generalization
    // pipeline as slow/freeze — tower.splash is null for every tower
    // without it, so this is a no-op for everyone else. See
    // resolveProjectile()'s own `if (projectile.splash)` branch and
    // applyAvalancheSplash() below.
    splash: tower.splash || null,
    // Arctic Willow's Brittle Path (direct follow-up request): the exact
    // same generalization pipeline as slow just above, now for a full
    // freeze instead of a partial slow — see resolveProjectile()'s own
    // `if (projectile.freeze)` branch and applyFreeze() in enemies.js.
    // Mutually exclusive with slow in practice (a tower only ever has
    // one chosen path), but both fields are forwarded unconditionally
    // the same way — whichever one the tower doesn't have is just null.
    freeze: tower.freeze || null,
    // Banana Plant's Tangle Path (direct follow-up request, relayed from
    // the peer session): the exact same generalization pipeline as slow/
    // freeze above — tower.root is null for every tower without it, so
    // this is a no-op for everyone else. See resolveProjectile()'s own
    // `if (projectile.root)` branch and applyRoot() in enemies.js.
    root: tower.root || null,
    // Banana Plant's Bloom Path (same follow-up, "a genuinely new
    // mechanic"): same pipeline again — tower.pollenCloud is null for
    // every tower without it. See resolveProjectile()'s own
    // `if (projectile.pollenCloud)` branch and applyPollenCloud() in
    // enemies.js.
    pollenCloud: tower.pollenCloud || null,
    color: tower.attackType === 'fireball' ? '#ff5722' : tower.stats.color,
    shape:
      tower.attackType === 'fireball'
        ? 'fireball'
        : tower.type === 'mushroom' || tower.type === 'fungalMess'
          ? 'spore'
          : tower.type === 'arcticWillow'
            ? 'icicle'
            : tower.type === 'bananaPlant'
              ? 'stem'
              : 'petal',
    // Mushroom's Zombify: carried per-projectile (not read from the tower
    // at resolve time) since the tower that fired it is the one and only
    // source of truth for "was this a spore, and at what chance/damage" —
    // resolveProjectile() below doesn't need a reference back to the tower.
    isSpore: tower.type === 'mushroom',
    zombifyChance: tower.type === 'mushroom' ? tower.zombifyChance : 0,
    zombieExplosionDamage: tower.type === 'mushroom' ? tower.zombieExplosionDamage : 0,
    // The Fungal Mess (Mushroom's Prodigy): a completely separate roll from
    // Zombify above (deliberately not folded into isSpore/zombifyChance —
    // see towers.js's own comment on reanimateChance for why these two
    // "a kill doesn't quite take" mechanics are kept apart) that can
    // reanimate its own killing blow's victim as a purple zombie instead —
    // see resolveProjectile() below and turnIntoPurpleZombie() in enemies.js.
    reanimateChance: tower.type === 'fungalMess' ? tower.reanimateChance : 0,
    resolved: false,
  });
}

// Corpse Flower's Acidic Mixture Path: a distinct projectile from the
// tower's own base attack (see updateTowerAcidShot() below for the
// separate fixed-cadence firing that calls this) — same travel-with-
// target-drift-tolerance mechanics as spawnProjectile()'s own
// projectiles (reuses resolveProjectile() unchanged below), but carries
// `slow` instead of `burn`/Zombify/reanimate, and its own damage/color
// read straight off the tower's current acid tier (tower.acid) rather
// than tower.stats.damage.
function spawnAcidProjectile(tower, target) {
  const dx = target.x - tower.x;
  const dy = target.y - tower.y;
  const distance = Math.hypot(dx, dy) || 1;
  projectiles.push({
    x: tower.x,
    y: tower.y,
    vx: (dx / distance) * PROJECTILE_SPEED,
    vy: (dy / distance) * PROJECTILE_SPEED,
    distanceLeft: distance,
    aimX: target.x,
    aimY: target.y,
    target,
    sourceTower: tower,
    damage: tower.acid.damage,
    burn: null,
    slow: { multiplier: tower.acid.slowMultiplier, duration: tower.acid.slowDuration },
    // Same acid-color progression as the tower's own dripping-acid visual
    // (drawCorpseFlowerHead, towers.js) — toxic green-yellow through
    // tier 2, red from tier 3 on ("the acid turns red") — tower.acid.color
    // is the single source of truth both read, set per tier in TOWER_TYPES.
    color: tower.acid.color,
    shape: 'acid',
    isSpore: false,
    zombifyChance: 0,
    zombieExplosionDamage: 0,
    reanimateChance: 0,
    resolved: false,
  });
}

// Amorphophallus titanum's own bloom attack: near-identical to Corpse
// Flower's own spawnAcidProjectile() just above (same travel/slow-on-hit
// mechanics, reuses resolveProjectile() unchanged — even the same 'acid'
// render shape), but reads its damage/slow/color off tower.bloom instead
// of tower.acid, and gets fired at several different targets at once by
// updateTowerBloom() rather than one target per cooldown.
function spawnBloomAcidProjectile(tower, target) {
  const dx = target.x - tower.x;
  const dy = target.y - tower.y;
  const distance = Math.hypot(dx, dy) || 1;
  projectiles.push({
    x: tower.x,
    y: tower.y,
    vx: (dx / distance) * PROJECTILE_SPEED,
    vy: (dy / distance) * PROJECTILE_SPEED,
    distanceLeft: distance,
    aimX: target.x,
    aimY: target.y,
    target,
    sourceTower: tower,
    damage: tower.bloom.damage,
    burn: null,
    slow: { multiplier: tower.bloom.slowMultiplier, duration: tower.bloom.slowDuration },
    color: tower.bloom.color,
    shape: 'acid',
    isSpore: false,
    zombifyChance: 0,
    zombieExplosionDamage: 0,
    reanimateChance: 0,
    resolved: false,
  });
}

// Arctic Willow's Avalanche Path: a generic AoE splash that rides along
// on the tower's own ordinary attack — the exact same "retarget
// damageEnemy() generically, no per-effect special-casing" approach
// every other AoE effect in the game already uses (gasCloud/gasRing/
// puddle/shockwave all reuse getEnemiesInRadius()+damageEnemy() too, see
// their own call sites in this file). Deliberately excludes the primary
// target itself (already took the full direct hit in resolveProjectile,
// right before this is called) so splash reads as "also hits nearby
// enemies," not "double-dips the one you aimed at."
function applyAvalancheSplash(x, y, excludeTarget, splash, sourceTower) {
  getEnemiesInRadius(x, y, splash.radius).forEach((enemy) => {
    if (enemy === excludeTarget) return;
    damageEnemy(enemy, splash.damage, sourceTower);
    if (splash.slow) applySlow(enemy, splash.slow);
  });
}

function resolveProjectile(projectile) {
  const { target } = projectile;
  // A zombie is a separate state machine (turnIntoZombie()/
  // updateZombieMovement() in enemies.js) that doesn't take normal combat
  // damage any more — without this check, a second projectile already in
  // flight toward an enemy that turned into a zombie from an *earlier*-
  // resolving projectile this same tick (e.g. two towers both targeting
  // the same low-health enemy) would still land on it here, driving its
  // health back to <=0 while isZombie stayed true. That combination used
  // to freeze the zombie in place forever — see the matching fix/comment
  // in enemies.js's updateEnemies() for the other half of this.
  if (!target || target.health <= 0 || target.isZombie) return; // fizzle: target already dead or already a zombie

  const driftFromAim = Math.hypot(target.x - projectile.aimX, target.y - projectile.aimY);
  if (driftFromAim > target.radius + PROJECTILE_HIT_TOLERANCE) return; // fizzle: wandered off

  damageEnemy(target, projectile.damage, projectile.sourceTower);
  if (projectile.burn) applyBurn(target, projectile.burn, projectile.sourceTower);
  if (projectile.slow) applySlow(target, projectile.slow);
  // Arctic Willow's Brittle Path: same pipeline as slow just above, now
  // crediting the freeze's own periodic damage ticks to whichever tower
  // actually fired this hit (applyFreeze()'s own sourceTower param,
  // enemies.js) — the same per-tower damage-dealt counter every other
  // damage source in the game already feeds.
  if (projectile.freeze) applyFreeze(target, projectile.freeze, projectile.sourceTower);
  // Banana Plant's Tangle Path/Bloom Path: same pipeline as burn/slow/
  // freeze just above.
  if (projectile.root) applyRoot(target, projectile.root, projectile.sourceTower);
  if (projectile.pollenCloud) applyPollenCloud(target, projectile.pollenCloud, projectile.sourceTower);
  // Arctic Willow's Avalanche Path: the splash itself, plus (tier 3+) a
  // chance for the eruption to burst a second time at the same point —
  // "a chain feel, without literally chaining to new targets... just a
  // bigger single eruption," read literally as a 2nd full splash
  // application rather than a new jump-to-next-enemy mechanic.
  if (projectile.splash) {
    applyAvalancheSplash(target.x, target.y, target, projectile.splash, projectile.sourceTower);
    if (projectile.splash.reburstChance && random() < projectile.splash.reburstChance) {
      applyAvalancheSplash(target.x, target.y, target, projectile.splash, projectile.sourceTower);
    }
  }

  // Zombify: only a spore's own killing blow counts (never any other
  // damage source — burn, a root, another tower entirely, etc. — and never
  // a boss). This check runs immediately after the damage above, so
  // target.health <= 0 here specifically means *this* hit was the one
  // that finished it off.
  if (
    projectile.isSpore &&
    target.health <= 0 &&
    !target.isBoss &&
    projectile.zombifyChance > 0 &&
    random() < projectile.zombifyChance
  ) {
    turnIntoZombie(target, projectile.zombieExplosionDamage);
  }

  // The Fungal Mess's reanimation: same "only this hit's own killing blow
  // counts, never a boss" shape as Zombify above, just a separate chance
  // rolled independently (a target could in principle be eligible for
  // both rolls if some future upgrade let it, and they wouldn't interact —
  // whichever check runs first and succeeds wins, since both set health
  // back to a positive number and return via their own distinct flag).
  if (
    target.health <= 0 &&
    !target.isBoss &&
    projectile.reanimateChance > 0 &&
    random() < projectile.reanimateChance
  ) {
    turnIntoPurpleZombie(target);
  }
}

function updateProjectiles(deltaSeconds) {
  projectiles.forEach((projectile) => {
    const step = PROJECTILE_SPEED * deltaSeconds;
    projectile.x += projectile.vx * deltaSeconds;
    projectile.y += projectile.vy * deltaSeconds;
    projectile.distanceLeft -= step;

    if (projectile.distanceLeft <= 0 && !projectile.resolved) {
      resolveProjectile(projectile);
      projectile.resolved = true;
    }
  });
  projectiles = projectiles.filter((projectile) => !projectile.resolved);
}

function renderProjectiles(ctx) {
  projectiles.forEach((projectile) => {
    if (projectile.shape === 'fireball') {
      ctx.fillStyle = projectile.color;
      ctx.beginPath();
      ctx.arc(projectile.x, projectile.y, 6, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (projectile.shape === 'thorn') {
      // A small triangular spike, point-first along its direction of travel.
      ctx.save();
      ctx.translate(projectile.x, projectile.y);
      ctx.rotate(Math.atan2(projectile.vy, projectile.vx));
      ctx.fillStyle = projectile.color;
      ctx.beginPath();
      ctx.moveTo(7, 0);
      ctx.lineTo(-5, -3);
      ctx.lineTo(-5, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    if (projectile.shape === 'spore') {
      // A small puff — a round cloud with a lighter core, no directional
      // orientation needed (spores drift, they don't fly point-first).
      ctx.fillStyle = projectile.color;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(projectile.x, projectile.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff8e1';
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.arc(projectile.x, projectile.y, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }

    if (projectile.shape === 'stem') {
      // Banana Plant's own base attack: a thin, slightly curved whip-like
      // stem tip, point-first along its direction of travel — longer and
      // thinner than the thorn/icicle shapes above, matching its own
      // "long thin stems lash out whip-like" flavor.
      ctx.save();
      ctx.translate(projectile.x, projectile.y);
      ctx.rotate(Math.atan2(projectile.vy, projectile.vx));
      ctx.strokeStyle = projectile.color;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-9, 1.5);
      ctx.quadraticCurveTo(-2, -1.5, 9, 0);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (projectile.shape === 'icicle') {
      // Arctic Willow's own base attack: a small elongated ice shard,
      // point-first along its direction of travel — the same basic
      // silhouette as the thorn shape above, just slimmer and pale icy
      // blue/white instead of brown, matching the catkin's own color.
      ctx.save();
      ctx.translate(projectile.x, projectile.y);
      ctx.rotate(Math.atan2(projectile.vy, projectile.vx));
      ctx.fillStyle = projectile.color;
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(-2, -2.5);
      ctx.lineTo(-6, 0);
      ctx.lineTo(-2, 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }

    // A small petal: an ellipse oriented along its direction of travel.
    ctx.save();
    ctx.translate(projectile.x, projectile.y);
    ctx.rotate(Math.atan2(projectile.vy, projectile.vx));
    ctx.fillStyle = projectile.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, 7, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

// Mushroom's Enable Path: finds the strongest Enable-Path aura currently
// reaching `targetTower` (any Enable-Path Mushroom — including another
// Mushroom — whose own attack range reaches it, excluding the tower
// buffing itself), or null. "Strongest" = highest tier owned
// (upgradesPurchased doubles as the tier number on this path, 1-4, and
// each later tier is a strict upgrade over the one before it — Power's
// 1.5x damage-only beats Speed's interval-only, Fungus Juice beats
// everything), so multiple auras overlapping the same tower never stack —
// simplest unambiguous ranking rather than scoring each aura's stats
// individually. Recomputed fresh every call (not cached on the buffed
// tower) specifically so the buff turns off the instant the Mushroom is
// sold or either tower moves out of range, with nothing to "turn off."
function getStrongestAuraFor(targetTower) {
  let bestMushroom = null;
  towers.forEach((tower) => {
    if (tower === targetTower || tower.type !== 'mushroom' || !tower.aura) return;
    const dist = Math.hypot(tower.x - targetTower.x, tower.y - targetTower.y);
    if (dist > tower.stats.range) return;
    if (!bestMushroom || tower.upgradesPurchased > bestMushroom.upgradesPurchased) bestMushroom = tower;
  });
  return bestMushroom ? bestMushroom.aura : null;
}

function updateTowerAttack(tower, x, y, deltaSeconds) {
  // Consumables (Booming Bananas, Thorns): one-shot placeables, not
  // attacking towers — each has its own dedicated update function
  // (updateBoomingBananas()/updateThorns() below) instead. Checked
  // generically via the same `consumable` flag every other consumable-only
  // code path reads (see TOWER_TYPES.boomingBananas/thorns' own comments),
  // first, before any of the aura/Fertilizer lookups below run for no reason.
  if (TOWER_TYPES[tower.type].consumable) return;
  // Enable Path's aura buffs a tower's *primary* attack only (range/
  // damage/interval) — the same scoping the old ladybug damage-boost used
  // ("your towers hit harder," not every damage source in the game, so
  // vines/thorn-shot/puddles/etc. are untouched). Looked up fresh every
  // tick (see getStrongestAuraFor's own comment) rather than written into
  // tower.stats, so nothing here is a permanent mutation.
  const aura = getStrongestAuraFor(tower);
  const auraIntervalMultiplier = (aura && aura.attackIntervalMultiplier) || 1;
  const auraDamageMultiplier = (aura && aura.damageMultiplier) || 1;
  const auraRangeMultiplier = (aura && aura.rangeMultiplier) || 1;
  // Fertilizer (Barks Shop): stacks multiplicatively with a Mushroom aura's
  // own attackIntervalMultiplier rather than overriding it — both are
  // legitimate, independent speed sources.
  const fertilizerIntervalMultiplier = isFertilizerActive(tower) ? FERTILIZER_SPEED_MULTIPLIER : 1;

  tower.target = findNearestEnemyInRange(x, y, tower.stats.range * auraRangeMultiplier);
  tower.attackFlash = Math.max(0, tower.attackFlash - deltaSeconds);
  // grabFlash/killFlash (make-Prodigies-cooler follow-up, towers.js): same
  // "just happened" pulse shape as attackFlash above, decremented here
  // alongside it since updateTowerAttack already runs for every tower
  // every frame regardless of type.
  tower.grabFlash = Math.max(0, tower.grabFlash - deltaSeconds);
  tower.killFlash = Math.max(0, tower.killFlash - deltaSeconds);

  tower.attackCooldown = Math.max(0, tower.attackCooldown - deltaSeconds);
  if (tower.target && tower.attackCooldown <= 0) {
    if (tower.attackType === 'ray') {
      // A continuous beam hits instantly — there's no travel time to model.
      damageEnemy(tower.target, tower.stats.damage * auraDamageMultiplier, tower);
      if (tower.burn) applyBurn(tower.target, tower.burn, tower);
    } else {
      // Damage (and burn) travel with the projectile and apply on arrival —
      // the aura multiplier is baked into the projectile's own damage at
      // the moment it's fired, same snapshot-at-launch convention burn and
      // Zombify chance already use for a projectile in flight.
      spawnProjectile(tower, tower.target, auraDamageMultiplier);
    }
    tower.attackCooldown = tower.stats.attackInterval * auraIntervalMultiplier * fertilizerIntervalMultiplier;
    tower.attackFlash = ATTACK_FLASH_DURATION;
  }

  if (tower.puddle) updateTowerPuddle(tower, deltaSeconds);
  if (tower.orbit) updateTowerOrbit(tower, x, y, deltaSeconds);
  if (tower.spark) updateTowerSpark(tower, x, y, deltaSeconds);
  if (tower.shockwave) updateTowerShockwave(tower, x, y, deltaSeconds);
  if (tower.clouds) tower.cloudsAngle += tower.clouds.angularSpeed * deltaSeconds;
  if (tower.vineCount > 0) updateTowerVines(tower, x, y, deltaSeconds);
  tower.vineLashes.forEach((lash) => {
    lash.timeRemaining = Math.max(0, lash.timeRemaining - deltaSeconds);
  });
  if (tower.roots.length > 0) updateTowerRoots(tower);
  if (tower.hasThornShot) updateTowerThornShot(tower, x, y, deltaSeconds);
  if (tower.infectStun) updateTowerInfectStun(tower, x, y, deltaSeconds);
  if (tower.grabInterval > 0) updateTowerGrab(tower, x, y, deltaSeconds);
  if (tower.gasCloud) updateTowerGasCloud(tower, x, y, deltaSeconds);
  if (tower.acid) updateTowerAcidShot(tower, x, y, deltaSeconds);
  if (tower.gasRing) updateTowerGasRing(tower, x, y, deltaSeconds);
  if (tower.bloom) updateTowerBloom(tower, x, y, deltaSeconds);
  if (tower.stomp) updateTowerStomp(tower, x, y, deltaSeconds);
  if (tower.rootPulse) updateTowerRootPulse(tower, x, y, deltaSeconds);
  if (tower.stems) updateTowerStems(tower, x, y, deltaSeconds);
  if (tower.pinecone) updateTowerPinecones(tower, x, y, deltaSeconds);
  tower.shockwavePulse = Math.max(0, tower.shockwavePulse - deltaSeconds);
}

// Corpse Flower's Hazard Path (tier 2+) gas cloud: every
// GAS_CLOUD_TICK_INTERVAL (towers.js — a fixed 0.2s, never itself changed
// per tier), damages every enemy currently standing within the cloud's
// own radius — completely independent of the tower's normal attack/
// targeting (no findNearestEnemyInRange, no cooldown shared with
// attackCooldown): a persistent AoE zone, not a second shot. A new,
// reusable mechanic (distinct from Mushroom's non-damaging buff/debuff
// aura) — any future tower wanting the same "always-on damage zone
// centered on itself" behavior just needs its own gasCloud/
// gasCloudCooldown fields (see createTower() in towers.js).
function updateTowerGasCloud(tower, x, y, deltaSeconds) {
  tower.gasCloudCooldown -= deltaSeconds;
  if (tower.gasCloudCooldown > 0) return;
  tower.gasCloudCooldown = GAS_CLOUD_TICK_INTERVAL;

  getEnemiesInRadius(x, y, tower.gasCloud.radius).forEach((enemy) => damageEnemy(enemy, tower.gasCloud.damagePerTick, tower));
}

// Corpse Flower's Acidic Mixture Path (all 4 tiers): every
// ACID_SHOT_INTERVAL (towers.js — a fixed 2s, never itself changed per
// tier), fires one acid projectile at the tower's own current target in
// range — completely independent of the tower's base-attack cooldown
// (its own separate tower.acidCooldown, not shared with
// tower.attackCooldown), same "a second independent effect on its own
// cooldown" shape as updateTowerGrab below. Finds its own target rather
// than reusing tower.target (set by the base attack above) since the two
// cooldowns can drift out of phase with each other — by the time this
// fires, the base attack's own target may have died, left range, or
// never existed yet this tick.
function updateTowerAcidShot(tower, x, y, deltaSeconds) {
  tower.acidCooldown -= deltaSeconds;
  if (tower.acidCooldown > 0) return;
  tower.acidCooldown = ACID_SHOT_INTERVAL;

  const target = findNearestEnemyInRange(x, y, tower.stats.range);
  if (!target) return;
  spawnAcidProjectile(tower, target);
}

// Amorphophallus titanum's own "gas ring" (direct request: "it will have
// a gas ring around it"): ticks on the same GAS_CLOUD_TICK_INTERVAL
// cadence as Hazard Path's own gasCloud (updateTowerGasCloud above), but
// only damages an enemy whose distance from the tower falls between
// tower.gasRing.innerRadius and outerRadius — a genuine ring, not a
// filled disc. getEnemiesInRadius already does the outer-bound check;
// this just adds the inner-bound exclusion on top of it.
function updateTowerGasRing(tower, x, y, deltaSeconds) {
  tower.gasRingCooldown -= deltaSeconds;
  if (tower.gasRingCooldown > 0) return;
  tower.gasRingCooldown = GAS_CLOUD_TICK_INTERVAL;

  getEnemiesInRadius(x, y, tower.gasRing.outerRadius).forEach((enemy) => {
    const dist = Math.hypot(enemy.x - x, enemy.y - y);
    if (dist >= tower.gasRing.innerRadius) damageEnemy(enemy, tower.gasRing.damagePerTick, tower);
  });
}

// How long Amorphophallus titanum's own "just bloomed" visual pulse lasts
// (tower.bloomProgress counts down from this — see
// drawAmorphophallusTitanum() in towers.js, which normalizes it back to a
// 0-1 glow/openness amount without needing to know this exact number).
const BLOOM_OPEN_DURATION = 0.6;

// Amorphophallus titanum's own bloom attack (direct request: "it will
// bloom and shoot acid at the bugs"): every tower.bloom.interval seconds,
// visibly opens (sets tower.bloomProgress, read by
// drawAmorphophallusTitanum() in towers.js) and fires one acid projectile
// (spawnBloomAcidProjectile() below — same travel/slow-on-hit mechanics
// as Corpse Flower's own spawnAcidProjectile()) at each of up to
// tower.bloom.targetCount different enemies currently in range, closest
// first — "the bugs," plural, read literally as several per bloom rather
// than one. Completely independent of, and on top of, the tower's own
// base attack above, same "a second effect on its own cooldown" shape as
// updateTowerAcidShot/updateTowerGrab.
function updateTowerBloom(tower, x, y, deltaSeconds) {
  tower.bloomCooldown -= deltaSeconds;
  tower.bloomProgress = Math.max(0, tower.bloomProgress - deltaSeconds);
  if (tower.bloomCooldown > 0) return;
  tower.bloomCooldown = tower.bloom.interval;

  const targets = getEnemiesInRadius(x, y, tower.stats.range).sort(
    (a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)
  );
  if (targets.length === 0) return;

  tower.bloomProgress = BLOOM_OPEN_DURATION;
  targets.slice(0, tower.bloom.targetCount).forEach((target) => spawnBloomAcidProjectile(tower, target));
}

// Salix Alaxensis (Arctic Willow's Prodigy) only: every tower.stomp.interval
// seconds, slams the ground — an AoE pulse (every enemy within
// tower.stomp.radius of the tower itself, not a single target like The
// Mangler's own grab) dealing tower.stomp.damage and fully freezing each
// one via the exact same applyFreeze()/frozenRemaining pipeline Arctic
// Willow's own Brittle Path already uses (tower.stomp.freeze is the same
// {duration, tickDamage} shape a Brittle Path hit's own projectile.freeze
// already is) — on top of, not instead of, the tower's own normal
// continuous attack. tower.stompFlash (same "just fired" pulse shape as
// grabFlash/killFlash) drives the yeti's raised-arms pose and ground-slam
// shockwave in drawSalixAlaxensis().
function updateTowerStomp(tower, x, y, deltaSeconds) {
  tower.stompCooldown -= deltaSeconds;
  if (tower.stompCooldown > 0) return;
  tower.stompCooldown = tower.stomp.interval;

  const targets = getEnemiesInRadius(x, y, tower.stomp.radius);
  if (targets.length === 0) return;

  targets.forEach((enemy) => {
    damageEnemy(enemy, tower.stomp.damage, tower);
    applyFreeze(enemy, tower.stomp.freeze, tower);
  });
  tower.stompFlash = STOMP_FLASH_DURATION;
}

// The Mangler (Rose's Prodigy) only: every grabInterval seconds, grabs one
// random non-boss enemy currently in range, dealing grabDamage bonus
// damage and holding it immobilized for grabDuration — additive on top of
// the tower's own normal continuous attack above, not a replacement (same
// "a second independent effect on its own cooldown" shape as every other
// periodic add-on in this file). Reuses the existing immobilizedRemaining
// field — the same one Rose's own Root Path grab sets — rather than
// inventing a parallel "held" state.
function updateTowerGrab(tower, x, y, deltaSeconds) {
  tower.grabCooldown -= deltaSeconds;
  if (tower.grabCooldown > 0) return;
  tower.grabCooldown = tower.grabInterval;

  const eligible = getEnemiesInRadius(x, y, tower.stats.range).filter((enemy) => !enemy.isBoss);
  if (eligible.length === 0) return;
  const victim = eligible[Math.floor(random() * eligible.length)];
  damageEnemy(victim, tower.grabDamage, tower);
  victim.immobilizedRemaining = Math.max(victim.immobilizedRemaining, tower.grabDuration);
  // grabFlash (make-Prodigies-cooler follow-up, towers.js): The Mangler's
  // own vines visibly lunge/flash right as a grab actually lands, not just
  // when a grab is attempted and whiffs (the `eligible.length === 0` return
  // above skips this, same guard the damage/immobilize above already use).
  tower.grabFlash = GRAB_FLASH_DURATION;
}

// Mushroom's Infect Path (all 4 tiers): once a second, independently roll
// tower.infectStun.chance against every enemy currently in range — same
// periodic-timer shape as updateTowerPuddle's interval cooldown above, but
// every enemy gets its own roll each tick rather than one roll per cycle,
// since the spec calls for an independent per-enemy chance, not an
// all-or-nothing area proc. A hit sets enemy.infectedRemaining up to the
// tier's duration (never down — re-infecting mid-stun just refreshes it,
// same `Math.max` convention immobilize already uses) rather than stacking
// durations, which would let overlapping Mushrooms chain-stun forever.
function updateTowerInfectStun(tower, x, y, deltaSeconds) {
  tower.infectCooldown -= deltaSeconds;
  if (tower.infectCooldown > 0) return;
  tower.infectCooldown += 1;

  getEnemiesInRadius(x, y, tower.stats.range).forEach((enemy) => {
    if (random() < tower.infectStun.chance) {
      enemy.infectedRemaining = Math.max(enemy.infectedRemaining, tower.infectStun.duration);
    }
  });
}

// Banana Plant's Tangle Path, tier 3 (direct follow-up request, relayed
// from the peer session: "a periodic small root-zone pulses out
// passively" — independent of the tower's own attack cycle, same
// periodic-own-timer shape updateTowerInfectStun above already uses).
// Every tower.rootPulse.interval seconds, rolls applyRoot() (enemies.js —
// the exact same chance/duration/dot mechanics the base attack's own
// on-hit root already uses) against every enemy currently within
// tower.rootPulse.radius, regardless of whether this tower is even
// attacking anything right now.
function updateTowerRootPulse(tower, x, y, deltaSeconds) {
  tower.rootPulseCooldown -= deltaSeconds;
  if (tower.rootPulseCooldown > 0) return;
  tower.rootPulseCooldown = tower.rootPulse.interval;

  getEnemiesInRadius(x, y, tower.rootPulse.radius).forEach((enemy) => {
    applyRoot(enemy, { chance: tower.rootPulse.chance, duration: tower.rootPulse.duration }, tower);
  });
}

// Banana Plant's Bulb Path, tiers 3-4 (direct follow-up request, relayed
// from the peer session: "escalating into additional attacking stems
// that let it hit multiple targets per cycle, culminating in a wide
// simultaneous lash hitting everything in range"). A second, independent
// attack on its own cooldown — same "closest N targets in range" shape
// updateTowerBloom above already uses — hitting up to
// tower.stems.targetCount enemies per cycle with an instant direct hit
// (same "no travel time" convention updateTowerGrab's own grab damage
// already uses, rather than spawning N more projectiles). Tier 4 reuses
// this exact same field/function, just with targetCount set high enough
// that `.slice()` never actually truncates the list — "everything in
// range," achieved by widening the existing mechanism rather than
// building a structurally different attack, the same approach Arctic
// Willow's own Avalanche Path tier 4 took with its splash radius.
function updateTowerStems(tower, x, y, deltaSeconds) {
  tower.stemsCooldown -= deltaSeconds;
  if (tower.stemsCooldown > 0) return;
  tower.stemsCooldown = tower.stems.interval;

  const targets = getEnemiesInRadius(x, y, tower.stats.range).sort(
    (a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)
  );
  targets.slice(0, tower.stems.targetCount).forEach((target) => damageEnemy(target, tower.stems.damage, tower));
}

// Pine Tree's Pinecone Path (direct request, relayed from the peer
// session): a second, independent attack on its own cooldown — "throws
// explosive pinecone(s) at random spot(s) within range... not aimed at
// the nearest/strongest enemy, genuinely randomized." Picks a uniformly-
// random point inside the tower's own range circle (sqrt(random()) for
// the radius term, not a flat random() — a flat draw would bunch points
// near the center, since a thin ring near the edge still covers more
// area than a thin ring near the center at the same radius step) and
// deals splash damage via getEnemiesInRadius()+damageEnemy() — the same
// generic "retarget damageEnemy()" AoE approach every other splash effect
// in the game already uses (applyAvalancheSplash/Root Pulse/etc.) — then
// reuses Booming Bananas' own boomBursts visual for the landing flash,
// rather than a second near-identical burst effect just for this.
const PINECONE_SPLASH_RADIUS = 65; // unspecified by the request — constant across all 4 tiers, since only damage/count/rate were given as escalating
function updateTowerPinecones(tower, x, y, deltaSeconds) {
  tower.pineconeCooldown -= deltaSeconds;
  if (tower.pineconeCooldown > 0) return;
  tower.pineconeCooldown = tower.pinecone.interval;

  for (let i = 0; i < tower.pinecone.count; i += 1) {
    const angle = random() * Math.PI * 2;
    const dist = Math.sqrt(random()) * tower.stats.range;
    const landX = x + Math.cos(angle) * dist;
    const landY = y + Math.sin(angle) * dist;
    getEnemiesInRadius(landX, landY, PINECONE_SPLASH_RADIUS).forEach((enemy) => damageEnemy(enemy, tower.pinecone.damage, tower));
    boomBursts.push({ x: landX, y: landY, radius: PINECONE_SPLASH_RADIUS, timeRemaining: BOOM_BURST_DURATION });
  }
}

// Every other tower whose center sits within `mushroom`'s own range stat —
// the same "towers in its range" reading the Enable Path's aura already
// uses (there it buffs them, here Neurological destroys them). A plain
// query function, no side effects, so both the confirm-prompt preview in
// activateRegion and consumeTowersInRange() itself can share it.
function getTowersInRange(mushroom) {
  return towers.filter((tower) => tower !== mushroom && Math.hypot(tower.x - mushroom.x, tower.y - mushroom.y) <= mushroom.stats.range);
}

// Every other tower on the field sharing `tower`'s own base type — what
// the Prodigy upgrade destroys when it transforms `tower` (direct
// request). A plain query function, same "shared by the confirm-prompt
// preview and the thing that actually destroys them" reasoning as
// getTowersInRange() above.
function getOtherTowersOfSameType(tower) {
  return towers.filter((other) => other !== tower && other.type === tower.type);
}

// Removes every tower in `victims` from the field, no refund, each leaving
// behind the same fading "consumed" ring effect — shared by Neurological
// (consumeTowersInRange(), below) and the Prodigy upgrade's same-type
// destruction (activateRegion()'s 'prodigy-upgrade' branch) rather than
// each duplicating this.
function destroyTowers(victims) {
  victims.forEach((tower) => {
    consumedTowerEffects.push({ x: tower.x, y: tower.y, remaining: CONSUMED_EFFECT_DURATION });
  });
  towers = towers.filter((tower) => !victims.includes(tower));
}

// Neurological's one-time effect: instantly destroys every other tower
// currently in range, no refund, the moment it's purchased — confirmed by
// the user as a ONE-TIME effect, not an ongoing aura, so this runs once
// from activateRegion's upgrade-purchase branch and nothing re-checks it
// later. Towers placed afterward, or towers that move into range later,
// are never touched by it.
function consumeTowersInRange(mushroom) {
  destroyTowers(getTowersInRange(mushroom));
}

// Rose's Projectile Path: a second, independent ranged attack alongside the
// base one — fires tower.thornShotCount thorn projectiles each cooldown,
// each re-querying the nearest enemy (same "multiple projectiles can
// converge on one target" precedent already set by the vines). Reuses the
// existing travel-time projectile pipeline (spawnThornProjectile below
// just adds a differently-shaped entry to the same `projectiles` array
// updateProjectiles()/resolveProjectile() already handle generically).
function updateTowerThornShot(tower, x, y, deltaSeconds) {
  tower.thornShotCooldown -= deltaSeconds;
  if (tower.thornShotCooldown <= 0) {
    tower.thornShotCooldown = tower.thornShotInterval;
    for (let i = 0; i < tower.thornShotCount; i += 1) {
      const target = findNearestEnemyInRange(x, y, tower.stats.range);
      if (target) spawnThornProjectile(tower, target);
    }
  }
}

function spawnThornProjectile(tower, target) {
  const dx = target.x - tower.x;
  const dy = target.y - tower.y;
  const distance = Math.hypot(dx, dy) || 1;
  projectiles.push({
    x: tower.x,
    y: tower.y,
    vx: (dx / distance) * PROJECTILE_SPEED,
    vy: (dy / distance) * PROJECTILE_SPEED,
    distanceLeft: distance,
    aimX: target.x,
    aimY: target.y,
    target,
    sourceTower: tower,
    damage: tower.thornShotDamage,
    burn: tower.thornShotPoison, // same {damagePerSecond, duration} shape applyBurn/resolveProjectile already expect
    color: '#4e342e',
    shape: 'thorn',
    resolved: false,
  });
}

// Root Path's ground traps (Rooting) — fixed spots placed once at purchase
// time (see spawnRoseRoots() in towers.js), each single-use: the first
// enemy found within ROOT_TRIGGER_RADIUS of a root is damaged and that
// root is removed from the list for good (no respawn — a deliberate, the
// simplest valid choice for this first tier; a later tier could add one).
const ROOT_TRIGGER_RADIUS = 14;

function updateTowerRoots(tower) {
  tower.roots = tower.roots.filter((root) => {
    const [victim] = getEnemiesInRadius(root.x, root.y, ROOT_TRIGGER_RADIUS);
    if (!victim) return true;

    damageEnemy(victim, root.damage, tower); // the base "step on it" hit — always happens

    // Tanglement's grab is additive, not a replacement for the above: a
    // root with a successful roll still dealt its normal hit this same
    // trigger, then also immobilizes and deals bonus damage. Uses the
    // game's seeded random() (not Math.random()), same as everywhere else
    // that needs randomness.
    if (tower.rootGrabChance > 0 && random() < tower.rootGrabChance) {
      damageEnemy(victim, tower.rootGrabDamage, tower);
      victim.immobilizedRemaining = Math.max(victim.immobilizedRemaining, tower.rootGrabDuration);
    }

    return false; // consumed either way — a root is still single-use
  });
}

function updateTowerPuddle(tower, deltaSeconds) {
  tower.puddleCooldown -= deltaSeconds;
  if (tower.puddleCooldown <= 0) {
    tower.puddleCooldown = tower.puddle.interval;
    // Only spawns if something's actually in range to spit at — otherwise
    // just waits for the next cycle rather than wasting a puddle on nothing.
    if (tower.target) {
      tower.activePuddles.push({
        x: tower.target.x,
        y: tower.target.y,
        radius: tower.puddle.radius,
        damagePerSecond: tower.puddle.damagePerSecond,
        remaining: tower.puddle.duration,
      });
    }
  }

  tower.activePuddles.forEach((puddle) => {
    puddle.remaining -= deltaSeconds;
    getEnemiesInRadius(puddle.x, puddle.y, puddle.radius).forEach((enemy) => {
      damageEnemy(enemy, puddle.damagePerSecond * deltaSeconds, tower);
    });
  });
  tower.activePuddles = tower.activePuddles.filter((puddle) => puddle.remaining > 0);
}

function updateTowerOrbit(tower, x, y, deltaSeconds) {
  tower.orbitAngle += tower.orbit.angularSpeed * deltaSeconds;

  for (let i = 0; i < tower.orbit.count; i += 1) {
    const angle = tower.orbitAngle + (i * 2 * Math.PI) / tower.orbit.count;
    const emberX = x + tower.orbit.radius * Math.cos(angle);
    const emberY = y + tower.orbit.radius * Math.sin(angle);
    getEnemiesInRadius(emberX, emberY, tower.orbit.emberRadius).forEach((enemy) => {
      damageEnemy(enemy, tower.orbit.damagePerSecond * deltaSeconds, tower);
    });
  }
}

// Storm Path's single-target periodic jolt (Conductor) — unlike the puddle/
// orbit AoE effects above, this only ever hits the single closest enemy
// currently in range, same targeting rule the tower's main attack uses.
function updateTowerSpark(tower, x, y, deltaSeconds) {
  tower.sparkCooldown -= deltaSeconds;
  if (tower.sparkCooldown <= 0) {
    tower.sparkCooldown = tower.spark.interval;
    const target = findNearestEnemyInRange(x, y, tower.stats.range);
    if (target) damageEnemy(target, tower.spark.damage, tower);
  }
}

// How long the shockwave's expanding-ring visual lasts — purely cosmetic,
// unrelated to the shockwave's own damage interval.
const SHOCKWAVE_PULSE_DURATION = 0.4;

// Storm Path's AoE periodic pulse (Shockwave) — hits every enemy currently
// within the tower's range at once, independent of (and stacking with)
// Conductor's single-target spark above; buying this doesn't replace that
// effect, both keep ticking on their own schedules.
function updateTowerShockwave(tower, x, y, deltaSeconds) {
  tower.shockwaveCooldown -= deltaSeconds;
  if (tower.shockwaveCooldown <= 0) {
    tower.shockwaveCooldown = tower.shockwave.interval;
    getEnemiesInRadius(x, y, tower.stats.range).forEach((enemy) => damageEnemy(enemy, tower.shockwave.damage, tower));
    tower.shockwavePulse = SHOCKWAVE_PULSE_DURATION;
  }
}

// Rose's thorn vines (Thorn Path) — a second, independent attack alongside
// the tower's normal one. All vines share a single cooldown (they all tick
// "once a second" together, per the spec) rather than staggering; each
// vine independently targets the single nearest enemy in vine range, so
// with multiple vines and only one enemy nearby, that enemy just takes a
// hit from every vine — simple and explicitly fine per the brief ("possibly
// multiple vines able to hit the same enemy — doesn't need to be fancy").
function updateTowerVines(tower, x, y, deltaSeconds) {
  tower.vineCooldown -= deltaSeconds;
  if (tower.vineCooldown <= 0) {
    tower.vineCooldown = tower.vineInterval;
    const vineRange = tower.stats.range * tower.vineRangeMultiplier;
    for (let i = 0; i < tower.vineCount; i += 1) {
      const target = findNearestEnemyInRange(x, y, vineRange);
      if (target) {
        damageEnemy(target, tower.vineDamage, tower);
        // Starts that specific vine's lash-toward-target animation (see
        // renderRoseVines in towers.js) — only when it actually hit
        // something, so an idle vine with nothing in range stays put.
        tower.vineLashes[i].timeRemaining = VINE_LASH_DURATION;
        tower.vineLashes[i].angle = Math.atan2(target.y - y, target.x - x);
      }
    }
  }
}

// Open-field rework, part 2: autonomous tower movement. "The user didn't
// specify player-directed control, so default to autonomous movement —
// towers reposition themselves to stay useful... rather than needing
// manual player control" (peer's own stated default, confirmed via the
// relayed request). A tower chases the nearest living enemy within a
// generous "interest" radius (its own range x2.5), slowing to a stop
// once within its own effective attack range rather than walking right
// into melee with it; with nothing nearby, it drifts — more slowly,
// since there's nothing urgent — toward whatever point on the straight
// line from the spawn edge's own midpoint to the goal structure is
// closest to it, so an idle tower naturally migrates toward where the
// action will be instead of standing wherever it was first placed
// forever. Returns null when there's nothing to walk toward right now
// (already close enough to its target, or already sitting on the
// corridor), which updateTowerMovement() below reads as "hold position."
function getTowerMovementTarget(tower) {
  // Defensive, not just an optimization — MAP_GOAL/MAP_SPAWN_EDGE are
  // null on every map before Deep Forest (see setActiveMap(), map.js),
  // so reading them further down would throw if this were ever called
  // directly on one rather than only through update()'s own outer
  // `if (MAP_OPEN_FIELD)` guard.
  if (!MAP_OPEN_FIELD) return null;
  const interestRadius = tower.stats.range * 2.5;
  let nearestEnemy = null;
  let nearestDist = Infinity;
  activeEnemies.forEach((enemy) => {
    if (enemy.health <= 0 || !enemy.spawned) return;
    const dist = Math.hypot(enemy.x - tower.x, enemy.y - tower.y);
    if (dist < interestRadius && dist < nearestDist) {
      nearestEnemy = enemy;
      nearestDist = dist;
    }
  });

  if (nearestEnemy) {
    const standoff = tower.stats.range * 0.7;
    if (nearestDist <= standoff) return null; // already close enough to attack from — hold position
    const dx = nearestEnemy.x - tower.x;
    const dy = nearestEnemy.y - tower.y;
    const dist = Math.hypot(dx, dy) || 1;
    return { x: nearestEnemy.x - (dx / dist) * standoff, y: nearestEnemy.y - (dy / dist) * standoff, idle: false };
  }

  // Between waves/rounds — nothing alive ANYWHERE to chase, not just
  // nothing nearby (follow-up request, relayed from the peer session):
  // every tower should return to its own original placed spot rather than
  // drifting toward the spawn-goal corridor, so the next round's
  // placement/upgrade phase finds it exactly where the player left it.
  // `tower.homeX` is undefined only for a tower created before this field
  // existed (shouldn't happen in practice — nothing persists across a
  // page load — but defensive rather than assuming).
  if (activeEnemies.length === 0 && tower.homeX !== undefined) {
    if (Math.hypot(tower.homeX - tower.x, tower.homeY - tower.y) < 2) return null; // already home
    return { x: tower.homeX, y: tower.homeY, idle: true };
  }

  const spawnMidX = (MAP_SPAWN_EDGE.x1 + MAP_SPAWN_EDGE.x2) / 2;
  const spawnMidY = (MAP_SPAWN_EDGE.y1 + MAP_SPAWN_EDGE.y2) / 2;
  const dx = MAP_GOAL.x - spawnMidX;
  const dy = MAP_GOAL.y - spawnMidY;
  const lengthSq = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((tower.x - spawnMidX) * dx + (tower.y - spawnMidY) * dy) / lengthSq));
  const targetX = spawnMidX + t * dx;
  const targetY = spawnMidY + t * dy;
  if (Math.hypot(targetX - tower.x, targetY - tower.y) < 4) return null; // already on the corridor — hold position
  return { x: targetX, y: targetY, idle: true };
}

// A single-frame "try the straight step, then each sideways slide, then
// just hold still" check is enough for a slow-moving tower reacting to a
// handful of static logs — no pathfinding needed, since unlike an enemy
// (which must eventually arrive somewhere) a stuck tower can just wait
// for its own target to change next frame. Obstacles block tower
// movement exactly like they block enemy movement — the follow-up's own
// stated rule ("towers can't walk through them either once mobile").
const TOWER_OBSTACLE_CLEARANCE = 10;

function updateTowerMovement(tower, deltaSeconds) {
  const target = getTowerMovementTarget(tower);
  if (!target) return; // nothing to walk toward right now — legs stay idle (walkPhase untouched)

  const speed = getTowerWalkSpeed(tower.type) * (target.idle ? 0.5 : 1); // idle drift is calmer than actually closing on a target
  const dx = target.x - tower.x;
  const dy = target.y - tower.y;
  const dist = Math.hypot(dx, dy);
  const step = Math.min(dist, speed * deltaSeconds);
  if (step <= 0) return;
  const dirX = dx / dist;
  const dirY = dy / dist;

  const visualSize = getTowerVisualSize(tower);
  const margin = visualSize * 0.4 + TOWER_OBSTACLE_CLEARANCE;
  const blocked = (x, y) => MAP_OBSTACLES.some((obstacle) => distanceToObstacle(x, y, obstacle) < margin);

  const candidates = [
    { x: tower.x + dirX * step, y: tower.y + dirY * step }, // straight toward the target
    { x: tower.x - dirY * step, y: tower.y + dirX * step }, // slide perpendicular, one way
    { x: tower.x + dirY * step, y: tower.y - dirX * step }, // slide perpendicular, the other way
  ];
  const next = candidates.find((candidate) => !blocked(candidate.x, candidate.y));
  if (!next) return; // boxed in this frame — just hold position, try again next frame

  tower.x = Math.max(visualSize, Math.min(WORLD_WIDTH - visualSize, next.x));
  tower.y = Math.max(visualSize, Math.min(WORLD_HEIGHT - visualSize, next.y));
  tower.walkPhase += deltaSeconds * (speed / 6); // legs animate faster for a faster-walking tower

  // Dirt trail (follow-up request, relayed from the peer session): a
  // fading scuffed-earth mark left behind ONLY while a tower is actually
  // moving (this function already returned early above for idle/boxed-in
  // towers, so reaching here means it just took a real step) — same
  // spawn-with-a-remaining-duration/fade/filter-when-expired shape as
  // this file's own floating-text popups (spawnFloatingText/
  // updateFloatingTexts), just for ground marks instead of text. Spaced
  // out by actual distance walked (DIRT_TRAIL_SPACING), not one mark per
  // frame, so a trail of distinct footprints forms instead of one solid
  // smear — same "distance moved, not frames elapsed" spirit
  // enemies.js's own TRAIL_POINT_SPACING already uses for its millipede
  // body trail.
  tower.trailAccum = (tower.trailAccum || 0) + step;
  if (tower.trailAccum >= DIRT_TRAIL_SPACING) {
    tower.trailAccum = 0;
    spawnDirtTrailMark(tower.x, tower.y);
  }
}

const DIRT_TRAIL_SPACING = 12;
const DIRT_TRAIL_DURATION = 2.5;
let dirtTrailMarks = [];

function spawnDirtTrailMark(x, y) {
  // A small deterministic-from-position rotation/size wobble (same
  // "seeded by position, not real randomness" convention this project's
  // other scattered decor already uses) so consecutive marks don't all
  // look identical.
  const seed = (x * 0.37 + y * 0.53) % (Math.PI * 2);
  dirtTrailMarks.push({ x, y, remaining: DIRT_TRAIL_DURATION, angle: seed, scale: 0.8 + 0.4 * Math.sin(seed * 3) });
}

function updateDirtTrailMarks(deltaSeconds) {
  dirtTrailMarks.forEach((mark) => {
    mark.remaining -= deltaSeconds;
  });
  dirtTrailMarks = dirtTrailMarks.filter((mark) => mark.remaining > 0);
}

function renderDirtTrailMarks(ctx) {
  dirtTrailMarks.forEach((mark) => {
    const progress = 1 - mark.remaining / DIRT_TRAIL_DURATION; // 0 -> 1 as it fades
    ctx.save();
    ctx.translate(mark.x, mark.y);
    ctx.rotate(mark.angle);
    ctx.globalAlpha = 0.35 * (1 - progress);
    ctx.fillStyle = '#2e2014';
    ctx.beginPath();
    ctx.ellipse(0, 0, 5 * mark.scale, 2.6 * mark.scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

// Deep Sea lanternfish event (direct follow-up request, relayed from the
// peer session): "a giant lanternfish that rises up from the shadows
// every 5 rounds (round 5, 10, 15, 20...), stays for about 2 seconds,
// then fades back into the depths. If there are more than 10 enemies
// currently on the board when it triggers, it eats one of them (removes
// it from play) during that window; if there aren't more than 10 enemies
// on the board, it still rises/fades for the visual but doesn't eat
// anything." A fixed, central-ish spot on the field (not the submarine
// goal, not the spawn edge) rather than anywhere tied to enemies/towers,
// since this is explicitly "purely atmospheric... no gameplay
// interaction" beyond the one-time eat roll itself.
const LANTERNFISH_INTERVAL = 5;
const LANTERNFISH_DURATION = 2; // seconds, "stays for about 2 seconds"
const LANTERNFISH_MIN_ENEMIES_TO_EAT = 10; // "MORE than 10" — 11+ required, matching the request's own wording
const LANTERNFISH_X = 380;
const LANTERNFISH_Y = 300;

let lanternfishActive = false;
let lanternfishTimer = 0;
// The round this event last fired on — a guard against re-triggering
// every single frame while `round` SITS at a multiple of 5 (it only
// advances once per round-clear, but update() runs every frame), rather
// than hooking into every individual place `round` can be incremented
// (startNextRound(), Horde's own manual increment in update() below) —
// one check here catches all of them for free and can't be missed if a
// future round-advance path is ever added.
let lanternfishTriggeredRound = 0;

function maybeTriggerLanternfishEvent() {
  if (getActiveMap().terrain !== 'deepSea') return;
  if (round <= 0 || round % LANTERNFISH_INTERVAL !== 0) return;
  if (lanternfishTriggeredRound === round) return;
  lanternfishTriggeredRound = round;

  lanternfishActive = true;
  lanternfishTimer = LANTERNFISH_DURATION;
  // "Random pick among current enemies (avoid anything that looks like
  // deliberately sniping a dangerous enemy/boss unfairly)... must NOT
  // allow eating boss-tier enemies" — eatRandomEligibleEnemy() (enemies.js)
  // already excludes bosses and picks uniformly at random; this is simply
  // the ">10 enemies" gate the request asked for.
  if (activeEnemies.length > LANTERNFISH_MIN_ENEMIES_TO_EAT) {
    eatRandomEligibleEnemy();
  }
}

function updateLanternfishEvent(deltaSeconds) {
  if (!lanternfishActive) return;
  lanternfishTimer -= deltaSeconds;
  if (lanternfishTimer <= 0) lanternfishActive = false;
}

// 0 at the very start/end of the window (fully submerged/faded), 1
// through the held middle stretch — a short rise-in and fade-out rather
// than an instant pop in either direction, "rises up... fades back into
// the depths" read literally as eased transitions, not a hard cut.
const LANTERNFISH_TRANSITION = 0.4;

function getLanternfishVisibility() {
  if (!lanternfishActive) return 0;
  const elapsed = LANTERNFISH_DURATION - lanternfishTimer;
  if (elapsed < LANTERNFISH_TRANSITION) return elapsed / LANTERNFISH_TRANSITION;
  const remaining = lanternfishTimer;
  if (remaining < LANTERNFISH_TRANSITION) return remaining / LANTERNFISH_TRANSITION;
  return 1;
}

function renderLanternfishEvent(ctx, time) {
  if (!lanternfishActive) return;
  const visibility = getLanternfishVisibility();
  if (visibility <= 0) return;
  drawLanternfish(ctx, LANTERNFISH_X, LANTERNFISH_Y, visibility, time);
}

function update(deltaSeconds) {
  animationTime += deltaSeconds;
  updateWildlife(wildlife, deltaSeconds);

  const killedEnemies = updateEnemies(deltaSeconds);
  if (killedEnemies.length > 0) {
    const totalBounty = killedEnemies.reduce((sum, enemy) => sum + enemy.bounty, 0);
    // Pure Chaos (Alchemy) follow-up: layers that round's own rolled
    // bounty multiplier on top of currentMode's own, same combined-factor
    // shape applyModeToWaveComposition's own health/speed already use.
    const chaosBountyMultiplier = currentMode.pureChaos && pureChaosModifier ? pureChaosModifier.bountyMultiplier : 1;
    money += Math.round(totalBounty * currentMode.bountyMultiplier * chaosBountyMultiplier);
    // No DOM to refresh any more — the panel is redrawn from current state
    // every render() frame anyway (see renderUI()), so a kill just needs to
    // update `money` and the next frame picks it up for free.

    // Sandbox kills don't count — that'd make its own unlock gate
    // meaningless (defeat something in Sandbox to... unlock it in Sandbox).
    if (!currentMode.sandbox) killedEnemies.forEach((enemy) => recordDefeatedEnemy(enemy.enemyKey));
  }

  // An enemy that reached the goal alive costs the player health equal to
  // that enemy's own max HP (see PLAYER_STARTING_HEALTH's comment for why
  // max rather than whatever health it had left) — skipped entirely in
  // Sandbox, same "no consequences" treatment as its unlimited money.
  if (!currentMode.sandbox) {
    const leaked = getLastLeakedEnemies();
    if (leaked.length > 0) {
      // A purple zombie (The Fungal Mess's reanimation) deals a flat 20
      // instead of its own maxHealth — per spec, this replaces the usual
      // health-based leak damage for that one enemy, it doesn't add to it.
      const totalDamage = leaked.reduce(
        (sum, enemy) => sum + (enemy.isPurpleZombie ? PURPLE_ZOMBIE_LEAK_DAMAGE : enemy.maxHealth),
        0
      );
      playerHealth = Math.max(0, playerHealth - totalDamage);
      if (playerHealth <= 0) {
        triggerGameOver();
        return; // nothing below matters once the run has ended
      }
    }
  }

  // Open-field rework, part 2: towers reposition themselves BEFORE
  // attacking this same frame, so a tower that just walked into range
  // can fire immediately rather than waiting a frame. No-op on every
  // map before Deep Forest.
  // Consumables (Booming Bananas, Thorns) never walk — planted ground
  // items, not creatures — so they're excluded here via the same generic
  // `consumable` flag updateTowerAttack() above reads.
  if (MAP_OPEN_FIELD) {
    towers.forEach((tower) => {
      if (!TOWER_TYPES[tower.type].consumable) updateTowerMovement(tower, deltaSeconds);
    });
  }
  updateBoomingBananas(deltaSeconds);
  updateThorns();
  updateBoomBursts(deltaSeconds);
  updateDirtTrailMarks(deltaSeconds);
  // Checked every frame (cheap — a terrain check plus a modulo; see
  // lanternfishTriggeredRound's own comment for why a guard here, rather
  // than hooking every individual round-advance call site, is enough to
  // catch Horde Mode's manual round increment below just as well as the
  // ordinary startNextRound() path).
  maybeTriggerLanternfishEvent();
  updateLanternfishEvent(deltaSeconds);
  towers.forEach((tower) => updateTowerAttack(tower, tower.x, tower.y, deltaSeconds));
  updateProjectiles(deltaSeconds);
  updateConsumedTowerEffects(deltaSeconds);
  updateFloatingTexts(deltaSeconds);
  updateBarksAwardBanner(deltaSeconds);

  // Horde Mode has no wave boundary to auto-continue across — it paces
  // itself independently of autoContinue/activeEnemies, via its own timer.
  if (currentMode.horde) {
    hordeSpawnTimer -= deltaSeconds;
    if (hordeSpawnTimer <= 0) {
      round += 1;
      startHordeBatch();
    }
    return;
  }

  // The Hollow Event ("Adventures") only: round 50 is this stage's own
  // fixed final-boss round, not an endless climb — once its wave (The
  // Hollow Crow) is fully cleared, the run ends in a dedicated victory
  // state instead of ever reaching startNextRound()/a "round 51." Checked
  // unconditionally (not gated behind autoContinue, unlike the ordinary
  // round-advance below) since gameState flips away from 'playing' the
  // instant this fires — update() simply stops being called next frame
  // (see loop()), the same "no explicit pause needed" mechanism
  // triggerGameOver()'s own health<=0 check above already relies on — so
  // there's no reason to make the player click anything to notice they
  // just won, and no way for this to double-fire.
  if (currentMode.adventureRoundCap && round >= currentMode.adventureRoundCap && activeEnemies.length === 0) {
    triggerStageComplete();
    return;
  }

  // Barks milestone (new feature, relayed from the peer session): the
  // additive, non-run-ending "beating a level" trigger described above
  // BARKS_MILESTONE_ROUND's own declaration. Horde Mode is naturally
  // excluded too — it already `return`ed above, since it has no discrete
  // "wave cleared" moment to hook (enemies never stop coming).
  if (!currentMode.sandbox && !currentMode.adventureRoundCap && round >= BARKS_MILESTONE_ROUND && activeEnemies.length === 0) {
    awardLevelCompleteBarks();
  }

  // Fires exactly once per clear: the instant activeEnemies hits 0 (the
  // same condition the manual Next Round button's own waveInProgress gate
  // checks), starting the next round immediately repopulates activeEnemies
  // via spawnWave(), so this naturally can't re-trigger on the very next
  // frame without a separate "already triggered" flag.
  if (autoContinue && !currentMode.sandbox && activeEnemies.length === 0) startNextRound();
}

function drawTowerWithRay(tower, x, y) {
  if (tower.attackType === 'ray' && tower.target) {
    ctx.strokeStyle = tower.burn ? '#ff6600' : '#fff59d';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(tower.target.x, tower.target.y);
    ctx.stroke();
  }

  renderTower(ctx, tower, x, y, animationTime);

  if (tower.shockwavePulse > 0) {
    const progress = 1 - tower.shockwavePulse / SHOCKWAVE_PULSE_DURATION; // 0 -> 1 as it expands/fades
    ctx.strokeStyle = `rgba(255, 245, 157, ${1 - progress})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, tower.stats.range * progress, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (tower === selectedTower) {
    // Cheap given the selection ring already exists — the same real
    // current range (including any range-boosting upgrades) a buildable-
    // spot preview would show, just for an already-placed tower.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(x, y, tower.stats.range, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(getTowerVisualSize(tower), MIN_SELECT_RADIUS) + 6, 0, Math.PI * 2);
    ctx.stroke();
  }
}

// The Hollow Event ("Adventures," direct request): "a persistent on-screen
// readout at the top of the screen, in orange text... 'X rounds until
// boss' counting down toward round 50." Centered over the WORLD area (not
// inside the side panel) so it reads as a HUD overlay, drawn fresh every
// frame alongside everything else here — no separate timer/state needed,
// it's derived straight from `round`/adventureRoundCap. Once round 50's
// own wave is cleared, gameState leaves 'playing' (see
// triggerStageComplete() in update()) and this stops being called at all
// — the victory screen itself is this readout's own end-state, so there's
// nothing further to say here once that happens.
function renderAdventureCountdown(ctx) {
  const roundsLeft = currentMode.adventureRoundCap - round;
  const label = roundsLeft > 0 ? `${roundsLeft} round${roundsLeft === 1 ? '' : 's'} until boss` : 'The final boss is here!';

  ctx.save();
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ff8f00';
  ctx.fillText(label, WORLD_WIDTH / 2, 10);
  ctx.restore();
}

function render() {
  updateTouchHold();

  if (MENU_STATES.has(gameState)) {
    canvas.style.cursor = 'default';
    if (gameState === 'menu') renderMenu(ctx);
    else if (gameState === 'mapSelect') renderMapSelect(ctx);
    else if (gameState === 'modeSelect') renderModeSelect(ctx);
    else if (gameState === 'stageComplete') renderStageComplete(ctx);
    else if (gameState === 'eventSelect') renderEventSelect(ctx);
    else if (gameState === 'hollowSplash') renderHollowSplash(ctx);
    else if (gameState === 'blizzardSplash') renderBlizzardSplash(ctx);
    else if (gameState === 'barksShop') renderBarksShop(ctx);
    else if (gameState === 'worldMap') renderWorldMap(ctx);
    else if (gameState === 'alchemy') renderAlchemySelect(ctx);
    else renderGameOver(ctx);
    return;
  }

  canvas.style.cursor = selectedShopItem || fertilizerTargeting ? 'crosshair' : 'default';

  ctx.fillStyle = '#10131a';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  // map.js only reads .width/.height off what's passed here — this keeps
  // the world's own rendering fixed at WORLD_WIDTH x WORLD_HEIGHT regardless
  // of how big the real canvas is (map.js itself is untouched).
  renderMap(ctx, { width: WORLD_WIDTH, height: WORLD_HEIGHT }, animationTime);
  renderWildlife(ctx, wildlife, animationTime, 'frog'); // ground-level, under everything else
  if (MAP_OPEN_FIELD) renderDirtTrailMarks(ctx); // ground-level marks, under the pots/towers above them

  // Home-spot pot markers (follow-up to the open-field home-spot
  // tracking) — drawn before the towers themselves so a tower currently
  // standing on its own home tile simply covers its own pot rather than
  // the two looking stacked; only shown once it's actually wandered off.
  if (MAP_OPEN_FIELD) {
    towers.forEach((tower) => {
      if (tower.homeX === undefined) return;
      if (Math.hypot(tower.x - tower.homeX, tower.y - tower.homeY) <= 2) return;
      drawTowerHomePot(ctx, tower.homeX, tower.homeY, getTowerVisualSize(tower), getTowerHomePotColor(tower.type));
    });
  }

  towers.forEach((tower) => renderTowerGroundEffects(ctx, tower));
  towers.forEach((tower) => drawTowerWithRay(tower, tower.x, tower.y));
  renderBoomBursts(ctx); // Booming Bananas' own detonation flashes

  renderEnemies(ctx, animationTime);
  renderProjectiles(ctx);
  renderConsumedTowerEffects(ctx);
  renderWildlife(ctx, wildlife, animationTime, 'firefly'); // glowing, drawn on top so it reads over everything
  renderLanternfishEvent(ctx, animationTime); // Deep Sea only, and only during its own brief rise/fade window
  renderFloatingTexts(ctx); // "+$X" income popups etc. — always the topmost world layer, so they stay legible

  // The Hollow Event ("Adventures") only — every other mode/map leaves
  // adventureRoundCap unset, so this never shows up anywhere else.
  if (currentMode.adventureRoundCap) renderAdventureCountdown(ctx);
  renderBarksAwardBanner(ctx);
  if (fertilizerTargeting) {
    ctx.save();
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#aed581';
    ctx.fillText('Click a tower to apply Fertilizer', WORLD_WIDTH / 2, 10);
    ctx.restore();
  }

  if (selectedShopItem && mouseX !== null && isWorldPoint(mouseX, mouseY)) {
    const buildable =
      canAfford(getShopItemCost(selectedShopItem)) &&
      !isPointOnPath(mouseX, mouseY, PLACEMENT_PATH_MARGIN) &&
      !isPointInMagmaPool(mouseX, mouseY) &&
      // Island placement follow-up #2 (relayed from the peer session):
      // obstacles (rafts/ruins) now count as valid placement GROUND on
      // Whirlpool/Deep Sea — isOnValidTowerGround() below already allows
      // them there — so the usual "obstacles block placement" rule is
      // skipped on exactly those 2 maps; everywhere else this is
      // unchanged.
      (!isPointInObstacle(mouseX, mouseY, PLACEMENT_PATH_MARGIN) || MAP_REQUIRES_LAND_PLACEMENT) &&
      !isPointInGoal(mouseX, mouseY, PLACEMENT_PATH_MARGIN) &&
      !isTowerPlacementBlocked(mouseX, mouseY, selectedShopItem.typeKey) &&
      isOnValidTowerGround(mouseX, mouseY, selectedShopItem.typeKey);
    ctx.fillStyle = buildable ? 'rgba(76, 175, 80, 0.4)' : 'rgba(229, 57, 53, 0.4)';
    ctx.beginPath();
    ctx.arc(mouseX, mouseY, 20, 0, Math.PI * 2);
    ctx.fill();

    // The tower's attack-range preview, so the player can see coverage
    // before committing — this already updates continuously on hover
    // since it's drawn every frame the shop item is armed and the mouse is
    // over a world point, not just at click time.
    const range = TOWER_TYPES[selectedShopItem.typeKey].baseStats.range;
    ctx.strokeStyle = buildable ? 'rgba(76, 175, 80, 0.7)' : 'rgba(229, 57, 53, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(mouseX, mouseY, range, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  renderUI(ctx);
}

// ---------------------------------------------------------------------------
// Canvas-drawn control panel (Shop / Selected Tower / Wave) — see js/ui.js
// for the small hit-testing/tooltip toolkit this leans on. Everything below
// is immediate-mode: it reads current game state and redraws from scratch
// every frame, same as the rest of render() — there's no retained DOM to
// patch any more, so a state change (money, selection, a purchase) just
// shows up on the very next frame for free.
// ---------------------------------------------------------------------------

// Per-path upgrade-tier theming (direct request, relayed from the peer
// session): "upgrade buttons for a given tower's upgrade path should
// visually reflect that path's own theme, and get MORE pronounced as the
// tier/cost goes up." Keyed by the path's own `name` (e.g. 'Solar Path')
// rather than by tower+index, since path names are unique across the
// whole roster and this reads far more directly than a parallel
// tower->pathIndex->color table would. Replaces the old PATH_COLORS
// array (only 2 entries for what's actually a 3-column layout — pathColor
// silently came back `undefined` for every tower's own 3rd path column).
//
// Each entry's `base`/`peak` colors are pulled from that path's own real
// `effects.color`/`effects.glow` values in TOWER_TYPES (towers.js) —
// "reusing each tower's own existing color/effect fields" per the
// request — rather than invented from scratch: e.g. Solar Path's peak is
// Sun Ray's own glow (#ffe066 brightened), Decay Path's peak is
// Necro-Mush's own purple (#6a1b9a), Frosted/Brittle Path peak colors are
// Frostbite's/Fractured Ice's own tier colors, etc. — see each path's own
// upgrade list for exactly where these came from. `motif` picks which
// small accent icon drawPathMotifMark() draws (thorns for Thorn Path,
// icicle crystals for Frosted Path, acid drips for Acidic Mixture Path...)
// — one icon shape per path identity, escalating in count/size with tier.
const PATH_THEMES = {
  'Solar Path': { base: '#ffd54f', peak: '#fff176', motif: 'ray' },
  'Fire Path': { base: '#ff7043', peak: '#ff3d00', motif: 'flame' },
  'Storm Path': { base: '#fff176', peak: '#fff9c4', motif: 'bolt' },
  'Thorn Path': { base: '#c2185b', peak: '#880e4f', motif: 'thorn' },
  'Root Path': { base: '#5d4037', peak: '#3e2723', motif: 'vine' },
  'Projectile Path': { base: '#6b8e4e', peak: '#2e7d32', motif: 'spike' },
  'Decay Path': { base: '#4caf50', peak: '#6a1b9a', motif: 'decay' },
  'Enable Path': { base: '#80deea', peak: '#8e24aa', motif: 'spore' },
  'Infect Path': { base: '#c0ca33', peak: '#827717', motif: 'infect' },
  'Hazard Path': { base: '#5a7a3a', peak: '#ffeb3b', motif: 'gas' },
  'Acidic Mixture Path': { base: '#9ccc65', peak: '#e53935', motif: 'drip' },
  'Growth Path': { base: '#d81b94', peak: '#6a1b9a', motif: 'bloom' },
  'Frosted Path': { base: '#81d4fa', peak: '#e1f5fe', motif: 'crystal' },
  'Brittle Path': { base: '#b39ddb', peak: '#9c4dcc', motif: 'shatter' },
  // A different icy identity from Frosted Path's smooth pale crystal and
  // Brittle Path's cracked purple one — a saturated "impact" blue, since
  // this path's whole identity is AoE splash damage, not more ice on the
  // tower itself. Peak color matches Glacial Collapse's own glow
  // ('#8ecae6'-adjacent) brightened into a more saturated, "struck"
  // blue.
  'Avalanche Path': { base: '#eaf6ff', peak: '#1976d2', motif: 'burst' },
};
const DEFAULT_PATH_THEME = { base: '#8bc34a', peak: '#8bc34a', motif: 'default' };

function getPathTheme(pathName) {
  return PATH_THEMES[pathName] || DEFAULT_PATH_THEME;
}

// Linearly interpolates between two '#rrggbb' colors, t in [0, 1].
function mixHexColors(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

// tierIndex 0..3 (Tier 1..4) -> 0, 1/3, 2/3, 1 across base->peak, so Tier 4
// always lands exactly on the path's own "maxed out" peak color.
function getTierThemeColor(theme, tierIndex) {
  return mixHexColors(theme.base, theme.peak, tierIndex / 3);
}

// One small accent icon per motif, drawn centered at (cx, cy) with
// "radius" r. Deliberately simple/cheap (a handful of canvas primitives
// each) since these are drawn small (a few px) and repeated per tier.
function drawPathMotifMark(ctx, cx, cy, r, motif) {
  ctx.beginPath();
  switch (motif) {
    case 'ray': // Solar Path — a short radiating sunbeam tick
      ctx.moveTo(cx - r, cy + r * 0.3);
      ctx.lineTo(cx + r, cy - r * 0.3);
      ctx.lineWidth = Math.max(1, r * 0.45);
      ctx.stroke();
      break;
    case 'flame': // Fire Path — a small teardrop flame
      ctx.moveTo(cx, cy - r);
      ctx.quadraticCurveTo(cx + r * 0.9, cy, cx, cy + r);
      ctx.quadraticCurveTo(cx - r * 0.6, cy, cx, cy - r);
      ctx.closePath();
      ctx.fill();
      break;
    case 'bolt': // Storm Path — a small lightning zigzag
      ctx.moveTo(cx - r * 0.4, cy - r);
      ctx.lineTo(cx + r * 0.3, cy - r * 0.1);
      ctx.lineTo(cx - r * 0.2, cy + r * 0.1);
      ctx.lineTo(cx + r * 0.4, cy + r);
      ctx.lineWidth = Math.max(1, r * 0.4);
      ctx.stroke();
      break;
    case 'thorn': // Thorn Path — a small outward-pointing spike
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r * 0.5, cy + r * 0.6);
      ctx.lineTo(cx - r * 0.5, cy + r * 0.6);
      ctx.closePath();
      ctx.fill();
      break;
    case 'vine': // Root Path — a small curled root/vine hook
      ctx.moveTo(cx - r, cy + r * 0.6);
      ctx.quadraticCurveTo(cx, cy - r, cx + r, cy - r * 0.6);
      ctx.lineWidth = Math.max(1, r * 0.4);
      ctx.stroke();
      break;
    case 'spike': // Projectile Path — a small thrown-thorn dart
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r * 0.55, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r * 0.55, cy);
      ctx.closePath();
      ctx.fill();
      break;
    case 'decay': // Decay Path — a small cracked/rotten X mark
      ctx.moveTo(cx - r * 0.6, cy - r * 0.6);
      ctx.lineTo(cx + r * 0.6, cy + r * 0.6);
      ctx.moveTo(cx + r * 0.6, cy - r * 0.6);
      ctx.lineTo(cx - r * 0.6, cy + r * 0.6);
      ctx.lineWidth = Math.max(1, r * 0.4);
      ctx.stroke();
      break;
    case 'spore': // Enable Path — a soft drifting spore dot
      ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'infect': // Infect Path — a pulsing "rash" ringed dot
      ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1, r * 0.25);
      ctx.stroke();
      break;
    case 'gas': // Hazard Path — a small wavy gas wisp
      ctx.moveTo(cx - r, cy);
      ctx.quadraticCurveTo(cx - r * 0.3, cy - r, cx, cy);
      ctx.quadraticCurveTo(cx + r * 0.3, cy + r, cx + r, cy);
      ctx.lineWidth = Math.max(1, r * 0.35);
      ctx.stroke();
      break;
    case 'drip': // Acidic Mixture Path — a small hanging acid drip
      ctx.moveTo(cx, cy - r);
      ctx.quadraticCurveTo(cx + r * 0.65, cy + r * 0.2, cx, cy + r);
      ctx.quadraticCurveTo(cx - r * 0.65, cy + r * 0.2, cx, cy - r);
      ctx.closePath();
      ctx.fill();
      break;
    case 'bloom': // Growth Path — a tiny 4-petal flower
      [0, Math.PI / 2].forEach((rotation) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rotation);
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.3, r, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
      break;
    case 'crystal': // Frosted Path — a smooth icicle-crystal diamond
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r * 0.6, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r * 0.6, cy);
      ctx.closePath();
      ctx.fill();
      break;
    case 'shatter': // Brittle Path — the same crystal, with a fracture crack through it
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r * 0.6, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r * 0.6, cy);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.3, cy - r * 0.5);
      ctx.lineTo(cx + r * 0.2, cy);
      ctx.lineTo(cx - r * 0.1, cy + r * 0.5);
      ctx.lineWidth = Math.max(1, r * 0.3);
      ctx.strokeStyle = '#1a0a2e';
      ctx.stroke();
      break;
    case 'burst': // Avalanche Path — a small splash/impact burst: a core dot plus 4 short radiating ticks
      ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(1, r * 0.3);
      for (let tick = 0; tick < 4; tick += 1) {
        const angle = (tick / 4) * Math.PI * 2 + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r * 0.6, cy + Math.sin(angle) * r * 0.6);
        ctx.lineTo(cx + Math.cos(angle) * r * 1.05, cy + Math.sin(angle) * r * 1.05);
        ctx.stroke();
      }
      break;
    default:
      ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
      ctx.fill();
  }
}

// Stacks (tierIndex + 1) motif marks vertically along a tier button's own
// right edge — "get MORE pronounced as the tier/cost goes up" made
// literal as "more icons," on top of the escalating color from
// getTierThemeColor(). Kept off to the right since the button's own name/
// cost text is left-aligned (see renderUpgradePaths below) and clipped to
// the button's rounded rect, so there's no overlap to worry about even on
// a long upgrade name.
function drawPathTierAccents(ctx, x, y, w, h, motif, tierIndex, color) {
  const count = tierIndex + 1;
  const r = 2.3 + tierIndex * 0.5;
  const marginY = 5;
  const usableHeight = h - marginY * 2;
  const spacing = count > 1 ? usableHeight / (count - 1) : 0;
  const cx = x + w - 8;
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  for (let i = 0; i < count; i += 1) {
    const cy = count === 1 ? y + h / 2 : y + marginY + i * spacing;
    drawPathMotifMark(ctx, cx, cy, r, motif);
  }
  ctx.restore();
}

// Currently hovered panel region (desktop mouse only — see getCanvasPoint's
// callers below), used both to draw hover feedback and to pick which
// tooltip (if any) to show.
let hoverRegion = null;

// Cached preview tower instances (base stats, no upgrades bought) used to
// draw each shop item's icon with the tower's own real renderTower() art
// instead of a generic placeholder or plain text label.
const shopPreviewTowers = {};
function getShopPreviewTower(typeKey) {
  if (!shopPreviewTowers[typeKey]) shopPreviewTowers[typeKey] = createTower(typeKey);
  return shopPreviewTowers[typeKey];
}

// Direct request: towers can't be placed overlapping each other. A new
// tower needs to be at least both towers' own current visual radii apart
// from every existing one — reusing getTowerVisualSize() (not a flat
// placement radius) means a big upgraded tower blocks more space around
// it than a freshly-placed one would, and a freshly-placed big tower
// (Rose's Root Path can push size up to ~200+) correctly needs more
// clearance too. The candidate's own size is read off the cached shop-
// preview tower (base stats, pre-upgrade — exactly what a brand new
// tower's size actually is at the moment it's placed) rather than
// creating a throwaway tower just to measure it. Shared by the hover
// preview (render()) and the actual placement (handleCanvasTap()) so
// both agree on exactly the same spots, in both normal play and Sandbox
// — handleCanvasTap is the one placement code path for both.
// Island/rock placement surfaces follow-up, relayed from the peer
// session: "towers can no longer be placed directly in open water —
// placement is only valid on these islands/rocks (or any other existing
// solid ground on those maps), UNLESS a tower is tagged as a 'water
// type' (which can be placed directly in water)." A no-op (always true)
// on every map except Whirlpool/Deep Sea — MAP_REQUIRES_LAND_PLACEMENT
// (map.js) is only ever true there — so no other map's placement rules
// change at all. None of the 5 current towers set `waterType` (see
// TOWER_TYPES' own top comment), so right now every placement on those
// 2 maps needs an island; that's the intentional consequence the
// request itself flagged, not a bug.
//
// Widened in a direct follow-up (relayed from the peer session): "ANY
// existing non-water terrain object should be valid placement ground
// for a non-water-type tower, not just the 5 dedicated islands — this
// includes the rafts/driftwood (Whirlpool) and ruins/sand/dune terrain
// (Deep Sea), plus anything else solid on those maps... Keep the
// existing impassable-to-movement behavior on rafts/driftwood/ruins
// exactly as it is — this is purely widening what counts as valid
// placement ground, not changing what blocks movement." isPointIn
// Obstacle() (map.js) is the same geometric check that already blocks
// ENEMY/TOWER movement around rafts/ruins — reading it here widens
// PLACEMENT validity only, since movement-blocking is decided entirely
// separately, in buildOpenFieldRoute()/updateTowerMovement (unaffected
// by this function). isPointOnPlacementSurface() (map.js) covers the
// rest of each map's own "solid enough to stand on, but never an actual
// obstacle" terrain — Deep Sea's sand dunes are the only thing in that
// category right now (Whirlpool has none, so it's a no-op there); see
// that function's own comment for why dunes get their own array instead
// of either MAP_ISLANDS or MAP_OBSTACLES. The goal structure itself
// (ship/submarine) is deliberately NOT included in this widening — this
// assistant's own call, per the request's own "use your own judgment":
// it's already excluded from placement everywhere in the game via the
// universal isPointInGoal() rule (handleCanvasTap()/render()), and
// carving out a map-specific exception to let towers sit directly on
// the goal felt like a bigger, less consistent change than what this
// request was actually asking for.
function isOnValidTowerGround(x, y, typeKey) {
  if (!MAP_REQUIRES_LAND_PLACEMENT) return true;
  if (TOWER_TYPES[typeKey].waterType) return true;
  return isPointOnIsland(x, y) || isPointInObstacle(x, y) || isPointOnPlacementSurface(x, y);
}

function isTowerPlacementBlocked(x, y, typeKey) {
  const newSize = getTowerVisualSize(getShopPreviewTower(typeKey));
  // Checked against each existing tower's own HOME spot (follow-up
  // request, relayed from the peer session), not wherever it currently
  // happens to be standing — a walking tower that's wandered off mid-
  // round still reserves its own home tile, so the player can't drop a
  // new tower there just because it looks empty right now. `?? tower.x/y`
  // covers a tower from before this field existed and every tower on a
  // map that never moves them, where home always equals current anyway.
  return towers.some((tower) => {
    const towerX = tower.homeX ?? tower.x;
    const towerY = tower.homeY ?? tower.y;
    return Math.hypot(towerX - x, towerY - y) < newSize + getTowerVisualSize(tower);
  });
}

const SHOP_TILE_SIZE = 60;
const SHOP_TILE_GAP = 10;

function renderShopSection(ctx, x, width, startY) {
  let y = startY;

  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Shop', x, y);
  ctx.fillStyle = '#c0ca33';
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'right';
  // Floored defensively rather than assumed-integer — `money` should
  // already be a whole number in practice (bounties round to the
  // nearest dollar), but flooring here costs nothing and guards against
  // any future source that isn't quite so tidy.
  ctx.fillText(currentMode && currentMode.sandbox ? '∞' : `$${Math.floor(money)}`, x + width, y + 1);
  ctx.textAlign = 'left';
  y += 26;

  let tileX = x;
  let rowY = y;
  getVisibleShopItems().forEach((item) => {
    if (tileX + SHOP_TILE_SIZE > x + width) {
      tileX = x;
      rowY += SHOP_TILE_SIZE + SHOP_TILE_GAP;
    }

    const affordable = canAfford(getShopItemCost(item));
    const selected = selectedShopItem === item;
    const regionId = `shop:${item.typeKey}`;
    const hovered = hoverRegion && hoverRegion.id === regionId;

    uiRoundRect(ctx, tileX, rowY, SHOP_TILE_SIZE, SHOP_TILE_SIZE, 6);
    ctx.fillStyle = selected ? '#3a5a2e' : hovered ? '#262b35' : '#1c2028';
    ctx.fill();
    uiButtonBevel(ctx, tileX, rowY, SHOP_TILE_SIZE, SHOP_TILE_SIZE, 6);
    if (hovered || selected) {
      ctx.shadowColor = selected ? 'rgba(139, 195, 74, 0.55)' : 'rgba(200, 210, 230, 0.35)';
      ctx.shadowBlur = 9;
    }
    ctx.strokeStyle = selected ? '#8bc34a' : affordable ? '#454c5c' : '#3a2020';
    ctx.lineWidth = selected ? 2 : 1;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.save();
    uiRoundRect(ctx, tileX, rowY, SHOP_TILE_SIZE, SHOP_TILE_SIZE, 6);
    ctx.clip();
    if (!affordable) ctx.globalAlpha = 0.45;
    const iconCenterX = tileX + SHOP_TILE_SIZE / 2;
    const iconCenterY = rowY + SHOP_TILE_SIZE / 2;
    ctx.translate(iconCenterX, iconCenterY);
    ctx.scale(0.8, 0.8);
    ctx.translate(-iconCenterX, -iconCenterY);
    renderTower(ctx, getShopPreviewTower(item.typeKey), iconCenterX, iconCenterY - 6, animationTime);
    ctx.restore();

    uiRegisterRegion(regionId, tileX, rowY, SHOP_TILE_SIZE, SHOP_TILE_SIZE, item);
    tileX += SHOP_TILE_SIZE + SHOP_TILE_GAP;
  });

  return rowY + SHOP_TILE_SIZE + 16;
}

function renderSelectedTowerSection(ctx, x, width, startY) {
  let y = startY;

  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  // Direct request (relayed from the peer session): once a tower is
  // actually selected, name it in the header instead of the generic
  // placeholder — "Selected Sunflower Tower," "Selected Banana Plant
  // Tower," etc. Before anything's selected there's no name to show, so
  // the header stays the plain placeholder prompt below.
  const headerText = selectedTower ? `Selected ${TOWER_TYPES[selectedTower.type].name} Tower` : 'Selected Tower';
  ctx.fillText(headerText, x, y);
  y += 22;

  if (!selectedTower) {
    ctx.font = '12px sans-serif';
    const lines = uiWrapText(
      ctx,
      'Click a Shop item, then click open ground to place a tower — or click an existing tower to manage it here.',
      width
    );
    y = uiDrawTextLines(ctx, lines, x, y, 15, '#aaa', '12px sans-serif') + 8;
  } else {
    const burnText = selectedTower.burn
      ? `${selectedTower.burn.damagePerSecond}/s for ${selectedTower.burn.duration}s`
      : 'none';
    const puddleText = selectedTower.puddle
      ? `${selectedTower.puddle.damagePerSecond}/s every ${selectedTower.puddle.interval}s`
      : 'none';
    const orbitText = selectedTower.orbit
      ? `${selectedTower.orbit.count} embers, ${selectedTower.orbit.damagePerSecond}/s each`
      : 'none';
    const vineText =
      selectedTower.vineCount > 0
        ? `${selectedTower.vineCount}, ${selectedTower.vineDamage}/hit every ${selectedTower.vineInterval}s`
        : 'none';
    const rootsText = selectedTower.roots.length > 0 ? `${selectedTower.roots.length} armed` : 'none';
    const thornShotText = selectedTower.hasThornShot
      ? `${selectedTower.thornShotCount}x ${selectedTower.thornShotDamage}/hit every ${selectedTower.thornShotInterval}s${
          selectedTower.thornShotPoison ? ', poisons' : ''
        }`
      : 'none';
    const lines = [
      `Damage: ${selectedTower.stats.damage.toFixed(1)}`,
      `Damage Dealt: ${Math.round(selectedTower.totalDamageDealt)}`,
      `Size: ${selectedTower.stats.size.toFixed(1)}`,
      `Attack interval: ${selectedTower.stats.attackInterval.toFixed(2)}s`,
      `Attack: ${selectedTower.attackType}`,
      `Burn: ${burnText}`,
      `Puddle: ${puddleText}`,
      `Orbit: ${orbitText}`,
      `Vines: ${vineText}`,
      `Roots: ${rootsText}`,
      `Thorn Shot: ${thornShotText}`,
    ];
    if (isFertilizerActive(selectedTower)) {
      lines.push(`Fertilizer: +25% speed, ${selectedTower.fertilizerExpiresAtRound - round} round(s) left`);
    }
    // Alchemy's "Rotting" mode only — shows how decayed this tower
    // currently is, so the Cleanse button below reads as responding to
    // something visible rather than appearing out of nowhere.
    if (currentMode && currentMode.rotting) {
      lines.push(
        selectedTower.rotLevel > 0
          ? `Rot: ${Math.round(selectedTower.rotLevel * 100)}% decayed`
          : 'Rot: fresh'
      );
    }
    y = uiDrawTextLines(ctx, lines, x, y, 14, '#ccc', '12px sans-serif') + 8;
  }

  y = renderUpgradePaths(ctx, x, width, y) + 10;

  if (selectedTower) {
    // The Prodigy upgrade (direct request): offered here, below the 3
    // regular paths, rather than as a 4th path column — it isn't tied to
    // any one of them (a tower reaches it from whichever path it maxed),
    // and it replaces the whole tower rather than adding one more tier.
    const prodigyOption = getProdigyOption(selectedTower);
    if (prodigyOption) {
      const affordableProdigy = canAfford(prodigyOption.cost);
      uiDrawButton(ctx, {
        x,
        y,
        w: width,
        h: 28,
        label: `Become ${prodigyOption.name} ($${prodigyOption.cost})`,
        state: affordableProdigy ? 'accent' : 'disabled',
        hovered: Boolean(hoverRegion) && hoverRegion.id === 'prodigy-upgrade',
      });
      uiRegisterRegion('prodigy-upgrade', x, y, width, 28, prodigyOption);
      y += 36;
    }

    const refund = getSellRefund(selectedTower);
    uiDrawButton(ctx, {
      x,
      y,
      w: width,
      h: 28,
      label: `Sell (+$${refund})`,
      state: 'default',
      hovered: Boolean(hoverRegion) && hoverRegion.id === 'sell-tower',
    });
    uiRegisterRegion('sell-tower', x, y, width, 28, { refund });
    y += 36;

    // Alchemy's "Rotting" mode only — "some cheap refresh/cleanse action
    // to reset a tower's rot timer," the request's own words. Always
    // shown (not just once a tower's actually rotted) so it can also be
    // used proactively to bank a few idle rounds before stepping away.
    if (currentMode && currentMode.rotting) {
      const affordableCleanse = canAfford(CLEANSE_COST);
      uiDrawButton(ctx, {
        x,
        y,
        w: width,
        h: 28,
        label: `Cleanse ($${CLEANSE_COST})`,
        state: affordableCleanse ? 'default' : 'disabled',
        hovered: Boolean(hoverRegion) && hoverRegion.id === 'cleanse-tower',
      });
      uiRegisterRegion('cleanse-tower', x, y, width, 28, {});
      y += 36;
    }
  }

  return y;
}

// Refunds a fraction of everything actually spent on a tower — its base
// purchase cost plus every upgrade tier actually bought on it — rather than
// a flat amount unrelated to what the player put into it. 50% is a common
// tower-defense convention (steep enough that selling isn't a free way to
// shuffle towers around, generous enough to be worth using to recover from
// a bad placement).
const SELL_REFUND_RATE = 0.5;

function getSellRefund(tower) {
  return Math.floor((tower.moneySpent || 0) * SELL_REFUND_RATE);
}

function renderUpgradePaths(ctx, x, width, startY) {
  const type = selectedTower ? TOWER_TYPES[selectedTower.type] : TOWER_TYPES.sunflower;
  const columnGap = 8;
  const columnWidth = (width - columnGap * 2) / 3;
  const tierHeight = 32;
  const tierGap = 4;
  let maxBottom = startY;

  type.upgradePaths.forEach((path, pathIndex) => {
    const colX = x + pathIndex * (columnWidth + columnGap);
    let colY = startY;

    if (!path) {
      ctx.fillStyle = '#888';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Path ${pathIndex + 1}`, colX + columnWidth / 2, colY);
      colY += 16;
      ctx.font = '10px sans-serif';
      ctx.fillText('Not yet designed.', colX + columnWidth / 2, colY);
      ctx.textAlign = 'left';
      colY += 16;
      maxBottom = Math.max(maxBottom, colY);
      return;
    }

    const theme = getPathTheme(path.name);
    const pathColor = theme.peak;
    const isLockedOut = Boolean(selectedTower) && selectedTower.chosenPath !== null && selectedTower.chosenPath !== pathIndex;

    ctx.fillStyle = isLockedOut ? '#666' : pathColor;
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(path.name, colX + columnWidth / 2, colY);
    ctx.textAlign = 'left';
    colY += 16;

    path.upgrades.forEach((upgrade, tierIndex) => {
      // A path can be partially designed — some tiers real, later ones
      // still `null` placeholders (same "Not yet designed" idea as an
      // entirely-undesigned path above, just one tier at a time). Muted,
      // no hit region, so it can't be hovered/clicked.
      if (!upgrade) {
        uiRoundRect(ctx, colX, colY, columnWidth, tierHeight, 4);
        ctx.fillStyle = '#14161b';
        ctx.fill();
        ctx.strokeStyle = '#24272e';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#555';
        ctx.font = '9px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('Not yet designed', colX + 4, colY + 11);
        colY += tierHeight + tierGap;
        return;
      }

      const bought = Boolean(selectedTower) && selectedTower.chosenPath === pathIndex && tierIndex < selectedTower.upgradesPurchased;
      const isNextInLine =
        Boolean(selectedTower) &&
        !isLockedOut &&
        ((selectedTower.chosenPath === pathIndex && tierIndex === selectedTower.upgradesPurchased) ||
          (selectedTower.chosenPath === null && tierIndex === 0));
      const affordable = isNextInLine && canAfford(upgrade.cost);
      // The path's own themed color for THIS specific tier — base at Tier
      // 1, blending up to the path's full "maxed out" peak color by Tier
      // 4 (see getTierThemeColor/PATH_THEMES above). Only actually shown
      // once a tier is owned or is the very next one in line (showAccent
      // below) — a tier further out than that stays the plain grey
      // "locked" look until the player actually reaches it, so the
      // escalating theme reveals itself progressively along with the path
      // instead of spoiling all 4 tiers' looks at once in a cramped
      // ~85x32 button.
      const tierColor = getTierThemeColor(theme, tierIndex);

      let fill = '#181b22';
      let border = '#2e333e';
      let textColor = '#777';
      let statusGlyph = '\u{1F512}'; // lock
      let showAccent = false;
      let accentColor = tierColor;
      if (bought) {
        fill = 'rgba(76, 175, 80, 0.18)';
        // Blended with the universal "owned" green rather than the pure
        // theme color outright — keeps "this tier is owned" legible at a
        // glance (green is that signal everywhere else in this UI) while
        // still visibly carrying the path's own escalating hue.
        border = mixHexColors('#4caf50', tierColor, 0.55);
        textColor = '#ddd';
        statusGlyph = '✓'; // check
        showAccent = true;
      } else if (isLockedOut) {
        textColor = '#555';
      } else if (isNextInLine) {
        border = affordable ? tierColor : '#555';
        textColor = affordable ? '#eee' : '#999';
        statusGlyph = '→'; // arrow
        showAccent = true;
        if (!affordable) accentColor = 'rgba(160, 160, 160, 0.5)'; // visible but dimmed until it can actually be bought
      }

      const regionId = `upgrade:${pathIndex}:${tierIndex}`;
      const hovered = hoverRegion && hoverRegion.id === regionId;

      uiRoundRect(ctx, colX, colY, columnWidth, tierHeight, 4);
      ctx.fillStyle = fill;
      ctx.fill();
      uiButtonBevel(ctx, colX, colY, columnWidth, tierHeight, 4);
      if (hovered) {
        ctx.shadowColor = affordable ? 'rgba(255, 255, 255, 0.4)' : 'rgba(255, 255, 255, 0.2)';
        ctx.shadowBlur = 6;
      }
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (hovered) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
        ctx.fill();
      }

      ctx.save();
      uiRoundRect(ctx, colX, colY, columnWidth, tierHeight, 4);
      ctx.clip();
      if (showAccent) {
        drawPathTierAccents(ctx, colX, colY, columnWidth, tierHeight, theme.motif, tierIndex, accentColor);
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = textColor;
      ctx.font = '9px sans-serif';
      ctx.fillText(`${statusGlyph} ${upgrade.name}`, colX + 4, colY + 4);
      ctx.fillStyle = bought ? '#8bc34a' : textColor;
      ctx.fillText(bought ? 'Owned' : `$${upgrade.cost}`, colX + 4, colY + 17);
      ctx.restore();

      uiRegisterRegion(regionId, colX, colY, columnWidth, tierHeight, {
        pathIndex,
        tierIndex,
        upgrade,
        bought,
        isNextInLine,
        isLockedOut,
        affordable,
      });

      colY += tierHeight + tierGap;
    });

    maxBottom = Math.max(maxBottom, colY);
  });

  return maxBottom;
}

function renderWaveSection(ctx, x, width, startY) {
  let y = startY;

  // Player/base health — this function is only ever called outside
  // Sandbox (see renderUI()'s dispatch and renderSandboxSpawnSection's own
  // separate panel section), so there's no extra mode check needed here:
  // Sandbox simply never reaches this code, matching its "no consequences"
  // treatment of health loss itself.
  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Health', x, y);
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.ceil(playerHealth)} / ${PLAYER_STARTING_HEALTH}`, x + width, y);
  ctx.textAlign = 'left';
  y += 18;

  const healthRatio = Math.max(0, playerHealth / PLAYER_STARTING_HEALTH);
  const healthBarHeight = 10;
  uiRoundRect(ctx, x, y, width, healthBarHeight, 4);
  ctx.fillStyle = '#1c2028';
  ctx.fill();
  if (healthRatio > 0) {
    uiRoundRect(ctx, x, y, Math.max(healthBarHeight, width * healthRatio), healthBarHeight, 4);
    ctx.fillStyle = healthRatio > 0.5 ? '#4caf50' : healthRatio > 0.25 ? '#ffb300' : '#e53935';
    ctx.fill();
  }
  y += healthBarHeight + 12;

  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Wave', x, y);
  y += 22;

  // Direct request (relayed from the peer session): remove whatever UI
  // shows per-enemy info/stats — "enemies should just show their health
  // bar/visual as normal without an info readout." The only such readout
  // found anywhere in the codebase was this per-round composition
  // breakdown (each upcoming enemy's name/HP/speed multiplier) — individual
  // enemies in the world (renderEnemies() in enemies.js) already draw
  // nothing but their body art and health bar, no text overlay, so that
  // part needed no change. `round` itself isn't enemy info, so it stays.
  ctx.font = '12px sans-serif';
  y = uiDrawTextLines(ctx, [`Round: ${round}`], x, y, 14, '#ccc', '12px sans-serif') + 10;

  // Alchemy's "Pure Chaos" mode only — shows which of PURE_CHAOS_MODIFIERS
  // is active for the round currently in progress, so its effect never
  // reads as a mystery once it's actually rolled.
  if (currentMode && currentMode.pureChaos && pureChaosModifier) {
    y = uiDrawTextLines(ctx, [pureChaosModifier.label], x, y, 14, '#ff6e14', '12px sans-serif') + 6;
  }

  // Horde Mode has no discrete round to wait at — no Next Round button (it
  // can never be "pressed," enemies just keep coming) and no Auto-Continue
  // toggle (that preference is effectively always-on here, so there's
  // nothing for it to toggle).
  const isHorde = Boolean(currentMode && currentMode.horde);

  if (isHorde) {
    uiDrawButton(ctx, {
      x,
      y,
      w: width,
      h: 30,
      label: 'Enemies spawning continuously…',
      state: 'disabled',
    });
    y += 38;
  } else {
    const waveInProgress = activeEnemies.length > 0;
    uiDrawButton(ctx, {
      x,
      y,
      w: width,
      h: 30,
      label: waveInProgress ? 'Wave in progress…' : 'Next Round',
      state: waveInProgress ? 'disabled' : 'accent',
      hovered: Boolean(hoverRegion) && hoverRegion.id === 'next-round' && !waveInProgress,
    });
    uiRegisterRegion('next-round', x, y, width, 30, { waveInProgress });
    y += 38;
  }

  // A 4-stop discrete speed control (1x/2x/3x/4x) — replaces the old
  // 1x/2x-only toggle button. Click/tap-to-select one of 4 fixed segments
  // rather than a true draggable handle; there's nothing in between the 4
  // stops for a handle to usefully rest at, so this is the simplest
  // reliable implementation for a 4-way discrete choice, not a cut corner.
  const speedSegmentGap = 6;
  const speedSegmentWidth = (width - speedSegmentGap * (SPEED_OPTIONS.length - 1)) / SPEED_OPTIONS.length;
  let speedX = x;
  SPEED_OPTIONS.forEach((speed) => {
    const regionId = `speed:${speed}`;
    uiDrawButton(ctx, {
      x: speedX,
      y,
      w: speedSegmentWidth,
      h: 30,
      label: `${speed}x`,
      state: gameSpeed === speed ? 'accent' : 'default',
      hovered: Boolean(hoverRegion) && hoverRegion.id === regionId,
    });
    uiRegisterRegion(regionId, speedX, y, speedSegmentWidth, 30, { speed });
    speedX += speedSegmentWidth + speedSegmentGap;
  });
  y += 38;

  if (!isHorde) {
    uiDrawButton(ctx, {
      x,
      y,
      w: width,
      h: 26,
      label: autoContinue ? 'Auto-Continue: On' : 'Auto-Continue: Off',
      state: autoContinue ? 'accent' : 'default',
      hovered: Boolean(hoverRegion) && hoverRegion.id === 'auto-continue-toggle',
    });
    uiRegisterRegion('auto-continue-toggle', x, y, width, 26, {});
    y += 34;
  }

  ctx.fillStyle = '#777';
  ctx.font = '11px sans-serif';
  ctx.fillText(`Seed: ${GAME_SEED}`, x, y);
  y += 16;

  return y;
}

// Barks-purchased in-run abilities (new, piece 2 of the Barks feature):
// only takes up panel space once the player owns at least one — most
// players, who've bought nothing yet, see no change to the panel's
// existing layout at all. Each owned ability gets its own activation
// button; the cooldown counts down right on the button label itself while
// it's disabled, same "button IS the status readout" idea next-round's own
// 'Wave in progress…' label already uses.
function renderBarksAbilitiesSection(ctx, x, width, startY) {
  if (!isBarksItemUnlocked('pesticide') && !isBarksItemUnlocked('fertilizer')) return startY;

  let y = startY;
  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Abilities', x, y);
  y += 22;

  if (isBarksItemUnlocked('pesticide')) {
    const cooldownRounds = getPesticideCooldownRoundsRemaining();
    const onCooldown = cooldownRounds > 0;
    uiDrawButton(ctx, {
      x,
      y,
      w: width,
      h: 30,
      label: onCooldown
        ? `Pesticide — ${cooldownRounds} round${cooldownRounds === 1 ? '' : 's'}`
        : `Pesticide (${PESTICIDE_DAMAGE} dmg, all enemies)`,
      state: onCooldown ? 'disabled' : 'accent',
      hovered: Boolean(hoverRegion) && hoverRegion.id === 'ability:pesticide' && !onCooldown,
    });
    uiRegisterRegion('ability:pesticide', x, y, width, 30, {});
    y += 38;
  }

  if (isBarksItemUnlocked('fertilizer')) {
    const cooldownRounds = getFertilizerCooldownRoundsRemaining();
    const onCooldown = cooldownRounds > 0 && !fertilizerTargeting;
    uiDrawButton(ctx, {
      x,
      y,
      w: width,
      h: 30,
      label: fertilizerTargeting
        ? 'Click a tower…'
        : onCooldown
          ? `Fertilizer — ${cooldownRounds} round${cooldownRounds === 1 ? '' : 's'}`
          : 'Fertilizer (+25% speed, 10 rounds)',
      state: onCooldown ? 'disabled' : 'accent',
      hovered: Boolean(hoverRegion) && hoverRegion.id === 'ability:fertilizer' && !onCooldown,
    });
    uiRegisterRegion('ability:fertilizer', x, y, width, 30, {});
    y += 38;
  }

  return y;
}

// Sandbox's replacement for the Wave section — no rounds, so instead this
// is a palette of every enemy type (regular and boss alike), one small
// tile each, reusing the exact drawEnemyShape() art enemies.js already has
// rather than separate icons. Every tile is always spawnable in Sandbox —
// there used to be a "must have defeated this enemy in a real game first"
// lock here (mirroring the upgrade-path tiers' locked-tile look), but that
// was removed on direct request ("spawn in any enemy i want in sandbox no
// matter what"). defeatedEnemyKeys itself is untouched — it still gates
// the separate menu-backdrop trophy gallery, just not this palette.
const SANDBOX_TILE_SIZE = 44;
const SANDBOX_TILE_GAP = 6;

function renderSandboxSpawnSection(ctx, x, width, startY) {
  let y = startY;

  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Spawn Enemy', x, y);
  y += 22;

  ctx.fillStyle = '#aaa';
  ctx.font = '11px sans-serif';
  const hintLines = uiWrapText(ctx, 'No rounds here — click any enemy to spawn one.', width);
  y = uiDrawTextLines(ctx, hintLines, x, y, 13, '#aaa', '11px sans-serif') + 8;

  let tileX = x;
  let rowY = y;
  getAllSpawnableEnemyKeys().forEach((key) => {
    if (tileX + SANDBOX_TILE_SIZE > x + width) {
      tileX = x;
      rowY += SANDBOX_TILE_SIZE + SANDBOX_TILE_GAP;
    }

    const entry = getSpawnEntryForEnemyKey(key);
    if (!entry) return;
    const regionId = `spawn:${key}`;
    const hovered = hoverRegion && hoverRegion.id === regionId;

    uiRoundRect(ctx, tileX, rowY, SANDBOX_TILE_SIZE, SANDBOX_TILE_SIZE, 6);
    ctx.fillStyle = hovered ? '#262b35' : '#1c2028';
    ctx.fill();
    uiButtonBevel(ctx, tileX, rowY, SANDBOX_TILE_SIZE, SANDBOX_TILE_SIZE, 6);
    if (hovered) {
      ctx.shadowColor = 'rgba(200, 210, 230, 0.35)';
      ctx.shadowBlur = 9;
    }
    ctx.strokeStyle = '#454c5c';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.save();
    uiRoundRect(ctx, tileX, rowY, SANDBOX_TILE_SIZE, SANDBOX_TILE_SIZE, 6);
    ctx.clip();
    const iconCenterX = tileX + SANDBOX_TILE_SIZE / 2;
    const iconCenterY = rowY + SANDBOX_TILE_SIZE / 2;
    // Scales the preview down so a boss's much larger radius still fits
    // the same small tile every regular enemy uses.
    const scale = Math.min(1, (SANDBOX_TILE_SIZE * 0.32) / entry.radius);
    ctx.translate(iconCenterX, iconCenterY);
    ctx.scale(scale, scale);
    ctx.translate(-iconCenterX, -iconCenterY);
    drawEnemyShape(ctx, {
      enemyKey: entry.enemyKey,
      isBoss: entry.isBoss,
      color: entry.color,
      radius: entry.radius,
      x: iconCenterX,
      y: iconCenterY,
    });
    ctx.restore();

    uiRegisterRegion(regionId, tileX, rowY, SANDBOX_TILE_SIZE, SANDBOX_TILE_SIZE, {
      key,
      name: entry.name,
    });
    tileX += SANDBOX_TILE_SIZE + SANDBOX_TILE_GAP;
  });

  return rowY + SANDBOX_TILE_SIZE + 16;
}

// The canvas-drawn menu screens — shown instead of the whole game+panel
// while gameState is 'menu' | 'mapSelect' | 'modeSelect' (see MENU_STATES
// below). Each draws across the entire canvas (there's no world/panel
// split to respect here, nothing's running yet) and reuses the same
// uiRegions/uiHitTest hit-testing the in-game panel already relies on, so
// the click/hover routing in the event listeners below just works for them
// too without a separate input system.
//
// Flow: 'menu' (Play) → 'mapSelect' (pick a map) → 'modeSelect' (pick a
// game mode — Medium/Horde Mode/Sandbox — for that map) → startGame().
// Both the map and the mode are picked as their own explicit step rather
// than folded into one screen — each stays a simple tile grid/list instead
// of needing a two-axis picker. 'gameOver' (see renderGameOver below) is
// also a full-screen UI state with no world/panel split, so it shares this
// set too despite the name — every input handler below just cares "is the
// whole canvas UI right now," not specifically "is this a menu."
// 'hollowSplash' (see renderHollowSplash below) joins this set too — the
// Hollow Event's own title/cover screen, shown between clicking
// "Adventures" on the main menu and the run itself actually starting.
const MENU_STATES = new Set(['menu', 'mapSelect', 'modeSelect', 'gameOver', 'stageComplete', 'eventSelect', 'hollowSplash', 'blizzardSplash', 'barksShop', 'worldMap', 'alchemy']);
const MENU_MODE_ORDER = ['medium', 'horde', 'sandbox'];

// `skipBackground` lets renderMenu() paint its own forest-trail backdrop
// (see renderMenuBackdrop below) instead of the flat fill every other
// screen that calls this (mapSelect/modeSelect) still gets.
function drawMenuTitle(ctx, title, subtitle, skipBackground) {
  if (!skipBackground) {
    ctx.fillStyle = '#10131a';
    ctx.fillRect(0, 0, logicalWidth, logicalHeight);
  }

  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(title, logicalWidth / 2, 50);

  ctx.fillStyle = '#aaa';
  ctx.font = '13px sans-serif';
  ctx.fillText(subtitle, logicalWidth / 2, 92);
}

function drawMenuTooltip(ctx) {
  const tooltipRegion = getActiveTooltipRegion();
  if (!tooltipRegion) return;
  const lines = getTooltipLines(tooltipRegion);
  if (lines.length) {
    uiDrawTooltip(ctx, tooltipRegion.x + tooltipRegion.w / 2, tooltipRegion.y, lines, logicalWidth, logicalHeight);
  }
}

// ---------------------------------------------------------------------------
// Main-menu "trophy trail": every distinct enemy type the player has ever
// defeated (the same defeatedEnemyKeys set that used to also gate
// Sandbox's spawn palette, before that lock was removed), walking a loop
// along Deep Forest's real path, behind the menu
// buttons — pure ambient decoration, not clickable, no gameplay effect.
// Always Deep Forest specifically (not "whatever map was last played") so
// the backdrop reads as a stable "forest" regardless of where the player's
// last session happened to end.
// ---------------------------------------------------------------------------

// null means "needs rebuilding" — built lazily the next time the menu is
// shown (see renderMenuBackdrop) rather than on every recordDefeatedEnemy
// call, and invalidated (set back to null) there whenever the defeated set
// actually grows.
let menuTrophyEnemies = null;

// Real-elapsed-time clock for the Hollow Event's own splash screen (see
// renderHollowSplash below) — drives its glow pulses/drifting embers,
// same "cosmetic, not deterministic simulation" role animationTime plays
// for in-game rendering, just for a screen where nothing is actually
// simulated. Advanced by loop() only while gameState is 'hollowSplash'.
let hollowSplashTime = 0;

// Same role as hollowSplashTime above, but for the Blizzard Event's own
// splash screen (see renderBlizzardSplash below) — drives its own glow
// pulses/drifting snow. Advanced by loop() only while gameState is
// 'blizzardSplash'.
let blizzardSplashTime = 0;

// Same real-elapsed-time role as hollowSplashTime above, but for the main
// menu itself — drives the pulsing glow on the "Events" button's own
// fancy title treatment (see renderMenu). Advanced by loop() only while
// gameState is 'menu', alongside updateMenuTrophyEnemies().
let menuGlowTime = 0;

// A defeated key could be from either map's roster — looked up against
// both (boss keys are already terrain-prefixed, so only one ever matches)
// rather than assuming it came from whichever map is currently active.
// Returns null for a stale/unrecognized key (e.g. one saved under an
// older version of a roster) so the trail just skips it, rather than
// crashing on a lookup that comes up empty.
function resolveDefeatedEnemyVisual(key) {
  for (const terrain of Object.keys(MAP_ROSTERS)) {
    const roster = MAP_ROSTERS[terrain];
    const bossPrefix = `${terrain}-boss-tier-`;
    if (key.startsWith(bossPrefix)) {
      const boss = roster.bossTypes[Number(key.slice(bossPrefix.length))];
      if (boss) return { color: boss.color, radius: boss.radius, isBoss: true };
    } else if (roster.enemyTypes[key]) {
      const type = roster.enemyTypes[key];
      return { color: type.color, radius: type.radius, isBoss: false };
    }
  }
  return null;
}

// Places a point `t` (0..1) of the way along a waypoint path by arc
// length, returning both the point and the waypoint index just behind it
// — used to spread trophies out along the path instead of bunching them
// all at the start.
function getPointAtPathFraction(waypoints, t) {
  const segmentLengths = [];
  let total = 0;
  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const length = Math.hypot(waypoints[i + 1].x - waypoints[i].x, waypoints[i + 1].y - waypoints[i].y);
    segmentLengths.push(length);
    total += length;
  }

  let target = t * total;
  for (let i = 0; i < segmentLengths.length; i += 1) {
    if (target <= segmentLengths[i] || i === segmentLengths.length - 1) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const frac = segmentLengths[i] === 0 ? 0 : Math.min(1, target / segmentLengths[i]);
      return { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac, waypointIndex: i };
    }
    target -= segmentLengths[i];
  }
  return { x: waypoints[0].x, y: waypoints[0].y, waypointIndex: 0 };
}

function buildMenuTrophyEnemies() {
  const keys = [...defeatedEnemyKeys];
  const waypoints = MAP_TYPES.deepForest.paths[0]; // the menu backdrop is always Deep Forest's one path

  menuTrophyEnemies = keys
    .map((key, i) => {
      const visual = resolveDefeatedEnemyVisual(key);
      if (!visual) return null;
      const start = getPointAtPathFraction(waypoints, i / keys.length);
      return {
        enemyKey: key,
        color: visual.color,
        radius: visual.radius,
        isBoss: visual.isBoss,
        x: start.x,
        y: start.y,
        waypointIndex: start.waypointIndex,
        heading: 0,
        speed: BASE_SPEED * 0.45, // a relaxed amble, not combat pace
      };
    })
    .filter(Boolean);
}

// Walks each trophy forward along Deep Forest's path, looping back to the
// start instead of despawning at the end — "walking... on a loop," purely
// cosmetic. Driven by real elapsed time from loop() (see its own call
// site), not the fixed-step accumulator update() uses, since nothing here
// needs deterministic simulation.
function updateMenuTrophyEnemies(deltaSeconds) {
  const waypoints = MAP_TYPES.deepForest.paths[0];
  menuTrophyEnemies.forEach((enemy) => {
    let remaining = enemy.speed * deltaSeconds;
    while (remaining > 0) {
      const target = waypoints[enemy.waypointIndex + 1];
      if (!target) {
        enemy.waypointIndex = 0;
        enemy.x = waypoints[0].x;
        enemy.y = waypoints[0].y;
        break;
      }
      const dx = target.x - enemy.x;
      const dy = target.y - enemy.y;
      const dist = Math.hypot(dx, dy);
      enemy.heading = Math.atan2(dy, dx);
      if (dist <= remaining) {
        enemy.x = target.x;
        enemy.y = target.y;
        enemy.waypointIndex += 1;
        remaining -= dist;
      } else {
        enemy.x += (dx / dist) * remaining;
        enemy.y += (dy / dist) * remaining;
        remaining = 0;
      }
    }
  });
}

// Deep Forest's real terrain/path/decor rendering, scaled to cover the
// whole menu canvas (not just the WORLD_WIDTH x WORLD_HEIGHT corner a 1:1
// draw would leave), with the trophy trail walking it and a darkening
// overlay on top so the menu buttons/text on top of this stay clearly
// readable regardless of how busy the forest scene underneath gets.
function renderMenuBackdrop(ctx) {
  const map = MAP_TYPES.deepForest;
  const theme = TERRAIN_THEMES.forest;
  const scale = Math.max(logicalWidth / MAP_WORLD_WIDTH, logicalHeight / MAP_WORLD_HEIGHT);
  const offsetX = (logicalWidth - MAP_WORLD_WIDTH * scale) / 2;
  const offsetY = (logicalHeight - MAP_WORLD_HEIGHT * scale) / 2;

  if (!menuTrophyEnemies) buildMenuTrophyEnemies();

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, MAP_WORLD_WIDTH, MAP_WORLD_HEIGHT);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = map.pathColors.outline;
  ctx.lineWidth = map.pathWidth + 10;
  strokeMapPath(ctx, map.paths[0]); // Deep Forest only ever has the one path
  ctx.strokeStyle = map.pathColors.fill;
  ctx.lineWidth = map.pathWidth;
  strokeMapPath(ctx, map.paths[0]);
  theme.renderDecor(ctx, map.decor);

  menuTrophyEnemies.forEach((enemy) => {
    const facingOffset = enemy.isBoss
      ? (BOSS_FACING_OFFSET[enemy.enemyKey] ?? 0)
      : (ENEMY_FACING_OFFSET[enemy.enemyKey] ?? 0);
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.rotate(enemy.heading + facingOffset);
    ctx.translate(-enemy.x, -enemy.y);
    drawEnemyShape(ctx, enemy);
    ctx.restore();
  });

  ctx.restore();

  ctx.fillStyle = 'rgba(8, 10, 14, 0.6)';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);
}

// ---------------------------------------------------------------------------
// Town hub scene (gameState === 'menu', direct follow-up request relayed
// from the peer session): replaces the old plain 3-button main-menu list
// with a small visual town — a shop stall, a dock with a boat, a wandering
// Guide NPC, and a signpost — standing in for "Barks Shop"/"Events"/"Play"
// respectively, plus a brand-new "World Map" entry point via the Guide.
//
// Every region id that already existed ('start:play', 'start:adventure',
// 'start:barksShop') is UNCHANGED here — only the on-screen trigger moved
// from a button to a town prop. This is the exact same convention the
// earlier "Adventures" -> "Events" rename already established (see that
// button's own old comment, preserved in git history): activateRegion()'s
// handlers, getTooltipLines()'s tooltip text, and every existing test that
// calls activateRegion({id: 'start:...'}) directly all needed zero changes
// for this rework. The one new id is 'start:worldMap', for the Guide.
//
// Used to also offer a Map Editor option here — removed per an earlier
// direct request, along with its whole UI/input flow and the JSON
// export/import + localStorage custom-map persistence that went with it
// (see git history for that code); unrelated to this rework.
// ---------------------------------------------------------------------------

// null means "needs rebuilding" — same lazy-build-and-invalidate convention
// menuTrophyEnemies above uses, just for the town backdrop's own decorative
// bush scatter. Built once in fractional (0..1) coordinates (the same
// technique buildHollowSplashScatter below uses) since logicalWidth/
// logicalHeight vary with layoutMode, not a fixed map world size.
let townBushScatter = null;

function getTownBushScatter() {
  if (!townBushScatter) townBushScatter = buildHollowSplashScatter(9, 71.4, 29.8, 53.6);
  return townBushScatter;
}

// A simple chunky bush blob — background texture only, never clickable.
// Winter follow-up (direct request, relayed from the peer session):
// snow-covered now, same pale tones as the ground/falling-snow palette,
// in place of the old plain green — with its own thin outline (the
// ground itself has none) so a snow-capped bush still reads as a
// distinct shape against the equally-pale snow ground behind it.
function drawTownBush(ctx, x, y, radius) {
  const snowColor = '#eef4f8';
  ctx.fillStyle = snowColor;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shadeColor(snowColor, -10);
  ctx.beginPath();
  ctx.arc(x - radius * 0.3, y + radius * 0.15, radius * 0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = shadeColor(snowColor, -22);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  applyBlobShading(ctx, x, y, radius);
}

// Sunset sky bands, top (dusk purple) to horizon (warm orange) — direct
// follow-up request (with a reference screenshot): a front-on town scene
// with a sunset backdrop, Bloons-TD-hub-menu style. Flat horizontal color
// bands rather than a real canvas gradient, same reason
// drawHollowSplashMoon's own halo avoids createRadialGradient — this way
// rendering never depends on gradient/addColorStop support existing on
// whatever ctx it's drawn against (a plain recording-stub ctx in a test
// included) — and it also reads as more "flat/chunky," not less, matching
// the game's existing art convention better than a smooth gradient would.
const TOWN_SKY_BANDS = ['#2b2250', '#4a2f5e', '#7a3f5e', '#c1505a', '#e8793f', '#ffb15c'];

function drawTownSky(ctx, groundY) {
  const bandHeight = groundY / TOWN_SKY_BANDS.length;
  TOWN_SKY_BANDS.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, i * bandHeight, logicalWidth, bandHeight + 1); // +1 to paper over band seams
  });
}

// Low sunset sun, half-tucked behind the horizon — same layered-translucent-
// ring halo technique drawHollowSplashMoon uses, for the same "no gradient
// dependency" reason noted on TOWN_SKY_BANDS above.
function drawTownSun(ctx, x, y, radius) {
  for (let i = 3; i >= 1; i -= 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius * (1 + i * 0.4), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 196, 120, ${0.06 * i})`;
    ctx.fill();
  }
  ctx.fillStyle = '#ffdf8a';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

// A simple flattened hill silhouette straddling the horizon — pure
// background depth, never clickable.
function drawTownHill(ctx, x, y, width, height, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, width / 2, height / 2, 0, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
}

// A new, original backdrop (deliberately NOT drawForestCabin/map.js terrain
// reuse — Deep Forest's own cabin decor already renders behind renderMenu
// today via renderMenuBackdrop below being called from the old menu too, so
// reusing it verbatim for the new Shop building would read as an odd visual
// duplicate). A front-on sunset-town composition — sky, a sun low on the
// horizon, distant hill silhouettes, then packed-dirt ground with a simple
// path — matching the game's existing chunky/flat-shape convention rather
// than inventing a new art style.
function renderTownBackdrop(ctx) {
  const groundY = logicalHeight * 0.34;

  drawTownSky(ctx, groundY);
  drawTownSun(ctx, logicalWidth * 0.5, groundY * 0.82, logicalWidth * 0.07);

  drawTownHill(ctx, logicalWidth * 0.18, groundY + 6, logicalWidth * 0.46, 70, '#3a2440');
  drawTownHill(ctx, logicalWidth * 0.82, groundY + 6, logicalWidth * 0.5, 80, '#44263c');
  drawTownHill(ctx, logicalWidth * 0.5, groundY + 10, logicalWidth * 0.6, 56, '#512c38');

  // Winter follow-up (direct request, relayed from the peer session):
  // ground changed from grass to snow — pale white/blue rather than the
  // old warm-olive green. Everything else in the backdrop (hills, dirt
  // path, bushes) is left as-is; flagged back as a judgment call since a
  // full winter re-theme would also touch those.
  ctx.fillStyle = '#e4edf3';
  ctx.fillRect(0, groundY, logicalWidth, logicalHeight - groundY);

  // Packed-dirt path fanning out from a shared hub toward each prop.
  const hubX = logicalWidth / 2;
  const hubY = logicalHeight * 0.92;
  ctx.strokeStyle = '#6b5636';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 34;
  [
    [logicalWidth * 0.5, groundY + 10],
    [logicalWidth * 0.24, logicalHeight * 0.84],
    [logicalWidth * 0.76, logicalHeight * 0.86],
  ].forEach(([px, py]) => {
    ctx.beginPath();
    ctx.moveTo(hubX, hubY);
    ctx.lineTo(px, py);
    ctx.stroke();
  });

  getTownBushScatter().forEach((p) => {
    const bx = p.xFrac * logicalWidth;
    const by = groundY + p.yFrac * (logicalHeight - groundY) * 0.55;
    drawTownBush(ctx, bx, by, 16 + (p.phase % 1) * 10);
  });

  // Snowing effect (direct follow-up request): reuses the Blizzard Event's
  // own falling-snow drawer (drawBlizzardSplashSnow, built for its splash
  // screen) over the whole Town scene rather than a new one-off — same
  // "simple falling flakes" look the request asked for, for free. Drawn
  // last, same ordering the Blizzard splash itself uses (snow over the sky/
  // hills/ground, but under the buildings/Guide/UI drawn after this call).
  drawBlizzardSplashSnow(ctx, logicalWidth, logicalHeight, menuGlowTime);
}

// Shared hover-highlight ring drawn behind a prop's footprint — same visual
// language as uiButtonBevel's hover glow on real buttons, just a plain
// rounded-rect outline since town props aren't button-shaped.
function drawTownHoverGlow(ctx, x, y, w, h, color) {
  uiRoundRect(ctx, x - 10, y - 10, w + 20, h + 20, 14);
  ctx.shadowColor = `${color}90`;
  ctx.shadowBlur = 18;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function drawTownPropLabel(ctx, x, y, label) {
  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(label, x, y);
}

// Alchemy cauldron ('start:alchemy', NEW id — new secret main-menu
// feature, relayed from the peer session): "a new entry called 'Alchemy'
// ... a secret/hidden game-mode select screen." Judgment call (flagged
// back): tucked into its own dim corner of the Town scene, deliberately
// WITHOUT drawTownPropLabel's usual name-underneath treatment every other
// prop gets below — its name only shows up in the hover tooltip (see
// getTooltipLines()'s own 'start:alchemy' entry), so a player has to
// actually notice and hover/click it to discover what it is, rather than
// it reading as a 5th ordinary menu button. No unlock condition gates it
// (nothing in the request implied one, and Barks Shop items already cover
// "things you have to earn") — it's always clickable, just not
// advertised.
function drawTownAlchemyCauldron(ctx, x, groundY, time) {
  const potWidth = 46;
  const potHeight = 30;
  const potY = groundY - potHeight;

  const glowPulse = 0.5 + 0.5 * Math.sin(time * 1.6);
  ctx.save();
  ctx.globalAlpha = 0.35 + glowPulse * 0.25;
  ctx.fillStyle = '#7e57c2';
  ctx.beginPath();
  ctx.ellipse(x, groundY - 4, potWidth * 0.75, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#2b2b30';
  ctx.beginPath();
  ctx.moveTo(x - potWidth / 2, potY);
  ctx.lineTo(x + potWidth / 2, potY);
  ctx.lineTo(x + potWidth / 2 - 6, potY + potHeight);
  ctx.lineTo(x - potWidth / 2 + 6, potY + potHeight);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#1a1a1e';
  ctx.lineWidth = 2;
  ctx.stroke();

  [-1, 0, 1].forEach((i) => {
    ctx.strokeStyle = '#1a1a1e';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x + i * (potWidth / 3), potY + potHeight - 2);
    ctx.lineTo(x + i * (potWidth / 2.4), groundY);
    ctx.stroke();
  });

  ctx.fillStyle = '#3d3d44';
  ctx.beginPath();
  ctx.ellipse(x, potY, potWidth / 2, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // The bubbling brew itself — a small glowing disc at the rim, its hue
  // slowly cycling, standing in for "something unusual is brewing here."
  const hue = (time * 30) % 360;
  ctx.fillStyle = `hsl(${hue}, 70%, 55%)`;
  ctx.beginPath();
  ctx.ellipse(x, potY, potWidth / 2 - 5, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // 3 slow-rising, fading vapor wisps above the brew.
  for (let i = 0; i < 3; i += 1) {
    const phase = (time * 0.4 + i / 3) % 1;
    const wx = x + Math.sin(time * 1.1 + i * 2) * 6;
    const wy = potY - phase * 42;
    const wr = 4 + phase * 5;
    ctx.save();
    ctx.globalAlpha = (1 - phase) * 0.6;
    ctx.fillStyle = 'rgba(190, 150, 230, 1)';
    ctx.beginPath();
    ctx.arc(wx, wy, wr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// Shop stall ('start:barksShop', unchanged id): a striped-awning market
// stall standing in for the old "Barks Shop" button.
function drawTownShopStall(ctx, x, groundY) {
  const width = 170;
  const counterHeight = 66;
  const counterY = groundY - counterHeight;

  ctx.fillStyle = '#6b4a2b';
  ctx.fillRect(x - width / 2, counterY, width, counterHeight);
  applyBlobShading(ctx, x, counterY + counterHeight / 2, width / 2.1);
  ctx.fillStyle = '#8a6239';
  ctx.fillRect(x - width / 2 - 8, counterY, width + 16, 12);

  const awningY = counterY - 34;
  const stripeCount = 5;
  const stripeW = (width + 24) / stripeCount;
  for (let i = 0; i < stripeCount; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? '#c0392b' : '#e8d9b0';
    ctx.beginPath();
    ctx.moveTo(x - width / 2 - 12 + i * stripeW, awningY + 22);
    ctx.lineTo(x - width / 2 - 12 + (i + 1) * stripeW, awningY + 22);
    ctx.lineTo(x - width / 2 - 12 + (i + 0.5) * stripeW, awningY);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#4a3420';
  ctx.fillRect(x - width / 2 - 12, awningY + 16, width + 24, 9);

  // Christmas string lights (winter follow-up, direct request, relayed
  // from the peer session): small colored bulbs draped along the
  // awning's own trim bar, hung as one gently sagging wire — exact
  // quadratic-bezier midpoint math (not an approximation) so each bulb
  // actually sits on the wire it's drawn over, same "measure, don't
  // guess" rigor the rest of this file already follows elsewhere.
  const lightsLeftX = x - width / 2 - 12;
  const lightsRightX = x + width / 2 + 12;
  const lightsY = awningY + 16 + 9;
  const lightsSag = 10;
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(lightsLeftX, lightsY);
  ctx.quadraticCurveTo((lightsLeftX + lightsRightX) / 2, lightsY + lightsSag, lightsRightX, lightsY);
  ctx.stroke();

  const bulbColors = ['#ff5252', '#ffd54f', '#4fc3f7', '#69f0ae'];
  const bulbCount = 9;
  for (let i = 0; i < bulbCount; i += 1) {
    const t = i / (bulbCount - 1);
    const bx = lightsLeftX + (lightsRightX - lightsLeftX) * t; // exact on the curve — x(t) is linear for a bezier whose control point is the endpoints' own midpoint
    const by = lightsY + 2 * lightsSag * t * (1 - t); // exact y(t) of that same quadratic bezier
    const color = bulbColors[i % bulbColors.length];
    ctx.fillStyle = `${color}55`;
    ctx.beginPath();
    ctx.arc(bx, by + 2, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(bx, by + 2, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // A little coin/leaf icon on the counter face, nodding to Barks as a
  // currency without needing readable text at this scale.
  ctx.fillStyle = '#ffd54f';
  ctx.beginPath();
  ctx.arc(x, counterY + counterHeight * 0.55, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = shadeColor('#ffd54f', -30);
  ctx.lineWidth = 2;
  ctx.stroke();
}

// Dock + boat ('start:adventure', unchanged id): the entry point into The
// Hollow Event, standing in for the old fancy-styled "Events" button. The
// boat's mast flag reuses that event's own fiery orange accent.
function drawTownDockAndBoat(ctx, x, groundY, time) {
  const waterW = 260;
  const waterH = 64;
  const waterY = groundY - waterH * 0.4;

  // Winter follow-up (direct request, relayed from the peer session): the
  // dock's water now reads as frozen — an icy pale-blue/white fill in
  // place of the old liquid dark blue, with a few straight, jagged crack
  // lines standing in for the old circular ripple arcs (ripples read as
  // liquid motion; cracks read as solid ice).
  ctx.fillStyle = '#cfe8ef';
  ctx.beginPath();
  ctx.ellipse(x, waterY, waterW / 2, waterH / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  applyBlobShading(ctx, x, waterY, waterW / 2.4);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 1.5;
  [
    [-0.3, -0.1, -0.08, 0.3, 0.12, 0.05],
    [0.05, -0.25, 0.18, 0.05, 0.08, 0.3],
    [-0.1, 0.1, -0.25, 0.3, -0.02, -0.2],
  ].forEach(([ax, ay, bx, by, cx2, cy2]) => {
    ctx.beginPath();
    ctx.moveTo(x + ax * waterW, waterY + ay * waterH);
    ctx.lineTo(x + bx * waterW, waterY + by * waterH);
    ctx.lineTo(x + cx2 * waterW, waterY + cy2 * waterH);
    ctx.stroke();
  });

  ctx.fillStyle = '#6b4a2b';
  ctx.fillRect(x - 70, waterY - waterH * 0.5 - 4, 140, 14);
  for (let i = 0; i < 5; i += 1) {
    ctx.strokeStyle = '#4a3420';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 70 + i * 28, waterY - waterH * 0.5 - 4);
    ctx.lineTo(x - 70 + i * 28, waterY - waterH * 0.5 + 10);
    ctx.stroke();
  }

  const bob = Math.sin(time * 1.4 + x * 0.02) * 3;
  const boatY = waterY + 10 + bob;
  ctx.fillStyle = '#8a5a2b';
  ctx.beginPath();
  ctx.moveTo(x - 50, boatY);
  ctx.quadraticCurveTo(x, boatY + 26, x + 50, boatY);
  ctx.quadraticCurveTo(x, boatY + 8, x - 50, boatY);
  ctx.closePath();
  ctx.fill();
  applyBlobShading(ctx, x, boatY + 8, 44);

  ctx.strokeStyle = '#3a2410';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x, boatY);
  ctx.lineTo(x, boatY - 52);
  ctx.stroke();
  ctx.fillStyle = '#ff6e14';
  ctx.beginPath();
  ctx.moveTo(x, boatY - 52);
  ctx.lineTo(x + 24, boatY - 42);
  ctx.lineTo(x, boatY - 34);
  ctx.closePath();
  ctx.fill();
}

// Safari hat perched above the Guide's sunflower head — size matches
// drawSunflower's own `size` param so the hat scales with the wearer.
function drawSafariHat(ctx, x, y, size) {
  const color = '#c9a86a';
  const crownW = size * 0.9;
  const crownH = size * 0.45;
  const brimW = size * 1.5;
  const brimH = size * 0.3;

  ctx.fillStyle = shadeColor(color, 8);
  ctx.beginPath();
  ctx.ellipse(x, y - crownH * 0.5, crownW / 2, crownH / 2, 0, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = shadeColor(color, -22);
  ctx.fillRect(x - crownW / 2, y - 5, crownW, 7);
  applyBlobShading(ctx, x, y - crownH * 0.5, crownW * 0.5);

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, brimW / 2, brimH / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = shadeColor(color, -28);
  ctx.lineWidth = 2;
  ctx.stroke();
}

// A simple winter scarf wrapped around the Guide's neck (where the stem
// meets the head), plus one hanging tail — direct follow-up request,
// relayed from the peer session. Reuses the shop stall awning's own
// red/cream stripe colors so it reads as part of the same town palette.
function drawTownScarf(ctx, x, y, size) {
  const color = '#c0392b';
  const stripe = '#e8d9b0';
  const wrapY = y + size * 0.56; // the head/stem junction
  const wrapRX = size * 0.5;
  const wrapRY = size * 0.16;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, wrapY, wrapRX, wrapRY, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = stripe;
  ctx.lineWidth = Math.max(1, size * 0.05);
  ctx.beginPath();
  ctx.ellipse(x, wrapY, wrapRX * 0.72, wrapRY * 0.72, 0, 0, Math.PI * 2);
  ctx.stroke();

  // One hanging tail, draped down over the stem.
  const tailX = x + wrapRX * 0.55;
  const tailW = size * 0.22;
  const tailLen = size * 0.6;
  ctx.fillStyle = color;
  ctx.fillRect(tailX - tailW / 2, wrapY, tailW, tailLen);
  ctx.fillStyle = stripe;
  ctx.fillRect(tailX - tailW / 2, wrapY + tailLen * 0.3, tailW, tailLen * 0.14);
  ctx.fillRect(tailX - tailW / 2, wrapY + tailLen * 0.68, tailW, tailLen * 0.14);
  applyBlobShading(ctx, x, wrapY, wrapRX * 0.9);
}

// Guide NPC ('start:worldMap', NEW id): a sunflower in a safari hat (now
// also a scarf — direct follow-up request), the entry point into the new
// World Map overlay (see renderWorldMap below).
//
// Hat-rigging follow-up request: the hat/scarf used to be drawn as a
// separate call after drawSunflower() returned, positioned at a static
// offset from the Guide's own (x, groundY) — so if the head ever swayed
// (drawSunflower rotates its own stem+head around their shared base), the
// hat would stay fixed in place while the head moved out from under it.
// drawSunflower() now takes an optional trailing accessoryDraw(ctx, x, y,
// size) callback, invoked from INSIDE its own sway transform right after
// the head itself is drawn — so anything drawn there is effectively a
// child of the head's own transform and moves with it for free, the same
// "rigged to the head" treatment a 3D model would get from a bone
// hierarchy. See drawSunflower() (towers.js) for the hook itself.
function drawTownGuide(ctx, x, groundY, time) {
  const size = 46;
  const headY = groundY - size * 1.3;
  drawSunflower(ctx, x, headY, size, '#ffd54f', null, time, 0, (accCtx, hx, hy, hsize) => {
    drawTownScarf(accCtx, hx, hy, hsize);
    drawSafariHat(accCtx, hx, hy - hsize * 0.85, hsize);
  });
}

// Signpost ('start:play', unchanged id): judgment call (flagged back to the
// peer) — a small, deliberately secondary chalkboard sign rather than a
// prominent new building, routing straight to the existing map-select
// carousel exactly like the old "Play" button did. This keeps every mode,
// Sandbox/Horde included, reachable in one click without requiring the new
// World Map overlay — those two modes were not called out anywhere in the
// Town/World Map request, so nothing about reaching them changes here.
function drawTownSignpost(ctx, x, groundY) {
  const postW = 10;
  const postH = 56;
  ctx.fillStyle = '#5a3f24';
  ctx.fillRect(x - postW / 2, groundY - postH, postW, postH);

  const boardW = 76;
  const boardH = 44;
  const boardY = groundY - postH - boardH + 12;
  ctx.fillStyle = '#5a3f24';
  ctx.fillRect(x - boardW / 2 - 4, boardY - 4, boardW + 8, boardH + 8);
  ctx.fillStyle = '#202a22';
  ctx.fillRect(x - boardW / 2, boardY, boardW, boardH);
  applyBlobShading(ctx, x, boardY + boardH / 2, boardW * 0.55);

  ctx.fillStyle = '#cfd8c8';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('All Maps', x, boardY + boardH / 2);
  ctx.font = '9px sans-serif';
  ctx.fillText('& Modes', x, boardY + boardH / 2 + 13);
}

function renderMenu(ctx) {
  uiBeginFrame();
  renderTownBackdrop(ctx);
  drawMenuTitle(ctx, 'Bug Tower Defense', 'Click a building to begin', true);

  const groundY = logicalHeight * 0.86;
  const shopX = logicalWidth * 0.24;
  const boatX = logicalWidth * 0.76;
  const guideX = logicalWidth * 0.5;
  const signpostX = logicalWidth * 0.5 + 130;

  const hovered = (id) => Boolean(hoverRegion) && hoverRegion.id === id;

  // Shop stall
  if (hovered('start:barksShop')) drawTownHoverGlow(ctx, shopX - 95, groundY - 134, 190, 134, '#ffd54f');
  drawTownShopStall(ctx, shopX, groundY);
  drawTownPropLabel(ctx, shopX, groundY + 6, 'Barks Shop');
  uiRegisterRegion('start:barksShop', shopX - 95, groundY - 134, 190, 134, {});

  // Dock + boat
  if (hovered('start:adventure')) drawTownHoverGlow(ctx, boatX - 110, groundY - 150, 220, 150, '#ff6e14');
  drawTownDockAndBoat(ctx, boatX, groundY, menuGlowTime);
  drawTownPropLabel(ctx, boatX, groundY + 6, 'Events');
  uiRegisterRegion('start:adventure', boatX - 110, groundY - 150, 220, 150, {});

  // Guide NPC
  if (hovered('start:worldMap')) drawTownHoverGlow(ctx, guideX - 60, groundY - 150, 120, 150, '#8bc34a');
  drawTownGuide(ctx, guideX, groundY, menuGlowTime);
  drawTownPropLabel(ctx, guideX, groundY + 6, 'Guide');
  uiRegisterRegion('start:worldMap', guideX - 60, groundY - 150, 120, 150, {});

  // Signpost (secondary — direct access to every map/mode, Sandbox/Horde included)
  if (hovered('start:play')) drawTownHoverGlow(ctx, signpostX - 45, groundY - 112, 90, 112, '#8bc34a');
  drawTownSignpost(ctx, signpostX, groundY);
  uiRegisterRegion('start:play', signpostX - 45, groundY - 112, 90, 112, {});

  // Alchemy cauldron (new secret feature, relayed from the peer session):
  // tucked into the scene's own far corner, away from the other 4 props'
  // central cluster — see drawTownAlchemyCauldron()'s own comment for why
  // it deliberately gets no drawTownPropLabel underneath it.
  const alchemyX = logicalWidth * 0.08;
  if (hovered('start:alchemy')) drawTownHoverGlow(ctx, alchemyX - 38, groundY - 72, 76, 72, '#b388ff');
  drawTownAlchemyCauldron(ctx, alchemyX, groundY, menuGlowTime);
  uiRegisterRegion('start:alchemy', alchemyX - 38, groundY - 72, 76, 72, {});

  drawMenuTooltip(ctx);
}

// ---------------------------------------------------------------------------
// World Map overlay (gameState === 'worldMap', opened via the Town's Guide
// NPC): a single overworld view with one pin per real terrain map
// (MAP_TYPE_ORDER — Sandbox/Horde are MODES chosen at modeSelect for any of
// these maps, not separate maps, so they need no pin of their own; see
// drawTownSignpost above for the direct secondary route to them). Each pin
// mirrors the existing mapSelect carousel's own click-through exactly
// ('worldmap:play:<id>' -> selectedMap = map; gameState = 'modeSelect'),
// so starting a run from here is identical to starting it from the old
// carousel — this is purely a new front-end entry point.
//
// Rework (direct follow-up request, relayed from the peer session): the
// backdrop used to be a 4x2 grid of isolated renderMapPreview() tiles, one
// per map. It's now drawWorldMapIsland() (map.js) — a single combined
// landmass illustration where each map is its own region blended into one
// coherent island — with every pin positioned over its own region via
// WORLD_MAP_REGION_LAYOUT (map.js), the SAME table the island art itself
// reads, so the label and the spot it names can never drift apart. The
// interaction model is unchanged: same region ids, same hover/click/
// tooltip routing, same mode-select hand-off.
// ---------------------------------------------------------------------------

// Difficulty label shown on each pin, derived from the one existing
// Easy/Medium/Hard lever (MAP_DIFFICULTY_MULTIPLIER, enemies.js) rather
// than a second hardcoded table — keeps this screen in lockstep with
// whatever tier a map's terrain is actually tuned at.
function getMapDifficultyLabel(terrain) {
  const multiplier = MAP_DIFFICULTY_MULTIPLIER[terrain] ?? 1;
  if (multiplier >= 1.8) return { label: 'Hard', color: '#ff6e6e' };
  if (multiplier >= 1.3) return { label: 'Medium', color: '#ffd54f' };
  return { label: 'Easy', color: '#8bc34a' };
}

// Events pin (direct follow-up request, relayed from the peer session): a
// second entry point into the existing event-select screen (gameState
// 'eventSelect', the same screen the Town dock/boat already opens — see
// its own 'start:adventure' handler in activateRegion()), placed directly
// on the World Map. Same name/badge/Play marker pattern every biome pin
// below already uses — just not one of WORLD_MAP_REGION_LAYOUT's own
// entries (map.js), since it isn't tied to any single MAP_TYPE_ORDER map.
// Judgment call on placement: parked in the island's own open-ocean
// northwest quadrant, the one area none of the 6 land regions or 2 water
// bays already occupy (see WORLD_MAP_REGION_LAYOUT's own fx/fy for
// everyone else's spot) — reads as its own distinct thing floating in the
// sea, not crowded against an existing pin. Flagged back per the
// request's own ask.
const EVENTS_PIN_LAYOUT = { fx: -0.62, fy: -0.82 };

// Small red pennant-on-a-pole — "keep it simple... a small red pennant
// shape is fine" — (x, y) is the flag's own base (where its pole meets
// the ground), same "origin at the anchor point" convention every other
// small icon helper in this file follows.
function drawEventPinFlag(ctx, x, y, size) {
  ctx.save();
  ctx.strokeStyle = '#c9c9c9';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - size * 2.1);
  ctx.stroke();
  ctx.fillStyle = '#e5392d';
  ctx.beginPath();
  ctx.moveTo(x, y - size * 2.1);
  ctx.lineTo(x + size * 1.4, y - size * 1.65);
  ctx.lineTo(x, y - size * 1.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function renderWorldMap(ctx) {
  uiBeginFrame();
  ctx.fillStyle = '#10131a';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);
  drawMenuTitle(ctx, 'World Map', 'Pick a biome, then a mode');

  const areaX = 44;
  const areaY = 108;
  const areaWidth = logicalWidth - areaX * 2;
  const areaHeight = logicalHeight - areaY - 70;
  drawWorldMapIsland(ctx, areaX, areaY, areaWidth, areaHeight, animationTime);

  const cx = areaX + areaWidth / 2;
  const cy = areaY + areaHeight / 2;
  const islandRx = areaWidth * 0.33;
  const islandRy = areaHeight * 0.42;

  listAllMaps().forEach((map) => {
    const region = WORLD_MAP_REGION_LAYOUT[map.id];
    // Water bays (Whirlpool/Deep Sea) sit a little further out from
    // center than their own land neighbors, matching the same *1.2 pad
    // drawWorldMapIsland uses to place their tinted patch in open water.
    const spotX = cx + region.fx * islandRx * (region.land ? 1 : 1.2);
    const spotY = cy + region.fy * islandRy * (region.land ? 1 : 1.2);

    const difficulty = getMapDifficultyLabel(map.terrain);
    const playRegionId = `worldmap:play:${map.id}`;
    const playHovered = Boolean(hoverRegion) && hoverRegion.id === playRegionId;

    // The label/Play card always floats above its own spot, clamped so it
    // never draws above the title — a thin marker line + dot ties it back
    // to the exact point on the island/bay it names.
    const cardTop = Math.max(areaY + 4, spotY - 76);
    const cardBottom = cardTop + 54;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(spotX, cardBottom);
    ctx.lineTo(spotX, spotY - 4);
    ctx.stroke();
    ctx.fillStyle = difficulty.color;
    ctx.beginPath();
    ctx.arc(spotX, spotY, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8f8f8';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 4;
    ctx.fillText(map.name, spotX, cardTop);

    ctx.fillStyle = difficulty.color;
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText(difficulty.label, spotX, cardTop + 15);
    ctx.shadowBlur = 0;

    const playWidth = 78;
    const playHeight = 22;
    const playX = spotX - playWidth / 2;
    const playY = cardTop + 30;
    uiDrawButton(ctx, {
      x: playX,
      y: playY,
      w: playWidth,
      h: playHeight,
      label: 'Play',
      state: 'accent',
      hovered: playHovered,
    });
    uiRegisterRegion(playRegionId, playX, playY, playWidth, playHeight, { map });
  });

  // The Events pin — same marker pattern as every biome pin above (name/
  // badge/button stacked over a marker line + dot), floating in open
  // water since it isn't one of listAllMaps()' own entries. See
  // EVENTS_PIN_LAYOUT's own comment for the placement/featured-event
  // reasoning.
  {
    const eventsHovered = Boolean(hoverRegion) && hoverRegion.id === 'worldmap:events';
    const spotX = cx + EVENTS_PIN_LAYOUT.fx * islandRx * 1.2;
    const spotY = cy + EVENTS_PIN_LAYOUT.fy * islandRy * 1.2;
    const cardTop = Math.max(areaY + 4, spotY - 76);
    const cardBottom = cardTop + 54;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(spotX, cardBottom);
    ctx.lineTo(spotX, spotY - 4);
    ctx.stroke();
    ctx.fillStyle = '#e5392d';
    ctx.beginPath();
    ctx.arc(spotX, spotY, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8f8f8';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
    ctx.shadowBlur = 4;
    ctx.fillText('Events', spotX, cardTop);

    // Small red flag + "EVENT" badge in place of the difficulty line every
    // biome pin shows there — Events has no difficulty tier of its own;
    // this calls out the currently-active/featured event (The Blizzard
    // Event) as live, distinct from the permanent biome pins. Centered as
    // one flag+text group via measureText, same "measure, don't guess"
    // convention drawHollowEventLogo's own spike row already follows.
    ctx.font = 'bold 10px sans-serif';
    const badgeLabel = 'EVENT';
    const badgeTextWidth = ctx.measureText(badgeLabel).width || 30;
    const flagSize = 4;
    const badgeGap = 4;
    const badgeWidth = flagSize * 1.4 + badgeGap + badgeTextWidth;
    const badgeLeft = spotX - badgeWidth / 2;
    const badgeY = cardTop + 19;
    drawEventPinFlag(ctx, badgeLeft, badgeY, flagSize);
    ctx.fillStyle = '#ff6e55';
    ctx.textAlign = 'left';
    ctx.fillText(badgeLabel, badgeLeft + flagSize * 1.4 + badgeGap, cardTop + 15);
    ctx.textAlign = 'center';
    ctx.shadowBlur = 0;

    const playWidth = 78;
    const playHeight = 22;
    const playX = spotX - playWidth / 2;
    const playY = cardTop + 30;
    uiDrawButton(ctx, {
      x: playX,
      y: playY,
      w: playWidth,
      h: playHeight,
      label: 'View',
      state: 'accent',
      hovered: eventsHovered,
    });
    uiRegisterRegion('worldmap:events', playX, playY, playWidth, playHeight, {});
  }

  const backWidth = 120;
  const backY = logicalHeight - 54;
  uiDrawButton(ctx, {
    x: logicalWidth / 2 - backWidth / 2,
    y: backY,
    w: backWidth,
    h: 32,
    label: '← Town',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'worldmap:back',
  });
  uiRegisterRegion('worldmap:back', logicalWidth / 2 - backWidth / 2, backY, backWidth, 32, {});

  drawMenuTooltip(ctx);
}

// ---------------------------------------------------------------------------
// The Hollow Event's own title/cover screen (gameState === 'hollowSplash',
// direct follow-up request relayed from the peer session): shown between
// clicking "Adventures" on the main menu and the run itself actually
// starting, instead of dropping straight into round 1. "Build it with your
// own canvas-drawn art, same as everything else on this site" — every
// shape below is drawn with plain 2D canvas primitives (fills/strokes/
// shadowBlur glow, the same glow technique wildlife/tower auras already
// use elsewhere in this file), nothing imported. Moody dark gothic-horror
// cover art rather than another plain UI list: a night sky with a glowing
// moon and drifting embers, distant graveyard/fence and twisted bare-tree
// silhouettes (thematically tied to the stage's own autumn/hollow forest,
// just rendered as a dark "cover art" scene instead of in-game assets), a
// jagged glowing title treatment, The Hollow Crow itself drawn big and
// menacing front-and-center, and its own standout ornate Play button.
// Reuses MENU_STATES/uiRegisterRegion/hoverRegion exactly like every other
// full-screen menu state, so hover/click/tooltip routing just works here
// for free — see activateRegion()'s 'hollowsplash:play'/'hollowsplash:menu'
// handlers.
// ---------------------------------------------------------------------------

// Deterministic pseudo-scatter for the splash's own stars/embers — same
// sine-hash technique map.js's buildFallenLeafPositions uses for its
// fallen-leaf decor, and for the same reason: this is pure decoration with
// no gameplay RNG involved, so it must NOT touch the game's own seeded
// random() (random.js) and must look identical on every load. Returns
// fractional (0..1) coordinates rather than world-space ones, since this
// screen's own canvas size varies with layoutMode/viewport (logicalWidth/
// logicalHeight), unlike a fixed-size map.
function buildHollowSplashScatter(count, seedX, seedY, seedPhase) {
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const hashX = Math.sin(i * seedX) * 43758.5453;
    const hashY = Math.sin(i * seedY) * 12543.123;
    const hashPhase = Math.sin(i * seedPhase) * 7853.254;
    points.push({
      xFrac: hashX - Math.floor(hashX),
      yFrac: hashY - Math.floor(hashY),
      phase: (hashPhase - Math.floor(hashPhase)) * Math.PI * 2,
    });
  }
  return points;
}

const HOLLOW_SPLASH_STARS = buildHollowSplashScatter(90, 12.9898, 78.233, 39.425);
const HOLLOW_SPLASH_EMBERS = buildHollowSplashScatter(22, 31.731, 94.653, 17.233);

function drawHollowSplashStars(ctx, w, skyHeight, time) {
  ctx.save();
  HOLLOW_SPLASH_STARS.forEach((star) => {
    const twinkle = 0.35 + 0.65 * Math.abs(Math.sin(time * 1.4 + star.phase));
    ctx.fillStyle = `rgba(230, 230, 245, ${twinkle})`;
    ctx.beginPath();
    ctx.arc(star.xFrac * w, star.yFrac * skyHeight, 1 + (star.phase % 1), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

// Slow-drifting embers rising up out of the ground band — the "particle
// accent" half of the request's own Play-button ask, but spread across the
// whole scene rather than clipped tightly to the button so the cover art
// reads as one continuous atmosphere instead of an isolated button effect.
function drawHollowSplashEmbers(ctx, w, sceneHeight, time) {
  ctx.save();
  HOLLOW_SPLASH_EMBERS.forEach((ember, i) => {
    const speed = 0.04 + (i % 5) * 0.015;
    const riseFrac = (ember.yFrac + time * speed) % 1;
    const x = ember.xFrac * w + Math.sin(time * 0.6 + ember.phase) * 10;
    const y = sceneHeight * (1 - riseFrac);
    const alpha = 0.15 + 0.55 * Math.sin(riseFrac * Math.PI); // fades in near the ground, out near the top
    ctx.fillStyle = `rgba(255, ${140 + Math.round(60 * Math.sin(ember.phase))}, 40, ${Math.max(0, alpha)})`;
    ctx.beginPath();
    ctx.arc(x, y, 1.5 + (i % 3) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

function drawHollowSplashMoon(ctx, x, y, radius, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 0.8);
  ctx.save();
  // Soft halo — layered translucent rings rather than a canvas gradient,
  // so this never depends on createRadialGradient/addColorStop being
  // available on whatever ctx this is drawn against.
  for (let i = 3; i >= 1; i -= 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius * (1 + i * 0.5 + pulse * 0.08), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(246, 231, 184, ${0.05 * i})`;
    ctx.fill();
  }

  ctx.shadowColor = 'rgba(246, 231, 184, 0.8)';
  ctx.shadowBlur = 20 + pulse * 10;
  ctx.fillStyle = '#f0e2b4';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // A couple of dark craters so it doesn't read as a flat disc.
  ctx.fillStyle = 'rgba(180, 160, 110, 0.5)';
  ctx.beginPath();
  ctx.arc(x - radius * 0.3, y - radius * 0.2, radius * 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + radius * 0.35, y + radius * 0.3, radius * 0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// A single twisted, bare (leafless) tree silhouette — the splash's own
// "dark cover art" take on the stage's autumn trees (drawHollowTree,
// map.js draws those full and orange; this is the night-silhouette version
// of the same forest). `seed` varies each tree's fork angles so a row of
// several doesn't look like the same tree copy-pasted sideways.
function drawGothicTree(ctx, baseX, baseY, height, seed) {
  ctx.save();
  ctx.strokeStyle = '#040208';
  ctx.lineCap = 'round';

  const leanX = Math.sin(seed) * height * 0.1;
  ctx.lineWidth = Math.max(4, height * 0.05);
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.lineTo(baseX + leanX, baseY - height * 0.55);
  ctx.stroke();

  const branchCount = 5;
  for (let i = 0; i < branchCount; i += 1) {
    const t = 0.3 + (i / branchCount) * 0.65;
    const bx = baseX + leanX * t;
    const by = baseY - height * 0.55 * t;
    const angle = -Math.PI / 2 + Math.sin(seed * 3 + i * 1.7) * 1.0;
    const len = height * (0.22 + 0.16 * Math.abs(Math.sin(seed * 5 + i)));
    const ex = bx + Math.cos(angle) * len;
    const ey = by + Math.sin(angle) * len;

    ctx.lineWidth = Math.max(1.5, height * 0.022);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(ex, ey);
    const forkAngle = angle + Math.sin(seed * 7 + i) * 0.7;
    const forkLen = len * 0.5;
    ctx.lineTo(ex + Math.cos(forkAngle) * forkLen, ey + Math.sin(forkAngle) * forkLen);
    ctx.stroke();
  }
  ctx.restore();
}

// A few leaning iron-fence posts with pointed tips, far off in the
// mid-ground — distant graveyard dressing, per the request's own "maybe
// distant graveyard/fence shapes."
function drawGothicFence(ctx, x, y, width, scale) {
  ctx.save();
  ctx.strokeStyle = '#040208';
  ctx.fillStyle = '#040208';
  ctx.lineWidth = Math.max(1, 2 * scale);

  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();

  const postCount = Math.max(2, Math.round(width / (11 * scale)));
  for (let i = 0; i <= postCount; i += 1) {
    const px = x + (i / postCount) * width;
    ctx.beginPath();
    ctx.moveTo(px, y + 5 * scale);
    ctx.lineTo(px, y - 9 * scale);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px - 2.5 * scale, y - 9 * scale);
    ctx.lineTo(px, y - 13 * scale);
    ctx.lineTo(px + 2.5 * scale, y - 9 * scale);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// A cluster of small rounded-top headstones, same silhouette color as the
// fence — "distant graveyard... shapes," kept small/simple since this is
// background atmosphere, not a focal element.
function drawGothicGraveyard(ctx, x, y, scale) {
  ctx.save();
  ctx.fillStyle = '#040208';
  for (let i = 0; i < 4; i += 1) {
    const hx = x + i * 15 * scale;
    const hh = (9 + (i % 2) * 5) * scale;
    const hw = 5 * scale;
    ctx.beginPath();
    ctx.moveTo(hx - hw, y);
    ctx.lineTo(hx - hw, y - hh);
    ctx.arc(hx, y - hh, hw, Math.PI, 0);
    ctx.lineTo(hx + hw, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// The bold, jagged, glowing "cover art" title treatment — "a large,
// stylized logo... bold, jagged/spiky lettering with a glowing
// outline/drop-shadow, like a horror-game title card... rather than a
// plain system font." A real custom letterform set is out of scope, so
// this layers a heavy font with a pulsing shadowBlur glow, a dark offset
// "carved" backing for a beveled look, and a row of jagged triangular
// spikes measured against the text's own drawn width — the same
// "canvas-drawn, not a literal asset" approach as everything else here.
function drawHollowEventLogo(ctx, cx, y, time) {
  const text = 'THE HOLLOW EVENT';
  const pulse = 0.5 + 0.5 * Math.sin(time * 1.8);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = "bold 50px Impact, 'Arial Narrow', sans-serif";

  ctx.shadowColor = `rgba(255, ${80 + Math.round(pulse * 60)}, 20, ${0.75 + pulse * 0.25})`;
  ctx.shadowBlur = 26 + pulse * 10;
  ctx.fillStyle = '#1a0603';
  ctx.fillText(text, cx, y);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#2b0a02';
  ctx.fillText(text, cx + 3, y + 4);

  ctx.lineWidth = 3;
  ctx.strokeStyle = '#3a0d02';
  ctx.strokeText(text, cx, y);
  ctx.fillStyle = '#f1d9a0';
  ctx.fillText(text, cx, y);

  // measureText can come back undefined against a minimal stub ctx (no
  // real text metrics) — fall back to a reasonable guessed width rather
  // than throwing, same defensive pattern as every renderUI-never-throws
  // test elsewhere in this project.
  const metrics = ctx.measureText(text);
  const textWidth = (metrics && metrics.width) || 420;
  const left = cx - textWidth / 2;
  const spikeCount = 9;
  ctx.fillStyle = '#f1d9a0';
  for (let i = 0; i < spikeCount; i += 1) {
    const t = (i + 0.5) / spikeCount;
    const sx = left + t * textWidth;
    const spikeHeight = 7 + 6 * Math.abs(Math.sin(i * 2.7 + 1));
    ctx.beginPath();
    ctx.moveTo(sx - 5, y - 32);
    ctx.lineTo(sx, y - 32 - spikeHeight);
    ctx.lineTo(sx + 5, y - 32);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// The Hollow Crow itself, drawn big and front-and-center — "lean into its
// existing 'hollow' look... scale it up dramatically for this screen
// specifically, maybe with added menacing flourishes... that don't need to
// match its small in-game sprite." Reuses drawHollowCrow (enemies.js) for
// the actual body — same silhouette as the real round-50 fight — wrapped
// in a bigger pulsing blood-red aura and a brighter glowing-eye flare that
// only this splash screen ever draws; drawHollowCrow itself, and the real
// in-game boss, are untouched.
function drawHollowSplashCrow(ctx, cx, cy, radius, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);
  const boss = MAP_ROSTERS.hollow.bossTypes[2]; // The Hollow Crow — same color the real fight uses

  ctx.save();
  for (let i = 3; i >= 1; i -= 1) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * (1.15 + i * 0.22 + pulse * 0.05), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(160, 20, 10, ${0.05 * i})`;
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.shadowColor = `rgba(255, 60, 20, ${0.6 + pulse * 0.3})`;
  ctx.shadowBlur = 40 + pulse * 20;
  drawHollowCrow(ctx, { x: cx, y: cy, radius, color: boss.color });
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(255, 250, 220, 0.9)';
  ctx.shadowBlur = 18 + pulse * 10;
  ctx.fillStyle = `rgba(255, 255, 240, ${0.5 + pulse * 0.4})`;
  ctx.beginPath();
  ctx.arc(cx - radius * 0.8, cy, radius * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// The splash's own standout Play button — "ornate border/frame, a glow or
// particle accent, distinct from the plain menu buttons used everywhere
// else," deliberately NOT built from the shared uiDrawButton() every other
// screen's buttons use (uiRoundRect is still reused for the rounded-rect
// path itself, just filled/stroked by hand here).
function drawHollowSplashPlayButton(ctx, x, y, w, h, hovered, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 3);
  ctx.save();

  ctx.shadowColor = `rgba(255, 140, 30, ${0.5 + pulse * 0.3})`;
  ctx.shadowBlur = hovered ? 30 : 18;
  uiRoundRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = hovered ? '#3a1406' : '#2a0e05';
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = '#120402';
  ctx.lineWidth = 4;
  uiRoundRect(ctx, x, y, w, h, 10);
  ctx.stroke();
  ctx.strokeStyle = `rgba(255, ${140 + Math.round(pulse * 60)}, 50, 0.9)`;
  ctx.lineWidth = 2;
  uiRoundRect(ctx, x + 4, y + 4, w - 8, h - 8, 7);
  ctx.stroke();

  ctx.fillStyle = `rgba(255, 200, 100, ${0.7 + pulse * 0.3})`;
  [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].forEach(([cornerX, cornerY]) => {
    ctx.save();
    ctx.translate(cornerX, cornerY);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-3, -3, 6, 6);
    ctx.restore();
  });

  ctx.fillStyle = '#f8e3b0';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Begin the Hollow Event', x + w / 2, y + h / 2 + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.restore();
}

function renderHollowSplash(ctx) {
  uiBeginFrame();

  const w = logicalWidth;
  const h = logicalHeight;
  // Lays the whole composition out at a fixed, sane aspect regardless of
  // logicalHeight — which on a narrow "stacked" mobile layout is much
  // taller than this scene needs (it's sized to fit the game panel below
  // it too) — same reasoning renderMenu()'s own fixed pixel offsets
  // already lean on; anything below sceneHeight is just more
  // ground/darkness (see the full-height ground fill below), not
  // stretched artwork.
  const sceneHeight = Math.min(h, 680);
  const t = hollowSplashTime;

  ctx.fillStyle = '#07060b';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(120, 50, 10, 0.08)';
  ctx.fillRect(0, sceneHeight * 0.32, w, sceneHeight * 0.3);

  drawHollowSplashStars(ctx, w, sceneHeight * 0.7, t);
  drawHollowSplashMoon(ctx, w * 0.78, sceneHeight * 0.14, sceneHeight * 0.07, t);

  const groundY = sceneHeight * 0.76;
  drawGothicFence(ctx, w * 0.05, groundY - 8, w * 0.2, 1.2);
  drawGothicGraveyard(ctx, w * 0.08, groundY - 2, 1.3);
  [
    { xFrac: 0.02, seed: 0.6 },
    { xFrac: 0.15, seed: 2.3 },
    { xFrac: 0.87, seed: 4.1 },
    { xFrac: 0.96, seed: 5.8 },
  ].forEach((tree) => {
    drawGothicTree(ctx, w * tree.xFrac, groundY + 4, sceneHeight * 0.32, tree.seed);
  });

  ctx.fillStyle = '#0a0604';
  ctx.fillRect(0, groundY, w, h - groundY);

  drawHollowSplashEmbers(ctx, w, sceneHeight, t);

  drawHollowEventLogo(ctx, w / 2, sceneHeight * 0.17, t);

  ctx.fillStyle = '#c9a877';
  ctx.font = 'italic 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('A single continuous run to round 50. The Hollow Crow is waiting.', w / 2, sceneHeight * 0.17 + 26);
  ctx.textAlign = 'left';

  drawHollowSplashCrow(ctx, w / 2, sceneHeight * 0.48, sceneHeight * 0.17, t);

  const buttonWidth = Math.min(380, w - 60);
  const buttonHeight = 56;
  const buttonX = w / 2 - buttonWidth / 2;
  const buttonY = groundY + 16;
  const playHovered = Boolean(hoverRegion) && hoverRegion.id === 'hollowsplash:play';
  drawHollowSplashPlayButton(ctx, buttonX, buttonY, buttonWidth, buttonHeight, playHovered, t);
  uiRegisterRegion('hollowsplash:play', buttonX, buttonY, buttonWidth, buttonHeight, {});

  const backWidth = 150;
  const backHovered = Boolean(hoverRegion) && hoverRegion.id === 'hollowsplash:menu';
  uiDrawButton(ctx, { x: 20, y: 20, w: backWidth, h: 32, label: '← Events', hovered: backHovered });
  uiRegisterRegion('hollowsplash:menu', 20, 20, backWidth, 32, {});

  drawMenuTooltip(ctx);
}

// ---------------------------------------------------------------------------
// Event Map screen (gameState === 'eventSelect' — name kept, see this
// comment's own last paragraph): 2nd correction to the original "Events on
// the World Map" request, relayed from the peer session. That request's
// own flag-pin, then small-island, treatments of Events both lived ON the
// biome World Map; this correction removes that idea entirely: "The ask is
// NOT a pin or a small island on the existing biome World Map. It's a
// completely separate map screen, visually distinct from the biome World
// Map entirely, dedicated to events... showing two clickable areas... using
// the same click-a-marker-to-play pattern the biome World Map uses for its
// regions, just as its own standalone map." Replaces the old 2-card
// event-select list outright.
//
// Judgment call on the art (flagged back per the request's own "your call
// on the look, something that reads as distinct"): a dark, starry void —
// reusing drawHollowSplashStars (same scatter the Hollow splash screen's
// own cover art already uses) rather than a 3rd bespoke star field, and
// deliberately NOT the World Map's daytime ocean or the Town's sunset sky
// — holding 2 separate small landmasses side by side, built from the exact
// same smooth-blob construction (drawSmoothBlobPath/buildRingPoints/
// LAND_BLOB_FACTORS, map.js) every World Map biome region already uses,
// just with new colors/decor so this screen still reads as its own place
// rather than a 3rd copy of the World Map. Each zone's decor silhouette
// reuses each event's own boss draw function (drawHollowCrow/
// drawWoollyMammoth) at a larger scale — the same "boss teaser" reuse the
// old 2-card screen already did, carried over rather than thrown away.
//
// gameState stays 'eventSelect' and the region ids stay
// 'eventselect:hollow'/'eventselect:blizzard'/'eventselect:menu' — only
// this screen's own drawing changed. That's deliberate: both existing
// entry points (the Town dock/boat's 'start:adventure' handler and the
// World Map's own 'worldmap:events' pin) already route to gameState =
// 'eventSelect', so "both routes should land here now" falls out for free
// with zero changes to activateRegion()/getTooltipLines() or either entry
// point — renaming the state/ids would be pure churn for no behavioral
// difference.
// ---------------------------------------------------------------------------

// Restyle correction (direct follow-up request, relayed from the peer
// session): "it should look like the normal World Map — same
// island/landmass art style and construction... just populated with the
// event biomes instead of the regular ones... basically a second island
// map built the same way as the main one, but its two regions are a
// Hollow area and a Mammoth/Blizzard area instead of Deep Forest/
// Tundra/etc." This scraps the previous dark-void + giant boss-silhouette
// treatment entirely in favor of literally reusing drawWorldMapIsland's
// own building blocks (drawSmoothBlobPath/buildRingPoints/
// LAND_BLOB_FACTORS/applyBlobShading/drawGrain/WORLD_MAP_GRAIN_SPECKS —
// all map.js) for a 2nd, smaller island with 2 land regions instead of 6
// — ocean backdrop, sandy beach fringe, one continuous coastline, same
// per-region blob-fill/shade/grain/decor passes, same marker-line-and-dot
// name/subtitle/Play-button card floating over each region's own spot
// that renderWorldMap() already draws per biome pin.
//
// Judgment call (flagged back per the request's own ask): rather than
// generalizing drawWorldMapIsland() itself to take an arbitrary region
// table (risking a regression to the live World Map for a screen that
// only ever needs 2 regions), this is a sibling function with its own
// small 2-entry region table and its own island-outline shape — a
// peanut/dumbbell silhouette (bulging east/west where each region sits,
// pinched north/south) rather than the main map's single rounded
// landmass, so the two regions still read as two distinct lobes of one
// island instead of one blob swallowing the seam between them.
const EVENT_MAP_OUTLINE_FACTORS = [
  0.75, 0.85, 1.0, 1.15, 1.25, 1.15, 1.0, 0.85,
  0.75, 0.85, 1.0, 1.15, 1.25, 1.15, 1.0, 0.85,
];

const EVENT_MAP_REGION_LAYOUT = {
  hollow: {
    fx: -0.45,
    fy: 0,
    rx: 0.6,
    ry: 0.85,
    color: '#241b33',
    strokeAccent: '#ff6e14',
    title: 'The Hollow',
    subtitle: 'The Hollow Crow awaits',
    regionId: 'eventselect:hollow',
    drawDecor: (ctx, cx, cy, r) => drawHollowCrow(ctx, { x: cx, y: cy, radius: r, color: MAP_ROSTERS.hollow.bossTypes[2].color }),
  },
  blizzard: {
    fx: 0.45,
    fy: 0,
    rx: 0.6,
    ry: 0.85,
    color: '#c7e4ef',
    strokeAccent: '#2f7a9c',
    title: 'The Blizzard',
    subtitle: 'The Woolly Mammoth awaits',
    regionId: 'eventselect:blizzard',
    drawDecor: (ctx, cx, cy, r) => drawWoollyMammoth(ctx, { x: cx, y: cy, radius: r, color: MAP_ROSTERS.blizzard.bossTypes[2].color }),
  },
};

// The island illustration itself — same technique as drawWorldMapIsland
// (map.js), just with EVENT_MAP_REGION_LAYOUT's own 2 entries standing in
// for WORLD_MAP_REGION_LAYOUT's 6, and no water-bay regions (both of
// this island's regions are land).
function drawEventMapIsland(ctx, x, y, width, height, time) {
  const cx = x + width / 2;
  const cy = y + height / 2;
  const islandRx = width * 0.3;
  const islandRy = height * 0.4;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();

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

  const islandPoints = buildRingPoints(cx, cy, islandRx, islandRy, EVENT_MAP_OUTLINE_FACTORS);

  ctx.fillStyle = '#d8c389';
  drawSmoothBlobPath(ctx, buildRingPoints(cx, cy, islandRx * 1.045, islandRy * 1.045, EVENT_MAP_OUTLINE_FACTORS));
  ctx.fill();

  ctx.save();
  drawSmoothBlobPath(ctx, islandPoints);
  ctx.clip();

  // Base land fill underneath both regions, same "no visible gap at the
  // seam" purpose the main map's own base fill serves.
  ctx.fillStyle = '#3a3246';
  ctx.fillRect(x, y, width, height);

  ['hollow', 'blizzard'].forEach((id) => {
    const region = EVENT_MAP_REGION_LAYOUT[id];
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
    region.drawDecor(ctx, rcx, rcy, blobR * 0.62);
    ctx.restore();
  });

  ctx.restore(); // end island-shape clip

  ctx.strokeStyle = '#1f1a2b';
  ctx.lineWidth = 2;
  drawSmoothBlobPath(ctx, islandPoints);
  ctx.stroke();

  ctx.restore(); // end outer box clip
}

// The name/marker-line-and-dot/Play-button card floating over one
// region's own spot on the island — same card renderWorldMap() already
// draws over each of its own biome pins, pulled out as its own helper
// here since (unlike renderWorldMap's one-off Events pin) both of this
// screen's regions use it.
function drawEventMapPin(ctx, { spotX, spotY, areaY, title, subtitle, accentColor, regionId, hovered }) {
  const cardTop = Math.max(areaY + 4, spotY - 76);
  const cardBottom = cardTop + 54;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(spotX, cardBottom);
  ctx.lineTo(spotX, spotY - 4);
  ctx.stroke();
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.arc(spotX, spotY, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f8f8f8';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = 4;
  ctx.fillText(title, spotX, cardTop);

  ctx.fillStyle = '#c2c8d4';
  ctx.font = '11px sans-serif';
  ctx.fillText(subtitle, spotX, cardTop + 18);
  ctx.shadowBlur = 0;

  const playWidth = 100;
  const playHeight = 26;
  const playX = spotX - playWidth / 2;
  const playY = cardTop + 32;
  uiDrawButton(ctx, { x: playX, y: playY, w: playWidth, h: playHeight, label: 'Play', state: 'accent', hovered });
  uiRegisterRegion(regionId, playX, playY, playWidth, playHeight, {});
}

function renderEventSelect(ctx) {
  uiBeginFrame();
  drawMenuTitle(ctx, 'Event Map', 'Pick a special event stage — a single continuous run to round 50.');

  const areaX = 44;
  const areaY = 108;
  const areaWidth = logicalWidth - areaX * 2;
  const areaHeight = logicalHeight - areaY - 70;
  drawEventMapIsland(ctx, areaX, areaY, areaWidth, areaHeight, animationTime);

  const cx = areaX + areaWidth / 2;
  const cy = areaY + areaHeight / 2;
  const islandRx = areaWidth * 0.3;
  const islandRy = areaHeight * 0.4;

  ['hollow', 'blizzard'].forEach((id) => {
    const region = EVENT_MAP_REGION_LAYOUT[id];
    const spotX = cx + region.fx * islandRx;
    const spotY = cy + region.fy * islandRy;
    const hovered = Boolean(hoverRegion) && hoverRegion.id === region.regionId;
    drawEventMapPin(ctx, {
      spotX,
      spotY,
      areaY,
      title: region.title,
      subtitle: region.subtitle,
      accentColor: region.strokeAccent,
      regionId: region.regionId,
      hovered,
    });
  });

  const backWidth = 120;
  const backY = logicalHeight - 54;
  const backHovered = Boolean(hoverRegion) && hoverRegion.id === 'eventselect:menu';
  uiDrawButton(ctx, {
    x: logicalWidth / 2 - backWidth / 2,
    y: backY,
    w: backWidth,
    h: 32,
    label: '← Town',
    hovered: backHovered,
  });
  uiRegisterRegion('eventselect:menu', logicalWidth / 2 - backWidth / 2, backY, backWidth, 32, {});

  drawMenuTooltip(ctx);
}

// ---------------------------------------------------------------------------
// The Blizzard Event's own title/cover screen (gameState === 'blizzardSplash'),
// a second parallel event stage alongside The Hollow Event — direct
// follow-up request: "reuse Hollow Event's title-screen pattern
// structurally... but themed distinctly for Blizzard." Same composition
// (night sky, distant silhouettes, jagged glowing title, boss drawn big,
// ornate Play button) re-themed as a pale icy-blue blizzard night instead
// of gothic horror: an aurora-streaked storm sky instead of a glowing
// moon+graveyard, snow-capped mountain silhouettes instead of bare gothic
// trees/fence, falling snow instead of rising embers, and the Woolly
// Mammoth (enemies.js, same shared draw function the real round-50 fight
// uses) instead of the Hollow Crow.
// ---------------------------------------------------------------------------

const BLIZZARD_SPLASH_STARS = buildHollowSplashScatter(60, 51.321, 23.145, 8.754);
const BLIZZARD_SPLASH_SNOW = buildHollowSplashScatter(60, 7.231, 64.845, 21.654);

function drawBlizzardSplashStars(ctx, w, skyHeight, time) {
  ctx.save();
  BLIZZARD_SPLASH_STARS.forEach((star) => {
    const twinkle = 0.3 + 0.6 * Math.abs(Math.sin(time * 1.2 + star.phase));
    ctx.fillStyle = `rgba(210, 230, 245, ${twinkle})`;
    ctx.beginPath();
    ctx.arc(star.xFrac * w, star.yFrac * skyHeight, 1 + (star.phase % 1), 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

// Slow-falling snow, the mirror image of drawHollowSplashEmbers' slow-RISING
// embers — same scatter-and-loop technique, just drifting the other
// direction and tinted pale instead of fiery.
function drawBlizzardSplashSnow(ctx, w, sceneHeight, time) {
  ctx.save();
  BLIZZARD_SPLASH_SNOW.forEach((flake, i) => {
    const speed = 0.05 + (i % 5) * 0.018;
    const fallFrac = (flake.yFrac + time * speed) % 1;
    const x = flake.xFrac * w + Math.sin(time * 0.5 + flake.phase) * 14;
    const y = sceneHeight * fallFrac;
    const alpha = 0.25 + 0.45 * Math.sin(fallFrac * Math.PI);
    ctx.fillStyle = `rgba(235, 244, 250, ${Math.max(0, alpha)})`;
    ctx.beginPath();
    ctx.arc(x, y, 1.4 + (i % 3) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

// A few translucent drifting aurora ribbons across the upper sky — this
// event's own "storm-cloud/aurora sky instead of a moon+graveyard" beat.
function drawBlizzardAurora(ctx, w, skyHeight, time) {
  ctx.save();
  const bands = [
    { yFrac: 0.12, color: 'rgba(110, 220, 170, 0.14)', speed: 0.3 },
    { yFrac: 0.2, color: 'rgba(120, 180, 230, 0.12)', speed: 0.22 },
    { yFrac: 0.3, color: 'rgba(170, 140, 220, 0.1)', speed: 0.26 },
  ];
  bands.forEach((band) => {
    ctx.beginPath();
    ctx.moveTo(0, skyHeight * band.yFrac);
    const segments = 6;
    for (let i = 1; i <= segments; i += 1) {
      const x = (w * i) / segments;
      const wave = Math.sin(time * band.speed + i * 1.3) * skyHeight * 0.05;
      ctx.lineTo(x, skyHeight * band.yFrac + wave);
    }
    ctx.lineTo(w, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = band.color;
    ctx.fill();
  });
  ctx.restore();
}

// A snow-capped mountain silhouette — this event's own "distant graveyard/
// fence" equivalent beat (background atmosphere, not a focal element).
function drawSnowMountain(ctx, baseX, baseY, width, height, seed) {
  ctx.save();
  const peakX = baseX + Math.sin(seed) * width * 0.12;
  ctx.beginPath();
  ctx.moveTo(baseX - width / 2, baseY);
  ctx.lineTo(peakX, baseY - height);
  ctx.lineTo(baseX + width / 2, baseY);
  ctx.closePath();
  ctx.fillStyle = '#1c2a34';
  ctx.fill();

  const capHeight = height * 0.3;
  ctx.beginPath();
  ctx.moveTo(peakX - width * 0.09, baseY - height + capHeight);
  ctx.lineTo(peakX, baseY - height);
  ctx.lineTo(peakX + width * 0.09, baseY - height + capHeight);
  ctx.lineTo(peakX + width * 0.04, baseY - height + capHeight * 1.3);
  ctx.lineTo(peakX - width * 0.03, baseY - height + capHeight * 1.1);
  ctx.closePath();
  ctx.fillStyle = '#d8e8ef';
  ctx.fill();
  ctx.restore();
}

// This event's own icy-blue jagged title treatment — same layered-fillText
// + measured-width spike-row technique drawHollowEventLogo uses, just
// re-colored cold blue/white instead of fiery orange/red.
function drawBlizzardEventLogo(ctx, cx, y, time) {
  const text = 'THE BLIZZARD EVENT';
  const pulse = 0.5 + 0.5 * Math.sin(time * 1.8);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = "bold 46px Impact, 'Arial Narrow', sans-serif";

  ctx.shadowColor = `rgba(${140 - Math.round(pulse * 40)}, 210, 255, ${0.75 + pulse * 0.25})`;
  ctx.shadowBlur = 26 + pulse * 10;
  ctx.fillStyle = '#05141c';
  ctx.fillText(text, cx, y);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#0a2430';
  ctx.fillText(text, cx + 3, y + 4);

  ctx.lineWidth = 3;
  ctx.strokeStyle = '#123a48';
  ctx.strokeText(text, cx, y);
  ctx.fillStyle = '#e4f6ff';
  ctx.fillText(text, cx, y);

  const metrics = ctx.measureText(text);
  const textWidth = (metrics && metrics.width) || 420;
  const left = cx - textWidth / 2;
  const spikeCount = 9;
  ctx.fillStyle = '#e4f6ff';
  for (let i = 0; i < spikeCount; i += 1) {
    const t = (i + 0.5) / spikeCount;
    const sx = left + t * textWidth;
    const spikeHeight = 7 + 6 * Math.abs(Math.sin(i * 2.7 + 1));
    ctx.beginPath();
    ctx.moveTo(sx - 5, y - 30);
    ctx.lineTo(sx, y - 30 - spikeHeight);
    ctx.lineTo(sx + 5, y - 30);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// The Woolly Mammoth itself, drawn big and front-and-center — same
// bigger-pulsing-aura treatment drawHollowSplashCrow gives The Hollow
// Crow, just an icy-blue chill aura and a frost-glint flare instead of a
// blood-red one. Reuses drawWoollyMammoth (enemies.js) for the actual
// body — same silhouette as the real round-50 fight; drawWoollyMammoth
// itself, and the real in-game boss, are untouched.
function drawBlizzardSplashMammoth(ctx, cx, cy, radius, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);
  const boss = MAP_ROSTERS.blizzard.bossTypes[2]; // Woolly Mammoth — same color the real fight uses

  ctx.save();
  for (let i = 3; i >= 1; i -= 1) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * (1.15 + i * 0.22 + pulse * 0.05), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(140, 200, 230, ${0.05 * i})`;
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.shadowColor = `rgba(170, 225, 255, ${0.6 + pulse * 0.3})`;
  ctx.shadowBlur = 40 + pulse * 20;
  drawWoollyMammoth(ctx, { x: cx, y: cy, radius, color: boss.color });
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(255, 255, 255, 0.9)';
  ctx.shadowBlur = 18 + pulse * 10;
  ctx.fillStyle = `rgba(255, 255, 255, ${0.5 + pulse * 0.4})`;
  ctx.beginPath();
  ctx.arc(cx - radius * 0.8, cy, radius * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// The splash's own standout Play button — same ornate-border/glow
// treatment drawHollowSplashPlayButton uses, re-colored icy blue instead
// of fiery orange, deliberately NOT built from the shared uiDrawButton()
// every other screen's buttons use (uiRoundRect is still reused for the
// rounded-rect path itself).
function drawBlizzardSplashPlayButton(ctx, x, y, w, h, hovered, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 3);
  ctx.save();

  ctx.shadowColor = `rgba(130, 210, 255, ${0.5 + pulse * 0.3})`;
  ctx.shadowBlur = hovered ? 30 : 18;
  uiRoundRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = hovered ? '#0e2636' : '#0a1c28';
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = '#041018';
  ctx.lineWidth = 4;
  uiRoundRect(ctx, x, y, w, h, 10);
  ctx.stroke();
  ctx.strokeStyle = `rgba(150, ${210 + Math.round(pulse * 30)}, 255, 0.9)`;
  ctx.lineWidth = 2;
  uiRoundRect(ctx, x + 4, y + 4, w - 8, h - 8, 7);
  ctx.stroke();

  ctx.fillStyle = `rgba(200, 235, 255, ${0.7 + pulse * 0.3})`;
  [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].forEach(([cornerX, cornerY]) => {
    ctx.save();
    ctx.translate(cornerX, cornerY);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-3, -3, 6, 6);
    ctx.restore();
  });

  ctx.fillStyle = '#eaf7ff';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Begin the Blizzard Event', x + w / 2, y + h / 2 + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.restore();
}

function renderBlizzardSplash(ctx) {
  uiBeginFrame();

  const w = logicalWidth;
  const h = logicalHeight;
  const sceneHeight = Math.min(h, 680);
  const t = blizzardSplashTime;

  ctx.fillStyle = '#0a1016';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(80, 140, 170, 0.07)';
  ctx.fillRect(0, sceneHeight * 0.3, w, sceneHeight * 0.32);

  drawBlizzardSplashStars(ctx, w, sceneHeight * 0.6, t);
  drawBlizzardAurora(ctx, w, sceneHeight * 0.55, t);

  const groundY = sceneHeight * 0.76;
  [
    { xFrac: 0.04, widthFrac: 0.22, heightFrac: 0.3, seed: 0.4 },
    { xFrac: 0.18, widthFrac: 0.16, heightFrac: 0.22, seed: 2.1 },
    { xFrac: 0.84, widthFrac: 0.18, heightFrac: 0.26, seed: 3.6 },
    { xFrac: 0.97, widthFrac: 0.14, heightFrac: 0.19, seed: 5.2 },
  ].forEach((mountain) => {
    drawSnowMountain(
      ctx,
      w * mountain.xFrac,
      groundY + 4,
      w * mountain.widthFrac,
      sceneHeight * mountain.heightFrac,
      mountain.seed
    );
  });

  ctx.fillStyle = '#0c1620';
  ctx.fillRect(0, groundY, w, h - groundY);

  drawBlizzardSplashSnow(ctx, w, sceneHeight, t);

  drawBlizzardEventLogo(ctx, w / 2, sceneHeight * 0.17, t);

  ctx.fillStyle = '#9fc6da';
  ctx.font = 'italic 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('A single continuous run to round 50. The Woolly Mammoth is waiting.', w / 2, sceneHeight * 0.17 + 26);
  ctx.textAlign = 'left';

  drawBlizzardSplashMammoth(ctx, w / 2, sceneHeight * 0.48, sceneHeight * 0.17, t);

  const buttonWidth = Math.min(380, w - 60);
  const buttonHeight = 56;
  const buttonX = w / 2 - buttonWidth / 2;
  const buttonY = groundY + 16;
  const playHovered = Boolean(hoverRegion) && hoverRegion.id === 'blizzardsplash:play';
  drawBlizzardSplashPlayButton(ctx, buttonX, buttonY, buttonWidth, buttonHeight, playHovered, t);
  uiRegisterRegion('blizzardsplash:play', buttonX, buttonY, buttonWidth, buttonHeight, {});

  const backWidth = 150;
  const backHovered = Boolean(hoverRegion) && hoverRegion.id === 'blizzardsplash:menu';
  uiDrawButton(ctx, { x: 20, y: 20, w: backWidth, h: 32, label: '← Events', hovered: backHovered });
  uiRegisterRegion('blizzardsplash:menu', 20, 20, backWidth, 32, {});

  drawMenuTooltip(ctx);
}

// Direct follow-up request: "make the map-select screen scrollable...
// with much bigger map preview images... actually render that map's real
// terrain and detail... basically a screenshot-quality look," replacing
// the old small-tile grid above. One large card at a time (arrow buttons
// step through the list, wrapping at either end) rather than a scrolling
// grid — "use your judgment on exact interaction" — since a single big
// preview is what actually makes "much bigger" possible at all on a
// normal-size screen; a grid of equally-bigger tiles wouldn't fit. The
// preview itself is renderMapPreview() (map.js): the real map-drawing
// code (paths, ground, full decor) at a larger size, not hand-drawn
// preview art — the same "built from real output" rule this game's other
// art (tool thumbnails, Concept Lab mosaic on the portfolio site) already
// follows.
const MAP_PREVIEW_WIDTH = 580;
const MAP_PREVIEW_HEIGHT = Math.round((MAP_PREVIEW_WIDTH * MAP_WORLD_HEIGHT) / MAP_WORLD_WIDTH); // same 3:2 world aspect ratio, so nothing looks stretched
const MAP_NAV_BUTTON_SIZE = 48;
const MAP_NAV_GAP = 20;

// Which map the carousel is currently showing — independent of
// selectedMap (only set once the big preview itself is actually clicked).
// Persists across a round trip through mode-select-and-back, same as
// gameSpeed/autoContinue already do, rather than resetting to 0 every
// time this screen is re-entered.
let mapCarouselIndex = 0;

function renderMapSelect(ctx) {
  uiBeginFrame();
  // Alchemy follow-up: when this screen was reached with a modifier
  // already picked (see selectedAlchemyModeKey's own comment), the
  // subtitle says so — picking a map here is about to start the run
  // directly, not hand off to a separate mode-select screen.
  drawMenuTitle(
    ctx,
    'Choose a Map',
    selectedAlchemyModeKey
      ? `Picking a biome for ${GAME_MODES[selectedAlchemyModeKey].name}`
      : 'Browse with the arrows, click the map to continue'
  );

  const maps = listAllMaps();
  // Clamped (not just wrapped) defensively in case the list ever shrinks
  // out from under a stale index — ((n % len) + len) % len always lands
  // in [0, len) for any integer n, positive or negative.
  mapCarouselIndex = ((mapCarouselIndex % maps.length) + maps.length) % maps.length;
  const map = maps[mapCarouselIndex];

  const cardX = logicalWidth / 2 - MAP_PREVIEW_WIDTH / 2;
  const cardY = 120;
  const cardRegionId = `mapselect:${map.id}`;
  const cardHovered = hoverRegion && hoverRegion.id === cardRegionId;
  const selected = selectedMap && selectedMap.id === map.id;

  uiRoundRect(ctx, cardX, cardY, MAP_PREVIEW_WIDTH, MAP_PREVIEW_HEIGHT, 10);
  ctx.fillStyle = '#10131a';
  ctx.fill();
  // No uiButtonBevel overlay here — the real map art (renderMapPreview,
  // right below) fills this card right after, and a gloss sliver drawn
  // now would just get painted over and wasted. A hover/selected glow on
  // the border still reads fine on top of the finished art, though.
  if (selected || cardHovered) {
    ctx.shadowColor = selected ? 'rgba(139, 195, 74, 0.6)' : 'rgba(90, 138, 62, 0.5)';
    ctx.shadowBlur = selected ? 14 : 9;
  }
  ctx.strokeStyle = selected ? '#8bc34a' : cardHovered ? '#5a8a3e' : '#3a4050';
  ctx.lineWidth = selected ? 3 : 1;
  ctx.stroke();
  ctx.shadowBlur = 0;

  renderMapPreview(ctx, map, cardX, cardY, MAP_PREVIEW_WIDTH, MAP_PREVIEW_HEIGHT, animationTime);
  uiRegisterRegion(cardRegionId, cardX, cardY, MAP_PREVIEW_WIDTH, MAP_PREVIEW_HEIGHT, { map });

  const navY = cardY + MAP_PREVIEW_HEIGHT / 2 - MAP_NAV_BUTTON_SIZE / 2;
  const prevX = cardX - MAP_NAV_GAP - MAP_NAV_BUTTON_SIZE;
  const nextX = cardX + MAP_PREVIEW_WIDTH + MAP_NAV_GAP;
  uiDrawButton(ctx, {
    x: prevX,
    y: navY,
    w: MAP_NAV_BUTTON_SIZE,
    h: MAP_NAV_BUTTON_SIZE,
    label: '‹', // ‹
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'mapselect:prev',
  });
  uiRegisterRegion('mapselect:prev', prevX, navY, MAP_NAV_BUTTON_SIZE, MAP_NAV_BUTTON_SIZE, {});
  uiDrawButton(ctx, {
    x: nextX,
    y: navY,
    w: MAP_NAV_BUTTON_SIZE,
    h: MAP_NAV_BUTTON_SIZE,
    label: '›', // ›
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'mapselect:next',
  });
  uiRegisterRegion('mapselect:next', nextX, navY, MAP_NAV_BUTTON_SIZE, MAP_NAV_BUTTON_SIZE, {});

  const labelY = cardY + MAP_PREVIEW_HEIGHT + 14;
  ctx.fillStyle = '#f0f0f0';
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(map.name, logicalWidth / 2, labelY);
  ctx.fillStyle = '#888';
  ctx.font = '12px sans-serif';
  ctx.fillText(
    `${mapCarouselIndex + 1} of ${maps.length}${map.builtin ? '' : ' — Custom'}`,
    logicalWidth / 2,
    labelY + 22
  );

  const backWidth = 120;
  const backY = labelY + 50;
  uiDrawButton(ctx, {
    x: logicalWidth / 2 - backWidth / 2,
    y: backY,
    w: backWidth,
    h: 32,
    label: '← Back',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'mapselect:back',
  });
  uiRegisterRegion('mapselect:back', logicalWidth / 2 - backWidth / 2, backY, backWidth, 32, {});

  drawMenuTooltip(ctx);
}

// Mode select: the original mode-list screen, now shown for whichever map
// was just picked (named in the subtitle) instead of being the first thing
// the player sees.
function renderModeSelect(ctx) {
  uiBeginFrame();
  drawMenuTitle(ctx, 'Choose a Mode', selectedMap ? `Playing: ${selectedMap.name}` : 'Choose a mode to begin');

  const buttonWidth = Math.min(420, logicalWidth - 40);
  const minButtonHeight = 72;
  const gap = 16;
  const x = logicalWidth / 2 - buttonWidth / 2;
  let y = 140;

  MENU_MODE_ORDER.forEach((key) => {
    const mode = GAME_MODES[key];
    const regionId = `mode:${key}`;
    const hovered = hoverRegion && hoverRegion.id === regionId;

    // Each card's own height grows to fit its description instead of a
    // fixed 72px for every card — a fixed height clipped Sandbox's longer
    // description past the card's bottom edge (a real bug report: visibly
    // cut off text, unlike Medium/Horde Mode's shorter ones that happened
    // to fit). Measuring before drawing means this scales automatically
    // for any future mode with an even longer description too.
    ctx.font = '12px sans-serif';
    const lines = uiWrapText(ctx, mode.description, buttonWidth - 36);
    const buttonHeight = Math.max(minButtonHeight, 36 + lines.length * 15 + 12);

    uiRoundRect(ctx, x, y, buttonWidth, buttonHeight, 8);
    ctx.fillStyle = hovered ? '#262b35' : '#1a1e26';
    ctx.fill();
    uiButtonBevel(ctx, x, y, buttonWidth, buttonHeight, 8);
    if (hovered) {
      ctx.shadowColor = 'rgba(139, 195, 74, 0.5)';
      ctx.shadowBlur = 12;
    }
    ctx.strokeStyle = hovered ? '#8bc34a' : '#3a4050';
    ctx.lineWidth = hovered ? 2 : 1;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#f0f0f0';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(mode.name, x + 18, y + 12);

    ctx.font = '12px sans-serif';
    uiDrawTextLines(ctx, lines, x + 18, y + 36, 15, '#aaa', '12px sans-serif');

    uiRegisterRegion(regionId, x, y, buttonWidth, buttonHeight, { modeKey: key });
    y += buttonHeight + gap;
  });

  const backWidth = 120;
  const backY = y + 6;
  uiDrawButton(ctx, {
    x: logicalWidth / 2 - backWidth / 2,
    y: backY,
    w: backWidth,
    h: 32,
    label: '← Maps',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'mode:back',
  });
  uiRegisterRegion('mode:back', logicalWidth / 2 - backWidth / 2, backY, backWidth, 32, {});

  drawMenuTooltip(ctx);
}

// Alchemy's own secret mode-select screen (gameState === 'alchemy', new
// feature, relayed from the peer session) — same card-list construction
// renderModeSelect() above already uses, just over its own mysterious
// starry-void backdrop (drawHollowSplashStars, reused exactly as-is —
// same "reuse over duplication" idea already applied elsewhere, e.g. the
// Event Map's own boss-silhouette decor) and a purple accent instead of
// green, so the secret screen reads as visually distinct from the
// ordinary mode-select it otherwise structurally mirrors. Picking a card
// doesn't start a game directly — it stashes the choice in
// selectedAlchemyModeKey and sends the player to the ordinary map-select
// carousel to pick a biome first (see the 'alchemy:mode:' handler and the
// 'mapselect:' handler's own branch in activateRegion()), same "pick a
// map, the mode's already decided" shape the World Map's own per-biome
// pins already use.
function renderAlchemySelect(ctx) {
  uiBeginFrame();
  ctx.fillStyle = '#120a1e';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);
  drawHollowSplashStars(ctx, logicalWidth, logicalHeight, menuGlowTime);
  drawMenuTitle(ctx, 'Alchemy', 'Pick an unusual modifier, then a map to brew it on', true);

  const buttonWidth = Math.min(420, logicalWidth - 40);
  const minButtonHeight = 72;
  const gap = 16;
  const x = logicalWidth / 2 - buttonWidth / 2;
  let y = 140;

  ALCHEMY_MODE_ORDER.forEach((key) => {
    const mode = GAME_MODES[key];
    const regionId = `alchemy:mode:${key}`;
    const hovered = hoverRegion && hoverRegion.id === regionId;

    ctx.font = '12px sans-serif';
    const lines = uiWrapText(ctx, mode.description, buttonWidth - 36);
    const buttonHeight = Math.max(minButtonHeight, 36 + lines.length * 15 + 12);

    uiRoundRect(ctx, x, y, buttonWidth, buttonHeight, 8);
    ctx.fillStyle = hovered ? '#2a2038' : '#1c1528';
    ctx.fill();
    uiButtonBevel(ctx, x, y, buttonWidth, buttonHeight, 8);
    if (hovered) {
      ctx.shadowColor = 'rgba(179, 136, 255, 0.5)';
      ctx.shadowBlur = 12;
    }
    ctx.strokeStyle = hovered ? '#b388ff' : '#4a3e5c';
    ctx.lineWidth = hovered ? 2 : 1;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#f0f0f0';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(mode.name, x + 18, y + 12);

    ctx.font = '12px sans-serif';
    uiDrawTextLines(ctx, lines, x + 18, y + 36, 15, '#c7bcd6', '12px sans-serif');

    uiRegisterRegion(regionId, x, y, buttonWidth, buttonHeight, { modeKey: key });
    y += buttonHeight + gap;
  });

  const backWidth = 120;
  const backY = y + 6;
  uiDrawButton(ctx, {
    x: logicalWidth / 2 - backWidth / 2,
    y: backY,
    w: backWidth,
    h: 32,
    label: '← Town',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'alchemy:back',
  });
  uiRegisterRegion('alchemy:back', logicalWidth / 2 - backWidth / 2, backY, backWidth, 32, {});

  drawMenuTooltip(ctx);
}

// Game Over — gameState === 'gameOver', reached when playerHealth hits 0
// (see triggerGameOver() in update()). Stops the simulation simply by
// being a gameState other than 'playing' (loop()'s accumulator only ticks
// update() during 'playing', so nothing else needs to explicitly "pause").
function renderGameOver(ctx) {
  uiBeginFrame();
  drawMenuTitle(ctx, 'Game Over', `${gameOverStats.modeName} — reached round ${gameOverStats.round}`);

  const buttonWidth = Math.min(300, logicalWidth - 40);
  const y = 220;
  const x = logicalWidth / 2 - buttonWidth / 2;

  uiDrawButton(ctx, {
    x,
    y,
    w: buttonWidth,
    h: 36,
    label: '← Back to Menu',
    state: 'accent',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'gameover:menu',
  });
  uiRegisterRegion('gameover:menu', x, y, buttonWidth, 36, {});

  drawMenuTooltip(ctx);
}

// The Hollow Event's own victory screen (gameState === 'stageComplete',
// direct request: "Adventures" culminates in a single continuous run to
// round 50) — reached when round 50's own wave (The Hollow Crow) is fully
// cleared (see triggerStageComplete() in update()), same "stops the
// simulation simply by being a gameState other than 'playing'" mechanism
// renderGameOver's own comment describes, just a win instead of a loss.
function renderStageComplete(ctx) {
  uiBeginFrame();
  drawMenuTitle(
    ctx,
    'Victory!',
    `${stageCompleteStats.modeName} complete — ${stageCompleteStats.bossName} has fallen at round ${stageCompleteStats.round}.`
  );

  if (stageCompleteStats.barksAwarded > 0) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffd54f';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`+${stageCompleteStats.barksAwarded} Barks`, logicalWidth / 2, 112);
  }

  const buttonWidth = Math.min(300, logicalWidth - 40);
  const y = 220;
  const x = logicalWidth / 2 - buttonWidth / 2;

  uiDrawButton(ctx, {
    x,
    y,
    w: buttonWidth,
    h: 36,
    label: '← Back to Menu',
    state: 'accent',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'stagecomplete:menu',
  });
  uiRegisterRegion('stagecomplete:menu', x, y, buttonWidth, 36, {});

  drawMenuTooltip(ctx);
}

// The Barks Shop (new feature, relayed from the peer session): a plain,
// full-screen menu list (same drawMenuTitle/uiDrawButton/uiRegisterRegion
// pattern as every other menu-ish screen in this file) offering each
// BARKS_SHOP_ITEMS entry as its own row — bought/unaffordable states use
// uiDrawButton's existing 'disabled' palette rather than inventing a new
// one, same as every other gated button elsewhere in the panel.
// Barks Shop restyle (direct follow-up request, with a reference image: a
// wooden market-stall frame with a carved "SHOP" banner up top, items laid
// out as a grid of cards below — each card its own icon, price, and a
// BUY/OWNED button underneath). Purely visual: BARKS_SHOP_ITEMS itself, and
// every 'barksshop:buy:<key>'/'barksshop:menu' region id + its
// activateRegion()/getTooltipLines() handlers, are all unchanged — nothing
// about how the shop WORKS changed, only how it's drawn.

// One themed icon per item, keyed by item.key — same "lookup table with a
// graceful fallback" shape as TOWER_LEG_COUNT/getTowerHomePotColor, so a
// future Barks Shop item that doesn't get a bespoke icon yet still draws
// something (a plain dot) instead of throwing. (x, y) is the icon's own
// vertical CENTER, not its top — keeps each icon's draw code independent of
// where its card happens to place it.
function drawPesticideIcon(ctx, x, y, size) {
  const bodyW = size * 0.46;
  const bodyH = size * 0.5;
  const bodyTop = y - size * 0.02;

  ctx.fillStyle = '#6b8c3a';
  uiRoundRect(ctx, x - bodyW / 2, bodyTop, bodyW, bodyH, 6);
  ctx.fill();
  applyBlobShading(ctx, x, bodyTop + bodyH / 2, bodyW * 0.5);

  // toxin label stripe
  ctx.fillStyle = '#d7e8a6';
  ctx.fillRect(x - bodyW / 2 + 3, bodyTop + bodyH * 0.32, bodyW - 6, bodyH * 0.22);

  // nozzle + trigger
  ctx.fillStyle = '#4a4a4a';
  ctx.fillRect(x - size * 0.05, bodyTop - size * 0.22, size * 0.1, size * 0.24);
  ctx.beginPath();
  ctx.moveTo(x, bodyTop - size * 0.22);
  ctx.lineTo(x + size * 0.2, bodyTop - size * 0.3);
  ctx.lineTo(x + size * 0.2, bodyTop - size * 0.18);
  ctx.closePath();
  ctx.fill();

  // spray droplets
  ctx.fillStyle = 'rgba(139, 195, 74, 0.85)';
  [[0.3, -0.36], [0.4, -0.24], [0.48, -0.4]].forEach(([dx, dy]) => {
    ctx.beginPath();
    ctx.arc(x + size * dx, bodyTop + size * dy, size * 0.035, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawFertilizerIcon(ctx, x, y, size) {
  const jarW = size * 0.46;
  const jarH = size * 0.42;
  const jarTop = y - size * 0.02;

  ctx.fillStyle = '#8a5a2b';
  uiRoundRect(ctx, x - jarW / 2, jarTop, jarW, jarH, 9);
  ctx.fill();
  applyBlobShading(ctx, x, jarTop + jarH / 2, jarW * 0.5);

  // growth potion fill line
  ctx.fillStyle = 'rgba(139, 195, 74, 0.55)';
  ctx.fillRect(x - jarW / 2 + 3, jarTop + jarH * 0.28, jarW - 6, jarH * 0.62);

  // cork
  ctx.fillStyle = '#c9a06a';
  ctx.fillRect(x - size * 0.08, jarTop - size * 0.12, size * 0.16, size * 0.14);

  // sprout
  ctx.strokeStyle = '#4a7a2e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, jarTop - size * 0.12);
  ctx.lineTo(x, jarTop - size * 0.32);
  ctx.stroke();
  ctx.fillStyle = '#6bbf3f';
  [[-1, -0.26], [1, -0.3]].forEach(([side, dy]) => {
    ctx.beginPath();
    ctx.ellipse(x + side * size * 0.06, jarTop + size * dy, size * 0.08, size * 0.045, side * 0.6, 0, Math.PI * 2);
    ctx.fill();
  });
}

// Booming Bananas' own Barks Shop icon reuses its REAL tower art
// (renderTower against the same cached shop-preview tower the in-run
// build-shop panel's own icons use) rather than hand-drawing a bespoke
// icon — same "built from real output" rule this game's other preview
// art already follows (the World Map/map-select previews, etc.), and it
// means this icon can never visually drift from what the item actually
// looks like once placed.
function drawBoomingBananasIcon(ctx, x, y, size) {
  const tower = getShopPreviewTower('boomingBananas');
  ctx.save();
  // Matches the in-run build-shop panel's own tile scale (SHOP_TILE_SIZE
  // 60, drawn at 0.8x) so this card icon reads at a consistent size
  // relative to the real tower, not arbitrarily bigger or smaller.
  const scale = (size / SHOP_TILE_SIZE) * 0.8;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.translate(-x, -y);
  renderTower(ctx, tower, x, y, animationTime);
  ctx.restore();
}

// Thorns' own Barks Shop icon — same real-tower-art reuse as
// drawBoomingBananasIcon just above, for the same reason (never drifts
// from the actual placed item's own look).
function drawThornsIcon(ctx, x, y, size) {
  const tower = getShopPreviewTower('thorns');
  ctx.save();
  const scale = (size / SHOP_TILE_SIZE) * 0.8;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.translate(-x, -y);
  renderTower(ctx, tower, x, y, animationTime);
  ctx.restore();
}

const BARKS_SHOP_ICONS = {
  pesticide: drawPesticideIcon,
  fertilizer: drawFertilizerIcon,
  boomingBananas: drawBoomingBananasIcon,
  thorns: drawThornsIcon,
};

function drawBarksShopItemIcon(ctx, key, x, y, size) {
  const draw = BARKS_SHOP_ICONS[key];
  if (draw) {
    draw(ctx, x, y, size);
    return;
  }
  ctx.fillStyle = '#6b6b6b';
  ctx.beginPath();
  ctx.arc(x, y, size * 0.2, 0, Math.PI * 2);
  ctx.fill();
}

// Carved wood lettering: a darker "incised" copy of the text offset down-
// right behind a lighter raised copy — the same cheap layered-fill trick
// uiButtonBevel/the Town sunset halo already use in place of a real
// gradient/shadow — reads as routed into the sign at this scale without
// needing shadowBlur or a gradient fill.
function drawCarvedWoodText(ctx, text, x, y, font, color) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillText(text, x + 1.5, y + 2);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function renderBarksShop(ctx) {
  uiBeginFrame();
  ctx.fillStyle = '#10131a';
  ctx.fillRect(0, 0, logicalWidth, logicalHeight);

  const panelWidth = Math.min(620, logicalWidth - 40);
  const panelX = logicalWidth / 2 - panelWidth / 2;
  const panelY = 36;

  const columns = Math.max(1, Math.min(3, BARKS_SHOP_ITEMS.length));
  const cardGap = 18;
  const cardWidth = (panelWidth - 48 - cardGap * (columns - 1)) / columns;
  const cardHeight = 200;
  const rows = Math.ceil(BARKS_SHOP_ITEMS.length / columns);
  const bannerHeight = 76;
  const gridTop = panelY + bannerHeight + 20;
  const panelHeight = bannerHeight + 20 + rows * cardHeight + (rows - 1) * cardGap + 36;

  // Wooden stall frame.
  uiRoundRect(ctx, panelX, panelY, panelWidth, panelHeight, 14);
  ctx.fillStyle = '#6b4a2b';
  ctx.fill();
  drawUIPanelGrain(ctx, panelX, panelY, panelWidth, panelHeight, '#6b4a2b');
  uiButtonBevel(ctx, panelX, panelY, panelWidth, panelHeight, 14);
  ctx.strokeStyle = '#3f2c18';
  ctx.lineWidth = 3;
  uiRoundRect(ctx, panelX, panelY, panelWidth, panelHeight, 14);
  ctx.stroke();

  // Carved "SHOP" banner, hung from two nails at its top corners.
  const bannerW = panelWidth * 0.55;
  const bannerX = logicalWidth / 2 - bannerW / 2;
  const bannerY = panelY + 14;
  const bannerBoardH = bannerHeight - 20;
  uiRoundRect(ctx, bannerX, bannerY, bannerW, bannerBoardH, 6);
  ctx.fillStyle = '#4a3420';
  ctx.fill();
  applyBlobShading(ctx, bannerX + bannerW / 2, bannerY + bannerBoardH / 2, bannerW * 0.45);
  ctx.strokeStyle = '#2c1f10';
  ctx.lineWidth = 2;
  uiRoundRect(ctx, bannerX, bannerY, bannerW, bannerBoardH, 6);
  ctx.stroke();
  [bannerX + 10, bannerX + bannerW - 10].forEach((nx) => {
    ctx.fillStyle = '#8a8a8a';
    ctx.beginPath();
    ctx.arc(nx, bannerY + 8, 3, 0, Math.PI * 2);
    ctx.fill();
  });
  drawCarvedWoodText(ctx, 'SHOP', logicalWidth / 2, bannerY + bannerBoardH / 2, 'bold 22px sans-serif', '#e8d9b0');

  ctx.fillStyle = '#f0e6c8';
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`You have ${barks} Barks.`, logicalWidth / 2, bannerY + bannerBoardH + 8);

  // Item cards, in a grid.
  BARKS_SHOP_ITEMS.forEach((item, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const cardX = panelX + 24 + col * (cardWidth + cardGap);
    const cardY = gridTop + row * (cardHeight + cardGap);
    const owned = isBarksItemUnlocked(item.key);
    const affordable = barks >= item.cost;

    uiRoundRect(ctx, cardX, cardY, cardWidth, cardHeight, 8);
    ctx.fillStyle = '#1a1e26';
    ctx.fill();
    uiButtonBevel(ctx, cardX, cardY, cardWidth, cardHeight, 8);
    ctx.strokeStyle = owned ? '#6ba33f' : '#3a4050';
    ctx.lineWidth = owned ? 2 : 1;
    uiRoundRect(ctx, cardX, cardY, cardWidth, cardHeight, 8);
    ctx.stroke();

    // A small inset "item slot" window for the icon, same visual language
    // as a real shop UI's item-icon frame.
    const iconBoxY = cardY + 10;
    const iconBoxH = 64;
    ctx.save();
    uiRoundRect(ctx, cardX + 10, iconBoxY, cardWidth - 20, iconBoxH, 6);
    ctx.clip();
    ctx.fillStyle = '#242a34';
    ctx.fillRect(cardX + 10, iconBoxY, cardWidth - 20, iconBoxH);
    drawBarksShopItemIcon(ctx, item.key, cardX + cardWidth / 2, iconBoxY + iconBoxH / 2, 48);
    ctx.restore();

    ctx.fillStyle = '#f0f0f0';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(item.name, cardX + cardWidth / 2, iconBoxY + iconBoxH + 10);

    ctx.font = '11px sans-serif';
    const lines = uiWrapText(ctx, item.description, cardWidth - 20);
    uiDrawTextLines(ctx, lines.slice(0, 3), cardX + 10, iconBoxY + iconBoxH + 28, 13, '#9aa0ac', '11px sans-serif');

    const buttonWidth = cardWidth - 24;
    const buttonHeight = 32;
    const buttonX = cardX + 12;
    const buttonY = cardY + cardHeight - buttonHeight - 12;
    const regionId = `barksshop:buy:${item.key}`;
    uiDrawButton(ctx, {
      x: buttonX,
      y: buttonY,
      w: buttonWidth,
      h: buttonHeight,
      // Barks, not cash — spelled out rather than "$" (direct follow-up
      // fix, prompted by adding a second cash-costing item, Booming
      // Bananas, to this same screen: a "$" here read as its real $25
      // cash cost instead of this card's actual Barks price).
      label: owned ? 'Owned' : `Buy — ${item.cost} Barks`,
      state: owned || !affordable ? 'disabled' : 'accent',
      hovered: Boolean(hoverRegion) && hoverRegion.id === regionId,
    });
    if (!owned) uiRegisterRegion(regionId, buttonX, buttonY, buttonWidth, buttonHeight, { item });
  });

  const backWidth = Math.min(300, logicalWidth - 40);
  const backY = panelY + panelHeight + 20;
  const backX = logicalWidth / 2 - backWidth / 2;
  uiDrawButton(ctx, {
    x: backX,
    y: backY,
    w: backWidth,
    h: 36,
    label: '← Back to Menu',
    state: 'default',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'barksshop:menu',
  });
  uiRegisterRegion('barksshop:menu', backX, backY, backWidth, 36, {});

  drawMenuTooltip(ctx);
}

// The map editor (gameState === 'editor': draw/save/export/import a
// custom map) used to live here — removed per direct request, along with
// its localStorage persistence and the custom-map branch of map-select's
// listAllMaps(). Deep Forest/Marshland and the menu/mode-select screens
// above are untouched.

function renderUI(ctx) {
  uiBeginFrame();

  ctx.fillStyle = '#12161c';
  ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
  drawUIPanelGrain(ctx, panelX, panelY, panelWidth, panelHeight, '#12161c');
  ctx.strokeStyle = '#2a2f3a';
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (layoutMode === 'side') {
    ctx.moveTo(panelX + 0.5, panelY);
    ctx.lineTo(panelX + 0.5, panelY + panelHeight);
  } else {
    ctx.moveTo(panelX, panelY + 0.5);
    ctx.lineTo(panelX + panelWidth, panelY + 0.5);
  }
  ctx.stroke();

  const contentX = panelX + PANEL_PADDING;
  const contentWidth = panelWidth - PANEL_PADDING * 2;

  let y = panelY + PANEL_PADDING;

  // Small, low-profile — a nice-to-have, not worth eating much of the
  // panel's height budget.
  uiDrawButton(ctx, {
    x: contentX,
    y,
    w: contentWidth,
    h: 20,
    // Shows which map is being played alongside the mode — the mode name
    // alone was already here; the map name was only ever visible back on
    // the map-select screen before this, with nothing in the actual
    // in-game HUD naming it.
    label: `← Menu (${getActiveMap().name} · ${currentMode ? currentMode.name : ''})`,
    state: 'default',
    hovered: Boolean(hoverRegion) && hoverRegion.id === 'menu-return',
  });
  uiRegisterRegion('menu-return', contentX, y, contentWidth, 20, {});
  y += 26;

  y = renderShopSection(ctx, contentX, contentWidth, y);
  y = renderSelectedTowerSection(ctx, contentX, contentWidth, y);
  if (currentMode && currentMode.sandbox) {
    y = renderSandboxSpawnSection(ctx, contentX, contentWidth, y);
  } else {
    y = renderWaveSection(ctx, contentX, contentWidth, y);
  }
  renderBarksAbilitiesSection(ctx, contentX, contentWidth, y);

  const tooltipRegion = getActiveTooltipRegion();
  if (tooltipRegion) {
    const lines = getTooltipLines(tooltipRegion);
    if (lines.length) {
      uiDrawTooltip(
        ctx,
        tooltipRegion.x + tooltipRegion.w / 2,
        tooltipRegion.y,
        lines,
        logicalWidth,
        logicalHeight
      );
    }
  }
}

// Builds the hover/hold tooltip content for a panel region. Shown for every
// upgrade tier — including locked and path-locked ones — so hovering/
// holding a future upgrade is a legitimate way to preview it before it's
// reachable, not just a convenience for the next-in-line tier.
function getTooltipLines(region) {
  if (region.id.startsWith('shop:')) {
    const item = region.data;
    if (TOWER_TYPES[item.typeKey].consumable) {
      const { damage, range } = TOWER_TYPES[item.typeKey].baseStats;
      return [
        item.name,
        `$${getShopItemCost(item)} — place on open ground`,
        `One-time use: explodes after ${BOOMING_BANANAS_FUSE_SECONDS}s for ${damage} damage in a ${range}px radius.`,
      ];
    }
    return [item.name, `$${getShopItemCost(item)} — place on open ground`];
  }

  if (region.id === 'prodigy-upgrade') {
    const option = region.data;
    return [
      `Become ${option.name}`,
      `$${option.cost} — replaces this tower in place with its ultimate form.`,
    ];
  }

  if (region.id.startsWith('upgrade:')) {
    const { upgrade, bought, isLockedOut } = region.data;
    ctx.font = '12px sans-serif';
    const lines = [upgrade.name, bought ? 'Owned' : `$${upgrade.cost}`];
    lines.push(...uiWrapText(ctx, upgrade.description, 220));
    if (isLockedOut) lines.push('Locked — a different path was chosen.');
    return lines;
  }

  if (region.id === 'next-round') {
    return region.data.waveInProgress ? ['Wait for the current wave to clear.'] : ['Start the next wave.'];
  }

  if (region.id.startsWith('speed:')) return [`${region.data.speed}x simulation speed.`];

  if (region.id === 'auto-continue-toggle') {
    return [
      autoContinue ? 'Auto-Continue is on.' : 'Auto-Continue is off.',
      'When on, the next round starts itself as soon as the current wave fully clears.',
    ];
  }

  if (region.id === 'sell-tower') {
    return [`Sell this tower for $${region.data.refund}`, `(${Math.round(SELL_REFUND_RATE * 100)}% of what was spent on it)`];
  }

  if (region.id === 'cleanse-tower') {
    return ['Resets this tower’s rot clock to fresh.', 'Restores any decayed damage/range.'];
  }

  if (region.id === 'menu-return') return ['Back to the main menu.'];

  if (region.id.startsWith('spawn:')) {
    return [region.data.name, 'Click to spawn one.'];
  }

  if (region.id.startsWith('mode:')) {
    if (region.id === 'mode:back') return ['Back to map selection.'];
    const mode = GAME_MODES[region.data.modeKey];
    return [mode.name, ...uiWrapText(ctx, mode.description, 260)];
  }

  if (region.id.startsWith('alchemy:mode:')) {
    const mode = GAME_MODES[region.data.modeKey];
    return [mode.name, ...uiWrapText(ctx, mode.description, 260)];
  }
  if (region.id === 'alchemy:back') return ['Back to town.'];

  if (region.id.startsWith('mapselect:')) {
    if (region.id === 'mapselect:back') return [selectedAlchemyModeKey ? 'Back to Alchemy.' : 'Back to the main menu.'];
    if (region.id === 'mapselect:prev') return ['Previous map.'];
    if (region.id === 'mapselect:next') return ['Next map.'];
    const map = region.data.map;
    return [map.name, map.builtin ? 'Built-in map' : 'Custom map'];
  }

  if (region.id === 'start:play') return ['Pick a map, then a mode.', 'Every mode, including Sandbox and Horde.'];
  if (region.id === 'start:alchemy') return ['???'];
  if (region.id === 'start:adventure') return ['Browse the special event stages.'];
  if (region.id === 'eventselect:hollow') return ['A single run to round 50 — The Hollow Crow awaits.'];
  if (region.id === 'eventselect:blizzard') return ['A single run to round 50 — the Woolly Mammoth awaits.'];
  if (region.id === 'eventselect:menu') return ['Back to town.'];
  if (region.id === 'start:worldMap') return ['Open the World Map.', 'Pick a biome, then start a run.'];
  if (region.id === 'worldmap:back') return ['Back to town.'];
  if (region.id === 'worldmap:events') return ['Browse the special event stages.', 'Featured now: The Blizzard Event.'];
  if (region.id.startsWith('worldmap:play:')) {
    const map = region.data.map;
    const difficulty = getMapDifficultyLabel(map.terrain);
    return [map.name, `${difficulty.label} difficulty`, 'Click to pick a mode.'];
  }
  if (region.id === 'hollowsplash:play') return ['Begin the run at round 1.'];
  if (region.id === 'hollowsplash:menu') return ['Back to the main menu.'];
  if (region.id === 'gameover:menu') return ['Back to the main menu.'];
  if (region.id === 'stagecomplete:menu') return ['Back to the main menu.'];
  if (region.id === 'start:barksShop') return ['Spend Barks on permanent unlocks.'];
  if (region.id === 'barksshop:menu') return ['Back to the main menu.'];
  if (region.id.startsWith('barksshop:buy:')) {
    const item = region.data.item;
    return [item.name, `${item.cost} Barks`, ...uiWrapText(ctx, item.description, 220)];
  }

  if (region.id === 'ability:pesticide') {
    const cooldownRounds = getPesticideCooldownRoundsRemaining();
    return cooldownRounds > 0
      ? [`Recharging — ${cooldownRounds} round${cooldownRounds === 1 ? '' : 's'} left.`]
      : [`Deals ${PESTICIDE_DAMAGE} damage to every enemy on the board.`, `Then a ${PESTICIDE_COOLDOWN_ROUNDS}-round cooldown.`];
  }

  if (region.id === 'ability:fertilizer') {
    if (fertilizerTargeting) return ['Click a placed tower to apply it (or click elsewhere to cancel).'];
    const cooldownRounds = getFertilizerCooldownRoundsRemaining();
    return cooldownRounds > 0
      ? [`Recharging — ${cooldownRounds} round${cooldownRounds === 1 ? '' : 's'} left.`]
      : [
          'Click, then click a placed tower:',
          `+25% attack speed for ${FERTILIZER_DURATION_ROUNDS} rounds.`,
          `Then a ${FERTILIZER_COOLDOWN_ROUNDS}-round cooldown.`,
        ];
  }

  return [];
}

// Resolves a click/tap on a panel region into a game-state change. Shared by
// the mouse click handler and the touch "quick tap" path below.
function activateRegion(region) {
  if (region.id.startsWith('shop:')) {
    const item = region.data;
    selectedShopItem = selectedShopItem === item ? null : item;
    fertilizerTargeting = false; // mutually exclusive targeting modes
    return;
  }

  if (region.id === 'prodigy-upgrade') {
    if (!selectedTower) return;
    // Re-validated here, not just trusted from the button's own render —
    // the option is live (another tower could grab the last singleton-cap
    // slot, or this exact tower could already have stopped qualifying)
    // between the frame that drew the button and the click landing on it.
    const option = getProdigyOption(selectedTower);
    if (!option || !canAfford(option.cost)) return;
    if (!towers.includes(selectedTower)) return;

    // Direct request: becoming a Prodigy destroys every OTHER tower of the
    // same base type still on the field (e.g. every other Sunflower, the
    // moment this one becomes The Sunlit Conductor) — a real tradeoff for
    // the upgrade's power, not a free lateral move. Same no-refund,
    // confirm-first treatment as Mushroom's Neurological upgrade above
    // (same destroyTowers() helper and visual effect too), and skipped
    // entirely when there's nothing else of that type to lose.
    const sameTypeVictims = getOtherTowersOfSameType(selectedTower);
    if (sameTypeVictims.length > 0) {
      const baseName = TOWER_TYPES[selectedTower.type].name;
      const confirmed = confirm(
        `Becoming ${option.name} will destroy ${sameTypeVictims.length} other ${baseName}(s) on the field. No refund. Continue?`
      );
      if (!confirmed) return;
    }

    // Transforms the tower in place: a brand-new Prodigy tower (clean
    // defaults for every upgrade-effect field — none of the old tower's
    // path effects carry over, it's a genuinely different tower, not a
    // 4th tier bolted onto the old one) at the exact same spot, with
    // everything ever spent on the old tower plus this upgrade's own cost
    // folded into its moneySpent — so selling it afterward refunds a fair
    // share of the whole investment, not just this last step.
    const prodigy = createTower(option.typeKey);
    prodigy.x = selectedTower.x;
    prodigy.y = selectedTower.y;
    // Inherits the base tower's own HOME spot, not just its current
    // (possibly wandered-away-from-home) position — same "same slot/
    // investment" spirit moneySpent carrying over already has.
    prodigy.homeX = selectedTower.homeX ?? selectedTower.x;
    prodigy.homeY = selectedTower.homeY ?? selectedTower.y;
    prodigy.moneySpent = selectedTower.moneySpent + option.cost;

    if (sameTypeVictims.length > 0) destroyTowers(sameTypeVictims);
    // destroyTowers() (when it ran) just reassigned `towers` to a filtered
    // copy — selectedTower itself is never in that filter, so it's still
    // in the new array, just possibly at a different index than before.
    towers[towers.indexOf(selectedTower)] = prodigy;
    selectedTower = prodigy;
    money -= option.cost;
    return;
  }

  if (region.id.startsWith('upgrade:')) {
    const { pathIndex, upgrade, isNextInLine } = region.data;
    if (!isNextInLine || !selectedTower) return;
    if (!canAfford(upgrade.cost)) return;

    // Neurological's one-time tower-consumption (consumeTowersInRange,
    // below) needs explicit confirmation before committing — there's no
    // refund or undo once it's done, so it must never happen silently.
    // Skipped when nothing is actually in range to consume, so an empty
    // board isn't bothered with a pointless prompt.
    if (upgrade.effects.consumeTowersInRange) {
      const victims = getTowersInRange(selectedTower);
      if (victims.length > 0) {
        const confirmed = confirm(
          `This will instantly destroy ${victims.length} other tower(s) in range. No refund. Continue?`
        );
        if (!confirmed) return;
      }
    }

    // Alchemy's "Rotting" mode: un-rot BEFORE the upgrade's own effects
    // apply, so a damageMultiplier etc. lands on this tower's clean
    // baseline stats rather than its currently-decayed ones — the new,
    // post-upgrade numbers become the new clean baseline. A harmless
    // no-op outside Rotting mode (touchTowerRot() needs no mode check of
    // its own — see its own comment).
    touchTowerRot(selectedTower);
    if (purchaseUpgrade(selectedTower, pathIndex)) {
      money -= upgrade.cost;
      selectedTower.moneySpent += upgrade.cost;
      if (upgrade.effects.consumeTowersInRange) consumeTowersInRange(selectedTower);
    }
    return;
  }

  if (region.id === 'sell-tower') {
    if (!selectedTower) return;
    money += region.data.refund;
    towers = towers.filter((tower) => tower !== selectedTower);
    selectedTower = null;
    return;
  }

  if (region.id === 'cleanse-tower') {
    if (!selectedTower) return;
    if (!canAfford(CLEANSE_COST)) return;
    money -= CLEANSE_COST;
    touchTowerRot(selectedTower);
    return;
  }

  if (region.id === 'next-round') {
    if (region.data.waveInProgress) return;
    startNextRound();
    return;
  }

  if (region.id === 'auto-continue-toggle') {
    autoContinue = !autoContinue;
    return;
  }

  if (region.id === 'menu-return') {
    gameState = 'menu';
    return;
  }

  if (region.id.startsWith('spawn:')) {
    const entry = getSpawnEntryForEnemyKey(region.data.key);
    if (entry) spawnSingleEnemy(entry);
    return;
  }

  if (region.id === 'mode:back') {
    gameState = 'mapSelect';
    return;
  }
  if (region.id.startsWith('mode:')) {
    startGame(region.data.modeKey);
    return;
  }

  if (region.id === 'start:play') {
    gameState = 'mapSelect';
    return;
  }

  if (region.id === 'start:alchemy') {
    gameState = 'alchemy';
    return;
  }

  if (region.id === 'alchemy:back') {
    selectedAlchemyModeKey = null;
    gameState = 'menu';
    return;
  }

  if (region.id.startsWith('alchemy:mode:')) {
    selectedAlchemyModeKey = region.data.modeKey;
    gameState = 'mapSelect';
    return;
  }

  if (region.id === 'start:adventure') {
    // Now opens the event-select screen (two parallel event stages)
    // instead of jumping straight to a single splash screen.
    gameState = 'eventSelect';
    return;
  }

  if (region.id === 'eventselect:hollow') {
    hollowSplashTime = 0;
    gameState = 'hollowSplash';
    return;
  }

  if (region.id === 'eventselect:blizzard') {
    blizzardSplashTime = 0;
    gameState = 'blizzardSplash';
    return;
  }

  if (region.id === 'eventselect:menu') {
    gameState = 'menu';
    return;
  }

  if (region.id === 'hollowsplash:play') {
    selectedMap = MAP_TYPES.theHollowEvent;
    startGame('adventure');
    return;
  }

  if (region.id === 'hollowsplash:menu') {
    // Back returns to the event list it came from, not past it to town.
    gameState = 'eventSelect';
    return;
  }

  if (region.id === 'blizzardsplash:play') {
    selectedMap = MAP_TYPES.theBlizzardEvent;
    startGame('blizzard');
    return;
  }

  if (region.id === 'blizzardsplash:menu') {
    gameState = 'eventSelect';
    return;
  }

  if (region.id === 'gameover:menu') {
    gameState = 'menu';
    return;
  }

  if (region.id === 'stagecomplete:menu') {
    gameState = 'menu';
    return;
  }

  if (region.id === 'start:barksShop') {
    gameState = 'barksShop';
    return;
  }

  if (region.id === 'barksshop:menu') {
    gameState = 'menu';
    return;
  }

  if (region.id.startsWith('barksshop:buy:')) {
    purchaseBarksItem(region.data.item.key);
    return;
  }

  if (region.id === 'ability:pesticide') {
    activatePesticide();
    return;
  }

  if (region.id === 'ability:fertilizer') {
    if (!canActivateFertilizer()) return;
    fertilizerTargeting = !fertilizerTargeting; // click again to cancel
    if (fertilizerTargeting) selectedShopItem = null; // mutually exclusive targeting modes
    return;
  }

  if (region.id === 'start:worldMap') {
    gameState = 'worldMap';
    return;
  }

  if (region.id === 'worldmap:back') {
    gameState = 'menu';
    return;
  }

  if (region.id.startsWith('worldmap:play:')) {
    selectedMap = region.data.map;
    // The World Map is a 2nd, independent route into map-select — never
    // the Alchemy one (see 'alchemy:mode:' above), so any pending Alchemy
    // pick left over from an earlier, abandoned visit to that screen is
    // dropped here rather than surprise-launching a modifier mode the
    // player never confirmed through this route.
    selectedAlchemyModeKey = null;
    gameState = 'modeSelect';
    return;
  }

  if (region.id === 'worldmap:events') {
    gameState = 'eventSelect';
    return;
  }

  if (region.id === 'mapselect:back') {
    // Mid-Alchemy-flow (a pending modifier picked, not yet consumed by a
    // map pick below), Back returns to the Alchemy screen itself — so the
    // player can pick a different modifier — rather than past it straight
    // to Town, same "back returns to where this sub-flow started, not all
    // the way out" treatment eventselect:menu/hollowsplash:menu already
    // give their own sub-flows.
    gameState = selectedAlchemyModeKey ? 'alchemy' : 'menu';
    selectedAlchemyModeKey = null;
    return;
  }
  if (region.id === 'mapselect:prev') {
    mapCarouselIndex -= 1; // wraps/clamps back into range at the top of renderMapSelect()
    return;
  }
  if (region.id === 'mapselect:next') {
    mapCarouselIndex += 1;
    return;
  }
  if (region.id.startsWith('mapselect:')) {
    selectedMap = region.data.map;
    // Alchemy follow-up: a pending modifier pick (see 'alchemy:mode:'
    // above) skips the ordinary 'modeSelect' screen entirely — the mode's
    // already decided, this map click is the last thing needed to start
    // the run. Consumed (cleared) the instant it's used, so it can't leak
    // into a later, unrelated map pick.
    if (selectedAlchemyModeKey) {
      const alchemyModeKey = selectedAlchemyModeKey;
      selectedAlchemyModeKey = null;
      startGame(alchemyModeKey);
    } else {
      gameState = 'modeSelect';
    }
    return;
  }

  if (region.id.startsWith('speed:')) {
    gameSpeed = region.data.speed;
  }
}

function getCanvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (logicalWidth / rect.width),
    y: (event.clientY - rect.top) * (logicalHeight / rect.height),
  };
}

function findTowerAt(x, y) {
  let closest = null;
  let closestDist = Infinity;

  towers.forEach((tower) => {
    const hitRadius = Math.max(getTowerVisualSize(tower), MIN_SELECT_RADIUS);
    const dist = Math.hypot(tower.x - x, tower.y - y);
    if (dist <= hitRadius && dist < closestDist) {
      closest = tower;
      closestDist = dist;
    }
  });

  return closest;
}

// World-area tap handling (placement/tower-select) — shared by the
// mouse click handler and the touch "quick tap" path below. Only called for
// points inside the game world; panel taps go through activateRegion()
// instead (see the click/touch handlers).
function handleCanvasTap(x, y) {
  if (fertilizerTargeting) {
    // Any world click resolves targeting mode, whether or not it actually
    // landed on a tower — clicking empty ground is how the player backs
    // out without applying it to anything, same as there being no
    // confirm/cancel button pair for this.
    const targetTower = findTowerAt(x, y);
    if (targetTower) applyFertilizer(targetTower);
    fertilizerTargeting = false;
    return;
  }

  if (selectedShopItem) {
    const cost = getShopItemCost(selectedShopItem);
    if (!canAfford(cost)) return;
    if (isPointOnPath(x, y, PLACEMENT_PATH_MARGIN)) return;
    if (isPointInMagmaPool(x, y)) return;
    // Open-field rework: obstacles (Deep Forest's fallen logs) and the
    // goal structure itself are both off-limits for placement — same
    // "towers can't be placed on top of them" rule the follow-up request
    // stated for every map's obstacle type, plus the goal structure for
    // the same reason magma pools/the old path itself were already
    // off-limits. Both are no-ops (MAP_OBSTACLES empty, MAP_GOAL null) on
    // every map before this conversion.
    //
    // Island placement follow-up #2 (relayed from the peer session):
    // "ANY existing non-water terrain object should be valid placement
    // ground for a non-water-type tower, not just the 5 dedicated
    // islands — this includes the rafts/driftwood (Whirlpool) and
    // ruins/sand/dune terrain (Deep Sea)." Obstacles now count as valid
    // ground on those 2 maps specifically (isOnValidTowerGround() below
    // already allows them there), so this exclusion is skipped exactly
    // there; every other map keeps obstacles fully off-limits, unchanged.
    // The goal structure itself is deliberately left OUT of that
    // widening (this assistant's own call, per the request's own "use
    // your own judgment") — it's already covered by the universal,
    // map-agnostic isPointInGoal() rule below, same as every other map,
    // and carving out a map-specific exception there would be a bigger,
    // less consistent change than this request asked for.
    if (isPointInObstacle(x, y, PLACEMENT_PATH_MARGIN) && !MAP_REQUIRES_LAND_PLACEMENT) return;
    if (isPointInGoal(x, y, PLACEMENT_PATH_MARGIN)) return;
    if (isTowerPlacementBlocked(x, y, selectedShopItem.typeKey)) return;
    if (!isOnValidTowerGround(x, y, selectedShopItem.typeKey)) return;

    const tower = createTower(selectedShopItem.typeKey);
    tower.x = x;
    tower.y = y;
    // Open-field rework follow-up: the exact tile the player placed this
    // tower at, independent of tower.x/y once it starts wandering —
    // getTowerMovementTarget() sends it walking back here once a wave
    // fully clears, and isTowerPlacementBlocked() below blocks new
    // placements against this spot even while the tower itself is
    // currently standing somewhere else. Equal to tower.x/y here and
    // forever after on every map that doesn't move its towers.
    tower.homeX = x;
    tower.homeY = y;
    tower.moneySpent = cost; // tracked for the Sell button's refund — see getSellRefund()
    // Alchemy's "Rotting" mode: a freshly-placed tower starts its rot
    // clock at the current round, not createTower()'s own default 0 —
    // without this, a tower placed on, say, round 5 would read as
    // already 5 rounds idle the instant it's planted. touchTowerRot()'s
    // own baseline-restore is a no-op here (nothing to restore from yet),
    // so this only needs the clock-reset half.
    touchTowerRot(tower);
    towers.push(tower);
    money -= cost;

    selectedTower = tower; // jump straight to managing the tower just bought
    return;
  }

  // Not placing — select/switch/deselect a tower.
  const clicked = findTowerAt(x, y);
  selectedTower = clicked === selectedTower ? null : clicked;
}

canvas.addEventListener('mousemove', (event) => {
  const point = getCanvasPoint(event);
  mouseX = point.x;
  mouseY = point.y;

  // On the full-screen menu states, the whole canvas is UI — there's no
  // "world" to exclude.
  hoverRegion = MENU_STATES.has(gameState) || !isWorldPoint(point.x, point.y) ? uiHitTest(point.x, point.y) : null;
});

canvas.addEventListener('mouseleave', () => {
  mouseX = null;
  mouseY = null;
  hoverRegion = null;
});

canvas.addEventListener('click', (event) => {
  const { x, y } = getCanvasPoint(event);

  if (MENU_STATES.has(gameState)) {
    const region = uiHitTest(x, y);
    if (region) activateRegion(region);
    return;
  }
  if (isWorldPoint(x, y)) {
    handleCanvasTap(x, y);
    return;
  }
  const region = uiHitTest(x, y);
  if (region) activateRegion(region);
});

// Mouse wheel over the map-select carousel steps through the list one map
// at a time — desktop convenience alongside the arrow buttons (which do
// the same thing and work everywhere, including touch). Deliberately
// listens anywhere on the mapSelect screen, not just while hovering the
// card itself, since there's nothing else on that screen a wheel could
// plausibly mean. { passive: false } + preventDefault so the browser
// doesn't also try to scroll/zoom the page on a wheel/trackpad gesture.
canvas.addEventListener(
  'wheel',
  (event) => {
    if (gameState !== 'mapSelect') return;
    event.preventDefault();
    mapCarouselIndex += event.deltaY > 0 ? 1 : -1;
  },
  { passive: false }
);

// Touch equivalent of mouse hover + click. There's no mousemove-before-tap
// on touch, so hover doesn't apply — instead, a press-and-hold on a panel
// region shows its tooltip (same content a mouse hover would show) without
// triggering its action; releasing early (a normal quick tap) triggers the
// action and never shows a tooltip. Dragging past a small threshold cancels
// the hold outright (and triggers nothing), so scrolling/dragging the page
// doesn't accidentally fire a button. World-area touches are unaffected —
// they act immediately on touchstart, same as before.
let touchHold = null;
const TOUCH_HOLD_MS = 450;
const TOUCH_MOVE_CANCEL_PX = 12;

function updateTouchHold() {
  if (touchHold && !touchHold.tooltipShown && performance.now() - touchHold.startTime >= TOUCH_HOLD_MS) {
    touchHold.tooltipShown = true;
  }
}

function getActiveTooltipRegion() {
  if (hoverRegion) return hoverRegion;
  if (touchHold && touchHold.tooltipShown) return touchHold.region;
  return null;
}

canvas.addEventListener(
  'touchstart',
  (event) => {
    event.preventDefault();
    const touch = event.touches[0];
    if (!touch) return;
    const { x, y } = getCanvasPoint(touch);

    if (MENU_STATES.has(gameState) || !isWorldPoint(x, y)) {
      const region = uiHitTest(x, y);
      if (region) {
        touchHold = { region, startX: x, startY: y, startTime: performance.now(), tooltipShown: false };
        return;
      }
      if (MENU_STATES.has(gameState)) return; // full-screen menus have no world fallback to tap into
    }

    handleCanvasTap(x, y);
  },
  { passive: false }
);

canvas.addEventListener(
  'touchmove',
  (event) => {
    const touch = event.touches[0];
    if (!touch) return;
    const { x, y } = getCanvasPoint(touch);

    if (!touchHold) return;
    if (Math.hypot(x - touchHold.startX, y - touchHold.startY) > TOUCH_MOVE_CANCEL_PX) {
      touchHold = null; // dragged away — cancel outright, no tooltip, no action
    }
  },
  { passive: true }
);

canvas.addEventListener(
  'touchend',
  () => {
    if (!touchHold) return;
    const held = touchHold;
    touchHold = null;
    if (!held.tooltipShown) activateRegion(held.region); // released before the hold threshold — a tap
  },
  { passive: true }
);

// Scales how much simulated time each real frame adds to the fixed-step
// accumulator below — covers enemy movement, attack cooldowns, every
// DoT/puddle/orbit tick, everything, since they all run through update().
// The 4 selectable stops for the speed control in renderWaveSection.
const SPEED_OPTIONS = [1, 2, 3, 4];
let gameSpeed = 1;

// When on, starts the next round itself the instant the current wave
// fully clears, instead of waiting for a manual Next Round click. Not
// reset by startGame(), so the preference carries across a "Back to Menu"
// and a fresh game — update()'s own check still guards against Sandbox
// (no rounds to auto-advance there) in case it was left on from an
// earlier real-mode game.
let autoContinue = false;

// Shared by the manual Next Round button and auto-continue below, so the
// two can never drift apart on what "starting the next round" means.
function startNextRound() {
  round += 1;
  beginAlchemyRound();
  currentWave = applyModeToWaveComposition(generateWave(round));
  spawnWave(currentWave);
}

// Horde Mode: no "wave" to clear and no Next Round button (see
// renderWaveSection) — enemies are meant to never stop coming. Counts down
// in update() below; when it hits zero, the batch just started has
// finished *spawning* (not necessarily dying), so the next one begins
// immediately — see spawnWaveAdditive()'s own doc comment in enemies.js for
// how the handoff stays seamless instead of bursty.
let hordeSpawnTimer = 0;

// Reuses generateWave()'s existing round-indexed count/health curve as the
// baseline and doubles the regular (non-boss) enemy count on top of it —
// "2x more enemies" read as the normal wave-size curve, not a doubled
// boss (a boss round still spawns exactly one boss; doubling a unique boss
// didn't seem like the intent). `round` is reused as Horde's own ongoing
// counter — same variable, same "Round: N" display in the Wave panel the
// other modes already use — incremented once per batch below, even though
// there's no discrete "round boundary" to wait at in Horde Mode.
const HORDE_COUNT_MULTIPLIER = 2;

function startHordeBatch() {
  const scaled = applyModeToWaveComposition(generateWave(round)).map((entry) => ({
    ...entry,
    count: entry.isBoss ? entry.count : entry.count * HORDE_COUNT_MULTIPLIER,
  }));
  currentWave = scaled; // the Wave panel's composition readout stays accurate
  hordeSpawnTimer = spawnWaveAdditive(scaled);
}

// Fixed-timestep accumulator: the simulation always advances in constant
// FIXED_DT slices, however ragged the display's actual frame times are —
// so outcomes depend on how much time passed, not on framerate/timing
// jitter. gameSpeed scales how much simulated time each real frame adds to
// the accumulator, not the size of a slice, so ticks stay the same length
// at 1x and 2x (2x just runs roughly twice as many of them per frame).
// frameTime is clamped so a long tab-background pause doesn't force a
// huge catch-up burst of ticks once the tab is foregrounded again.
const FIXED_DT = 1 / 60;
const MAX_FRAME_TIME = 0.25;
let lastTime = 0;
let accumulator = 0;

function loop(timestamp) {
  const frameTime = lastTime ? Math.min((timestamp - lastTime) / 1000, MAX_FRAME_TIME) : 0;
  lastTime = timestamp;

  // Nothing to simulate on the menu — time simply doesn't accumulate while
  // it's up, same as the game being paused. The menu's own trophy-trail
  // animation is purely cosmetic and runs on real elapsed time instead,
  // independent of this accumulator.
  if (gameState === 'playing') {
    accumulator += frameTime * gameSpeed;
    while (accumulator >= FIXED_DT) {
      update(FIXED_DT);
      accumulator -= FIXED_DT;
    }
  } else if (gameState === 'menu') {
    menuGlowTime += frameTime;
    if (menuTrophyEnemies) updateMenuTrophyEnemies(frameTime);
  } else if (gameState === 'hollowSplash') {
    // The splash's own glow pulses/ember drift (see renderHollowSplash)
    // are cosmetic only, so — same as the menu trophy trail above — this
    // runs on real elapsed time rather than the fixed-step accumulator.
    hollowSplashTime += frameTime;
  } else if (gameState === 'blizzardSplash') {
    blizzardSplashTime += frameTime;
  }

  render();

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
