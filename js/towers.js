// Generic tower + upgrade-path data model.
//
// Rules that apply to every tower:
// - Exactly 3 upgrade paths per tower.
// - Each path is an ordered track of 4 upgrades, bought in order, each pricier
//   than the last.
// - Buying a path's first upgrade locks the tower into that path; the other
//   two paths become unavailable for that tower instance (no switching).
//
// A path that hasn't been designed yet is represented as `null` in
// `upgradePaths` rather than omitted, so every tower visibly has 3 slots.
//
// Island/rock placement surfaces follow-up (Whirlpool/Deep Sea, relayed
// from the peer session): an optional top-level `waterType: true` flag,
// checked by game.js's own placement validity logic (isPointOnIsland()/
// MAP_REQUIRES_LAND_PLACEMENT, map.js) wherever a map requires tower
// placement to be on solid land/rock rather than directly in open
// water. None of the 5 towers below set it — every placement on those 2
// maps currently needs an island/rock, an intentional consequence of the
// request as given ("adds real placement-real-estate strategy to these
// maps") until a water-type tower exists. Left unset (not `false`) on
// every tower here, same "a flag is only written where it's true"
// convention `isBoss`/other boolean flags already follow in this
// codebase, rather than boilerplating `waterType: false` onto all 5.

const TOWER_TYPES = {
  // Crab (the only tower in this game -- see this file's own README-style
  // comment at the top of the file for the old "exactly 3 upgrade paths"
  // rules, still true here): built around a user-supplied reference sheet
  // of 5 hand-drawn pixel-art crabs at increasing size, from a tiny tan
  // crab up to a huge dark-purple one. Unlike a typical tower in this
  // engine, Crab has no procedural canvas art at all -- every tier is
  // always its own sprite (see renderTower's own crab branch below, and
  // SPRITE_MANIFEST's crab comment in sprites.js for the cropped tier
  // PNGs).
  //
  // The reference sheet's 5 poses map directly to a tier 0 (base,
  // placed-fresh look) plus 4 upgrade tiers along a single path -- so
  // CRAB_TIER_VISUAL_SIZE (below) encodes the artwork's own actual size
  // progression directly rather than via stats.sizeMultiplier (which
  // would double up with the already-different-sized source images).
  // The Molt Path's own upgrades therefore only carry a damageMultiplier
  // -- the "growing into a bigger, tougher shell" power fantasy is fully
  // told by the sprite swap already.
  //
  // Direct follow-up: the user supplied 2 more 5-crab reference sheets
  // (same tiny-to-huge tier progression) for Path 2/3 -- a crimson crab
  // with increasingly massive fighting claws, and a tan/gold crab
  // growing an ever-thicker crust of barnacles. Each path's own identity
  // (see renderTower's path-aware sprite-key dispatch below) is told the
  // same "sprite swap carries the power fantasy" way Molt Path's is, so
  // their own upgrades differentiate by PLAYSTYLE instead of inventing a
  // new mechanic: Brawler trades attack speed for much bigger hits
  // (committed, deliberate claw-swings), Barnacle trades peak damage for
  // a faster, longer-reaching snap (a sturdy, persistent reef-defender).
  // All 3 paths' own numbers are this assistant's placeholder judgment
  // call (no balance spec given beyond the art itself), tuned so their
  // final (tier-4) DPS lands in the same rough neighborhood (~45-65)
  // despite the very different interval/range/damage mixes -- flagged
  // here same as every other undirected number in this file.
  //
  // Placeholder balance (no spec given beyond "animate this crab art" --
  // this assistant's own judgment call, flagged here same as every other
  // undirected number in this file): base stats and the Molt Path's own
  // cost/damage curve mirror what used to be Pine Tree's (another simple
  // single-target tower with one real path) rather than inventing a new
  // curve from scratch -- a short range (130, crabs have short reach) is
  // this tower's one real flavor choice; see SHOP_ITEMS (game.js) for its
  // $60 placement cost.
  crab: {
    name: 'Crab',
    baseStats: {
      damage: 4,
      size: 16,
      color: '#c87a4a', // tan — tier 0's own shell color
      range: 130,
      attackInterval: 0.7,
    },
    upgradePaths: [
      {
        name: 'Molt Path',
        upgrades: [
          {
            name: 'First Molt',
            description: 'The crab molts into a bigger, tougher shell and hits harder.',
            cost: 50,
            effects: { damageMultiplier: 1.6 },
          },
          {
            name: 'Second Molt',
            description: 'Another molt, another size class — noticeably stronger pinch.',
            cost: 250,
            effects: { damageMultiplier: 1.7 },
          },
          {
            name: 'Third Molt',
            description: 'A large, dark-shelled crab now — hits considerably harder.',
            cost: 600,
            effects: { damageMultiplier: 1.8 },
          },
          {
            name: 'Final Molt',
            description: 'The biggest, darkest shell of all — this tier\'s heaviest hitter.',
            cost: 1250,
            effects: { damageMultiplier: 2.0 },
          },
        ],
      },
      {
        name: 'Brawler Path',
        upgrades: [
          {
            name: 'Iron Grip',
            description: 'A crimson, heavy-duty claw develops — slower swings, but each one lands much harder.',
            cost: 60,
            effects: { damageMultiplier: 1.9, attackIntervalMultiplier: 1.1, color: '#b43a2a' },
          },
          {
            name: 'Crusher Claw',
            description: "The claw's serrated ridge thickens — even heavier hits, at an even more deliberate pace.",
            cost: 300,
            effects: { damageMultiplier: 2.0, attackIntervalMultiplier: 1.1 },
          },
          {
            name: 'Siege Pincer',
            description: 'A towering, spine-covered claw now — every swing is a genuine haymaker.',
            cost: 700,
            effects: { damageMultiplier: 2.1, attackIntervalMultiplier: 1.15 },
          },
          {
            name: 'Titan Claw',
            description: 'The biggest claw in the tide pool — one committed pinch ends most fights outright.',
            cost: 1400,
            effects: { damageMultiplier: 2.3, attackIntervalMultiplier: 1.15 },
          },
        ],
      },
      {
        name: 'Barnacle Path',
        upgrades: [
          {
            name: 'Barnacle Crust',
            description: 'A hardy crust of barnacles grows over the shell — quicker, steadier snaps with a longer reach.',
            cost: 60,
            effects: { damageMultiplier: 1.3, attackIntervalMultiplier: 0.85, rangeMultiplier: 1.1, color: '#c9a227' },
          },
          {
            name: 'Tidepool Veteran',
            description: "Years on the reef sharpen this crab's reach and reflexes alike.",
            cost: 300,
            effects: { damageMultiplier: 1.4, attackIntervalMultiplier: 0.9, rangeMultiplier: 1.1 },
          },
          {
            name: 'Reef Sentinel',
            description: 'Barnacle-crusted and broad-shelled — holds its ground and keeps snapping.',
            cost: 700,
            effects: { damageMultiplier: 1.5, attackIntervalMultiplier: 0.9, rangeMultiplier: 1.15 },
          },
          {
            name: 'Living Reef',
            description: 'A whole miniature reef has grown across its shell — relentless, far-reaching, and always ready.',
            cost: 1400,
            effects: { damageMultiplier: 1.7, attackIntervalMultiplier: 0.85, rangeMultiplier: 1.2 },
          },
        ],
      },
    ],
  },
};

// Empty now that every other tower (and every Prodigy) is gone — kept
// (rather than deleted outright) because game.js's getProdigyTypeKeyFor/
// getProdigyOption still read through it generically on every maxed
// tower; an empty table just means "no tower has a Prodigy form,"
// correctly matching Crab actually having none, with no special-casing
// needed on the game.js side.
const PRODIGY_BASE_TYPE = {};

// Corpse Flower's Hazard Path gas cloud (and any future tower's own gas-
// cloud-style mechanic) always ticks on this fixed cadence — only a
// tier's damagePerTick/radius/color ever change, never the interval
// itself (see each tier's own effects.gasCloud in TOWER_TYPES above).
const GAS_CLOUD_TICK_INTERVAL = 0.2;

