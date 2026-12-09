"use strict";

// Shared schema, defaults, and validator for weapon `effects` entries in
// `server/data/definitions/custom-items.json`.
// Used by both `server/plugins/combat/WeaponEffects.plugin.js` (runtime) and
// `server/plugins/tools/cache-editor/CustomFiles.CacheEditor.cjs` (authoring validation).

const MAX_EFFECTS_PER_ITEM = 16;

const POISON_TIERS = new Set(["p", "p+", "p++", "custom"]);
const BURN_SEVERITIES = new Set(["normal", "incendiary"]);
const COMBAT_STYLES = new Set(["all", "melee", "ranged", "magic"]);
const TARGET_CATEGORIES = new Set([
  "any", "npc", "player",
  "undead", "demon", "dragon", "golem", "vampyre",
  "kalphite", "fiery", "leafy", "shade", "rat",
]);
const BOOST_SKILLS = new Set([
  "ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "PRAYER", "HITPOINTS", "ALL_COMBAT",
]);
const DRAIN_SKILLS = new Set([
  "DEFENCE", "ATTACK", "STRENGTH", "RANGED", "MAGIC", "PRAYER",
]);
const BOOST_TRIGGERS = new Set(["passive", "on_hit"]);

const EFFECT_TYPES = new Set([
  "poison",
  "venom",
  "burn",
  "freeze",
  "damage_boost",
  "stat_boost",
  "lifesteal",
  "prayer_restore",
  "stat_drain",
  "bonus_damage",
]);

