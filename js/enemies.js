// Enemy + wave data model and spawning scaffolding.
//
// Speed is expressed as a multiplier of BASE_SPEED (pixels/second) — the
// speed a 1.0x-speed enemy would move at. Health is absolute hit points.
//
// Enemies move by following one of the active map's paths (MAP_PATHS,
// defined in map.js — load that script before this one; each enemy picks
// its own path at spawn time and remembers it as enemy.pathIndex, since a
// map can in principle have more than one). This movement code is
// path-shape-agnostic: it just walks whichever waypoint list it's given,
// so a different map's path(s) work without any change here.

const BASE_SPEED = 60; // px/second
// Per-map enemy rosters -- replaced wholesale by "get rid of all the
// enemies and replace them with the water, like water TD" (direct
// request, part of the larger crab/sand-castle pivot -- see towers.js's
// own crab comment, and map.js's Sand Castle section). Only one roster
// exists now (TIDE_ROSTER) instead of the old one-roster-per-biome
// setup, but the architecture itself (MAP_ROSTERS keyed by terrain,
// getActiveRoster() picking whichever matches) is untouched -- every
// lookup function in this file still reads through it exactly as
// before, just with one entry instead of eleven.
//
// "For now it will just be 1 [depth]" -- the user's own words
// describing this as a first pass, more depths to come later. All 3 of
// today's types sit in `order` (tier 1, unlocking on the engine's
// existing every-5-rounds cadence) rather than spread across
// order/orderTier2/orderTier3, since there's no "deeper tier" roster
// yet to fill those slots with -- orderTier2/orderTier3 stay empty
// (required to exist, per getUnlockedEnemyTypes()'s own unconditional
// .length/.slice reads, but legitimately empty is a supported shape
// this file's own code already handles).
//
// Colors follow the user's own exact spec: "surface water bright blue,
// epipelagic water slightly darker, mesopelagic water even darker but
// not that dark" -- deliberately NOT going near-black for Mesopelagic,
// per that last clause. Health/speed/bounty follow this file's own
// former "shallow/fast/weak -> deep/slow/tough" convention every other
// roster's tier-1 three used (see git history), scaled down from a
// 3-regular-tier roster's own tier-1 numbers since these 3 ARE the
// whole roster for now, not just its opening act. "it splashes at the
// castle like waves and the crabs must defend" (direct answer, how the
// water behaves) needs no special movement code at all -- each wave is
// a literal discrete entity walking the map's path to the goal and
// dealing leak damage on arrival, the exact same generic mechanism
// every enemy in this engine already used.
//
// A single boss tier (Rogue Wave, round 25) rather than the usual 2-3 --
// same "for now" scope as the regular types above; getBossForRound()
// already falls back to the highest designed tier for any later boss
// round, so round 50/75/etc. just re-spawns Rogue Wave rather than
// crashing on a tier that doesn't exist yet.
//
// No bespoke draw functions (ENEMY_DRAW_FUNCTIONS/BOSS_DRAW_FUNCTIONS
// below are both empty) -- every one of these falls back to
// drawFallbackCircle (a plain filled circle in its own color), which
// already reads fine as "a blob of water" with zero extra code; a real
// splash/wave shape is a placeholder-art-parity follow-up, not required
// for this to work.
const TIDE_ROSTER = {
  enemyTypes: {
    surfaceWater: { name: 'Surface Water', speedMultiplier: 1.1, health: 7, color: '#3aa0e8', radius: 9, bounty: 2 },
    epipelagicWater: { name: 'Epipelagic Water', speedMultiplier: 0.85, health: 16, color: '#2a6fae', radius: 10, bounty: 4 },
    mesopelagicWater: { name: 'Mesopelagic Water', speedMultiplier: 0.65, health: 30, color: '#1f4a78', radius: 12, bounty: 7 },
  },
  bossTypes: {
    1: { name: 'Rogue Wave', speedMultiplier: 0.7, health: 220, color: '#163a60', radius: 20, bounty: 90 },
  },
  order: ['surfaceWater', 'epipelagicWater', 'mesopelagicWater'],
  orderTier2: [],
  orderTier3: [],
};

const MAP_ROSTERS = {
  tide: TIDE_ROSTER,
};

// Falls back to the Tide roster if the active map's terrain isn't a
// known key -- including Archery Range's own 'archery' terrain
// (Sandbox's testing map, no thematic roster of its own -- its
// spawn-enemy panel just lists every roster's keys generically, see
// isEveryEnemyTerrain()/getAllSpawnableEnemyKeys() below, so this falls
// out for free) -- and before any game has started (getActiveMap()
// defaults to the Sand Castle map at module load -- see map.js).
function getActiveRoster() {
  const map = getActiveMap();
  return (map && MAP_ROSTERS[map.terrain]) || TIDE_ROSTER;
}

const BOSS_INTERVAL = 25;

function isBossRound(round) {
  return round % BOSS_INTERVAL === 0;
}

// Returns null when the active roster has no boss tier designed at all
// (empty bossTypes) — generateWave() below turns that into a graceful
// empty wave rather than spawning a boss built from missing data.
function getBossForRound(round) {
  const roster = getActiveRoster();
  const designedTiers = Object.keys(roster.bossTypes).map(Number);
  if (designedTiers.length === 0) return null;

  const tier = round / BOSS_INTERVAL;
  const highestDesigned = Math.max(...designedTiers);
  // Fall back to the strongest designed boss tier if this one hasn't been
  // designed yet, rather than inventing a new boss.
  const useTier = roster.bossTypes[tier] ? tier : highestDesigned;
  return { tier: useTier, terrain: getActiveMap().terrain, ...roster.bossTypes[useTier] };
}

function getUnlockedEnemyTypes(round) {
  const roster = getActiveRoster();
  const tier1Count = Math.min(roster.order.length, Math.floor((round - 1) / 5) + 1);
  const unlocked = roster.order.slice(0, tier1Count);

  // Tier 2 starts unlocking the round right after the round-25 boss, on the
  // same progressive every-5-rounds cadence as tier 1, just starting later
  // (round 26 unlocks the first tier-2 type, round 31 the second, round 36
  // the third) rather than being available from round 1.
  if (round > BOSS_INTERVAL) {
    const roundsSinceTier2Start = round - (BOSS_INTERVAL + 1);
    const tier2Count = Math.min(roster.orderTier2.length, Math.floor(roundsSinceTier2Start / 5) + 1);
    unlocked.push(...roster.orderTier2.slice(0, tier2Count));
  }

  // Tier 3 starts unlocking the round right after the round-50 boss, same
  // cadence again (round 51 unlocks the first tier-3 type, 56 the second,
  // 61 the third, 66 the fourth).
  if (round > BOSS_INTERVAL * 2) {
    const roundsSinceTier3Start = round - (BOSS_INTERVAL * 2 + 1);
    const tier3Count = Math.min(roster.orderTier3.length, Math.floor(roundsSinceTier3Start / 5) + 1);
    unlocked.push(...roster.orderTier3.slice(0, tier3Count));
  }

  return unlocked;
}

// Total enemies across a regular (non-boss) wave — reinstated per direct
// request, superseding an earlier change that kept wave size flat (that
// turned out to make every round feel the same, since the only real
// progression was per-enemy health). Scales linearly from
// WAVE_SIZE_AT_ROUND_1 at round 1 up to WAVE_SIZE_AT_ROUND_25 at round 25,
// then — direct request, part of the balance pass documented on
// getRoundScaling() below — keeps growing past round 25 too, just much
// more slowly (+1 enemy every 5 rounds) up to a hard ceiling
// (WAVE_SIZE_MAX), rather than freezing flat forever. A flat-forever cap
// meant the back half of a long game had literally zero count pressure,
// only healthMultiplier — some continued (gentle) count growth gives
// late rounds a second axis of difficulty too, without waves ballooning
// to an unmanageable/laggy size the way an uncapped linear curve would.
const WAVE_SIZE_AT_ROUND_1 = 5;
const WAVE_SIZE_AT_ROUND_25 = 25;
const WAVE_SIZE_MAX = 50; // reached at round 150 under the +1/5-rounds trickle below