// Corpse Flower's Acidic Mixture Path: the acid projectile's own fixed
// firing cadence, explicitly stated by the user as "once every 2
// seconds" — completely independent of the tower's own base-attack
// cooldown (tower.stats.attackInterval). Only a tier's acid.damage/
// slowMultiplier/slowDuration ever change (see each tier's own
// effects.acid in TOWER_TYPES above), never this interval itself, same
// shape as GAS_CLOUD_TICK_INTERVAL just above.
const ACID_SHOT_INTERVAL = 2;

function createTower(typeKey) {
  const type = TOWER_TYPES[typeKey];
  if (!type) throw new Error(`Unknown tower type: ${typeKey}`);

  return {
    type: typeKey,
    chosenPath: null,
    upgradesPurchased: 0, // count of upgrades bought within the chosen path
    stats: { ...type.baseStats },
    // Open-field rework, part 2: this tower's own walk-cycle clock, in
    // radians — advanced by game.js's updateTowerMovement() only while
    // the tower is actually moving (so an idle/stationary tower holds a
    // static leg pose instead of marching in place), and read by
    // applyWalkingLegs() (this file) to drive the alternating-stride leg
    // animation. 0 and unused on every map before Deep Forest.
    walkPhase: 0,
    // Angle (radians) toward whatever this tower last actually fired at,
    // set by game.js's updateTowerAttack() the instant attackFlash resets
    // to ATTACK_FLASH_DURATION. Read-only visual state: tower.target itself
    // is re-evaluated every frame and may already point at a different
    // enemy (or null) by the time this renders, so the claw-swing direction
    // needs its own frozen snapshot of "where did that last swing aim,"
    // same reasoning as vineLashes' own per-lash angle below.
    attackAngle: 0,
    // Lifetime damage this specific placed tower has personally inflicted
    // (direct request: a running per-tower damage counter, shown in the
    // Selected Tower panel). Incremented in exactly one place — damageEnemy()
    // in enemies.js, which every damage source in the game already funnels
    // through — by having each call site pass itself as damageEnemy's new
    // optional third (sourceTower) argument. A hit armor fully negates never
    // reaches the increment (damageEnemy returns before touching health at
    // all), so a tower's counter only ever grows by damage that actually
    // landed. Reset to 0 by createTower() here, so a sold-and-rebought tower
    // (or a Prodigy upgrade's brand-new instance replacing the old one, same
    // as every other field here) starts its count over rather than
    // inheriting the old tower's total — deliberate: this is "what has THIS
    // placed tower done," not a persistent per-slot or per-type lifetime
    // stat.
    totalDamageDealt: 0,
    // Booming Bananas (new feature) only: seconds since this was placed,
    // and that same value normalized to 0..1 against its own fuse length
    // — set by updateBoomingBananas() in game.js, read by
    // drawBoomingBananas() below to grow/brighten the lit-fuse spark as
    // detonation approaches. 0 and unused on every other tower type.
    fuseTimer: 0,
    fuseProgress: 0,
    // 'projectile' unless a type states its own baseAttackType (Prodigies
    // only, so far — e.g. the Sunlit Conductor's continuous ray — since
    // every other tower starts as a thrown projectile and only switches
    // via an upgrade effect; Prodigies have no upgrades of their own to
    // do that switch with, so they need to be able to state it up front).
    attackType: type.baseAttackType || 'projectile',
    glow: null,
    burn: null,
    flame: null, // 'small' | 'large' — a visual-only flame overlay
    puddle: null, // magma-puddle config, once bought
    puddleCooldown: 0,
    activePuddles: [], // live puddle instances: {x, y, radius, damagePerSecond, remaining}
    orbit: null, // orbiting-ember config, once bought
    orbitAngle: 0,
    sparks: null, // 'small' — visual-only spark overlay, once bought (Storm Path)
    boltMark: false, // visual-only lightning mark on the flower's head, once bought (Storm Path)
    fireMark: false, // visual-only fire mark on the flower's face, once bought (Solar Path's Precision Rays)
    spark: null, // single-target periodic jolt config, once bought (Storm Path)
    sparkCooldown: 0,
    shockwave: null, // AoE periodic pulse config, once bought (Storm Path)
    shockwaveCooldown: 0,
    shockwavePulse: 0, // seconds left of the shockwave's expanding-ring visual
    clouds: null, // decorative-only orbiting storm-cloud config, once bought (Storm Path)
    cloudsAngle: 0,
    // Thorn vines (Rose's Thorn Path): a second, independent attack that
    // ticks on its own cooldown alongside the tower's normal attack — see
    // updateTowerVines() in game.js. vineCount is literal "how many vines"
    // (added to, not multiplied, by each tier); vineDamage/vineInterval are
    // introduced once by the `vine` effect and then scaled the same way
    // tower.stats.damage is by any later damageMultiplier.
    vineCount: 0,
    vineDamage: 0,
    vineInterval: 0,
    vineCooldown: 0,
    vineRangeMultiplier: 1,
    // Per-vine lash-animation state, one entry per vine (grown alongside
    // vineCount in purchaseUpgrade). { timeRemaining, angle } — set by
    // updateTowerVines() in game.js whenever that specific vine actually
    // hits something, so renderRoseVines() can swing it toward the target
    // and back instead of leaving it at its fixed idle angle.
    vineLashes: [],
    moreThorns: false, // visual-only denser thorn spikes, once bought
    tallStem: false, // visual-only taller stem, once bought
    // Root traps (Rose's Root Path): fixed ground spots near the tower,
    // placed once at purchase time (see spawnRoseRoots()), each one-shot —
    // the first enemy to touch one is damaged and it's removed from this
    // list. { x, y, damage } per entry; checked every frame in game.js's
    // updateTowerRoots().
    roots: [],
    bodyRootGrowths: false, // visual-only roots on the plant's own body, once bought (Rootbound)
    bodyFlowerGrowths: 0, // count of small rose-bud growths on the body, additive (Tanglement/Stranglement)
    longThorns: false, // visual-only — lengthens bodyRootGrowths, once bought (Stranglement)
    // Root grab (Tanglement): a chance, on top of a root's normal hit, to
    // also immobilize the enemy and deal bonus damage — see
    // updateTowerRoots() in game.js and enemy.immobilizedRemaining in
    // enemies.js. All three start at 0/falsy so a Rose without Tanglement
    // never rolls for it.
    rootGrabChance: 0,
    rootGrabDamage: 0,
    rootGrabDuration: 0,
    // Thorn-shot (Rose's Projectile Path): a second, independent ranged
    // attack alongside the base one — same spirit as Thorn Path's vines,
    // just a travel-time projectile instead of a melee-style tick. See
    // updateTowerThornShot()/spawnThornProjectile() in game.js.
    hasThornShot: false,
    thornShotDamage: 0,
    thornShotInterval: 0,
    thornShotCooldown: 0,
    thornShotCount: 1, // projectiles fired per shot, once hasThornShot is true
    thornShotPoison: null, // {damagePerSecond, duration} once bought
    // Mushroom's Decay Path: zombifyChance/zombieExplosionDamage feed into
    // every spore projectile this tower fires (see spawnProjectile() in
    // game.js) — resolveProjectile() rolls the zombify chance itself when
    // a spore's hit is the killing blow. capHeightMultiplier/hasSkull/
    // gasColor are purely visual (drawMushroom()).
    capHeightMultiplier: 1,
    zombifyChance: 0,
    zombieExplosionDamage: 0,
    hasSkull: false,
    gasColor: null,
    // Mushroom's Enable Path: { attackIntervalMultiplier?, damageMultiplier?,
    // rangeMultiplier? } once bought, applied to *other* towers within this
    // Mushroom's range each tick — see game.js's getStrongestAuraFor(). null
    // for every tower that never bought into this path (including Decay/
    // Infect Mushrooms), so "does this tower grant an aura" is just a
    // truthy check.
    aura: null,
    // Enable Path visuals — all purely cosmetic (drawMushroom()). glow
    // (Speed) and capHeightMultiplier (shared with Decay) are already
    // generic fields reused here; these are new to this path.
    sporeParticles: false, // Speed: a couple of small drifting spore flecks, lighter than gasColor's heavier cloud
    capWidthMultiplier: 1, // Range/Fungus Juice: the cap visibly widens
    gillLines: false, // Range and up: extra gill detail under the cap
    showAuraRing: false, // Fungus Juice only: a faint ring at the aura's actual radius
    // Mushroom's Infect Path: { chance, duration } once bought, REPLACED
    // (not compounded) by each later tier the same way Enable Path's aura
    // and Decay's zombifyChance already are — each tier states its own
    // complete absolute numbers, not a delta on the last. Rolled once a
    // second per enemy currently in range — see updateTowerInfectStun() in
    // game.js. infectCooldown is the periodic timer driving that roll
    // (same "don't fire instantly on purchase" convention puddle/spark/
    // shockwave already use). The species drawn also changes per tier —
    // see drawInfectMushroom() in this file — so chosenPath/
    // upgradesPurchased alone (not a separate flag) pick the art once this
    // is non-null.
    infectStun: null,
    infectCooldown: 0,
    attackCooldown: 0, // seconds until this tower can attack again
    target: null, // the enemy it's currently aiming at, if any
    attackFlash: 0, // seconds left of the "just fired" visual pulse
    // Generic, like attackFlash above — seconds left of a "just landed a
    // killing blow" visual pulse, set by damageEnemy() in enemies.js
    // whenever a hit it's crediting to sourceTower brings the victim's
    // health to 0 or below. 0 for every tower that never reads it (every
    // base tower, and 3 of the 4 Prodigies) — only The Fungal Mess's own
    // draw function (make-Prodigies-cooler follow-up) currently reacts to
    // it, but it's kept generic here rather than Fungal-Mess-specific in
    // case a future tower wants the same "something just died" flourish.
    killFlash: 0,
    // Corpse Flower's Hazard Path only. hasSpikes is purely visual (tier 1
    // and up, drawCorpseFlower()). gasCloud (tier 2 and up) is a whole-
    // object {radius, damagePerTick, color}, null until then — a
    // persistent, always-on AoE damage zone centered on the tower,
    // distinct from its own attack entirely (see updateTowerGasCloud() in
    // game.js, and GAS_CLOUD_TICK_INTERVAL above for the fixed cadence it
    // ticks on). gasCloudCooldown counts down to the next tick the same
    // "don't fire instantly on purchase" way every other periodic effect
    // in this file already does.
    hasSpikes: false,
    gasCloud: null,
    gasCloudCooldown: 0,
    // Corpse Flower's Acidic Mixture Path only (mutually exclusive with
    // Hazard Path above). acid is a whole-object {damage, slowMultiplier,
    // slowDuration}, null until that path's first tier — a distinct
    // projectile fired on its own fixed ACID_SHOT_INTERVAL cadence (see
    // updateTowerAcidShot() in game.js), completely separate from the
    // tower's own base attack. acidCooldown counts down to the next shot
    // the same "don't fire instantly on purchase" way every other
    // periodic effect in this file already does.
    acid: null,
    acidCooldown: 0,
    // Arctic Willow's Frosted Path only. slow is a whole-object
    // {multiplier, duration} replace each tier, null until the path's
    // first tier — rides along on the tower's own ordinary attack via the
    // generalized projectile.slow field (see spawnProjectile()/
    // resolveProjectile() in game.js), not a separate shot or its own
    // cooldown, unlike gasCloud/acid above. icicleCount (tiers 1/3) and
    // hasIceSpikes (tier 3)/hasIcicleRing (tier 4) are purely visual,
    // drawn by drawArcticWillow()/drawIcicleRing() in this file.
    slow: null,
    icicleCount: 0,
    hasIceSpikes: false,
    hasIcicleRing: false,
    // Arctic Willow's Brittle Path only (mutually exclusive with Frosted
    // Path above — a tower can only ever have one chosenPath). freeze is
    // a whole-object {duration, tickDamage} replace each tier, null
    // until the path's first tier — rides along on the tower's own
    // ordinary attack via the generalized projectile.freeze field (see
    // spawnProjectile()/resolveProjectile() in game.js and applyFreeze()
    // in enemies.js), the exact same shape slow above already uses, just
    // for a full stop instead of a partial one. hasBrittleStems (tier 2)/
    // hasIceCubes (tier 3) are purely visual, drawn by
    // drawArcticWillow()/drawArcticWillowCatkin() in this file — "grow
    // bigger" (tiers 1/2/4) and "turn purple"/"glowing purple" (tiers
    // 1/2 and 3/4 respectively) reuse the already-generic
    // sizeMultiplier/color/glow effects instead of needing fields of
    // their own.
    freeze: null,
    hasBrittleStems: false,
    hasIceCubes: false,
    // Arctic Willow's Avalanche Path only (mutually exclusive with
    // Frosted/Brittle above). splash is a whole-object {radius, damage,
    // slow?, reburstChance?} replace each tier, null until the path's
    // first tier — same "rides along on the tower's own ordinary attack
    // via the generalized projectile pipeline" convention slow/freeze
    // above already use, see spawnProjectile()/resolveProjectile() in
    // game.js. hasSnowballClusters (tier 1)/hasSnowdrift (tier 2)/
    // hasSnowDrape (tier 3)/hasFallingIceShards (tier 4) are purely
    // visual, drawn by drawArcticWillow()/drawArcticWillowCatkin() in
    // this file — "grows taller" (tiers 3/4) and "glowing pale blue"
    // (tier 4) reuse the already-generic sizeMultiplier/glow effects
    // instead of needing fields of their own.
    splash: null,
    hasSnowballClusters: false,
    hasSnowdrift: false,
    hasSnowDrape: false,
    hasFallingIceShards: false,
    // Banana Plant's Tangle Path (direct follow-up request, relayed from
    // the peer session): root is a whole-object replace (same convention
    // as slow/freeze/splash above) — {chance, duration, catchSecond?,
    // catchRadius?, dot?}, null until the path's first tier. Rides along
    // on the tower's own ordinary attack via the generalized
    // projectile.root field (spawnProjectile()/resolveProjectile(),
    // game.js) and applyRoot() (enemies.js), not a separate shot.
    root: null,
    // Tangle Path tier 3 only: a periodic, attack-cycle-independent pulse
    // (own cooldown, same "don't fire instantly" convention puddle/spark/
    // shockwave already use) — see updateTowerRootPulse() in game.js.
    rootPulse: null,
    rootPulseCooldown: 0,
    // Banana Plant's Bulb Path, tiers 3-4 only: a second, independent
    // attack hitting up to targetCount enemies per cycle (whole-object
    // replace, same convention as root above) — see updateTowerStems() in
    // game.js.
    stems: null,
    stemsCooldown: 0,
    // Banana Plant's Bloom Path (direct follow-up request: "a genuinely
    // new mechanic, not reused from another tower"): whole-object replace,
    // same convention as root/slow/freeze/splash above — {multiplier,
    // duration, dot?, radius?, slow?}, null until the path's first tier.
    // Rides along on the tower's own ordinary attack via the generalized
    // projectile.pollenCloud field and applyPollenCloud() (enemies.js).
    pollenCloud: null,
    // Pine Tree's Pinecone Path (direct request): a second, independent
    // attack on its own cooldown, same "don't fire instantly" convention
    // puddle/spark/shockwave/rootPulse/stems above already use — whole-
    // object replace {count, damage, interval}, null until the path's
    // first tier. See updateTowerPinecones() in game.js. pineconeVisualCount
    // and hasDarkStump are visual-only, read by drawPineTree() below.
    pinecone: null,
    pineconeCooldown: 0,
    pineconeVisualCount: 0,
    hasDarkStump: false,
    // The Mangler (Rose's Prodigy) only: every grabInterval seconds,
    // grabs one random non-boss enemy in range for grabDamage bonus
    // damage, holding it immobilized for grabDuration — on top of (not
    // instead of) the tower's own normal continuous attack. See
    // updateTowerGrab() in game.js. 0 for every tower without a
    // grabInterval of its own, so the `if (tower.grabInterval > 0)` gate
    // in updateTowerAttack skips everyone else entirely. grabCooldown
    // starts at the full interval, same "don't fire instantly" convention
    // every other periodic effect in this file already uses.
    grabInterval: type.grabInterval || 0,
    grabDamage: type.grabDamage || 0,
    grabDuration: type.grabDuration || 0,
    grabCooldown: type.grabInterval || 0,
    // Same "just fired" pulse shape as attackFlash above, but for the grab
    // specifically (make-Prodigies-cooler follow-up) — The Mangler's own
    // vines visibly lunge/flash right as a grab actually lands, distinct
    // from its separate continuous-attack flash. 0 for every tower without
    // a grabInterval of its own.
    grabFlash: 0,
    // The Fungal Mess (Mushroom's Prodigy) only: chance, on a killing
    // blow, that the victim reanimates as a purple zombie instead of
    // dying outright — a completely separate state from Decay Path's
    // isZombie (see turnIntoPurpleZombie() in enemies.js for exactly how
    // and why). 0 for every tower without one.
    reanimateChance: type.reanimateChance || 0,
    // Amorphophallus titanum (Corpse Flower's Prodigy) only. gasRing is a
    // whole-object {innerRadius, outerRadius, damagePerTick, color}, null
    // for every other tower — a persistent ring-shaped (not filled-disc)
    // AoE damage zone centered on the tower, same "set once at creation,
    // no upgrade path to grant it later" convention grabInterval/
    // reanimateChance above already use for Prodigy-only fields. See
    // updateTowerGasRing() in game.js. gasRingCooldown starts at the
    // fixed GAS_CLOUD_TICK_INTERVAL, same "don't fire instantly" shape
    // tower.gasCloudCooldown above already follows.
    gasRing: type.gasRing || null,
    gasRingCooldown: type.gasRing ? GAS_CLOUD_TICK_INTERVAL : 0,
    // Amorphophallus titanum's bloom attack only: whole-object {interval,
    // damage, targetCount, slowMultiplier, slowDuration, color}, null for
    // every other tower. bloomCooldown starts at the bloom's own interval
    // (don't fire instantly); bloomProgress is a separate countdown (0
    // when idle) that drives the flower's own "just bloomed" opening
    // visual in drawAmorphophallusTitanum() — distinct from attackFlash,
    // since this is a much slower, longer pulse than the base attack's.
    bloom: type.bloom || null,
    bloomCooldown: type.bloom ? type.bloom.interval : 0,
    bloomProgress: 0,
    // Salix Alaxensis (Arctic Willow's Prodigy) only: whole-object
    // {interval, radius, damage, freeze: {duration, tickDamage}}, null for
    // every other tower — same "set once at creation, no upgrade path to
    // grant it later" convention gasRing/bloom above already use.
    // stompCooldown starts at the stomp's own interval (don't fire
    // instantly); stompFlash is the same "just fired" pulse shape as
    // grabFlash above, for the yeti's own ground-slam visual.
    stomp: type.stomp || null,
    stompCooldown: type.stomp ? type.stomp.interval : 0,
    stompFlash: 0,
  };
}

