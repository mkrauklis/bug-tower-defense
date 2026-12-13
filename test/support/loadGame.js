// Loads the game's plain <script>-tag source files (no modules, no build
// step) into a fresh Node `vm` context per call, so each test starts from
// a clean slate — same as reloading the page in a browser.
//
// The game files declare everything as top-level `const`/`function` at
// script scope, exactly like multiple <script> tags sharing one global
// scope in a browser. Node's vm module gives scripts run in the same
// context that same shared top-level scope, so we run the files in their
// real load order (matching index.html) and then pull out the names tests
// need via one more snippet run in that same context.
//
// Mutable bindings some tests need to observe (e.g. enemies.js's internal
// `activeEnemies`, which gets reassigned by spawnWave/updateEnemies) are
// exposed as getter functions rather than copied once, so callers always
// see the current value instead of a stale snapshot.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const GAME_ROOT = path.join(__dirname, '..', '..');
// random.js needs to come before towers.js now that purchaseUpgrade's root-
// trap placement (Rose's Root Path) calls the shared random() — matches
// the real index.html load order, and random.js itself only needs
// location/URLSearchParams (stubbed below), not anything from later files.
const LOAD_ORDER = ['js/random.js', 'js/towers.js', 'js/map.js', 'js/enemies.js'];

function loadGameContext() {
  const context = { console, Math, Object, location: { search: '' }, URLSearchParams };
  vm.createContext(context);

  LOAD_ORDER.forEach((file) => {
    const code = fs.readFileSync(path.join(GAME_ROOT, file), 'utf8');
    vm.runInContext(code, context, { filename: file });
  });

  vm.runInContext(
    `
    globalThis.__exports = {
      TOWER_TYPES, createTower, getAvailableUpgrade, purchaseUpgrade,
      // Water rework (direct request: "get rid of all the enemies and
      // replace them with the water, like water TD") — every old biome
      // roster (FOREST_ROSTER/MARSH_ROSTER/etc.) is gone, replaced by a
      // single TIDE_ROSTER; the armored-beetle/millipede-trail/hop-cycle
      // side systems that only existed to serve those rosters are gone
      // too, along with their own exports below.
      MAP_ROSTERS, TIDE_ROSTER, getActiveRoster,
      BOSS_INTERVAL, BASE_SPEED,
      isBossRound, getBossForRound, getUnlockedEnemyTypes, getRoundScaling,
      getTotalWaveSize,
      generateWave, spawnWave, updateEnemies, getLastLeakedEnemies, eatRandomEligibleEnemy,
      findNearestEnemyInRange, damageEnemy, applyBurn, applySlow, applyFreeze, getEnemiesInRadius,
      // Banana Plant follow-up (relayed from the peer session): lets a
      // test drive the actual root/armor-shred/pollen-cloud mechanics
      // directly, same convention as applyBurn/applySlow/applyFreeze above.
      applyRoot, applyArmorShred, applyPollenCloud,
      getAllSpawnableEnemyKeys, getSpawnEntryForEnemyKey, spawnSingleEnemy,
      MAP_PATH_WAYPOINTS, MAP_PATH_WIDTH, isPointOnPath, isPointInMagmaPool,
      // A getter, not a plain binding — MAP_PATHS (like activeEnemies
      // below) is reassigned by setActiveMap(), so a plain destructured
      // export here would snapshot it at module-load time and go stale
      // the moment a test switches maps.
      getMapPaths: () => MAP_PATHS,
      getActiveEnemies: () => activeEnemies,
      // Hop/slither movement-animation pass: lets a test exercise the
      // real render dispatch directly (same "renderX never throws"
      // pattern already used throughout this file).
      renderEnemies,
      MAP_TYPES, getActiveMap, setActiveMap,
      PRODIGY_BASE_TYPE, turnIntoPurpleZombie,
      // New export: lets a test actually call a specific enemy's own draw
      // function against a recording ctx and inspect what it drew — added
      // for a user bug report (Olm/Texas Blind Salamander looking
      // identical in-game) where a pure data-level color check wouldn't
      // have caught the real bug (their SHAPES were identical too, not
      // just coincidentally-similar colors).
      ENEMY_DRAW_FUNCTIONS,
      // Enemy-art realism pass follow-up: some species-accurate fixes
      // (e.g. Emperor Scorpion, a boss retrofit reusing a regular
      // enemy's own art) need this to exercise/assert on the actual draw
      // function a boss key resolves to.
      BOSS_DRAW_FUNCTIONS,
      // Open-field rework (core mechanic replacement, confirmed with the
      // user as "replace it everywhere," built first on Deep Forest only):
      // lets a test exercise the actual route-building/obstacle-placement
      // functions directly, and read the "currently active map" bindings
      // these touch. Getters, not plain bindings, for the same reason
      // getMapPaths above is one — setActiveMap() reassigns all 4.
      buildOpenFieldRoute, distanceToObstacle, isPointInObstacle, isPointInGoal, renderMap, renderMapPreview,
      getIsOpenField: () => MAP_OPEN_FIELD,
      getMapGoal: () => MAP_GOAL,
      getMapObstacles: () => MAP_OBSTACLES,
      getMapSpawnEdge: () => MAP_SPAWN_EDGE,
      // Spawn-from-all-sides follow-up (Whirlpool): lets a test see the
      // full edge list createEnemyInstance (enemies.js) round-robins
      // across, instead of only the single-edge fallback above.
      getMapSpawnEdges: () => MAP_SPAWN_EDGES,
      // Island/rock placement surfaces follow-up (Whirlpool/Deep Sea):
      // lets a test read the active map's own island list/flag and the
      // actual containment check directly.
      isPointOnIsland,
      getMapIslands: () => MAP_ISLANDS,
      getMapRequiresLandPlacement: () => MAP_REQUIRES_LAND_PLACEMENT,
      TERRAIN_THEMES,
      // Archery Range reference-photo follow-up (peer-relayed): lets a
      // test read the real goal/decorative-target data and call the
      // target-drawing function directly with each face style.
      ARCHERY_TARGET, ARCHERY_DECOR, drawArcheryTarget,
    };
    `,
    context
  );

  return context.__exports;
}