function getTotalWaveSize(round) {
  if (round <= 25) {
    const progress = (round - 1) / 24; // 0 at round 1, 1 at round 25
    return Math.round(WAVE_SIZE_AT_ROUND_1 + (WAVE_SIZE_AT_ROUND_25 - WAVE_SIZE_AT_ROUND_1) * progress);
  }
  const extraPastRound25 = Math.floor((round - 25) / 5);
  return Math.min(WAVE_SIZE_MAX, WAVE_SIZE_AT_ROUND_25 + extraPastRound25);
}

// Round-over-round health scaling — balance pass (direct request): this
// used to be a flat +10% every 3 rounds (linear, ~3.3%/round on average,
// and literally flat for 2 out of every 3 rounds). That curve is the
// actual root cause behind "difficulty doesn't escalate meaningfully
// late-game": a single maxed-out tower path can reach a combined 20-30x
// damage/speed multiplier from its base stats well within an early-to-
// mid-game economy (e.g. Sunflower's Fire Path, ~32x before this same
// pass trimmed it — see its own comment in towers.js), and a player
// keeps adding MORE towers on top of that as rounds go on. Player power
// compounds; the old enemy curve didn't — it grows additively while
// player investment grows multiplicatively, so no matter how far a run
// goes, the gap only widens in the player's favor. The fix was to make
// enemy health compound too: a fixed 3.5% COMPOUNDING increase every
// single round, i.e. healthMultiplier = 1.035^(round-1).
//
// Second balance pass (direct request, broader than the first): "the
// game doesn't get hard SOON enough" — the 3.5% curve above, while a
// real fix for the late-game plateau, still left round 1 at exactly 1x
// and only reached 2.28x by round 25, which read as a long, easy ramp-up
// before anything resembling real pressure showed up. Two changes:
//   1. A flat BASE_HEALTH_MULTIPLIER (1.5x) applied at every round,
//      including round 1 — so the very first enemies a player ever faces
//      are already tougher, not just "the curve eventually gets there."
//   2. The per-round compound rate itself raised from 3.5% to 4.5%
//      (HEALTH_GROWTH_PER_ROUND) — a real ~29% faster per-round ramp, not
//      just a bigger constant multiplied on top of the old rate.
// Together: round 1 is 1.5x tougher than the original pre-either-pass
// baseline (was 1.0x); round 25 is 1.5 * 1.045^24 ≈ 4.42x (was 2.28x,
// ~1.9x harder); round 50 ≈ 12.97x (was 5.49x, ~2.4x harder); round 100 ≈
// 117.0x (was 29.0x, ~4.0x harder). The ratio climbs smoothly from ~2x to
// ~4x harder-than-before rather than jumping unevenly, so early rounds
// feel the "reach real challenge sooner" push most directly while late
// rounds still end up substantially harder too, not just proportionally
// equal. (Sanity-checked against the starting economy: a single base
// Sunflower, $50, can still kill a round-1 base-tier enemy in ~1 second
// under the new numbers — the early game got harder, not unfair.)
//
// Per-map difficulty tiers (direct request, this same pass): Deep Forest
// = Easy, Marshland/Savanah = Medium, Whirlpool = Hard — a flat
// multiplier per TERRAIN (MAP_DIFFICULTY_MULTIPLIER below, keyed the same
// way TERRAIN_THEMES/MAP_ROSTERS already are) folded into this exact same
// function, "the same lever, not hand-tuned per enemy" the request itself
// suggested — every regular enemy, boss, and armored beetle on a given
// map gets hit by its own map's multiplier uniformly, with zero changes
// needed in generateWave() below (it already reads everything through
// this one function). Picked from the request's own suggested ranges:
// Easy stays at 1x (a true baseline, nothing extra), Medium 1.3x, Hard
// 1.8x — enough that the SAME round on Whirlpool is unmistakably harder
// than Deep Forest (a straight 1.8x/1.0x = 1.8x health/bounty gap at any
// equivalent round), without Hard being so extreme it reads as a
// different game rather than a harder version of the same one.
//
// bounty (generateWave() below) scales by this exact same multiplier, on
// both regular enemies and bosses, so a kill's reward keeps pace with how
// much tankier that enemy actually is at this round AND on this map,
// rather than staying flat while the enemy itself keeps getting harder to
// kill. The one acknowledged side effect: the INDIVIDUAL per-type
// health re-tune this same pass also applied directly to every regular
// roster entry's own stored health (see each roster's own comment) was
// NOT mirrored onto bounty — a re-tuned enemy is tankier per dollar
// earned than before, a deliberate (if modest) economic tightening in
// the same "make it harder" spirit, not an oversight. Bosses' and the
// shared armored beetles' own stored health were deliberately left
// untouched by that individual re-tune (they still get hit by both
// multipliers below, same as always) — see FOREST_ROSTER's own comment
// for why.
const HEALTH_GROWTH_PER_ROUND = 1.045;
const BASE_HEALTH_MULTIPLIER = 1.5;

// Only one terrain now (see TIDE_ROSTER's own comment above) -- 1.3x
// (Medium), the same tier this file's old Marshland/Savanah/Caves maps
// used, since the Tide roster's own stats are a first-pass baseline
// roster, not tuned around being especially easy or brutal.
//
// Bug fix (flagged by the test-cleanup pass): this was keyed `tide` --
// the Tide ROSTER's own name, not MAP_TYPES.sandCastle's actual `terrain`
// value (map.js). Unlike MAP_ROSTERS' own lookup (getActiveRoster(),
// above), which has an explicit `|| TIDE_ROSTER` fallback for exactly
// this mismatch, this lookup's `?? 1` fallback silently landed on Easy
// instead of Medium -- the only real map in the game was running one
// difficulty tier easier than intended.
const MAP_DIFFICULTY_MULTIPLIER = {
  sandCastle: 1.3, // Medium
};

function getRoundScaling(round) {
  const mapMultiplier = MAP_DIFFICULTY_MULTIPLIER[getActiveMap().terrain] ?? 1;
  return {
    healthMultiplier: BASE_HEALTH_MULTIPLIER * HEALTH_GROWTH_PER_ROUND ** (round - 1) * mapMultiplier,
  };
}

// Builds this round's wave as a composition list:
// { enemyKey, name, color, radius, count, health, speedMultiplier, isBoss, bounty }
function generateWave(round) {
  const scaling = getRoundScaling(round);

  if (isBossRound(round)) {
    const boss = getBossForRound(round);
    if (!boss) return []; // no boss tier designed yet — an empty wave, not a broken one
    return [
      {
        enemyKey: `${boss.terrain}-boss-tier-${boss.tier}`,
        name: boss.name,
        color: boss.color,
        radius: boss.radius,
        count: 1,
        health: Math.round(boss.health * scaling.healthMultiplier),
        speedMultiplier: boss.speedMultiplier,
        isBoss: true,
        bounty: Math.round(boss.bounty * scaling.healthMultiplier),
        tunnelInterval: boss.tunnelInterval || 0,
        tunnelDuration: boss.tunnelDuration || 0,
        // Defaults to 0 for every existing boss (none set their own
        // armorThreshold) — added so a boss CAN carry the armor-gate trait
        // through from its own bossTypes entry, needed for Savanah's
        // Emperor Scorpion retrofit (see SAVANAH_ROSTER's own comment):
        // moving a regular enemy into a boss slot shouldn't silently strip
        // a trait it was specifically designed around.
        armorThreshold: boss.armorThreshold || 0,
      },
    ];
  }

  const unlocked = getUnlockedEnemyTypes(round);
  if (unlocked.length === 0) return []; // no regular types designed/unlocked yet
  const roster = getActiveRoster();

  // Spread this round's total wave size evenly across whichever types are
  // currently unlocked, so per-type count self-adjusts as new types unlock
  // rather than needing its own separate curve.
  const perTypeCount = Math.max(1, Math.round(getTotalWaveSize(round) / unlocked.length));

  return unlocked.map((key) => {
    const type = roster.enemyTypes[key];
    return {
      enemyKey: key,
      name: type.name,
      color: type.color,
      radius: type.radius,
      count: perTypeCount,
      health: Math.round(type.health * scaling.healthMultiplier),
      speedMultiplier: type.speedMultiplier,
      isBoss: false,
      bounty: Math.round(type.bounty * scaling.healthMultiplier),
      tunnelInterval: type.tunnelInterval || 0,
      tunnelDuration: type.tunnelDuration || 0,
      armorThreshold: type.armorThreshold || 0,
    };
  });
}