// Returns the next purchasable upgrade for a given path, or null if that
// path is undesigned, locked out by a different chosen path, or maxed out.
function getAvailableUpgrade(tower, pathIndex) {
  const type = TOWER_TYPES[tower.type];
  const path = type.upgradePaths[pathIndex];
  if (!path) return null;
  if (tower.chosenPath !== null && tower.chosenPath !== pathIndex) return null;

  const nextIndex = tower.chosenPath === pathIndex ? tower.upgradesPurchased : 0;
  return path.upgrades[nextIndex] || null;
}

function purchaseUpgrade(tower, pathIndex) {
  const upgrade = getAvailableUpgrade(tower, pathIndex);
  if (!upgrade) return false;

  if (tower.chosenPath === null) tower.chosenPath = pathIndex;

  const effects = upgrade.effects;
  if (effects.damageMultiplier) {
    tower.stats.damage *= effects.damageMultiplier;
    // Applies to thorn-shot damage too (Projectile Path), same "on top of
    // current" stacking as the base attack — it doesn't have its own
    // separate damageMultiplier chain, it just rides along with the
    // tower's. Vine damage USED to ride along here the same way, but see
    // effects.vineDamage below for why that changed in the balance pass.
    if (tower.thornShotDamage) tower.thornShotDamage *= effects.damageMultiplier;
  }
  // Thorn Path's vine damage: 2nd balance pass (direct request: "make
  // towers not overpowered for their price"). This used to compound with
  // the path's own damageMultiplier chain exactly like the base attack
  // above — fine in isolation, but with 8 separate vines all getting the
  // SAME full 8x compounding (2x at Puncture, 2x at Overgrowth, 2x at
  // Vigorous) by tier 4, the vines alone dealt ~128 dps, more than double
  // the base attack's own 53 — the single worst $/DPS outlier found in
  // the whole roster (worse than the already-nerfed Sunflower Fire Path).
  // Switched to an explicit absolute-replace per tier instead (same
  // convention Corpse Flower's attackDamage/Mushroom's zombifyChance
  // already use) — each tier still states real growth (2 -> 4 -> 6 -> 8),
  // just not blind exponential compounding across 8 simultaneous hits.
  if (effects.vineDamage !== undefined) tower.vineDamage = effects.vineDamage;
  if (effects.sizeMultiplier) tower.stats.size *= effects.sizeMultiplier;
  if (effects.attackIntervalMultiplier) tower.stats.attackInterval *= effects.attackIntervalMultiplier;
  if (effects.color) tower.stats.color = effects.color;
  if (effects.glow) tower.glow = effects.glow;
  if (effects.flame) tower.flame = effects.flame;
  if (effects.attackType) tower.attackType = effects.attackType;
  if (effects.burn) tower.burn = effects.burn;
  if (effects.puddle) {
    tower.puddle = effects.puddle;
    tower.puddleCooldown = effects.puddle.interval; // don't fire instantly on purchase
  }
  if (effects.orbit) tower.orbit = effects.orbit;
  if (effects.rangeMultiplier) tower.stats.range *= effects.rangeMultiplier;
  if (effects.sparks) tower.sparks = effects.sparks;
  if (effects.boltMark) tower.boltMark = true;
  if (effects.fireMark) tower.fireMark = true;
  if (effects.spark) {
    tower.spark = effects.spark;
    tower.sparkCooldown = effects.spark.interval; // don't fire instantly on purchase
  }
  if (effects.shockwave) {
    tower.shockwave = effects.shockwave;
    tower.shockwaveCooldown = effects.shockwave.interval; // don't fire instantly on purchase
  }
  if (effects.clouds) tower.clouds = effects.clouds;
  if (effects.vine) {
    tower.vineDamage = effects.vine.damage;
    tower.vineInterval = effects.vine.interval;
    tower.vineCooldown = effects.vine.interval; // don't fire instantly on purchase
  }
  if (effects.addVines) {
    tower.vineCount += effects.addVines;
    while (tower.vineLashes.length < tower.vineCount) tower.vineLashes.push({ timeRemaining: 0, angle: 0 });
  }
  if (effects.moreThorns) tower.moreThorns = true;
  if (effects.vineRangeMultiplier) tower.vineRangeMultiplier *= effects.vineRangeMultiplier;
  if (effects.tallStem) tower.tallStem = true;
  if (effects.roots) {
    // Passes the roots already placed so a later tier's new ones don't
    // land on top of an earlier tier's (separation is checked across all
    // of them, not just within one call's own batch).
    const spots = spawnRoseRoots(tower.x, tower.y, effects.roots.count, tower.roots);
    spots.forEach((spot) => tower.roots.push({ x: spot.x, y: spot.y, damage: effects.roots.damage }));
  }
  if (effects.bodyRootGrowths) tower.bodyRootGrowths = true;
  if (effects.bodyFlowerGrowths) tower.bodyFlowerGrowths += effects.bodyFlowerGrowths;
  if (effects.longThorns) tower.longThorns = true;
  if (effects.rootGrab) {
    tower.rootGrabChance = effects.rootGrab.chance;
    tower.rootGrabDamage = effects.rootGrab.damage;
    tower.rootGrabDuration = effects.rootGrab.duration;
  }
  if (effects.thornShot) {
    tower.hasThornShot = true;
    tower.thornShotDamage = effects.thornShot.damage;
    tower.thornShotInterval = effects.thornShot.interval;
    tower.thornShotCooldown = effects.thornShot.interval; // don't fire instantly on purchase
  }
  if (effects.thornShotCountMultiplier) tower.thornShotCount *= effects.thornShotCountMultiplier;
  if (effects.thornShotPoison) tower.thornShotPoison = effects.thornShotPoison;
  if (effects.capHeightMultiplier) tower.capHeightMultiplier *= effects.capHeightMultiplier;
  // zombifyChance/zombieExplosionDamage REPLACE the previous value (each
  // tier states its own new number outright — "30%, replacing 20%"), not
  // compound with it, unlike every multiplier-based effect above.
  if (effects.zombifyChance !== undefined) tower.zombifyChance = effects.zombifyChance;
  if (effects.zombieExplosionDamage) tower.zombieExplosionDamage = effects.zombieExplosionDamage;
  if (effects.hasSkull) tower.hasSkull = true;
  if (effects.gasColor) tower.gasColor = effects.gasColor;
  // Mushroom's Enable Path: each tier's aura REPLACES the previous tier's
  // outright (its own complete, absolute spec — e.g. owning "Power" means
  // nearby towers get exactly 1.5x damage, full stop) rather than
  // compounding with it the way every multiplier-based effect above does.
  // The numbers don't cleanly compound tier-to-tier (Speed's 0.8x and
  // Fungus Juice's 0.7x aren't related by some other tier's multiplier;
  // Power/Range's clean 1.5x and Fungus Juice's clean 2x read as deliberately-
  // chosen final values, not products) — read as a deliberate design call,
  // not an oversight, and applied the same way zombifyChance already does
  // for the same reason. See game.js's getStrongestAuraFor()/
  // updateTowerAttack() for where the aura is actually applied to other
  // towers each tick (never written into any tower's own base stats).
  if (effects.aura !== undefined) {
    tower.aura = effects.aura;
    // The "Range" tier's 1.5x (and Fungus Juice's 2x) widens the Mushroom's
    // OWN attack range to match, since that same stat doubles as the
    // aura's radius — "whichever towers are in its range" reads one number
    // both ways. Replaces whatever stats.range was set to by an earlier
    // aura tier rather than compounding, same reasoning as the aura object
    // itself (and safe to do unconditionally: Enable Path's tiers are
    // strictly sequential, so there's never an earlier non-aura range
    // multiplier on this tower to clobber).
    const baseRange = TOWER_TYPES[tower.type].baseStats.range;
    tower.stats.range = baseRange * (effects.aura.rangeMultiplier || 1);
  }
  if (effects.sporeParticles) tower.sporeParticles = true;
  if (effects.capWidthMultiplier) tower.capWidthMultiplier *= effects.capWidthMultiplier;
  if (effects.gillLines) tower.gillLines = true;
  if (effects.showAuraRing) tower.showAuraRing = true;
  if (effects.infectStun !== undefined) {
    tower.infectStun = effects.infectStun;
    tower.infectCooldown = 1; // don't roll instantly on purchase
  }
  // consumeTowersInRange (Neurological) is handled entirely in game.js's
  // activateRegion — it needs the global towers list (to actually remove
  // them) and the player's confirmation first, neither of which belongs
  // in this generic, side-effect-free-on-other-towers function. Nothing
  // to do with it here beyond leaving it in `effects` for that caller to
  // read.

  // Corpse Flower's Hazard Path: attackDamage is an absolute replace (see
  // its own TOWER_TYPES comment for why this is a different key from the
  // compounding damageMultiplier every other tower's paths use).
  if (effects.attackDamage !== undefined) tower.stats.damage = effects.attackDamage;
  if (effects.hasSpikes) tower.hasSpikes = true;
  if (effects.gasCloud) {
    tower.gasCloud = effects.gasCloud;
    tower.gasCloudCooldown = GAS_CLOUD_TICK_INTERVAL; // don't fire instantly on purchase
  }
  // Corpse Flower's Acidic Mixture Path: a whole-object replace (same
  // convention as gasCloud/puddle/spark/shockwave above) — see
  // updateTowerAcidShot()/spawnAcidProjectile() in game.js for the actual
  // firing/travel/impact logic, and ACID_SHOT_INTERVAL just below for why
  // this tower's own fixed firing cadence is never itself part of the
  // effects object (it never changes tier to tier, same as
  // GAS_CLOUD_TICK_INTERVAL never does for Hazard Path's gas).
  if (effects.acid) {
    tower.acid = effects.acid;
    tower.acidCooldown = ACID_SHOT_INTERVAL; // don't fire instantly on purchase
  }
  // Arctic Willow's Frosted Path: a whole-object replace (same convention
  // as gasCloud/acid above) — no cooldown of its own to reset, since it
  // isn't a separate periodic shot; it just rides along on the tower's
  // ordinary attack from here on (see spawnProjectile() in game.js).
  if (effects.slow) tower.slow = effects.slow;
  // icicleCount REPLACES the previous value (each tier states its own new
  // count outright — "a couple," then "more"), same convention
  // zombifyChance/attackDamage above already use. hasIceSpikes/
  // hasIcicleRing are purely visual, same boolean-flag convention as
  // hasSpikes/hasSkull above.
  if (effects.icicleCount !== undefined) tower.icicleCount = effects.icicleCount;
  if (effects.hasIceSpikes) tower.hasIceSpikes = true;
  if (effects.hasIcicleRing) tower.hasIcicleRing = true;
  // Arctic Willow's Brittle Path: freeze is a whole-object replace, same
  // convention as slow above — no cooldown of its own to reset, since
  // (also like slow) it isn't a separate periodic shot, it just rides
  // along on the tower's ordinary attack from here on (see
  // spawnProjectile() in game.js). hasBrittleStems/hasIceCubes are
  // purely visual, same boolean-flag convention as hasIceSpikes/
  // hasIcicleRing above.
  if (effects.freeze) tower.freeze = effects.freeze;
  if (effects.hasBrittleStems) tower.hasBrittleStems = true;
  if (effects.hasIceCubes) tower.hasIceCubes = true;
  // Arctic Willow's Avalanche Path: splash is a whole-object replace,
  // same convention as slow/freeze above — no cooldown of its own to
  // reset, since (also like slow/freeze) it isn't a separate periodic
  // shot, it just rides along on the tower's ordinary attack from here
  // on (see spawnProjectile() in game.js). The 4 has* flags are purely
  // visual, same boolean-flag convention as hasBrittleStems/hasIceCubes
  // above.
  if (effects.splash) tower.splash = effects.splash;
  if (effects.hasSnowballClusters) tower.hasSnowballClusters = true;
  if (effects.hasSnowdrift) tower.hasSnowdrift = true;
  if (effects.hasSnowDrape) tower.hasSnowDrape = true;
  if (effects.hasFallingIceShards) tower.hasFallingIceShards = true;
  // Banana Plant's Tangle Path: whole-object replace, no cooldown of its
  // own to reset (rides along on the ordinary attack), same convention
  // slow/freeze/splash above already use.
  if (effects.root) tower.root = effects.root;
  if (effects.rootPulse) {
    tower.rootPulse = effects.rootPulse;
    tower.rootPulseCooldown = effects.rootPulse.interval; // don't fire instantly on purchase
  }
  // Banana Plant's Bulb Path: whole-object replace, same "don't fire
  // instantly" convention puddle/spark/shockwave already use.
  if (effects.stems) {
    tower.stems = effects.stems;
    tower.stemsCooldown = effects.stems.interval;
  }
  // Banana Plant's Bloom Path: whole-object replace, same convention as
  // root/slow/freeze/splash above.
  if (effects.pollenCloud) tower.pollenCloud = effects.pollenCloud;
  // Pine Tree's Pinecone Path: whole-object replace, same "don't fire
  // instantly on purchase" convention puddle/spark/shockwave/rootPulse/
  // stems above already use.
  if (effects.pinecone) {
    tower.pinecone = effects.pinecone;
    tower.pineconeCooldown = effects.pinecone.interval;
  }
  if (effects.pineconeVisualCount !== undefined) tower.pineconeVisualCount = effects.pineconeVisualCount;
  if (effects.hasDarkStump) tower.hasDarkStump = true;

  tower.upgradesPurchased += 1;
  return true;
}