function intInRange(value, min, max, fallback, label, itemId) {
  const num = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Item ${itemId}: ${label} must be an integer ${min}..${max}`);
  }
  return num;
}

function poisonSeverityFor(effect) {
  if (effect.tier === "p") return 20;
  if (effect.tier === "p+") return 25;
  if (effect.tier === "p++") return 30;
  return Math.max(1, Math.min(20, Number(effect.startDamage) || 6)) * 5;
}

/**
 * Validates and normalizes one weapon effect entry, returning a clean canonical object
 * suitable for storing in `custom-items.json` and executing in `WeaponEffects.plugin.js`.
 */
function normalizeWeaponEffect(raw, itemId, index) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Item ${itemId}: effect #${index + 1} must be an object`);
  }
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  if (!EFFECT_TYPES.has(type)) {
    throw new Error(`Item ${itemId}: unknown weapon effect type "${String(raw.type)}"`);
  }
  const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
  const base = enabled ? { type } : { type, enabled: false };

  switch (type) {
    case "poison": {
      const tier = typeof raw.tier === "string" ? raw.tier : "p++";
      if (!POISON_TIERS.has(tier)) throw new Error(`Item ${itemId}: invalid poison tier "${String(raw.tier)}"`);
      const chance = intInRange(raw.chance, 1, 100, 25, "poison.chance", itemId);
      if (tier === "custom") {
        const startDamage = intInRange(raw.startDamage, 1, 20, 6, "poison.startDamage", itemId);
        return { ...base, tier, chance, startDamage };
      }
      return { ...base, tier, chance };
    }
    case "venom": {
      const chance = intInRange(raw.chance, 1, 100, 25, "venom.chance", itemId);
      const startDamage = intInRange(raw.startDamage, 2, 20, 6, "venom.startDamage", itemId);
      return { ...base, chance, startDamage };
    }
    case "burn": {
      const chance = intInRange(raw.chance, 1, 100, 25, "burn.chance", itemId);
      const damage = intInRange(raw.damage, 1, 50, 10, "burn.damage", itemId);
      const severity = typeof raw.severity === "string" ? raw.severity : "normal";
      if (!BURN_SEVERITIES.has(severity)) throw new Error(`Item ${itemId}: invalid burn severity "${String(raw.severity)}"`);
      return { ...base, chance, damage, severity };
    }
    case "freeze": {
      const chance = intInRange(raw.chance, 1, 100, 25, "freeze.chance", itemId);
      const ticks = intInRange(raw.ticks, 1, 50, 10, "freeze.ticks", itemId);
      return { ...base, chance, ticks };
    }
    case "damage_boost": {
      const style = typeof raw.style === "string" ? raw.style : "all";
      if (!COMBAT_STYLES.has(style)) throw new Error(`Item ${itemId}: invalid damage_boost.style "${String(raw.style)}"`);
      const target = typeof raw.target === "string" ? raw.target : "any";
      if (!TARGET_CATEGORIES.has(target)) throw new Error(`Item ${itemId}: invalid damage_boost.target "${String(raw.target)}"`);
      const damagePercent = intInRange(raw.damagePercent, -50, 200, 15, "damage_boost.damagePercent", itemId);
      const accuracyPercent = intInRange(raw.accuracyPercent, -50, 200, 0, "damage_boost.accuracyPercent", itemId);
      return { ...base, style, target, damagePercent, accuracyPercent };
    }
    case "stat_boost": {
      const trigger = typeof raw.trigger === "string" ? raw.trigger : "passive";
      if (!BOOST_TRIGGERS.has(trigger)) throw new Error(`Item ${itemId}: invalid stat_boost.trigger "${String(raw.trigger)}"`);
      const skill = typeof raw.skill === "string" ? raw.skill.toUpperCase() : "STRENGTH";
      if (!BOOST_SKILLS.has(skill)) throw new Error(`Item ${itemId}: invalid stat_boost.skill "${String(raw.skill)}"`);
      const amount = intInRange(raw.amount, 0, 30, 5, "stat_boost.amount", itemId);
      const percent = intInRange(raw.percent, 0, 50, 0, "stat_boost.percent", itemId);
      if (amount === 0 && percent === 0) {
        throw new Error(`Item ${itemId}: stat_boost requires amount > 0 or percent > 0`);
      }
      if (trigger === "on_hit") {
        const chance = intInRange(raw.chance, 1, 100, 25, "stat_boost.chance", itemId);
        return { ...base, trigger, skill, amount, percent, chance };
      }
      return { ...base, trigger, skill, amount, percent };
    }
    case "lifesteal": {
      const chance = intInRange(raw.chance, 1, 100, 25, "lifesteal.chance", itemId);
      const percent = intInRange(raw.percent, 1, 100, 25, "lifesteal.percent", itemId);
      const minHeal = intInRange(raw.minHeal, 0, 50, 1, "lifesteal.minHeal", itemId);
      const overheal = Boolean(raw.overheal);
      return { ...base, chance, percent, minHeal, ...(overheal ? { overheal: true } : {}) };
    }
    case "prayer_restore": {
      const chance = intInRange(raw.chance, 1, 100, 25, "prayer_restore.chance", itemId);
      const percent = intInRange(raw.percent, 0, 100, 25, "prayer_restore.percent", itemId);
      const flat = intInRange(raw.flat, 0, 50, 0, "prayer_restore.flat", itemId);
      if (percent === 0 && flat === 0) {
        throw new Error(`Item ${itemId}: prayer_restore requires percent > 0 or flat > 0`);
      }
      return { ...base, chance, percent, flat };
    }
    case "stat_drain": {
      const chance = intInRange(raw.chance, 1, 100, 25, "stat_drain.chance", itemId);
      const skill = typeof raw.skill === "string" ? raw.skill.toUpperCase() : "DEFENCE";
      if (!DRAIN_SKILLS.has(skill)) throw new Error(`Item ${itemId}: invalid stat_drain.skill "${String(raw.skill)}"`);
      const flat = intInRange(raw.flat, 0, 50, 5, "stat_drain.flat", itemId);
      const percent = intInRange(raw.percent, 0, 50, 0, "stat_drain.percent", itemId);
      if (flat === 0 && percent === 0) {
        throw new Error(`Item ${itemId}: stat_drain requires flat > 0 or percent > 0`);
      }
      return { ...base, chance, skill, flat, percent };
    }
    case "bonus_damage": {
      const chance = intInRange(raw.chance, 1, 100, 20, "bonus_damage.chance", itemId);
      const minDamage = intInRange(raw.minDamage, 1, 100, 2, "bonus_damage.minDamage", itemId);
      const maxDamage = intInRange(raw.maxDamage, 1, 100, 8, "bonus_damage.maxDamage", itemId);
      if (maxDamage < minDamage) {
        throw new Error(`Item ${itemId}: bonus_damage.maxDamage must be >= minDamage`);
      }
      const graphicId = intInRange(raw.graphicId, -1, 65534, -1, "bonus_damage.graphicId", itemId);
      const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 120) : "";
      return {
        ...base,
        chance,
        minDamage,
        maxDamage,
        ...(graphicId >= 0 ? { graphicId } : {}),
        ...(message ? { message } : {}),
      };
    }
    default:
      throw new Error(`Item ${itemId}: unsupported weapon effect "${type}"`);
  }
}

/** Validates and normalizes an item's `effects` array. Returns `[]` when undefined. */
function normalizeWeaponEffects(rawEffects, itemId) {
  if (rawEffects === undefined || rawEffects === null) return [];
  if (!Array.isArray(rawEffects)) {
    throw new Error(`Item ${itemId}: effects must be an array`);
  }
  if (rawEffects.length > MAX_EFFECTS_PER_ITEM) {
    throw new Error(`Item ${itemId}: at most ${MAX_EFFECTS_PER_ITEM} weapon effects are allowed`);
  }
  return rawEffects.map((entry, index) => normalizeWeaponEffect(entry, itemId, index));
}

module.exports = {
  MAX_EFFECTS_PER_ITEM,
  EFFECT_TYPES,
  POISON_TIERS,
  BURN_SEVERITIES,
  COMBAT_STYLES,
  TARGET_CATEGORIES,
  BOOST_SKILLS,
  DRAIN_SKILLS,
  BOOST_TRIGGERS,
  poisonSeverityFor,
  normalizeWeaponEffect,
  normalizeWeaponEffects,
};