// Live enemy instances for the current wave.
let activeEnemies = [];

// Set by updateEnemies() on every call (see below) — the enemies that
// reached the goal alive *during that specific call*, not an accumulating
// list. game.js's update() reads this via getLastLeakedEnemies() right
// after calling updateEnemies() each tick.
let lastLeakedEnemies = [];

function getLastLeakedEnemies() {
  return lastLeakedEnemies;
}

// Deep Sea lanternfish event (direct follow-up request, relayed from the
// peer session): "if there are more than 10 enemies currently on the
// board when it triggers, it eats one of them (removes it from play)
// during that window." Removes the enemy directly from activeEnemies —
// deliberately NOT via damageEnemy/setting health to 0, which would route
// it through updateEnemies()'s own "killed" sweep and award its bounty;
// the peer's own stated default is "no bounty/kill credit for the eaten
// enemy," so a plain removal is the correct mechanism, not a shortcut.
// Bosses are excluded from eligibility (this assistant's own call, per
// the request's own explicit guidance: "must NOT allow eating boss-tier
// enemies in a way that could trivialize a boss fight") — picked
// uniformly at random (the game's own seeded random(), same reproducible-
// under-?seed= convention every other roll in this file already follows)
// among whatever's left. Returns the eaten enemy (or null if nothing was
// eligible — e.g. every current enemy happens to be a boss) so game.js
// can use it for logging/floating-text if it ever wants to, though the
// request's own "purely atmospheric... doesn't eat anything" framing
// doesn't currently ask for that.
function eatRandomEligibleEnemy() {
  const eligible = activeEnemies.filter((enemy) => !enemy.isBoss);
  if (eligible.length === 0) return null;
  const chosen = eligible[Math.floor(random() * eligible.length)];
  activeEnemies = activeEnemies.filter((enemy) => enemy !== chosen);
  return chosen;
}

// Facing direction baked into each type's hand-drawn art (the angle, in the
// un-rotated drawing, that the enemy's "front" points toward) — used to
// offset the computed movement heading so the art actually turns to face
// where it's walking instead of just rotating around an arbitrary pivot.
// A missing key defaults to 0 wherever this is read (renderEnemies' `?? 0`).
//
// Ant/beetle/snail art all draws its head/front-end on the -x side (same
// convention the original roster's Ant/Giant Beetle used), so they all get
// Math.PI. Tadpole/Froglet draw roughly symmetric or already front-facing
// +x, so 0. Frog Larva has no strong head side (a soft blob), so it's left
// out entirely (falls through to the 0 default) same as it would if listed.
// Both empty: every water enemy (and Rogue Wave) falls back to
// drawFallbackCircle -- a plain filled circle, radially symmetric, with
// no "front" to orient -- so there's nothing for either table to
// override. A future type with real directional art can add its own
// entry here exactly as the old per-biome rosters did.
const ENEMY_FACING_OFFSET = {};
const BOSS_FACING_OFFSET = {};

function getInitialPathHeading(path) {
  const dx = path[1].x - path[0].x;
  const dy = path[1].y - path[0].y;
  return Math.atan2(dy, dx);
}

// Open-field rework: the one read-site change that lets every existing
// waypoint-follow/zombie-backward-walk/leak-detection call below keep
// working completely unchanged for BOTH kinds of map. An open-field
// enemy (createEnemyInstance below) carries its own route — built once at
// spawn by buildOpenFieldRoute() (map.js), already routed around that
// map's obstacles — instead of sharing one of MAP_PATHS' hand-authored
// waypoint arrays; this is the one place that decides which of the two
// an enemy actually walks. Every other function in this file (the
// forward-movement loop, updateZombieMovement, the leak/removal filters)
// calls this instead of reading MAP_PATHS[enemy.pathIndex] directly.
function getEnemyPath(enemy) {
  return enemy.path || MAP_PATHS[enemy.pathIndex || 0];
}