// Root spots have to land somewhere an enemy can actually reach — enemies
// (enemies.js's updateEnemies) walk the map's path polyline exactly along
// its centerline, not anywhere within the path's visual width, so a root
// placed just "near the tower" at random could easily miss the path
// entirely. This instead samples points that lie ON the path within
// ROOT_SPAWN_RADIUS of (cx, cy): it walks each path segment in short steps,
// keeps the sub-stretches that fall within range, then picks `count` points
// from that combined coverage using the game's own seeded random() (not
// Math.random(), per the determinism work) — rerolling a pick that lands
// too close to one already chosen so the roots read as separate spots, not
// a cluster. Gives up after a bounded number of attempts and returns
// however many distinct points it found (including none, if no path
// segment is in range at all — e.g. a tower placed in a far corner).
//
// Sized for Root Path's eventual 25 roots (Stranglement): the whole map's
// path is only ~1860px total, so a tight radius/separation (first tried:
// 100 / 30) could only fit a handful of points near a tower close to a
// corner before random retries stopped finding room — tested and bumped
// both up until a typical placement can actually reach 25. A tower in a
// genuinely path-sparse spot may still end up with fewer than requested;
// that's an accepted, documented limit of "best effort" placement rather
// than a hard guarantee.
const ROOT_SPAWN_RADIUS = 220;
const ROOT_MIN_SEPARATION = 18;

