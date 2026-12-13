"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Schema = require("../plugins/combat/WeaponEffects.Schema.cjs");
const WeaponEffects = require("../plugins/combat/WeaponEffects.plugin.js");

const SKILLS = {
  ATTACK: { getIndex: () => 0, name: "ATTACK" },
  DEFENCE: { getIndex: () => 1, name: "DEFENCE" },
  STRENGTH: { getIndex: () => 2, name: "STRENGTH" },
  HITPOINTS: { getIndex: () => 3, name: "HITPOINTS" },
  RANGED: { getIndex: () => 4, name: "RANGED" },
  PRAYER: { getIndex: () => 5, name: "PRAYER" },
  MAGIC: { getIndex: () => 6, name: "MAGIC" },
};

function makeHarness() {
  const customEvents = new Map();
  const emitted = [];
  const poisoned = [];
  const frozen = [];
  let currentHitTarget = null;

  class FakeHitDamage {
    constructor(damage, mask) {
      this.damage = damage;
      this.mask = mask;
      this.source = null;
    }
    setSource(source) { this.source = source; return this; }
  }
  class FakeGraphic {
    constructor(id) { this.id = id; }
  }

  const api = {
    core: {
      Equipment: { WEAPON_SLOT: 3 },
      Skill: SKILLS,
      HitMask: { RED: 1 },
      HitDamage: FakeHitDamage,
      Graphic: FakeGraphic,
      hitTargetOf: () => currentHitTarget,
      CombatFactory: {
        poisonEntity(target, severity, orbType, source, attacker) {
          poisoned.push({ target, severity, orbType, source, attacker });
          return true;
        },
        freeze(target, seconds, message, source) {
          frozen.push({ target, seconds, message, source });
        },
      },
    },
    registerMeleeHitModifier() {},
    registerMeleeAttackAccuracyModifier() {},
    registerRangedHitModifier() {},
    registerRangedAttackAccuracyModifier() {},
    registerMagicHitModifier() {},
    registerMagicAttackAccuracyModifier() {},
    registerRestingLevelModifier() {},
    onCombatHitResolved() {},
    onPlayerLogin() {},
    onCustomEvent(name, handler) { customEvents.set(name, handler); },
    emitCustomEvent(name, payload) {
      emitted.push({ name, payload });
      customEvents.get(name)?.(payload);
    },
  };

  WeaponEffects.register(api);
  WeaponEffects._test.setRandom(() => 0); // Always pass > 0% chance and pick min of ranges.

  function makePlayer(weaponId, levels = {}) {
    const base = { ATTACK: 80, DEFENCE: 80, STRENGTH: 80, HITPOINTS: 99, RANGED: 80, PRAYER: 70, MAGIC: 80, ...levels.base };
    const curr = { ...base, ...levels.current };
    const messages = [];
    let equippedId = weaponId;
    const skillManager = {
      getMaxLevel: (skill) => base[skill.name],
      getCurrentLevel: (skill) => curr[skill.name],
      setCurrentLevels: (skill, value) => { curr[skill.name] = value; },
      increaseCurrentLevel: (skill, amount, max) => {
        if (curr[skill.name] < max) curr[skill.name] = Math.min(max, curr[skill.name] + amount);
      },
      decreaseCurrentLevel: (skill, amount, min) => {
        curr[skill.name] = Math.max(min, curr[skill.name] - amount);
      },
    };
    const player = {
      isPlayer: () => true,
      isNpc: () => false,
      getAsPlayer: () => player,
      getHitpoints: () => curr.HITPOINTS,
      getSkillManager: () => skillManager,
      getEquipment: () => ({
        get: (slot) => (slot === 3 && equippedId > 0 ? { getId: () => equippedId } : null),
      }),
      getCombat: () => ({ getTarget: () => currentHitTarget }),
      sendMessage: (msg) => messages.push(msg),
      _setWeapon: (id) => { equippedId = id; },
      _curr: curr,
      _messages: messages,
    };
    return player;
  }

  function makeNpc(attributes = [], stats = {}) {
    const curr = { DEFENCE: 100, ATTACK: 100, STRENGTH: 100, RANGED: 100, MAGIC: 100, ...stats };
    const pendingDamages = [];
    const credited = [];
    const graphics = [];
    const npc = {
      isNpc: () => true,
      isPlayer: () => false,
      getAsNpc: () => npc,
      getHitpoints: () => 200,
      getCurrentDefinition: () => ({ hasAttribute: (attr) => attributes.includes(attr) }),
      getCurrentLevel: (skill) => curr[skill.name] ?? 0,
      setCurrentLevels: (skill, val) => { curr[skill.name] = val; },
      performGraphic: (gfx) => graphics.push(gfx.id),
      getCombat: () => ({
        addDamage: (attacker, dmg) => credited.push({ attacker, dmg }),
        getHitQueue: () => ({ addPendingDamage: (list) => pendingDamages.push(...list) }),
      }),
      _curr: curr,
      _pendingDamages: pendingDamages,
      _credited: credited,
      _graphics: graphics,
    };
    return npc;
  }

  return {
    api,
    emitted,
    poisoned,
    frozen,
    setTarget: (target) => { currentHitTarget = target; },
    makePlayer,
    makeNpc,
  };
}