// Shared by spawnWave() and spawnSingleEnemy() (Sandbox mode) so the two
// spawning paths can't drift apart on the enemy object's own shape —
// that's bitten this file before (immobilizedRemaining was added in one
// place and had to be remembered everywhere else enemies get created).
function createEnemyInstance(entry, spawnDelay) {
  // Open-field rework: an open-field map has no shared MAP_PATHS to pick
  // from at all — instead, this enemy gets its own route, from a
  // randomly-rolled point along the map's spawn edge (same seeded
  // random() the multi-path roll below already uses, so it stays
  // reproducible under ?seed=) to the map's goal structure, threaded
  // around that map's obstacles by buildOpenFieldRoute() (map.js) once
  // here at spawn time. `path` stays null for every ordinary map — see
  // getEnemyPath()'s own comment for how that null falls back to the
  // pathIndex/MAP_PATHS system below unchanged.
  let path = null;
  let pathIndex = 0;
  if (MAP_OPEN_FIELD) {
    // Spawn-from-all-sides follow-up (Whirlpool, relayed from the peer
    // session): "Distribute each wave's spawns across all sides (random
    // or round-robin per enemy, your judgment) rather than adding extra
    // enemies — same total enemy count per round." Round-robin chosen
    // over random specifically so a short wave still visibly covers
    // every side rather than clustering by chance — spawnEdgeRoundRobin
    // is a simple, ever-incrementing module-level counter (not reset per
    // wave/round) shared by every open-field map; for every map besides
    // Whirlpool, MAP_SPAWN_EDGES is a 1-element array, so `% length` is
    // always 0 and behavior is identical to before this change.
    const edge = MAP_SPAWN_EDGES[spawnEdgeRoundRobin % MAP_SPAWN_EDGES.length];
    spawnEdgeRoundRobin += 1;
    const t = random();
    const spawnX = edge.x1 + (edge.x2 - edge.x1) * t;
    const spawnY = edge.y1 + (edge.y2 - edge.y1) * t;
    // Island/rock placement surfaces follow-up (Whirlpool/Deep Sea,
    // relayed from the peer session): "make sure enemy routing still
    // treats water as walkable... islands/rocks don't block enemy
    // movement unless you think they should read as obstacles too (your
    // call)." This assistant's own call: yes — a solid rock mass sitting
    // in open water should block movement the same as any other
    // obstacle, so routes thread around islands here too. MAP_ISLANDS is
    // [] on every map except those two, so this is a no-op concat
    // (identical route) everywhere else.
    path = buildOpenFieldRoute(spawnX, spawnY, MAP_GOAL.x, MAP_GOAL.y, MAP_OBSTACLES.concat(MAP_ISLANDS), entry.radius);
  } else {
    // Multi-path maps (Savanah): each enemy independently rolls which of
    // the map's paths it spawns onto, via the game's own seeded random()
    // — the simplest rule that needed no extra shared state (an
    // alternating/evenly-split rule would need a counter threaded
    // through every spawn call site). For a single-path map this is
    // always 0, the only option, so Marshland enemies behave exactly as
    // before. The enemy keeps this path for its whole life — see
    // getEnemyPath() above, read by updateEnemies()/
    // updateZombieMovement() below instead of MAP_PATHS[pathIndex]
    // directly.
    pathIndex = Math.floor(random() * MAP_PATHS.length);
    path = MAP_PATHS[pathIndex];
  }
  const spawnPoint = path[0];
  return {
    enemyKey: entry.enemyKey,
    name: entry.name,
    color: entry.color,
    radius: entry.radius,
    maxHealth: entry.health,
    health: entry.health,
    speed: BASE_SPEED * entry.speedMultiplier,
    isBoss: entry.isBoss,
    bounty: entry.bounty,
    waypointIndex: 0,
    pathIndex,
    // null for every ordinary map (see getEnemyPath()); an open-field
    // enemy's own spawn-to-goal route otherwise.
    path: MAP_OPEN_FIELD ? path : null,
    x: spawnPoint.x,
    y: spawnPoint.y,
    heading: getInitialPathHeading(path),
    spawnDelay,
    spawned: false,
    immobilizedRemaining: 0, // seconds left held in place by Root Path's Tanglement grab, if any
    // Mushroom's Infect Path: seconds left stopped by its periodic stun
    // roll — a separate field from immobilizedRemaining (not reused) so
    // the two effects' own distinct visuals (a dashed hold-ring vs. an
    // infected tint, see renderEnemies()) can't get conflated if an enemy
    // somehow has both active at once; movement is blocked while *either*
    // is above 0 (see updateEnemies()).
    infectedRemaining: 0,
    // Arctic Willow's Brittle Path (direct follow-up request): seconds
    // left fully stopped by its own on-hit freeze, same "a separate
    // field from immobilizedRemaining/infectedRemaining, own distinct
    // visual" reasoning as infectedRemaining's own comment just above —
    // movement is blocked while any of the 3 is above 0 (see
    // updateEnemies()). frozenTick (null unless actually frozen) carries
    // the fixed per-0.25s damage amount/timer/source-tower for the
    // freeze's own periodic damage — ticked in updateEnemies() too,
    // unconditionally (same as burn), independent of the movement block.
    frozenRemaining: 0,
    frozenTick: null,
    // Savanah's Sandworm/Desert Termite (and any future type that sets
    // tunnelInterval on its own roster entry — see SAVANAH_ROSTER's
    // comment above): tunnelCooldown counts down to the next tunnel
    // event; tunneledRemaining counts down while underground, during
    // which the enemy keeps moving (see updateEnemies()) but is
    // completely untargetable (see findNearestEnemyInRange/
    // getEnemiesInRadius below) and renders as a mound instead of its own
    // body (see renderEnemies()). Both 0 for every type without
    // tunnelInterval, so the `if (enemy.tunnelInterval > 0)` check in
    // updateEnemies skips non-tunnelers entirely — same cheap-skip shape
    // as `enemy.trail &&` above.
    tunnelInterval: entry.tunnelInterval || 0,
    tunnelDuration: entry.tunnelDuration || 0,
    tunnelCooldown: entry.tunnelInterval || 0,
    tunneledRemaining: 0,
    // No enemy type currently opts into the segmented-trail body render
    // (the millipede/snake subsystem) or the hop-cycle render (frogs) --
    // both were removed with the old per-biome rosters they were
    // designed for -- so these just stay at their harmless defaults.
    trail: null,
    // Mushroom's Zombify: a spore kill can raise a non-boss enemy as a
    // zombie instead of removing it — see turnIntoZombie()/
    // updateZombieMovement() below. zombieExplosionDamage is carried per-
    // zombie (set when it's created) rather than read from a shared
    // constant, since different Mushroom towers can be at different tiers.
    isZombie: false,
    markedForRemoval: false,
    zombieExplosionDamage: 0,
    // The Fungal Mess (Mushroom's Prodigy) only: a deliberately much
    // simpler, separate reanimation state from isZombie above — see
    // turnIntoPurpleZombie() below for exactly why it's kept apart (no
    // backward walk, no explosion, just a flat-damage leak) despite both
    // being "a kill that doesn't quite take."
    isPurpleZombie: false,
    // Armored beetles (and any future enemy that sets its own
    // armorThreshold on its roster/tier entry): a hard per-hit minimum-
    // damage gate, enforced generically in damageEnemy() below — any
    // single hit below this amount is fully negated. 0 for every type
    // without one, so the gate never applies by accident.
    armorThreshold: entry.armorThreshold || 0,
    // Banana Plant's Bloom Path (direct follow-up request, relayed from
    // the peer session): a temporary REDUCTION of the armorThreshold gate
    // above — {multiplier, remaining}, null until something actually
    // applies it (applyArmorShred() below). Same plain-overwrite-and-
    // tick-down shape applySlow()'s own enemy.slow already uses, not a
    // new mechanic pattern.
    armorShred: null,
  };
}

// Spawn-from-all-sides follow-up (Whirlpool) — see createEnemyInstance's
// own comment above for why round-robin, not random. Reset alongside
// activeEnemies at the top of every spawnWave() call (start of a run AND
// every subsequent round) so each round's own distribution starts from
// the same first edge rather than carrying an odd remainder in from
// whatever the previous round's enemy count happened to be.
let spawnEdgeRoundRobin = 0;

function spawnWave(composition) {
  activeEnemies = [];
  spawnEdgeRoundRobin = 0;
  let spawnDelay = 0;

  composition.forEach((entry) => {
    for (let i = 0; i < entry.count; i += 1) {
      activeEnemies.push(createEnemyInstance(entry, spawnDelay));
      spawnDelay += 0.5; // stagger spawns half a second apart so they don't overlap
    }
  });
}

// Sandbox mode: spawns exactly one enemy immediately (no stagger delay —
// this is a deliberate single click, not part of a wave), appended to
// whatever's already alive rather than replacing it like spawnWave() does.
function spawnSingleEnemy(entry) {
  activeEnemies.push(createEnemyInstance(entry, 0));
}

function buildBossSpawnEntry(key, boss) {
  return {
    enemyKey: key,
    name: boss.name,
    color: boss.color,
    radius: boss.radius,
    health: boss.health,
    speedMultiplier: boss.speedMultiplier,
    isBoss: true,
    bounty: boss.bounty,
    tunnelInterval: boss.tunnelInterval || 0,
    tunnelDuration: boss.tunnelDuration || 0,
    armorThreshold: boss.armorThreshold || 0,
  };
}

function buildRegularSpawnEntry(key, type) {
  return {
    enemyKey: key,
    name: type.name,
    color: type.color,
    radius: type.radius,
    health: type.health,
    speedMultiplier: type.speedMultiplier,
    isBoss: false,
    bounty: type.bounty,
    tunnelInterval: type.tunnelInterval || 0,
    tunnelDuration: type.tunnelDuration || 0,
    armorThreshold: type.armorThreshold || 0,
  };
}

// The Archery Range (Sandbox's own dedicated map) deliberately breaks from
// "read whatever roster the active terrain resolves to" — direct request,
// relayed from the peer session: "Sandbox should have every enemy in the
// game available to spawn/test against... the player should be able to
// pull up any enemy type, from any biome or event, to test towers
// against." Every other terrain is untouched by this — it's a one-map
// special case, checked here rather than giving 'archery' its own
// MAP_ROSTERS entry with every creature crammed into it (that would also
// wrongly make every other terrain's own Sandbox-adjacent lookups, if any
// ever get added, see the whole game's roster instead of just one map's).
function isEveryEnemyTerrain() {
  const map = getActiveMap();
  return Boolean(map && map.terrain === 'archery');
}

// Tier-1 + tier-2 regular enemies, then every designed boss tier, in that
// order — used by Sandbox's spawn palette (see
// renderSandboxSpawnSection() in game.js) to list every enemy type that
// could ever be spawnable, regardless of whether it's been unlocked yet.
function getAllSpawnableEnemyKeys() {
  if (isEveryEnemyTerrain()) {
    const keys = [];
    Object.keys(MAP_ROSTERS).forEach((terrain) => {
      const roster = MAP_ROSTERS[terrain];
      keys.push(...roster.order, ...roster.orderTier2, ...roster.orderTier3);
      keys.push(...Object.keys(roster.bossTypes).map((tier) => `${terrain}-boss-tier-${tier}`));
    });
    return keys;
  }

  const roster = getActiveRoster();
  const terrain = getActiveMap().terrain;
  const bossKeys = Object.keys(roster.bossTypes).map((tier) => `${terrain}-boss-tier-${tier}`);
  return [...roster.order, ...roster.orderTier2, ...roster.orderTier3, ...bossKeys];
}