function spawnRoseRoots(cx, cy, count, existingPoints = []) {
  const coverage = [];
  let totalLength = 0;

  // Walks every one of the map's paths (not just one) so a Rose placed
  // near Savanah's temple, where both paths converge, can seed roots along
  // either — same generalization isPointOnPath() in map.js already made.
  MAP_PATHS.forEach((path) => {
    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i];
      const b = path[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const segmentLength = Math.hypot(dx, dy);
      if (segmentLength === 0) continue;

      const steps = Math.max(2, Math.ceil(segmentLength / 5));
      let runStart = null;
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const within = Math.hypot(a.x + dx * t - cx, a.y + dy * t - cy) <= ROOT_SPAWN_RADIUS;
        if (within && runStart === null) runStart = t;
        if ((!within || s === steps) && runStart !== null) {
          const runEnd = within ? t : (s - 1) / steps;
          const length = (runEnd - runStart) * segmentLength;
          if (length > 0) {
            coverage.push({ a, dx, dy, tStart: runStart, tEnd: runEnd, length });
            totalLength += length;
          }
          runStart = null;
        }
      }
    }
  });

  if (totalLength === 0) return [];

  const points = [];
  let attempts = 0;
  // A generous retry budget — later Root Path tiers call this with up to
  // 15 already-placed roots to avoid on top of their own batch's
  // separation, so it needs real headroom to still hit the requested count.
  while (points.length < count && attempts < (count + existingPoints.length) * 60) {
    attempts += 1;
    let target = random() * totalLength;
    const run = coverage.find((candidate) => {
      if (target <= candidate.length) return true;
      target -= candidate.length;
      return false;
    });
    if (!run) continue;

    const t = run.tStart + (target / run.length) * (run.tEnd - run.tStart);
    const x = run.a.x + run.dx * t;
    const y = run.a.y + run.dy * t;
    const tooClose = (p) => Math.hypot(p.x - x, p.y - y) < ROOT_MIN_SEPARATION;
    if (points.some(tooClose) || existingPoints.some(tooClose)) continue;
    points.push({ x, y });
  }

  return points;
}

