const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFullGameContext } = require('./support/loadGame');

// Salix Alaxensis (Arctic Willow's own Prodigy, the 5th and last one, direct
// request relayed from the peer session — named for the real largest/
// tallest Arctic willow species, "this is the willow that got BIG"): fills
// the one gap left after the other 4 Prodigies. Generic Prodigy plumbing
// (getProdigyOption/the prodigy-upgrade transformation/same-type
// destruction/singleton cap) is already covered for every Prodigy in
// prodigies.test.js and needed zero changes to support a 5th entry — this
// file only covers the mechanic unique to this one: Glacial Stomp, a
// periodic AoE ground slam that damages AND fully freezes every enemy in
// range at once (unlike The Mangler's own single-target grab), reusing the
// same applyFreeze()/frozenRemaining pipeline Arctic Willow's own Brittle
// Path already uses.

function makeTestEnemy(overrides) {
  return {
    enemyKey: 'tinyIsopod', name: 'Tiny Isopod', color: '#78909c', radius: 12,
    maxHealth: 100000, health: 100000, speed: 0, isBoss: false, bounty: 10,
    waypointIndex: 0, spawnDelay: 0, spawned: true, x: 0, y: 0,
    immobilizedRemaining: 0, isZombie: false, isPurpleZombie: false,
    markedForRemoval: false, zombieExplosionDamage: 0, tunneledRemaining: 0,
    frozenRemaining: 0, frozenTick: null,
    ...overrides,
  };
}

test('base stats: 110 damage every 0.35s (~314 dps) — its own $45,000 cost is covered by prodigies.test.js\'s getProdigyOption check', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('salixAlaxensis');
  assert.equal(tower.stats.damage, 110);
  assert.equal(tower.stats.attackInterval, 0.35);
  assert.equal(tower.stats.range, 200);
  assert.equal(tower.attackType, 'projectile'); // no baseAttackType override, same delivery as every base tower
});

test('the stomp config is set straight from TOWER_TYPES, with a cooldown that never fires instantly', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('salixAlaxensis');

  assert.deepEqual(tower.stomp, { interval: 4, radius: 130, damage: 80, freeze: { duration: 1.5, tickDamage: 20 } });
  assert.equal(tower.stompCooldown, tower.stomp.interval);
  assert.equal(tower.stompFlash, 0);
});

test('every other tower has stomp as null, so the `if (tower.stomp)` gate in updateTowerAttack skips it entirely', () => {
  const game = loadFullGameContext();
  const arcticWillow = game.createTower('arcticWillow');
  assert.equal(arcticWillow.stomp, null);
  assert.doesNotThrow(() => game.updateTowerAttack(arcticWillow, 0, 0, 10));
});

// --- Glacial Stomp: AoE damage + a full freeze, not a single-target grab -

test('updateTowerStomp does nothing until tower.stomp.interval seconds have passed', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('salixAlaxensis');
  tower.x = 0;
  tower.y = 0;
  game.getActiveEnemies().push(makeTestEnemy({ x: 50, y: 0 }));

  game.updateTowerStomp(tower, tower.x, tower.y, tower.stomp.interval - 0.001);
  assert.equal(tower.stompFlash, 0);
  assert.equal(game.getActiveEnemies()[0].health, 100000);
});

test('once the interval is reached, every enemy within stomp.radius takes stomp.damage AND gets fully frozen', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('salixAlaxensis');
  tower.x = 0;
  tower.y = 0;

  const inRange = makeTestEnemy({ x: 100, y: 0 }); // within 130
  const outOfRange = makeTestEnemy({ x: 200, y: 0 }); // past 130
  game.getActiveEnemies().push(inRange, outOfRange);

  game.updateTowerStomp(tower, tower.x, tower.y, tower.stomp.interval);

  assert.equal(inRange.health, 100000 - tower.stomp.damage);
  assert.equal(inRange.frozenRemaining, tower.stomp.freeze.duration);
  assert.deepEqual(inRange.frozenTick, { damage: tower.stomp.freeze.tickDamage, timer: 0.25, sourceTower: tower });

  assert.equal(outOfRange.health, 100000); // untouched — outside the stomp's own radius
  assert.equal(outOfRange.frozenRemaining, 0);

  assert.equal(tower.stompFlash, game.STOMP_FLASH_DURATION);
});