test("schema validates all supported weapon effect types and rejects malformed entries", () => {
  const valid = Schema.normalizeWeaponEffects([
    { type: "poison", tier: "p++", chance: 25 },
    { type: "poison", tier: "custom", chance: 50, startDamage: 12 },
    { type: "venom", chance: 33, startDamage: 6 },
    { type: "burn", chance: 20, damage: 15, severity: "incendiary" },
    { type: "freeze", chance: 15, ticks: 16 },
    { type: "damage_boost", style: "melee", target: "dragon", damagePercent: 20, accuracyPercent: 15 },
    { type: "stat_boost", trigger: "passive", skill: "STRENGTH", amount: 6, percent: 0 },
    { type: "stat_boost", trigger: "on_hit", skill: "ALL_COMBAT", amount: 2, percent: 5, chance: 20 },
    { type: "lifesteal", chance: 25, percent: 30, minHeal: 2, overheal: true },
    { type: "prayer_restore", chance: 25, percent: 25, flat: 2 },
    { type: "stat_drain", chance: 50, skill: "DEFENCE", flat: 5, percent: 10 },
    { type: "bonus_damage", chance: 20, minDamage: 4, maxDamage: 12, graphicId: 1209, message: "ZAP!" },
  ], 50008);

  assert.equal(valid.length, 12);
  assert.equal(Schema.poisonSeverityFor(valid[0]), 30);
  assert.equal(Schema.poisonSeverityFor(valid[1]), 60);

  assert.throws(() => Schema.normalizeWeaponEffects([{ type: "bogus" }], 50008), /unknown weapon effect/i);
  assert.throws(() => Schema.normalizeWeaponEffects([{ type: "poison", tier: "p++", chance: 0 }], 50008), /1\.\.100/);
  assert.throws(() => Schema.normalizeWeaponEffects([{ type: "stat_boost", trigger: "passive", skill: "STRENGTH", amount: 0, percent: 0 }], 50008), /amount > 0 or percent > 0/);
  assert.throws(() => Schema.normalizeWeaponEffects([{ type: "bonus_damage", chance: 20, minDamage: 10, maxDamage: 5 }], 50008), /maxDamage must be >= minDamage/);
});

test("WeaponEffects executes poison, venom, burn, freeze, lifesteal, prayer restore, stat drain and bonus hit procs", () => {
  const h = makeHarness();
  const player = h.makePlayer(50008, { current: { HITPOINTS: 70, PRAYER: 40 } });
  const npc = h.makeNpc(["dragon"]);
  h.setTarget(npc);

  WeaponEffects._test.setRows([{
    id: 50008,
    effects: [
      { type: "poison", tier: "p+", chance: 100 },
      { type: "venom", chance: 100, startDamage: 8 },
      { type: "burn", chance: 100, damage: 12, severity: "normal" },
      { type: "freeze", chance: 100, ticks: 10 },
      { type: "lifesteal", chance: 100, percent: 25, minHeal: 2 },
      { type: "prayer_restore", chance: 100, percent: 20, flat: 3 },
      { type: "stat_drain", chance: 100, skill: "DEFENCE", flat: 5, percent: 10 },
      { type: "stat_boost", trigger: "on_hit", skill: "ATTACK", amount: 4, percent: 0, chance: 100 },
      { type: "bonus_damage", chance: 100, minDamage: 5, maxDamage: 9, graphicId: 1209, message: "Shock!" },
      { type: "poison", tier: "p++", chance: 100, enabled: false },
    ],
  }]);

  WeaponEffects._test.onCombatHitResolved({
    attacker: player,
    target: npc,
    hit: { getTotalDamage: () => 20, getHandleAfterHitEffects: () => true, isStatusDamage: () => false },
  });

  // Poison (p+ -> severity 25) + Venom (start 8, orbType 2); disabled p++ skipped.
  assert.equal(h.poisoned.length, 2);
  assert.deepEqual(h.poisoned.map((p) => [p.severity, p.orbType]), [[25, 1], [8, 2]]);

  // Burn emitted to Burns plugin with the weapon source for chatbox notifications.
  const burn = h.emitted.find((e) => e.name === "combat:burn");
  assert.ok(burn);
  assert.equal(burn.payload.damage, 12);
  assert.equal(burn.payload.source?.getId?.(), 50008);

  // Freeze applied (10 ticks * 0.6s = 6s).
  assert.equal(h.frozen.length, 1);
  assert.equal(h.frozen[0].seconds, 6);

  // Lifesteal: 25% of 20 = 5 HP (70 -> 75).
  assert.equal(player._curr.HITPOINTS, 75);
  // Prayer restore: 20% of 20 (4) + 3 flat = 7 (40 -> 47).
  assert.equal(player._curr.PRAYER, 47);
  // On-hit Attack boost: 80 + 4 = 84.
  assert.equal(player._curr.ATTACK, 84);
  // NPC Defence drain: 5 flat + 10% of 100 (10) = 15 (100 -> 85).
  assert.equal(npc._curr.DEFENCE, 85);
  // Bonus hit: minDamage=5, gfx=1209, chat message="Shock!".
  assert.equal(npc._pendingDamages.length, 1);
  assert.equal(npc._pendingDamages[0].damage, 5);
  assert.deepEqual(npc._graphics, [1209]);
  assert.deepEqual(player._messages, ["Shock!"]);

  // Status hits / non-after-hit effects must never re-trigger procs.
  WeaponEffects._test.onCombatHitResolved({
    attacker: player,
    target: npc,
    hit: { getTotalDamage: () => 10, getHandleAfterHitEffects: () => false, isStatusDamage: () => true },
  });
  assert.equal(h.poisoned.length, 2);
  assert.equal(npc._pendingDamages.length, 1);
});