// Lightens (positive percent) or darkens (negative) a "#rrggbb" color —
// a cheap way to fake depth/shading without creating gradient objects
// every frame (gradients are fine in moderation, but towers/enemies can
// redraw every frame, so plain fillStyle swaps stay cheaper at scale).
function shadeColor(hex, percent) {
  const num = parseInt(hex.slice(1), 16);
  const amt = Math.round(2.55 * percent);
  const r = Math.min(255, Math.max(0, (num >> 16) + amt));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + amt));
  const b = Math.min(255, Math.max(0, (num & 0xff) + amt));
  return `rgb(${r}, ${g}, ${b})`;
}

// ---------------------------------------------------------------------------
// Open-field rework, part 2 (core mechanic replacement, confirmed with the
// user as "replace it everywhere"): "Towers (plants) are no longer static
// placements — they get legs and walk around the map, each tower type
// with its own distinct movement speed (slow heavy towers vs. faster
// light ones, your judgment on which fits which)." Built on Deep Forest
// only, same as part 1 (goal structure/obstacles/enemy movement) — every
// other map's towers stay completely static, gated the same way, on
// MAP_OPEN_FIELD (see updateTowerMovement()/renderTower() in game.js).
// ---------------------------------------------------------------------------

// Crab is stationary (TOWER_WALK_SPEED.crab below) and never gets
// procedural legs underneath it (TOWER_LEG_COUNT.crab below) — its own
// sprite already draws its legs splayed out as part of the art itself.
// Both getTowerWalkSpeed()/getTowerLegCount() read these with `??`, not
// `||`, specifically so this explicit 0 sticks instead of being treated
// as "missing" and falling through to the DEFAULT_* constants.
const TOWER_WALK_SPEED = {
  // Crab stays put once placed — a crab defending a fixed stretch of sand,
  // not a potted plant that drifts off its own growing spot. Also sidesteps
  // the open-field "home pot" marker game.js draws at a wandered-off
  // tower's own home tile (drawTowerHomePot/getTowerHomePotColor below) —
  // a planter-pot visual that never made sense for a crab in the first
  // place; at walk speed 0 it never leaves home, so that marker simply
  // never has anything to draw.
  crab: 0,
};
const TOWER_LEG_COUNT = {
  crab: 0,
};
const DEFAULT_TOWER_WALK_SPEED = 14;
const DEFAULT_TOWER_LEG_COUNT = 4;

function getTowerWalkSpeed(typeKey) {
  const baseType = PRODIGY_BASE_TYPE[typeKey] || typeKey;
  // `??` (not `||`): an explicit 0 entry (a tower that shouldn't wander at
  // all) must stick, not silently fall through to the default just because
  // 0 is falsy.
  return TOWER_WALK_SPEED[baseType] ?? DEFAULT_TOWER_WALK_SPEED;
}

function getTowerLegCount(typeKey) {
  const baseType = PRODIGY_BASE_TYPE[typeKey] || typeKey;
  // `??`, not `||`: the whole point of crab's explicit 0 entry above is "no
  // procedural legs at all, its own sprite already draws them" — `||` would
  // treat that 0 as "missing" and silently fall through to the 4-leg
  // default, drawing a redundant, crab-inappropriate second set of thin
  // stroked legs under the sprite (this is what was showing up as the
  // crab appearing to have "roots").
  return TOWER_LEG_COUNT[baseType] ?? DEFAULT_TOWER_LEG_COUNT;
}