// A generic "accepts anything" DOM element stub: any property read that
// wasn't explicitly set returns a callable no-op (so `.addEventListener`,
// `.appendChild`, `.getContext`, etc. all just work), and anything set is
// stored and read back normally (so `.textContent`, `.disabled`, `.width`
// behave like real properties once assigned).
function createStubElement() {
  const target = {};
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (prop === 'getBoundingClientRect') {
        return () => ({ left: 0, top: 0, width: 960, height: 640 });
      }
      return (..._args) => createStubElement();
    },
    set(obj, prop, value) {
      obj[prop] = value;
      return true;
    },
  });
}

function createDomStub() {
  const canvas = createStubElement();
  canvas.width = 960;
  canvas.height = 640;

  const elementsById = { game: canvas };

  const document = {
    getElementById(id) {
      if (!elementsById[id]) elementsById[id] = createStubElement();
      return elementsById[id];
    },
    querySelector: () => createStubElement(),
    querySelectorAll: () => [],
    createElement: () => createStubElement(),
  };

  return { document, canvas };
}

// Loads the full game, including game.js's rendering/UI-wiring code, behind
// a minimal fake DOM (above) so it can execute in Node without a real
// browser. Used for testing game.js logic (combat/projectiles, canvas-UI
// hit-testing) that lives outside the pure-data files the lighter
// loadGameContext() above covers.
const FULL_LOAD_ORDER = [
  'js/random.js',
  'js/sprites.js',
  'js/towers.js',
  'js/map.js',
  'js/wildlife.js',
  'js/enemies.js',
  'js/flood.js',
  'js/ui.js',
  'js/game.js',
];

// A minimal in-memory localStorage stand-in. Backed by a plain object a
// caller can supply and keep a reference to, so two separate
// loadFullGameContext() calls (two fresh vm contexts, standing in for two
// separate page loads) can share the same backing store to test that
// something actually persists "across sessions" — the real
// window.localStorage's whole point, which a brand-new stub object per
// call wouldn't exercise at all.
function createLocalStorageStub(store) {
  return {
    getItem: (key) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    setItem: (key, value) => {
      store[key] = String(value);
    },
    removeItem: (key) => {
      delete store[key];
    },
  };
}