test("WeaponEffects applies damage_boost by combat style and target category, plus passive stat_boost on equip/unequip", () => {
  const h = makeHarness();
  const player = h.makePlayer(50008);
  const dragon = h.makeNpc(["dragon"]);
  const goblin = h.makeNpc([]);

  WeaponEffects._test.setRows([{
    id: 50008,
    effects: [
      { type: "damage_boost", style: "melee", target: "dragon", damagePercent: 25, accuracyPercent: 20 },
      { type: "stat_boost", trigger: "passive", skill: "STRENGTH", amount: 6, percent: 0 },
    ],
  }]);

  // Against a dragon: melee boosted (+25% dmg, +20% acc), ranged unaffected.
  h.setTarget(dragon);
  assert.equal(WeaponEffects._test.meleeDamageModifier(player, 40), 50);
  assert.equal(WeaponEffects._test.meleeAccuracyModifier(player, 1000), 1200);
  assert.equal(WeaponEffects._test.rangedDamageModifier(player, 40), 40);

  // Against a non-dragon: unaffected.
  h.setTarget(goblin);
  assert.equal(WeaponEffects._test.meleeDamageModifier(player, 40), 40);

  // Resting level & immediate equip/unequip sync for passive Strength +6.
  assert.equal(WeaponEffects._test.restingLevelModifier(player, SKILLS.STRENGTH, 80), 86);
  WeaponEffects._test.onEquipmentChanged({ player });
  assert.equal(player._curr.STRENGTH, 86);

  // Higher potion boost (e.g. 95) is preserved on equip, and unequipping only removes the weapon's +6 (not wiping the potion).
  player._curr.STRENGTH = 95;
  player._setWeapon(-1);
  WeaponEffects._test.onEquipmentChanged({ player });
  assert.equal(player._curr.STRENGTH, 89);

  // Hot-reload via custom event replaces the active effect table immediately.
  h.api.emitCustomEvent("cache-editor:custom-items-saved", {
    items: [{ id: 50009, effects: [{ type: "venom", chance: 50, startDamage: 6 }] }],
  });
  assert.equal(WeaponEffects._test.getLoadedCount(), 1);

  // Regular item effects from item-gameplay.json hot-reload independently without losing custom items.
  h.api.emitCustomEvent("cache-editor:item-gameplay-saved", {
    id: 4151,
    effects: [{ type: "poison", tier: "p++", chance: 100 }],
  });
  assert.equal(WeaponEffects._test.getLoadedCount(), 2);

  // Verify Royal Sickle (50007) carries valid data-driven effects (including poison) in custom-items.json rather than hardcoded TS.
  const customItems = require("../data/definitions/custom-items.json");
  const royalSickle = customItems.find((row) => row.id === 50007);
  assert.ok(royalSickle, "Royal Sickle 50007 exists in custom-items.json");
  assert.ok(Array.isArray(royalSickle.effects) && royalSickle.effects.length > 0, "Royal Sickle defines effects in custom-items.json");
  assert.ok(royalSickle.effects.some((effect) => effect.type === "poison"), "Royal Sickle includes a poison effect");
  assert.doesNotThrow(() => Schema.normalizeWeaponEffects(royalSickle.effects, 50007), "Royal Sickle effects pass schema validation");
});