// Simple alternating-stride legs drawn below a tower's own body — "simple
// animated leg movement (2-4 legs depending on tower, alternating
// stride)... not static sliding," per the request. Each leg is a plain
// 2-segment stroked line (hip->knee->foot), split evenly around the
// tower's own center and lifted by a sine wave offset per leg index so
// alternating legs are out of phase with each other (the classic
// walk-cycle look) rather than all stepping in lockstep. `phase` is the
// tower's own walkPhase (game.js's updateTowerMovement advances it only
// while actually moving, so idle towers hold a static stance instead of
// endlessly marching in place), `color` a darker shade of the tower's
// own stem/body color so legs read as part of the same plant rather
// than a foreign add-on.
function applyWalkingLegs(ctx, x, y, size, legCount, phase, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, size * 0.07);
  ctx.lineCap = 'round';
  const baseY = y + size * 0.55;
  for (let i = 0; i < legCount; i += 1) {
    const spread = (i - (legCount - 1) / 2) * (size * 0.5);
    const stridePhase = phase + i * Math.PI;
    const lift = Math.max(0, Math.sin(stridePhase)) * size * 0.2;
    const hipX = x + spread * 0.25;
    const kneeX = x + spread * 0.55;
    const kneeY = baseY + size * 0.1 - lift * 0.5;
    const footX = x + spread;
    const footY = baseY + size * 0.3 - lift;
    ctx.beginPath();
    ctx.moveTo(hipX, baseY);
    ctx.lineTo(kneeX, kneeY);
    ctx.lineTo(footX, footY);
    ctx.stroke();
  }
  ctx.restore();
}

// Home-spot pot markers (follow-up to the open-field home-spot tracking,
// relayed from the peer session): one pale, type-tinted pot per base
// tower type, left sitting at a tower's own home tile for as long as it's
// currently standing elsewhere — a visual cue that doubles as an obvious
// "why can't I place here" indicator for the placement-blocking rule
// game.js's isTowerPlacementBlocked() enforces against that same spot.
// Keyed by the 5 base types, same "a Prodigy looks up its own base type's
// value" convention TOWER_WALK_SPEED/TOWER_LEG_COUNT above already use.
const TOWER_HOME_POT_COLOR = {
  sunflower: '#e8d9a0', // pale yellow
  rose: '#d99a9a', // pale red
  mushroom: '#c9a876', // tan
  corpseFlower: '#a85a5a', // dark pale red — deliberately darker/muddier than Rose's own pale red
  arcticWillow: '#a8c9d9', // pale blue
  bananaPlant: '#b8d9a0', // pale green
};
const DEFAULT_TOWER_HOME_POT_COLOR = '#b8b8a8';

function getTowerHomePotColor(typeKey) {
  const baseType = PRODIGY_BASE_TYPE[typeKey] || typeKey;
  return TOWER_HOME_POT_COLOR[baseType] || DEFAULT_TOWER_HOME_POT_COLOR;
}