// A stand-in for the browser's Image constructor — just enough for
// sprites.js's registerSprite() to run without a real browser. `.src`
// assignment is a no-op (nothing actually fetches it in Node), so
// `.complete`/`.naturalWidth` never flip true — every sprite reports as
// not-ready, same as the real game's very first frame before any image
// has finished loading. That means tests always exercise each draw
// function's own procedural fallback path, which is exactly the path
// that needs to stay correct and tested (the sprite-drawing branch itself
// is just one `ctx.drawImage` call with no logic of its own to verify).
function ImageStub() {
  this.complete = false;
  this.naturalWidth = 0;
  this.src = '';
}

function loadFullGameContext({ localStorageStore = {} } = {}) {
  const { document } = createDomStub();
  const context = {
    console,
    Math,
    Object,
    document,
    location: { search: '' },
    URLSearchParams,
    requestAnimationFrame: () => {},
    // game.js's applyLayout()/touch-hold handling reach for these — stub
    // just enough for module load + logic calls to work without a real
    // browser. window.innerWidth is wide, so tests load in the "side"
    // (not "stacked") panel layout by default.
    window: { innerWidth: 1280, addEventListener: () => {} },
    performance: { now: () => Date.now() },
    localStorage: createLocalStorageStub(localStorageStore),
    Image: ImageStub,
  };
  vm.createContext(context);

  FULL_LOAD_ORDER.forEach((file) => {
    const code = fs.readFileSync(path.join(GAME_ROOT, file), 'utf8');
    vm.runInContext(code, context, { filename: file });
  });

  vm.runInContext(
    `
    globalThis.__fullExports = {
      createTower, purchaseUpgrade, getAvailableUpgrade, TOWER_TYPES,
      damageEnemy, applyBurn, applySlow, applyFreeze, findNearestEnemyInRange, getEnemiesInRadius,
      updateTowerAttack, spawnProjectile, resolveProjectile, updateProjectiles, updateEnemies, getLastLeakedEnemies,
      eatRandomEligibleEnemy,
      getStrongestAuraFor,
      spawnFloatingText, updateFloatingTexts,
      getFloatingTexts: () => floatingTexts,
      getProjectiles: () => projectiles,
      getActiveEnemies: () => activeEnemies,
      update,
      // Deep Sea map (direct request): lets a test call the actual enemy-
      // art dispatch function directly, same "renderX never throws"
      // pattern used everywhere else in this file.
      drawEnemyShape,
      uiBeginFrame, uiRegisterRegion, uiHitTest, uiWrapText,
      // General button-polish pass + per-path upgrade-tier theming (direct
      // follow-up request, relayed from the peer session) — lets tests
      // call the actual draw code directly (uiDrawButton/uiButtonBevel/
      // renderUpgradePaths) and assert on the theming data itself
      // (getPathTheme/getTierThemeColor/mixHexColors/PATH_THEMES) rather
      // than only on indirect rendering side effects.
      uiDrawButton, uiRoundRect, uiButtonBevel,
      // Texture pass, part 5 (UI panels/backgrounds): lets a test call
      // drawUIPanelGrain()/uiDrawTooltip() directly and inspect the
      // grain layer they draw.
      drawUIPanelGrain, UI_GRAIN_SPECKS, uiDrawTooltip,
      renderUpgradePaths,
      getPathTheme, getTierThemeColor, mixHexColors, PATH_THEMES,
      getCanvasPoint, isWorldPoint, activateRegion, getTooltipLines, handleCanvasTap,
      // Island/rock placement surfaces follow-up: lets a test call the
      // actual combined placement-ground check directly.
      isOnValidTowerGround,
      isPointInMagmaPool,
      // Flood mechanic (flood.js): lets a test confirm the flood itself
      // never fills/flows into an obstacle cell, the same geometry check
      // isOnValidTowerGround above already relies on for tower placement.
      isPointInObstacle,
      renderUI, getSellRefund,
      // Side-panel scroll (direct request: "make it so you can scroll down
      // on the side bar while in any game") — lets a test drive the scroll
      // position directly and read back the clamped max, same convention
      // as every other mutable top-level binding below.
      getPanelScrollY: () => panelScrollY,
      setPanelScrollY: (value) => { panelScrollY = value; },
      getPanelScrollMax: () => panelScrollMax,
      clipRegionsToViewport,
      // Top-level \`let\`/\`const\` bindings from a vm-run classic script
      // aren't reachable off globalThis (same as a browser <script> tag),
      // so mutable state needs explicit getter/setter pairs rather than
      // plain property forwarding (which would just snapshot the value at
      // export time) or a generic globalThis-patching setState.
      getMoney: () => money,
      setMoney: (value) => { money = value; },
      getSelectedTower: () => selectedTower,
      setSelectedTower: (tower) => { selectedTower = tower; },
      getSelectedShopItem: () => selectedShopItem,
      setSelectedShopItem: (item) => { selectedShopItem = item; },
      SHOP_ITEMS, getShopItemCost, isTowerPlacementBlocked, getTowerVisualSize,
      // Booming Bananas' own Barks Shop card (direct follow-up request):
      // lets a test confirm the in-run build-shop panel's own visible-tile
      // filter actually gates it before/after the unlock, same shape as
      // isTowerPlacementBlocked above.
      getVisibleShopItems,
      // Avalanche Path (Arctic Willow's 3rd path) follow-up: lets a test
      // exercise the real tower-rendering dispatch directly, the same
      // "renderX never throws" pattern this test suite already uses
      // elsewhere, rather than only reaching individual draw functions
      // that aren't otherwise exported.
      renderTower,
      STARTING_MONEY,
      getRound: () => round,
      getGameSpeed: () => gameSpeed,
      getTowers: () => towers,
      setTowers: (value) => { towers = value; },
      findTowerAt,
      startGame, GAME_MODES,
      getGameState: () => gameState,
      getCurrentMode: () => currentMode,
      applyModeToWaveComposition,
      getAllSpawnableEnemyKeys, getSpawnEntryForEnemyKey, spawnSingleEnemy,
      getDefeatedEnemyKeys: () => [...defeatedEnemyKeys],
      recordDefeatedEnemy,
      canAfford,
      // Water rework: every old biome roster is gone, replaced by a single
      // TIDE_ROSTER (see loadGameContext's own comment above).
      MAP_ROSTERS, TIDE_ROSTER, getActiveRoster, generateWave,
      listAllMaps,
      MAP_TYPES, getActiveMap, setActiveMap,
      // TERRAIN_THEMES/renderMap are new exports (Caves' own animated
      // flowing-water path effect, a direct follow-up request) — needed
      // to actually exercise theme.renderPathEffects/renderDecor through
      // the real rendering entry point rather than just checking data.
      TERRAIN_THEMES, renderMap,
      // Pixel-grain texture pass: lets a test exercise the shared grain
      // primitive directly (its own deterministic scatter, and that
      // fillThemeBackground actually draws it) rather than only through
      // renderMap()'s own "never throws" coverage.
      buildGrainSpecks, drawGrain, GROUND_GRAIN_SPECKS, fillThemeBackground,
      // Texture pass, part 3 (foliage/rock depth shading): lets a test
      // call applyBlobShading() directly and confirm every touched decor
      // function still renders without throwing.
      applyBlobShading, drawMapTree, drawMapBush,
      // Sand Castle map (replaces every old biome's own decor/terrain):
      // lets a test exercise its own draw functions directly, same
      // "renderX never throws" pattern used throughout this file.
      drawSandCastle, renderSandCastleDecor, drawMapStarfish, drawLootPiece,
      drawDriftwood, drawSandRipple, buildSandCastleScatter, SAND_CASTLE_DECOR,
      // Real-photo terrain/decor pass (scripts/pixelate.py): lets a test
      // exercise the sprite-backed starfish draw function and the tiled
      // sand background directly, same "renderX never throws" + "falls
      // back correctly before its sprite loads" pattern as the Crab
      // tower's own fallback coverage.
      drawMapStarfishSprite, renderSandCastleBackground, SAND_CASTLE_STARFISH_SPRITE_KEYS, SAND_CASTLE_STARFISH,
      // Crab-game replacement: every other tower's own draw function
      // (Sunflower/Rose/Mushroom/Corpse Flower/Arctic Willow/Banana Plant/
      // Pine Tree/Booming Bananas/Thorns/the 5 Prodigies) is gone along
      // with the tower itself -- see towers.js's own TOWER_TYPES comment.
      // updateBoomingBananas/updateThorns/updateTowerPinecones (game.js)
      // are left defined but permanently unreachable (no tower of those
      // types can exist to trigger them) rather than deleted outright, so
      // they're not re-exported here either.
      getBoomBursts: () => boomBursts,
      BOOMING_BANANAS_FUSE_SECONDS, BOOM_BURST_DURATION,
      getMapPaths: () => MAP_PATHS,
      getSelectedMap: () => selectedMap,
      setSelectedMap: (map) => { selectedMap = map; },
      getPlayerHealth: () => playerHealth,
      setPlayerHealth: (value) => { playerHealth = value; },
      PLAYER_STARTING_HEALTH,
      triggerGameOver,
      getGameOverStats: () => gameOverStats,
      // The Hollow Event ("Adventures," direct request relayed from the
      // peer session): its own dedicated victory state, same shape as
      // triggerGameOver/getGameOverStats above, plus the 2 explicit
      // "this map/mode is deliberately NOT player-selectable through the
      // normal flow" order lists, needed to assert theHollowEvent/
      // adventure are excluded from both.
      triggerStageComplete,
      getStageCompleteStats: () => stageCompleteStats,
      MAP_TYPE_ORDER,
      // The Hollow Event's own title/cover screen (direct follow-up
      // request): renderHollowSplash lets a test exercise its actual draw
      // code (same "renderX never throws" pattern as renderMap/renderUI
      // above) and getHollowSplashTime lets a test confirm 'start:adventure'
      // resets its cosmetic clock back to 0 each time the screen is entered.
      renderHollowSplash,
      getHollowSplashTime: () => hollowSplashTime,
      // The Blizzard Event (second parallel event stage, direct follow-up
      // request relayed from the peer session): the event-select screen
      // sitting between the dock and either splash screen, and the
      // Blizzard splash screen itself — same exported shape as the Hollow
      // splash screen above, plus getStageBossName since the victory
      // screen's text is now generic across both events.
      renderEventSelect,
      // Event Map restyle (3rd pass on the Events-on-the-World-Map
      // request, relayed from the peer session): renderEventSelect above
      // now draws a 2nd World-Map-style island (drawEventMapIsland) with
      // its own 2-region layout table, instead of the previous dark-void
      // 2-zone screen. drawEventMapIsland/EVENT_MAP_REGION_LAYOUT let a
      // test exercise the island draw code and its region geometry
      // directly, same "renderX never throws" pattern used throughout
      // this file.
      drawEventMapIsland,
      EVENT_MAP_REGION_LAYOUT,
      // 2nd restyle correction (direct follow-up, relayed from the peer
      // session): each region's decor swapped from its own boss creature
      // to themed terrain (willow trees + rocks / snowy pine trees +
      // mountains) — exported so a test can confirm these specific
      // functions are what EVENT_MAP_REGION_LAYOUT's own drawDecor fields
      // point to, and that they render without throwing.
      drawHollowIslandDecor,
      drawBlizzardIslandDecor,
      drawHollowSplashStars,
      renderBlizzardSplash,
      getBlizzardSplashTime: () => blizzardSplashTime,
      getStageBossName,
      getTowersInRange, consumeTowersInRange, getOtherTowersOfSameType, destroyTowers,
      getConsumedTowerEffects: () => consumedTowerEffects,
      getProdigyOption, getProdigyTypeKeyFor,
      PRODIGY_BASE_TYPE, updateTowerGrab, turnIntoPurpleZombie,
      // Make-Prodigies-cooler follow-up: the two new generic flash-timer
      // durations (towers.js) — exported so tests can assert against the
      // named constant rather than a magic number that'd go stale silently
      // if either duration is ever retuned.
      GRAB_FLASH_DURATION, KILL_FLASH_DURATION,
      // Salix Alaxensis (Arctic Willow's Prodigy, the 5th and last one):
      // lets a test drive the actual Glacial Stomp cooldown/AoE-freeze
      // logic directly. drawSalixAlaxensis/drawSalixLimb themselves are
      // gone along with every other non-Crab tower's draw function (see
      // towers.js's own TOWER_TYPES comment), so this is data/timing-only.
      // STOMP_FLASH_DURATION lives in towers.js, same as
      // GRAB_FLASH_DURATION/KILL_FLASH_DURATION above.
      updateTowerStomp, STOMP_FLASH_DURATION,
      updateTowerGasCloud, GAS_CLOUD_TICK_INTERVAL,
      updateTowerAcidShot, spawnAcidProjectile, ACID_SHOT_INTERVAL,
      updateTowerGasRing, updateTowerBloom, spawnBloomAcidProjectile, BLOOM_OPEN_DURATION,
      applyLayout, getCanvas: () => canvas,
      getLayoutMode: () => layoutMode,
      getPanelX: () => panelX,
      getPanelY: () => panelY,
      getPanelWidth: () => panelWidth,
      getPanelHeight: () => panelHeight,
      PANEL_PADDING,
      getLogicalWidth: () => logicalWidth,
      getLogicalHeight: () => logicalHeight,
      getWindow: () => window,
      renderMapSelect,
      getMapCarouselIndex: () => mapCarouselIndex,
      setMapCarouselIndex: (value) => { mapCarouselIndex = value; },
      // "Adventures" -> "Events" rename + fancy glowing title treatment
      // (direct request): lets a test exercise the real renderMenu() draw
      // code, force the hover state it reads, and control its cosmetic
      // glow clock the same way getHollowSplashTime above does for the
      // splash screen's own clock.
      renderMenu,
      // New title screen (direct request: "make a new main menu thats
      // pixelated and is just a beach with waves... sand castle siege...
      // below it a play button"), the game's new first screen ahead of
      // the Town hub above: lets a test drive its own real draw code and
      // cosmetic wave clock, and read back its Play button's hit region.
      renderTitleScreen, renderTitleScreenScene, getTitleScreenTime: () => titleScreenTime,
      setTitleScreenTime: (value) => { titleScreenTime = value; },
      TITLE_SCREEN_PIXEL_WIDTH, TITLE_SCREEN_PIXEL_HEIGHT,
      // Winter follow-up (snow ground + falling snow + Guide scarf + hat
      // rigged to the head): lets a test exercise each drawn piece
      // directly rather than only inferring them through renderMenu()'s
      // own "doesn't throw" coverage.
      renderTownBackdrop, drawTownGuide, drawSafariHat, drawTownScarf, drawBlizzardSplashSnow,
      // 2nd winter follow-up (bushes snow-covered, water frozen, shop
      // stall string lights): lets a test call each piece's own draw
      // function directly, same convention as the rest of this list.
      drawTownBush, drawTownShopStall, drawTownDockAndBoat,
      // Archery stand (Sandbox's own dedicated Town building, relayed from
      // the peer session's per-building-gamemode course correction): lets
      // a test call its draw function directly, same convention as above.
      drawTownArcheryStand, drawTownSignpost,
      // Sprite-art overhaul, Phase 1 (direct request: "generate new sprite
      // art with SVG"): lets a test drive the sprite registry directly —
      // whether a key is registered/ready, and that each Town building's
      // draw function still renders (via its procedural fallback, since
      // ImageStub above never reports an image as loaded) without
      // throwing either way.
      isSpriteReady, SPRITE_MANIFEST,
      // Crab tower (new idea, raster sprite-only tower): lets a test read
      // its own per-tier visual-size table, call the aspect-preserving
      // raster draw helper directly, and drive the generic animation-
      // frame playback machinery built ahead of the real idle/attack
      // frames the user is supplying separately.
      CRAB_TIER_VISUAL_SIZE, drawCenteredSpriteNatural, getCrabSpriteKey, drawFallbackCrabBody,
      registerAnimation, getAnimationFrameKey, getAnimationDuration, drawAnimatedCenteredSprite,
      getHoverRegion: () => hoverRegion,
      setHoverRegion: (region) => { hoverRegion = region; },
      getMenuGlowTime: () => menuGlowTime,
      setMenuGlowTime: (value) => { menuGlowTime = value; },
      // Open-field rework, part 2 (walking towers): lets a test drive the
      // actual movement/legs code directly rather than only inferring it
      // through update()'s side effects.
      updateTowerMovement, getTowerMovementTarget, getTowerWalkSpeed, getTowerLegCount, applyWalkingLegs,
      getIsOpenField: () => MAP_OPEN_FIELD,
      getMapGoal: () => MAP_GOAL,
      getMapObstacles: () => MAP_OBSTACLES,
      getMapSpawnEdge: () => MAP_SPAWN_EDGE,
      // Spawn-from-all-sides follow-up (Whirlpool): lets a test see the
      // full edge list createEnemyInstance (enemies.js) round-robins
      // across, instead of only the single-edge fallback above.
      getMapSpawnEdges: () => MAP_SPAWN_EDGES,
      // Island/rock placement surfaces follow-up (Whirlpool/Deep Sea):
      // lets a test read the active map's own island list/flag and the
      // actual containment check directly.
      isPointOnIsland,
      getMapIslands: () => MAP_ISLANDS,
      getMapRequiresLandPlacement: () => MAP_REQUIRES_LAND_PLACEMENT,
      // Frog art pass (direct request, with a reference photo): lets a
      // test call the actual draw code and exercise entity creation
      // directly, same "renderX never throws" pattern already used
      // elsewhere in this file.
      drawFrog, createWildlifeEntity, renderWildlife,
      // Tower home-spot tracking + pot markers + dirt trail (follow-up
      // requests, relayed from the peer session): lets a test drive the
      // actual return-home targeting, placement-blocking-by-home-spot,
      // and dirt-trail spawn/fade logic directly.
      getTowerHomePotColor, drawTowerHomePot,
      getDirtTrailMarks: () => dirtTrailMarks,
      DIRT_TRAIL_SPACING, DIRT_TRAIL_DURATION,
      // Deep Sea lanternfish event (follow-up request, relayed from the
      // peer session): lets a test drive the actual trigger/update/
      // visibility logic directly, and read its own state.
      maybeTriggerLanternfishEvent, updateLanternfishEvent, renderLanternfishEvent,
      getLanternfishVisibility, drawLanternfish,
      getLanternfishActive: () => lanternfishActive,
      getLanternfishTimer: () => lanternfishTimer,
      getLanternfishTriggeredRound: () => lanternfishTriggeredRound,
      LANTERNFISH_INTERVAL, LANTERNFISH_DURATION, LANTERNFISH_MIN_ENEMIES_TO_EAT,
      // Barks (new feature, relayed from the peer session): lets a test
      // read/force the persistent second-currency balance and unlock set
      // directly, and drive the earning/shop functions the same way
      // startGame/activateRegion above are already driven.
      getBarks: () => barks,
      setBarks: (value) => { barks = value; },
      getBarksUnlocks: () => [...barksUnlocks],
      BARKS_AWARD_BY_TERRAIN, getBarksAwardForTerrain, BARKS_MILESTONE_ROUND,
      awardLevelCompleteBarks,
      getBarksAwardedThisRun: () => barksAwardedThisRun,
      getBarksAwardBanner: () => barksAwardBanner,
      BARKS_SHOP_ITEMS, isBarksItemUnlocked, purchaseBarksItem,
      // Barks Shop restyle (wooden stall frame + item-card grid, direct
      // follow-up request): renderBarksShop itself was missing from this
      // export list before (a pre-existing gap — barks.test.js already
      // called game.renderBarksShop()), fixed here. The new per-item icon
      // functions/lookup are exported the same "renderX never throws"
      // convention as every other draw-function export in this file.
      renderBarksShop, BARKS_SHOP_ICONS, drawBarksShopItemIcon,
      drawPesticideIcon, drawFertilizerIcon, drawCarvedWoodText,
      // Pesticide (Barks Shop item 1, piece 2 of the Barks feature): lets a
      // test drive the actual activation/cooldown logic directly and read
      // its own per-run cooldown state, same convention as every other
      // mutable top-level binding's getter above. Cooldown follow-up
      // (direct request): switched from a real-time countdown to a
      // round-based one (PESTICIDE_COOLDOWN_ROUNDS/
      // pesticideCooldownUntilRound), matching Fertilizer's own round-based
      // tracking.
      PESTICIDE_DAMAGE, PESTICIDE_COOLDOWN_ROUNDS,
      canActivatePesticide, activatePesticide,
      getPesticideCooldownRoundsRemaining,
      getPesticideCooldownUntilRound: () => pesticideCooldownUntilRound,
      setPesticideCooldownUntilRound: (value) => { pesticideCooldownUntilRound = value; },
      renderBarksAbilitiesSection,
      // Fertilizer (Barks Shop item 2, piece 3 of the Barks feature): lets
      // a test drive the real click-to-target flow (handleCanvasTap) and
      // the actual attack-cadence math (updateTowerAttack, via update())
      // directly, same convention as everything else in this file.
      // Cooldown follow-up (direct request): Fertilizer now also has its
      // own independent 10-round cooldown (FERTILIZER_COOLDOWN_ROUNDS/
      // fertilizerCooldownUntilRound), separate from the buff's own
      // duration and from Pesticide's cooldown.
      FERTILIZER_SPEED_MULTIPLIER, FERTILIZER_DURATION_ROUNDS, FERTILIZER_COOLDOWN_ROUNDS,
      canActivateFertilizer, applyFertilizer, isFertilizerActive,
      getFertilizerCooldownRoundsRemaining,
      getFertilizerCooldownUntilRound: () => fertilizerCooldownUntilRound,
      getFertilizerTargeting: () => fertilizerTargeting,
      setFertilizerTargeting: (value) => { fertilizerTargeting = value; },
      setRound: (value) => { round = value; },
      // Town hub scene + World Map (direct follow-up request, relayed from
      // the peer session): renderMenu above now draws the Town scene
      // instead of the old button list; renderWorldMap/getMapDifficultyLabel
      // are the new overlay it opens into via the Guide NPC.
      renderWorldMap, getMapDifficultyLabel, MAP_DIFFICULTY_MULTIPLIER,
      // World Map single-landmass rework (direct follow-up request,
      // relayed from the peer session): drawWorldMapIsland (map.js) is
      // the new backdrop renderWorldMap draws instead of the old 4x2
      // grid of renderMapPreview() tiles; WORLD_MAP_REGION_LAYOUT is the
      // one shared table both the island art and renderWorldMap's own
      // pin placement read from.
      drawWorldMapIsland, WORLD_MAP_REGION_LAYOUT,
      // Events pin (direct follow-up request, relayed from the peer
      // session): a second entry point into the event-select screen,
      // drawn directly on the World Map. EVENTS_PIN_LAYOUT/
      // drawEventPinFlag let a test exercise its own placement/icon code
      // directly, same shape as the biome pins' own exports above.
      EVENTS_PIN_LAYOUT, drawEventPinFlag,
      // Front-on sunset-backdrop follow-up (direct request, with a
      // reference screenshot): lets a test confirm the sky is actually
      // drawn as the expected band stack rather than only checking
      // renderMenu() doesn't throw.
      TOWN_SKY_BANDS,
      // Flood mechanic (core-mechanic replacement, flood.js): lets a test
      // drive the simulation/drain/goal-damage functions directly and
      // read the raw grid, same "call the real function, read the real
      // state" convention as the rest of this file rather than only
      // inferring it through update()'s side effects.
      resetFlood, updateFlood, drainFloodInRadius, getFloodGoalDamage, getFloodSourceRate,
      getFloodSourceCells, getFloodLevel, setFloodLevel, worldToFloodCell, getFloodCellsInRadius,
      getWettestCellInRadius, renderFlood,
      FLOOD_COLS, FLOOD_ROWS, FLOOD_CELL_SIZE, FLOOD_CELL_MAX, FLOOD_MIN_LEVEL,
      FLOOD_GOAL_DAMAGE_THRESHOLD, FLOOD_ROUND_DURATION, FLOOD_SHELLS_PER_DRAIN,
      // Stream/real-water-physics follow-up ("make the water follow a
      // stream that eventually connects to the sand castle" + "make water
      // behave like actual water physics"): lets a test read/rebuild the
      // terrain heightmap directly and confirm the channel is actually
      // the lowest ground.
      buildFloodTerrain, getFloodTerrainHeight,
      getFloodChannelDepth: (col, row) => floodChannelDepth[row * FLOOD_COLS + col],
      FLOOD_CHANNEL_DEPTH, FLOOD_CHANNEL_WIDTH, FLOOD_GLOBAL_TILT, FLOOD_FLOW_RATE,
      updateTowerDrain,
      // Crab's own cosmetic attack-shot follow-up ("get rid of the random
      // thing the crabs use to attack and make it just a projectile" --
      // replaces the deleted claw-swing overlay): lets a test confirm a
      // drain actually spawns a visible shot, not just that nothing throws.
      spawnDrainShot, updateDrainShots, renderDrainShots,
      getDrainShots: () => drainShots,
      getFloodRoundTimer: () => floodRoundTimer,
      setFloodRoundTimer: (value) => { floodRoundTimer = value; },
    };
    `,
    context
  );

  return context.__fullExports;
}

module.exports = { loadGameContext, loadFullGameContext };