test('a stomp hits EVERY enemy in range at once, not just one — unlike The Mangler\'s single-target grab', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('salixAlaxensis');
  tower.x = 0;
  tower.y = 0;

  const a = makeTestEnemy({ x: 10, y: 0 });
  const b = makeTestEnemy({ x: 50, y: 0 });
  const c = makeTestEnemy({ x: 90, y: 0 });
  game.getActiveEnemies().push(a, b, c);

  game.updateTowerStomp(tower, tower.x, tower.y, tower.stomp.interval);

  [a, b, c].forEach((enemy) => {
    assert.equal(enemy.health, 100000 - tower.stomp.damage);
    assert.equal(enemy.frozenRemaining, tower.stomp.freeze.duration);
  });
});

test('a stomp with nothing in range fires nothing, but its cooldown still resets (no instant double-fire the next tick)', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('salixAlaxensis');
  tower.x = 0;
  tower.y = 0;

  game.updateTowerStomp(tower, tower.x, tower.y, tower.stomp.interval);

  assert.equal(tower.stompFlash, 0); // never actually landed — nothing to hit
  assert.equal(tower.stompCooldown, tower.stomp.interval); // reset anyway, same convention updateTowerBloom already uses
});

// --- Wired into the normal attack loop, alongside the base attack --------

test('updateTowerAttack drives the stomp on top of (not instead of) the base continuous attack', () => {
  const game = loadFullGameContext();
  const tower = game.createTower('salixAlaxensis');
  tower.x = 0;
  tower.y = 0;

  const target = makeTestEnemy({ x: 50, y: 0 }); // in range of both the base attack and the stomp
  game.getActiveEnemies().push(target);

  game.updateTowerAttack(tower, tower.x, tower.y, tower.stomp.interval);

  // Base attack fired a projectile at its own target.
  assert.equal(game.getProjectiles().length, 1);
  // The stomp also landed on the same target, on top of the projectile still in flight.
  assert.equal(target.health, 100000 - tower.stomp.damage);
  assert.equal(target.frozenRemaining, tower.stomp.freeze.duration);
});

// --- Generic systems already work for it untouched, same as every other Prodigy ---

test('generic tower systems (visual size, placement collision, sell refund, walk speed/leg count inherited from Arctic Willow) already work for Salix Alaxensis untouched', () => {
  const game = loadFullGameContext();
  game.startGame('sandbox');
  game.setMoney(1000000);

  const yeti = game.createTower('salixAlaxensis');
  assert.equal(game.getTowerVisualSize(yeti), 36); // its own base size, under the cap

  yeti.x = 300;
  yeti.y = 300;
  yeti.moneySpent = 45000;
  game.getTowers().push(yeti);

  assert.equal(game.isTowerPlacementBlocked(305, 305, 'mangler'), true); // too close
  assert.equal(game.isTowerPlacementBlocked(600, 300, 'mangler'), false); // clear

  assert.equal(game.getSellRefund(yeti), 22500); // 45000 * 0.5, same SELL_REFUND_RATE as everything else

  // No bespoke entry needed in TOWER_WALK_SPEED/TOWER_LEG_COUNT — a
  // Prodigy looks up its own base type's numbers via PRODIGY_BASE_TYPE,
  // same as every other Prodigy already does.
  assert.equal(game.getTowerWalkSpeed('salixAlaxensis'), game.getTowerWalkSpeed('arcticWillow'));
  assert.equal(game.getTowerLegCount('salixAlaxensis'), game.getTowerLegCount('arcticWillow'));
});

test('renders without throwing, at rest and mid-stomp', () => {
  const game = loadFullGameContext();
  const ctx = new Proxy(
    {},
    {
      get(obj, prop) {
        if (prop in obj) return obj[prop];
        return (..._args) => true;
      },
      set(obj, prop, value) {
        obj[prop] = value;
        return true;
      },
    }
  );

  assert.doesNotThrow(() => game.drawSalixAlaxensis(ctx, 100, 100, 36, '#d6ecf5', null, 0, 0, 0));
  assert.doesNotThrow(() => game.drawSalixAlaxensis(ctx, 100, 100, 36, '#d6ecf5', '#fff', 1.23, 0.5, game.STOMP_FLASH_DURATION));
  assert.doesNotThrow(() => game.drawSalixLimb(ctx, 0, 0, 40, 14, 0.3, '#8a9aa3'));

  const tower = game.createTower('salixAlaxensis');
  tower.x = 100;
  tower.y = 100;
  assert.doesNotThrow(() => game.renderTower(ctx, tower, tower.x, tower.y, 0));
});