// A simple canvas-drawn planter pot — a trapezoid body, a slightly darker
// rim, and a dark soil patch inside it — consistent with this project's
// hand-drawn vector style everywhere else. Deliberately plain/empty (no
// plant drawn in it): the empty pot itself is the "this spot is taken,
// its tower just isn't standing here right now" cue.
function drawTowerHomePot(ctx, x, y, size, color) {
  const potW = size * 0.9;
  const potH = size * 0.55;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - potW * 0.4, y - potH * 0.4);
  ctx.lineTo(x + potW * 0.4, y - potH * 0.4);
  ctx.lineTo(x + potW * 0.3, y + potH * 0.5);
  ctx.lineTo(x - potW * 0.3, y + potH * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = shadeColor(color, -25);
  ctx.lineWidth = Math.max(1, size * 0.04);
  ctx.stroke();

  ctx.fillStyle = shadeColor(color, -15);
  ctx.beginPath();
  ctx.ellipse(x, y - potH * 0.4, potW * 0.42, potH * 0.12, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#2e2014';
  ctx.beginPath();
  ctx.ellipse(x, y - potH * 0.4, potW * 0.32, potH * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
}

// Visuals, kept alongside each tower's data so a new tower type brings its
// own look with it. Canvas primitives only, no external art. `time` is the
// game's own deterministic simulation clock (seconds), used for idle
// animation — not wall-clock time, so animation speed is tied to game
// speed/pausing rather than real time.
// A tower's real `size` stat (used for nothing mechanical — no damage/
// range/etc. is derived from it, only rendering and click hit-testing) is
// capped here for rendering/hit-testing purposes. Sunflower's biggest tier
// (Flamewall) tops out well under this; Rose's Root Path Tanglement can
// push the real stat to ~200+ (11.5x base), which an earlier fix (capping
// just the stem height) didn't fully address — the bloom itself still
// rendered that big and could swallow nearby towers/path/enemies
// regardless of where it was placed. Both renderTower() below and game.js's
// hit-testing (click-to-select, the selection ring) read a tower's visual
// size through getTowerVisualSize() so what's drawn and what's clickable
// always agree; tower.stats.size itself is left uncapped, since nothing
// mechanical reads it and there's no reason to lose the real number.
const MAX_TOWER_VISUAL_SIZE = 65;
function getTowerVisualSize(tower) {
  return Math.min(tower.stats.size, MAX_TOWER_VISUAL_SIZE);
}

// Crab tower: its on-screen size per tier (tower.upgradesPurchased, 0-4),
// in the same px units as getTowerVisualSize's own return value — NOT a
// ratio against baseStats.size like TOWER_SPRITE_SCALE above, since
// Crab's size growth comes entirely from swapping to a bigger source
// image per tier, not from stats.size changing. Values are the base
// tier's own 16px visual size scaled by the reference sheet's actual
// measured width ratios between its 5 crabs (24:42:59:77:106px wide),
// so each tier's relative size jump on screen matches the user's own
// reference art, not an invented curve.
const CRAB_TIER_VISUAL_SIZE = [16, 28, 39, 51, 71];

// Path-aware sprite key (Brawler/Barnacle Path follow-up): tier 0 (freshly
// placed, upgradesPurchased 0, chosenPath still null -- nothing committed
// to yet) is always the shared base-crab look from the original reference
// sheet, same image regardless of which path gets bought first. Once a
// path IS chosen, upgradesPurchased (1-4) never goes back to 0, so there's
// no ambiguity about which image family applies. Molt Path (chosenPath 0)
// keeps using the original tower-crab-0..4 keys directly -- it was already
// built this way before the other 2 paths existed, no reason to rename it.
function getCrabSpriteKey(tower) {
  if (tower.chosenPath === 1) return `tower-crab-brawler-${tower.upgradesPurchased}`;
  if (tower.chosenPath === 2) return `tower-crab-barnacle-${tower.upgradesPurchased}`;
  return `tower-crab-${tower.upgradesPurchased}`;
}

function renderTower(ctx, tower, x, y, time) {
  const size = getTowerVisualSize(tower);
  const flashAmount = tower.attackFlash / ATTACK_FLASH_DURATION;
  // Open-field rework, part 2: legs drawn first (so the body renders
  // over their hips, same draw-order idea Rose's vines already use for
  // its own rooted appendages), only on a map that actually has mobile
  // towers — zero visual change on every map before Deep Forest.
  if (MAP_OPEN_FIELD) {
    applyWalkingLegs(ctx, x, y, size, getTowerLegCount(tower.type), tower.walkPhase, shadeColor(tower.stats.color, -32));
  }

  // Crab is the only tower type in this game -- sprite-only at every
  // tier, unlike the old generic "only at upgradesPurchased === 0" sprite
  // gating that used to live here -- there's no procedural drawCrab to
  // fall back to, so an unloaded sprite falls back to a flat circle
  // (drawFallbackCircle's own precedent in enemies.js) instead.
  const tierSize = CRAB_TIER_VISUAL_SIZE[tower.upgradesPurchased] * (1 + flashAmount * 0.15);
  const spriteDrawn = drawCenteredSpriteNatural(ctx, getCrabSpriteKey(tower), x, y, tierSize, true);
  if (!spriteDrawn) {
    // Direct bug report: "why do the crabs just look like ball" -- this is
    // Brawler/Barnacle Path (chosenPath 1/2), whose own reference sheets
    // never became readable as files this session (same root cause as the
    // Sand Castle map's placeholder art, map.js), so getCrabSpriteKey()
    // above resolves to a sprite key with nothing in SPRITE_MANIFEST and
    // drawCenteredSpriteNatural returns false. A flat circle read as "a
    // ball", not "a crab", so this draws a small procedural crab body
    // instead -- same "ship something real now, swap in real art later"
    // spirit as drawCrabClaw's own swing overlay just below, not an
    // attempt at matching either path's real, still-missing art.
    drawFallbackCrabBody(ctx, x, y, tierSize, tower.stats.color);
  }

  // Claw-swing attack animation (direct follow-up: "make them swing their
  // claw at enemies to attack" -- a real hand-drawn swing/attack sprite is
  // a future follow-up once the user supplies those frames; this is a
  // procedural vector overlay in the meantime, same "ship something real
  // now, swap in real art later" spirit as every sprite/procedural
  // fallback elsewhere in this file). `swing` traces the same up-and-back
  // envelope regardless of which way attackFlash is counting: 0 at the
  // instant of firing, peaking at 1 halfway through the flash window, back
  // to 0 as it ends -- so the claw snaps out toward attackAngle and snaps
  // back shut, timed to the attack itself rather than looping independently
  // of it.
  const swing = Math.sin(flashAmount * Math.PI);
  drawCrabClaw(ctx, x, y, tierSize, tower.stats.color, tower.attackAngle, swing);
}

// Procedural stand-in body for whichever Crab path has no real sprite yet
// (see renderTower's own fallback branch above for why) -- an oval shell,
// 3 pairs of jointed legs splayed to the sides, and 2 eye stalks on top,
// all in the tower's own path color, so it reads as "a crab" at a glance
// instead of a flat ball. Not an attempt to match the missing reference
// art's actual design (brawler's big claws / barnacle's crust), just
// enough shape language to stop reading as a plain circle.
function drawFallbackCrabBody(ctx, x, y, size, color) {
  const shellRx = size * 0.5;
  const shellRy = size * 0.38;
  const legColor = shadeColor(color, -25);

  ctx.save();
  ctx.strokeStyle = legColor;
  ctx.lineWidth = Math.max(1.5, size * 0.07);
  ctx.lineCap = 'round';
  [-1, 1].forEach((side) => {
    [-0.75, 0, 0.75].forEach((spread) => {
      const hipX = x + side * shellRx * 0.75;
      const hipY = y + spread * shellRy * 0.6;
      const footX = hipX + side * size * 0.32;
      const footY = hipY + spread * size * 0.18 + size * 0.08;
      const kneeX = hipX + side * size * 0.18;
      const kneeY = hipY + spread * size * 0.08 - size * 0.05;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(footX, footY);
      ctx.stroke();
    });
  });
  ctx.restore();

  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = legColor;
  ctx.lineWidth = Math.max(1, size * 0.04);
  ctx.beginPath();
  ctx.ellipse(x, y, shellRx, shellRy, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = legColor;
  ctx.fillStyle = '#1a1a1a';
  ctx.lineWidth = Math.max(1.5, size * 0.06);
  [-1, 1].forEach((side) => {
    const baseX = x + side * shellRx * 0.35;
    const baseY = y - shellRy * 0.7;
    const tipX = baseX + side * size * 0.08;
    const tipY = baseY - size * 0.16;
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(tipX, tipY, size * 0.06, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

// See renderTower's own call site above for the animation-timing rationale.
// A single pincer: a forearm stroke from the body out to a pivot point,
// then two tip strokes splaying apart from that pivot (the "gape"), plus a
// small filled knuckle circle so the two tip strokes read as one claw
// rather than a bare V. At rest (swing 0) it's tucked in tight near the
// body at a fixed idle angle with the tips nearly closed; at full swing
// (swing 1) it's reached out toward `attackAngle` with the tips splayed
// wide, like a snap mid-strike.
function drawCrabClaw(ctx, x, y, size, color, attackAngle, swing) {
  // Direct bug report: "why does the crab have a stick on its face" --
  // the original version kept a modest-but-nonzero reach even at rest
  // (swing 0), so an idle crab permanently showed a thin line poking out
  // near its head. swing is exactly 0 whenever attackFlash is fully
  // decayed (Math.sin(0) === 0, no floating-point residue), so skipping
  // the whole draw at rest removes it completely -- nothing shows until
  // the claw actually swings out for a real attack.
  if (swing <= 0) return;
  const restAngle = -Math.PI / 2.4;
  const angle = restAngle + (attackAngle - restAngle) * swing;
  const reach = size * (0.35 + swing * 0.45);
  const gape = 0.12 + swing * 0.4;
  const pivotX = x + Math.cos(angle) * size * 0.25;
  const pivotY = y + Math.sin(angle) * size * 0.25;

  ctx.save();
  ctx.strokeStyle = shadeColor(color, -20);
  ctx.fillStyle = shadeColor(color, -20);
  ctx.lineWidth = Math.max(1.5, size * 0.1);
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(pivotX, pivotY);
  ctx.stroke();

  [-1, 1].forEach((side) => {
    const tipAngle = angle + side * gape;
    ctx.beginPath();
    ctx.moveTo(pivotX, pivotY);
    ctx.lineTo(pivotX + Math.cos(tipAngle) * reach * 0.6, pivotY + Math.sin(tipAngle) * reach * 0.6);
    ctx.stroke();
  });

  ctx.beginPath();
  ctx.arc(pivotX, pivotY, size * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Ground-layer effects (e.g. magma puddles) — drawn separately so callers
// can put them underneath towers/enemies instead of on top.
function renderTowerGroundEffects(ctx, tower) {
  tower.activePuddles.forEach((puddle) => {
    ctx.fillStyle = 'rgba(255, 87, 34, 0.5)';
    ctx.beginPath();
    ctx.arc(puddle.x, puddle.y, puddle.radius, 0, Math.PI * 2);
    ctx.fill();
  });

  // A couple of small thorny root spikes poking out of the ground at each
  // trap — deliberately small and plain so it doesn't get confused with the
  // bigger, moving thorn vines radiating from the tower itself.
  // Roots land exactly on the path centerline (see spawnRoseRoots), which
  // is a mid-brown — a dark brown spike was nearly invisible against it in
  // testing, so this uses the Rose's own pink/red (plus a dark outline for
  // contrast against the lighter grass too) instead, reading as "this is
  // the Rose's trap" rather than blending into the dirt.
  tower.roots.forEach((root) => {
    ctx.strokeStyle = '#1b0e10';
    ctx.lineWidth = 2.5;
    [-1, 1].forEach((side) => {
      ctx.beginPath();
      ctx.moveTo(root.x + side * 5, root.y + 4);
      ctx.lineTo(root.x + side * 2, root.y - 7);
      ctx.stroke();
    });
    ctx.fillStyle = '#e91e63';
    ctx.beginPath();
    ctx.arc(root.x, root.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1b0e10';
    ctx.lineWidth = 1;
    ctx.stroke();
  });
}

// How long the "just fired" pulse lasts.
const ATTACK_FLASH_DURATION = 0.15;
// Same shape as ATTACK_FLASH_DURATION above, for The Mangler's own grab
// lunge flourish (grabFlash) and the generic post-kill pulse (killFlash) —
// both make-Prodigies-cooler additions. A grab lands far less often than a
// normal attack (every grabInterval seconds, not every attackInterval), so
// its own flash is deliberately longer-lived to actually be noticeable.
const GRAB_FLASH_DURATION = 0.3;
const KILL_FLASH_DURATION = 0.4;
// Salix Alaxensis's own Glacial Stomp (direct follow-up, same make-
// Prodigies-cooler flourish shape as the 2 above): a ground slam lands
// even less often than a grab (every stomp.interval seconds), so its own
// flash gets the same longer-lived treatment.
const STOMP_FLASH_DURATION = 0.4;