// Looks up a spawn-ready entry (same shape generateWave() produces, base
// stats only — Sandbox doesn't apply round/mode scaling) for any key
// getAllSpawnableEnemyKeys() can return. Returns null for an unknown key
// rather than throwing, so a bad/renamed key just fails to spawn instead
// of crashing the panel.
function getSpawnEntryForEnemyKey(key) {
  if (isEveryEnemyTerrain()) {
    // Boss keys carry their OWN terrain's prefix here (not 'archery-...'
    // — every terrain's boss keys are offered, each still named after the
    // terrain they actually belong to), so this has to parse it out of
    // the key itself rather than assuming the active map's terrain.
    const bossMatch = /^(.+)-boss-tier-(\d+)$/.exec(key);
    if (bossMatch) {
      const [, terrain, tierStr] = bossMatch;
      const roster = MAP_ROSTERS[terrain];
      const boss = roster && roster.bossTypes[Number(tierStr)];
      return boss ? buildBossSpawnEntry(key, boss) : null;
    }

    for (const terrain of Object.keys(MAP_ROSTERS)) {
      const type = MAP_ROSTERS[terrain].enemyTypes[key];
      if (type) return buildRegularSpawnEntry(key, type);
    }
    return null;
  }

  const roster = getActiveRoster();
  const bossPrefix = `${getActiveMap().terrain}-boss-tier-`;

  if (key.startsWith(bossPrefix)) {
    const tier = Number(key.slice(bossPrefix.length));
    const boss = roster.bossTypes[tier];
    return boss ? buildBossSpawnEntry(key, boss) : null;
  }

  const type = roster.enemyTypes[key];
  return type ? buildRegularSpawnEntry(key, type) : null;
}

// Combat helpers — kept here alongside the enemy data/state they act on.
function findNearestEnemyInRange(x, y, range) {
  let closest = null;
  let closestDist = Infinity;

  activeEnemies.forEach((enemy) => {
    // Zombies (Mushroom's Zombify) are deliberately excluded — "not
    // targetable/attackable by towers" — same as the spawn/health checks.
    // A tunneled Sandworm/Desert Termite (Savanah) gets the same
    // treatment — genuinely untouchable while underground, not just
    // visually hidden — via the exact same exclusion check, generically,
    // for every tower/aura/Infect-stun roll that reads through this.
    if (!enemy.spawned || enemy.health <= 0 || enemy.isZombie || enemy.tunneledRemaining > 0) return;
    const dist = Math.hypot(enemy.x - x, enemy.y - y);
    if (dist <= range && dist < closestDist) {
      closest = enemy;
      closestDist = dist;
    }
  });

  return closest;
}

// Unlike findNearestEnemyInRange (single-target), this returns every live
// enemy within radius — for AoE effects like a magma puddle or orbiting embers.
function getEnemiesInRadius(x, y, radius) {
  return activeEnemies.filter(
    (enemy) =>
      enemy.spawned &&
      enemy.health > 0 &&
      !enemy.isZombie &&
      enemy.tunneledRemaining <= 0 &&
      Math.hypot(enemy.x - x, enemy.y - y) <= radius
  );
}

// The one choke point every damage source in the game already goes
// through (direct hits, projectiles, burn ticks, puddle/orbit ticks,
// root traps/rootGrab, spark/shockwave, vines, zombie explosions) — which
// is what makes the armor gate below apply generically everywhere for
// free, with no per-effect special-casing needed. A hit below
// enemy.armorThreshold is fully negated (0 damage, not reduced) — this
// includes DoT ticks (burn/puddle/orbit apply damagePerSecond*deltaSeconds
// as their own tiny individual "hit" every frame), so a weak-but-
// persistent effect can't bypass armor just by ticking enough times;
// deliberate, not an oversight — armor is a hard per-hit gate, not a
// damage-reduction percentage.
// `sourceTower` is optional and new (direct request: a per-tower lifetime
// damage-dealt counter) — every call site in game.js that has a tower handy
// passes itself, and this is the one place that actually credits it,
// keeping every other damageEnemy() call site below (and every other file)
// untouched. Deliberately credited AFTER the armor gate above: an attack
// armor fully blocks dealt zero real damage, so it shouldn't inflate the
// tower's counter. A couple of damage sources genuinely have no single
// owning tower to credit — a zombie's own death explosion (zombieExplosionDamage,
// below) isn't an attack by any currently-placed tower, it's the zombie
// itself going off — so those calls simply omit the argument rather than
// forcing a dubious attribution.
function damageEnemy(enemy, amount, sourceTower) {
  // Banana Plant's Bloom Path (direct follow-up request, relayed from
  // the peer session): "reduces a hit enemy's armor threshold... for a
  // few seconds — a real counter to armored enemies." Read generically,
  // right here at the one choke point every damage source already goes
  // through (same spirit as the sourceTower/totalDamageDealt comment
  // above) — enemy.armorShred is null for every enemy nothing has ever
  // applied it to, so this is a no-op everywhere else in the game.
  const effectiveArmorThreshold = enemy.armorShred ? enemy.armorThreshold * enemy.armorShred.multiplier : enemy.armorThreshold;
  if (effectiveArmorThreshold > 0 && amount < effectiveArmorThreshold) return;
  const wasAlive = enemy.health > 0;
  enemy.health -= amount;
  if (sourceTower) {
    sourceTower.totalDamageDealt += amount;
    // killFlash (make-Prodigies-cooler follow-up, towers.js): a generic
    // "just landed a killing blow" visual pulse, same shape as attackFlash.
    // Guarded by wasAlive so it only fires once, right at the actual kill —
    // not on every later DoT tick against an already-dead enemy still
    // waiting on this frame's removal sweep.
    if (wasAlive && enemy.health <= 0) sourceTower.killFlash = KILL_FLASH_DURATION;
  }
}

// `sourceTower` (same new optional argument as damageEnemy above) is stashed
// on the burn state itself so the DoT ticks below — which fire on their own,
// long after the hit that started them, with no tower reference otherwise in
// scope — can still credit the tower that applied it.
function applyBurn(enemy, burn, sourceTower) {
  enemy.burn = { damagePerSecond: burn.damagePerSecond, remaining: burn.duration, sourceTower };
}

// Corpse Flower's Acidic Mixture Path (direct request): a genuinely new
// mechanic — a timed speed REDUCTION, distinct from the existing
// immobilizedRemaining/infectedRemaining (a full stop at 0 speed). Same
// plain-overwrite convention as applyBurn above (a fresh hit replaces
// whatever slow was already active rather than stacking or taking
// whichever is stronger) — simplest, and consistent with how burn
// already works. `multiplier` is the fraction of normal speed the enemy
// moves at while slowed (e.g. 0.8 for "slows them down 20%"), not the
// amount removed.
function applySlow(enemy, slow) {
  enemy.slow = { multiplier: slow.multiplier, remaining: slow.duration };
}

// Arctic Willow's Brittle Path (direct follow-up request, mutually
// exclusive with Frosted Path — the existing single-chosen-path lock
// already handles that): a FULL stop (unlike applySlow's own partial
// speed reduction), for a fixed duration, plus a fixed per-tick damage
// amount on its own 0.25s timer (the request's own wording: "X damage
// every 1/4 of a second the enemy is frozen") — ticked in
// updateEnemies() below, where enemy.frozenRemaining is also read
// alongside immobilizedRemaining/infectedRemaining to block movement.
// The request explicitly suggested reusing the existing stun/freeze
// machinery rather than building a parallel one — immobilizedRemaining/
// infectedRemaining already establish "any of several `xRemaining`
// fields blocks movement while > 0," so frozenRemaining is a 3rd field
// in that same shape (not a reuse of infectedRemaining itself, which
// stays Mushroom-specific — same reasoning infectedRemaining's own
// comment gives for not reusing immobilizedRemaining: each gets its own
// distinct visual in renderEnemies() without the two ever being
// conflated). Same plain-overwrite convention applyBurn/applySlow
// already use — a fresh freeze replaces whatever was ticking, never
// stacks or extends.
function applyFreeze(enemy, freeze, sourceTower) {
  enemy.frozenRemaining = freeze.duration;
  enemy.frozenTick = { damage: freeze.tickDamage, timer: 0.25, sourceTower };
}

// Banana Plant's Tangle Path (direct follow-up request, relayed from the
// peer session): "roots occasionally snake out and root an enemy in
// place briefly on hit." Deliberately reuses Rose's own
// immobilizedRemaining field directly, rather than a new xRemaining
// field — this IS the same "rooted in place" effect Rose's own
// Tanglement already causes (conceptually identical regardless of which
// tower causes it), unlike Arctic Willow's frozenRemaining, which needed
// its own field specifically because conflating it with another effect
// would misrepresent a genuinely distinct visual. `root` is
// {chance, duration, catchSecond?, catchRadius?, dot?}: catchSecond
// (tier 2+) independently re-rolls the same chance against one more
// random nearby enemy ("roots can catch a 2nd enemy"); dot (tier 4)
// layers Burn on top via the existing generic applyBurn() — composing 2
// already-generic effects, not a new damage-over-time mechanic of its
// own.
function applyRoot(enemy, root, sourceTower) {
  if (random() >= root.chance) return;
  enemy.immobilizedRemaining = Math.max(enemy.immobilizedRemaining, root.duration);
  if (root.dot) applyBurn(enemy, { damagePerSecond: root.dot, duration: root.duration }, sourceTower);

  if (root.catchSecond) {
    const others = getEnemiesInRadius(enemy.x, enemy.y, root.catchRadius || 80).filter((other) => other !== enemy);
    if (others.length > 0 && random() < root.chance) {
      const second = others[Math.floor(random() * others.length)];
      second.immobilizedRemaining = Math.max(second.immobilizedRemaining, root.duration);
      if (root.dot) applyBurn(second, { damagePerSecond: root.dot, duration: root.duration }, sourceTower);
    }
  }
}

// Banana Plant's Bloom Path (direct follow-up request, relayed from the
// peer session — "a genuinely new mechanic, not reused from another
// tower"): a temporary reduction of enemy.armorThreshold, read generically
// by damageEnemy() above. Same plain-overwrite convention applySlow's own
// enemy.slow already uses — a fresh application replaces whatever shred
// was already active rather than stacking.
function applyArmorShred(enemy, shred) {
  enemy.armorShred = { multiplier: shred.multiplier, remaining: shred.duration };
}

// The pollen/spore cloud itself: always shreds armor on the directly-hit
// enemy, and (tier 3+, once `radius` is set) also hits every other enemy
// within that radius — the same getEnemiesInRadius()-based "AoE centered
// on the hit point" shape updateTowerGrab/updateTowerInfectStun already
// use elsewhere in this file, just triggered per-hit instead of on an
// independent timer. `dot`/`slow` (tiers 2/4) layer Burn/Slow on top via
// the existing generic applyBurn()/applySlow() — composing already-
// generic effects again, not inventing parallel ones.
function applyPollenCloud(target, cloud, sourceTower) {
  applyArmorShred(target, { multiplier: cloud.multiplier, duration: cloud.duration });
  if (cloud.dot) applyBurn(target, { damagePerSecond: cloud.dot, duration: cloud.duration }, sourceTower);
  if (cloud.slow) applySlow(target, { multiplier: cloud.slow, duration: cloud.duration });

  if (cloud.radius) {
    getEnemiesInRadius(target.x, target.y, cloud.radius).forEach((other) => {
      if (other === target) return;
      applyArmorShred(other, { multiplier: cloud.multiplier, duration: cloud.duration });
      if (cloud.dot) applyBurn(other, { damagePerSecond: cloud.dot, duration: cloud.duration }, sourceTower);
      if (cloud.slow) applySlow(other, { multiplier: cloud.slow, duration: cloud.duration });
    });
  }
}

function updateEnemies(deltaSeconds) {
  activeEnemies.forEach((enemy) => {
    // A zombie (Mushroom's Zombify) is a completely separate little state
    // machine — it shambles backward toward the path's start instead of
    // forward, doesn't spawn-delay/burn/get held, and is removed via its
    // own markedForRemoval flag rather than health reaching 0 (a zombie's
    // health is kept positive specifically so it's immune to the normal
    // "killed" sweep below — see turnIntoZombie()).
    //
    // Checked *before* the health<=0 short-circuit below, deliberately —
    // this used to be the other way around, which caused a real stuck-
    // forever bug: a projectile already in flight toward an enemy that
    // turned into a zombie from an *earlier*-resolving projectile the same
    // tick could still land on it (resolveProjectile's own fizzle check
    // didn't know about zombies either — now fixed there too), driving its
    // health back to <=0 while isZombie stayed true. With the health check
    // first, that combination hit the early return below before the
    // isZombie branch ever ran again — updateZombieMovement() stopped
    // being called, so the zombie never moved, never exploded, and never
    // got marked for removal: a permanently frozen, untargetable (zombies
    // are already excluded from findNearestEnemyInRange/getEnemiesInRadius
    // regardless of health), unkillable husk sitting on the map forever.
    // Checking isZombie first means a zombie always keeps running its own
    // state machine no matter what its health ends up at.
    if (enemy.isZombie) {
      updateZombieMovement(enemy, deltaSeconds);
      return;
    }

    // Already dead, just waiting to be swept up below — don't let it take
    // another burn tick or keep moving for the one extra frame before removal.
    if (enemy.health <= 0) return;

    if (!enemy.spawned) {
      enemy.spawnDelay -= deltaSeconds;
      if (enemy.spawnDelay > 0) return;
      enemy.spawned = true;
    }

    if (enemy.burn) {
      damageEnemy(enemy, enemy.burn.damagePerSecond * deltaSeconds, enemy.burn.sourceTower);
      enemy.burn.remaining -= deltaSeconds;
      if (enemy.burn.remaining <= 0) enemy.burn = null;
    }

    // Corpse Flower's Acidic Mixture Path: a timed speed reduction, ticked
    // down the same way burn is above — a slowed enemy still moves (unlike
    // immobilizedRemaining/infectedRemaining below, a full stop), just at
    // a fraction of its own speed, applied to `remaining` further down.
    if (enemy.slow) {
      enemy.slow.remaining -= deltaSeconds;
      if (enemy.slow.remaining <= 0) enemy.slow = null;
    }

    // Banana Plant's Bloom Path: ticks down the same way slow does just
    // above — the actual armor-threshold reduction itself is read
    // generically in damageEnemy(), not here; this is only the timer.
    if (enemy.armorShred) {
      enemy.armorShred.remaining -= deltaSeconds;
      if (enemy.armorShred.remaining <= 0) enemy.armorShred = null;
    }

    // Arctic Willow's Brittle Path: ticks (and deals its own damage)
    // unconditionally, same "keeps running regardless of the movement-
    // blocking check below" shape burn/slow above already use — the
    // movement-blocking return further down is what actually stops this
    // enemy from walking while frozen; this block is only the damage
    // side of it.
    if (enemy.frozenTick) {
      enemy.frozenTick.timer -= deltaSeconds;
      if (enemy.frozenTick.timer <= 0) {
        damageEnemy(enemy, enemy.frozenTick.damage, enemy.frozenTick.sourceTower);
        enemy.frozenTick.timer += 0.25;
      }
    }

    // Tunneling (Savanah's Sandworm/Desert Termite): a periodic cooldown
    // that starts a tunneledRemaining countdown every tunnelInterval
    // seconds, surfacing again once tunnelDuration has elapsed. Ticks
    // unconditionally, regardless of the immobilize/infect check below —
    // a stun that lands before an enemy tunnels still freezes it (the
    // movement-blocking `return` below takes priority either way), but
    // the tunnel clock itself keeps running underneath so the enemy still
    // resurfaces on schedule once the stun wears off, and it stays
    // untargetable (findNearestEnemyInRange/getEnemiesInRadius above) the
    // entire time it's tunneled regardless of what else is happening to
    // it.
    if (enemy.tunnelInterval > 0) {
      if (enemy.tunneledRemaining > 0) {
        enemy.tunneledRemaining = Math.max(0, enemy.tunneledRemaining - deltaSeconds);
      } else {
        enemy.tunnelCooldown -= deltaSeconds;
        if (enemy.tunnelCooldown <= 0) {
          enemy.tunneledRemaining = enemy.tunnelDuration;
          enemy.tunnelCooldown += enemy.tunnelInterval;
        }
      }
    }

    // Grabbed by a Tanglement root, stunned by Infect Path's spore
    // infection, and/or fully frozen by Arctic Willow's Brittle Path —
    // any one alone (or several at once) holds the enemy in place;
    // movement only, burn/freeze-tick damage above still tick normally.
    // All 3 timers count down regardless of which ones are actually
    // still active, so whichever ends first just quietly reaches 0
    // without affecting the others.
    if (enemy.immobilizedRemaining > 0 || enemy.infectedRemaining > 0 || enemy.frozenRemaining > 0) {
      enemy.immobilizedRemaining = Math.max(0, enemy.immobilizedRemaining - deltaSeconds);
      enemy.infectedRemaining = Math.max(0, enemy.infectedRemaining - deltaSeconds);
      enemy.frozenRemaining = Math.max(0, enemy.frozenRemaining - deltaSeconds);
      if (enemy.frozenRemaining <= 0) enemy.frozenTick = null;
      return;
    }

    // getEnemyPath() prefers this enemy's own open-field route
    // (enemy.path) when it has one; otherwise falls back to path 0 for
    // any enemy without its own pathIndex (a synthetic test fixture,
    // say) — harmless on every ordinary built-in map, and exactly
    // matches the old single-path behavior for Marshland.
    const path = getEnemyPath(enemy);
    const effectiveSpeed = enemy.slow ? enemy.speed * enemy.slow.multiplier : enemy.speed;
    let remaining = effectiveSpeed * deltaSeconds;
    while (remaining > 0 && enemy.waypointIndex < path.length - 1) {
      const target = path[enemy.waypointIndex + 1];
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

  // Enemies that died this frame (for bounty payout) — distinct from ones
  // that merely reached the final waypoint, which pay no bounty. Zombies
  // are excluded here even though a zombie's own origin enemy did die (that
  // death just never reached this point — see turnIntoZombie(), called
  // from resolveProjectile() before this sweep ever sees it as "killed")
  // — a zombie's own eventual removal (below) is never a bounty-eligible
  // kill either.
  const killed = activeEnemies.filter((enemy) => enemy.health <= 0 && !enemy.isZombie && !enemy.isPurpleZombie);

  // Enemies that reached the goal alive this frame (the base/player-health
  // system in game.js reads this right after calling updateEnemies() to
  // deduct health) — kept as a module-level var + getter (see
  // getLastLeakedEnemies() below) rather than changing updateEnemies()'s
  // own return value, so every existing caller/test that already destructures
  // "the killed array" out of that return value keeps working unchanged.
  lastLeakedEnemies = activeEnemies.filter(
    (enemy) => !enemy.isZombie && enemy.health > 0 && enemy.waypointIndex >= getEnemyPath(enemy).length - 1
  );

  // Drop enemies that died or reached the final waypoint (the base/goal —
  // an open-field enemy's own route's last waypoint IS the goal
  // structure's position, see createEnemyInstance()) — or, for a zombie,
  // that it exploded (collided with a living enemy, or reached the
  // path's/route's start) this frame.
  activeEnemies = activeEnemies.filter((enemy) => {
    if (enemy.isZombie) return !enemy.markedForRemoval;
    return enemy.health > 0 && enemy.waypointIndex < getEnemyPath(enemy).length - 1;
  });

  return killed;
}

// Converts a just-killed, non-boss enemy into a zombie instead of letting
// it be swept up as a normal kill — called from resolveProjectile() in
// game.js the instant a Mushroom spore's zombify roll succeeds, which
// happens *after* this frame's updateEnemies() has already run (see
// update()'s call order in game.js), so setting health back to a positive
// number here is enough to keep the enemy out of the next frame's normal
// "killed" sweep for good; isZombie routes it to updateZombieMovement()
// instead of ordinary forward movement from here on.
function turnIntoZombie(enemy, explosionDamage) {
  enemy.isZombie = true;
  enemy.health = 1;
  enemy.zombieExplosionDamage = explosionDamage;
  // enemy.waypointIndex is left as-is: it's already "the waypoint behind
  // the enemy's current position" (forward movement always targets
  // waypointIndex + 1), which is exactly the first target a backward walk
  // needs.
}

// The Fungal Mess's (Mushroom's Prodigy) reanimation: converts a just-
// killed, non-boss enemy into a "purple zombie" instead of letting it be
// swept up as a normal kill — called from resolveProjectile() in game.js
// when its reanimateChance roll succeeds. Deliberately NOT isZombie: true
// — a purple zombie is a much simpler, distinct state (per direct
// instruction, to keep it from colliding with Decay Path's own zombie
// system): resetting health to a positive number here is enough on its
// own to dodge the next frame's "killed" sweep above (the same trick
// turnIntoZombie() uses), and since isZombie/isPurpleZombie both stay
// false/true independently, updateEnemies() just keeps running this
// enemy through its ordinary forward-movement code with no rerouting —
// it walks toward the goal at its own normal speed, same as before it
// died, and deals the flat purple-zombie leak damage (see game.js's
// update()) instead of its own maxHealth if it gets there.
function turnIntoPurpleZombie(enemy) {
  enemy.isPurpleZombie = true;
  enemy.health = 1;
}

// How close a zombie needs to get to a living enemy to detonate.
const ZOMBIE_COLLISION_RADIUS = 18;

// Walks a zombie backward through the waypoint list (the mirror image of
// the forward-movement loop above) and checks for a collision with a
// living enemy after moving. Marks the zombie markedForRemoval — rather
// than setting health <= 0, which the normal sweep would treat as a real
// kill — whether it reached the start or blew up on something.
function updateZombieMovement(enemy, deltaSeconds) {
  // Same getEnemyPath() preference as the forward-movement loop above —
  // an open-field zombie walks backward through its own spawn-to-goal
  // route (the exact one it walked forward through), reaching "the
  // start" (waypointIndex < 0, below) exactly when it's back at its own
  // spawn point, with zero other changes needed here.
  const path = getEnemyPath(enemy);
  let remaining = enemy.speed * deltaSeconds;
  while (remaining > 0 && enemy.waypointIndex >= 0) {
    const target = path[enemy.waypointIndex];
    const dx = target.x - enemy.x;
    const dy = target.y - enemy.y;
    const dist = Math.hypot(dx, dy);
    enemy.heading = Math.atan2(dy, dx);

    if (dist <= remaining) {
      enemy.x = target.x;
      enemy.y = target.y;
      enemy.waypointIndex -= 1;
      remaining -= dist;
    } else {
      enemy.x += (dx / dist) * remaining;
      enemy.y += (dy / dist) * remaining;
      remaining = 0;
    }
  }

  if (enemy.waypointIndex < 0) {
    enemy.markedForRemoval = true; // reached the start — explodes harmlessly off-screen
    return;
  }

  // getEnemiesInRadius already excludes zombies (and the dead/unspawned),
  // so whatever it finds here is a legitimate, living, non-zombie victim.
  const [victim] = getEnemiesInRadius(enemy.x, enemy.y, ZOMBIE_COLLISION_RADIUS);
  if (victim) {
    damageEnemy(victim, enemy.zombieExplosionDamage);
    enemy.markedForRemoval = true;
  }
}

const ENEMY_DRAW_FUNCTIONS = {};

const BOSS_DRAW_FUNCTIONS = {};


function drawFallbackCircle(ctx, e) {
  ctx.fillStyle = e.color;
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawEnemyShape(ctx, enemy) {
  // Armored beetles no longer have any per-terrain art override — see
  // this file's own "per-terrain armored reskins (REMOVED)" comment
  // further up. Every terrain that still spawns them (Deep Forest/
  // Savanah/Volcanic) just falls through to the normal lookup below, same
  // literal beetle art ENEMY_DRAW_FUNCTIONS already has.
  const draw = enemy.isBoss ? BOSS_DRAW_FUNCTIONS[enemy.enemyKey] : ENEMY_DRAW_FUNCTIONS[enemy.enemyKey];
  (draw || drawFallbackCircle)(ctx, enemy);
}

function renderEnemies(ctx, time) {
  activeEnemies.forEach((enemy) => {
    if (!enemy.spawned) return;

    // Tunneled (Sandworm/Desert Termite mid-dive): hidden underground and
    // untargetable (see getEnemiesInRadius/findNearestEnemyInRange above),
    // so it draws as a mound in place of literally everything else below
    // — its own body, the health bar, burn/immobilize/infected status
    // rings included. Any pre-existing status effect (say, a burn or
    // infection applied just before it tunneled) keeps ticking down in
    // updateEnemies() regardless, it just doesn't get a visual while
    // hidden — consistent with "genuinely untouchable" meaning nothing
    // about it is visible either.
    // Rotate the art to face the enemy's current movement heading,
    // correcting for that type's own baked-in default facing direction
    // (see ENEMY_FACING_OFFSET/BOSS_FACING_OFFSET above). Pivoting around
    // the enemy's own (x, y) means drawEnemyShape's existing e.x/e.y-based
    // drawing code needs no changes — it's drawn exactly as before, just
    // inside a rotated context.
    const facingOffset = enemy.isBoss
      ? (BOSS_FACING_OFFSET[enemy.enemyKey] ?? 0)
      : (ENEMY_FACING_OFFSET[enemy.enemyKey] ?? 0);
    ctx.save();
    ctx.translate(enemy.x, enemy.y);
    ctx.rotate(enemy.heading + facingOffset);
    ctx.translate(-enemy.x, -enemy.y);
    if (enemy.isZombie) {
      // Zombies render green regardless of their original type's color —
      // cheapest way to reuse every type's existing art is to draw it
      // with enemy.color swapped out for the duration of this one call.
      const originalColor = enemy.color;
      enemy.color = '#4caf50';
      drawEnemyShape(ctx, enemy);
      enemy.color = originalColor;
    } else if (enemy.isPurpleZombie) {
      // Same color-swap trick as the green Decay-Path zombie above, just
      // purple.
      const originalColor = enemy.color;
      enemy.color = '#ab47bc';
      drawEnemyShape(ctx, enemy);
      enemy.color = originalColor;
    } else {
      drawEnemyShape(ctx, enemy);
    }
    ctx.restore();

    if (enemy.burn) {
      ctx.fillStyle = '#ff6600';
      ctx.beginPath();
      ctx.arc(enemy.x + enemy.radius * 0.7, enemy.y - enemy.radius * 0.7, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // A dashed brown ring reads as "wrapped/held" while a Tanglement grab
    // is active — distinct from the burn marker's small dot.
    if (enemy.immobilizedRemaining > 0) {
      ctx.save();
      ctx.strokeStyle = '#4e342e';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(enemy.x, enemy.y, enemy.radius + 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Infect Path's stun gets its own distinct look — a sickly green,
    // slowly pulsing glow hugging the body (via shadowBlur, same glow
    // technique fireflies already use elsewhere in this codebase, rather
    // than a canvas-compositing tint that would also bleed onto whatever's
    // drawn underneath) plus a few small fuzzy mold patches on top —
    // deliberately different from burn's small orange dot and Tanglement's
    // dashed ring, so "infected" reads as its own thing at a glance rather
    // than generic "stopped."
    if (enemy.infectedRemaining > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 4);
      ctx.save();
      ctx.shadowColor = '#7cb342';
      ctx.shadowBlur = 6 + pulse * 6;
      ctx.strokeStyle = `rgba(124, 179, 66, ${0.5 + pulse * 0.3})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(enemy.x, enemy.y, enemy.radius + 1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#7cb342';
      [[-0.5, -0.3], [0.4, -0.1], [0.1, 0.4], [-0.3, 0.35]].forEach(([dx, dy]) => {
        ctx.beginPath();
        ctx.arc(enemy.x + dx * enemy.radius, enemy.y + dy * enemy.radius, enemy.radius * 0.18, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Arctic Willow's Brittle Path full freeze gets its own distinct
    // look too — a cold icy-blue glow (same shadowBlur-glow technique
    // Infect Path's own stun uses just above, blue instead of green)
    // plus a few small angular ice-shard marks, so "frozen" reads as its
    // own thing rather than blending into Tanglement's dashed ring or
    // Infect Path's mold patches.
    if (enemy.frozenRemaining > 0) {
      ctx.save();
      ctx.shadowColor = '#4fc3f7';
      ctx.shadowBlur = 8;
      ctx.strokeStyle = 'rgba(79, 195, 247, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(enemy.x, enemy.y, enemy.radius + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = '#b3e5fc';
      [[-0.45, -0.35], [0.35, -0.2], [0, 0.4]].forEach(([dx, dy]) => {
        const sx = enemy.x + dx * enemy.radius;
        const sy = enemy.y + dy * enemy.radius;
        ctx.beginPath();
        ctx.moveTo(sx, sy - enemy.radius * 0.16);
        ctx.lineTo(sx + enemy.radius * 0.1, sy);
        ctx.lineTo(sx, sy + enemy.radius * 0.16);
        ctx.lineTo(sx - enemy.radius * 0.1, sy);
        ctx.closePath();
        ctx.fill();
      });
    }

    const barWidth = enemy.radius * 2;
    const healthRatio = Math.max(0, enemy.health / enemy.maxHealth);
    ctx.fillStyle = '#000';
    ctx.fillRect(enemy.x - barWidth / 2, enemy.y - enemy.radius - 8, barWidth, 4);
    ctx.fillStyle = '#e53935';
    ctx.fillRect(enemy.x - barWidth / 2, enemy.y - enemy.radius - 8, barWidth * healthRatio, 4);

    // Armor telegraph (direct request): always visible, not just on a
    // failed hit — the whole point is the player understanding *before*
    // attacking why a weak tower will do nothing, not being left to
    // guess after their shots silently fail. Sits just above the health
    // bar so it reads as "this enemy" rather than a separate HUD element.
    if (enemy.armorThreshold > 0) drawArmorShieldIcon(ctx, enemy.x, enemy.y - enemy.radius - 15, enemy.radius * 0.5);
  });
}

// A simple metallic shield badge — deliberately a different, unmistakable
// silhouette from the health bar/status rings every enemy already has, so
// "this one has armor" reads at a glance rather than blending into the
// existing UI chrome.
function drawArmorShieldIcon(ctx, x, y, size) {
  ctx.fillStyle = '#90a4ae';
  ctx.strokeStyle = '#263238';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 0.8, y - size * 0.5);
  ctx.lineTo(x + size * 0.8, y + size * 0.2);
  ctx.quadraticCurveTo(x + size * 0.8, y + size * 0.9, x, y + size * 1.2);
  ctx.quadraticCurveTo(x - size * 0.8, y + size * 0.9, x - size * 0.8, y + size * 0.2);
  ctx.lineTo(x - size * 0.8, y - size * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = '#eceff1';
  ctx.lineWidth = Math.max(1, size * 0.18);
  ctx.beginPath();
  ctx.moveTo(x - size * 0.35, y);
  ctx.lineTo(x - size * 0.1, y + size * 0.35);
  ctx.lineTo(x + size * 0.4, y - size * 0.35);
  ctx.stroke();
}
