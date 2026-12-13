"use strict";

// Shared schema, defaults, and validator for customizable weapon special attacks
// (`specialAttack.custom`) stored in `custom-items.json` and `item-gameplay.json`.
// Used by `CustomSpecialAttacks.plugin.js` (runtime), `ItemDefinitionLoader.plugin.js` (boot),
// and `CustomFiles.CacheEditor.cjs` (authoring validation).

const MAX_CONDITIONS = 5;
const MAX_BUFFS = 5;

const SPECIAL_STYLES = new Set(["melee", "ranged", "magic", "utility"]);
const CONDITION_MODES = new Set(["require", "bonus"]);
const CONDITION_TYPES = new Set([
  "target_category",
  "target_hp_percent",
  "self_hp_percent",
  "self_prayer_percent",
  "target_status",
  "target_praying",
  "in_multi_combat",
]);
const COMPARATORS = new Set(["below", "above"]);
const TARGET_CATEGORIES = new Set([
  "npc", "player",
  "undead", "demon", "dragon", "golem", "vampyre",
  "kalphite", "fiery", "leafy", "shade", "rat",
]);
const TARGET_STATUSES = new Set(["poisoned", "venomed", "frozen", "burning"]);
const PRAYER_FILTERS = new Set(["any_protection", "melee", "ranged", "magic"]);

const BUFF_TRIGGERS = new Set(["on_cast", "on_hit", "on_kill"]);
const BUFF_TYPES = new Set([
  "stat_boost",
  "temp_combat_buff",
  "heal",
  "prayer_restore",
  "special_refund",
  "stat_drain",
  "poison",
  "venom",
  "burn",
  "freeze",
  "bonus_hit",
  "prayer_disable",
]);
const BOOST_SKILLS = new Set([
  "ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC", "PRAYER", "HITPOINTS", "ALL_COMBAT",
  "WOODCUTTING", "MINING", "FISHING", "AGILITY", "THIEVING", "SLAYER", "FARMING",
  "CRAFTING", "SMITHING", "HERBLORE", "FLETCHING", "COOKING", "FIREMAKING", "HUNTER",
  "RUNECRAFTING", "CONSTRUCTION",
]);
const DRAIN_SKILLS = new Set(["DEFENCE", "ATTACK", "STRENGTH", "RANGED", "MAGIC", "PRAYER"]);
const POISON_TIERS = new Set(["p", "p+", "p++", "custom"]);
const BURN_SEVERITIES = new Set(["normal", "incendiary"]);
const GRAPHIC_HEIGHTS = new Set([0, 50, 100]);

function intInRange(value, min, max, fallback, label, itemId) {
  const num = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Item ${itemId}: ${label} must be an integer ${min}..${max}`);
  }
  return num;
}

function numInRange(value, min, max, fallback, label, itemId, decimals = 3) {
  const num = value === undefined ? fallback : Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new Error(`Item ${itemId}: ${label} must be a number ${min}..${max}`);
  }
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function normalizeCondition(raw, itemId, index) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Item ${itemId}: specialAttack.custom.conditions[${index}] must be an object`);
  }
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  if (!CONDITION_TYPES.has(type)) {
    throw new Error(`Item ${itemId}: unknown special condition type "${String(raw.type)}"`);
  }
  const mode = typeof raw.mode === "string" ? raw.mode.trim() : "bonus";
  if (!CONDITION_MODES.has(mode)) {
    throw new Error(`Item ${itemId}: invalid condition mode "${String(raw.mode)}"`);
  }
  const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
  const out = { type, mode, ...(enabled ? {} : { enabled: false }) };

  if (mode === "bonus") {
    const bonusDamagePercent = intInRange(raw.bonusDamagePercent, -50, 200, 0, "condition.bonusDamagePercent", itemId);
    const bonusAccuracyPercent = intInRange(raw.bonusAccuracyPercent, -50, 200, 0, "condition.bonusAccuracyPercent", itemId);
    if (bonusDamagePercent !== 0) out.bonusDamagePercent = bonusDamagePercent;
    if (bonusAccuracyPercent !== 0) out.bonusAccuracyPercent = bonusAccuracyPercent;
  } else if (typeof raw.failMessage === "string" && raw.failMessage.trim()) {
    out.failMessage = raw.failMessage.trim().slice(0, 120);
  }

  switch (type) {
    case "target_category": {
      const category = typeof raw.category === "string" ? raw.category.trim().toLowerCase() : "npc";
      if (!TARGET_CATEGORIES.has(category)) {
        throw new Error(`Item ${itemId}: invalid target_category "${String(raw.category)}"`);
      }
      out.category = category;
      if (raw.negate) out.negate = true;
      return out;
    }
    case "target_hp_percent":
    case "self_hp_percent":
    case "self_prayer_percent": {
      const comparator = typeof raw.comparator === "string" ? raw.comparator.trim().toLowerCase() : "below";
      if (!COMPARATORS.has(comparator)) {
        throw new Error(`Item ${itemId}: invalid comparator "${String(raw.comparator)}"`);
      }
      const minT = type === "self_prayer_percent" ? 0 : 1;
      const threshold = intInRange(raw.threshold, minT, 100, 50, `${type}.threshold`, itemId);
      out.comparator = comparator;
      out.threshold = threshold;
      return out;
    }
    case "target_status": {
      const status = typeof raw.status === "string" ? raw.status.trim().toLowerCase() : "poisoned";
      if (!TARGET_STATUSES.has(status)) {
        throw new Error(`Item ${itemId}: invalid target_status "${String(raw.status)}"`);
      }
      out.status = status;
      if (raw.negate) out.negate = true;
      return out;
    }
    case "target_praying": {
      const prayer = typeof raw.prayer === "string" ? raw.prayer.trim().toLowerCase() : "any_protection";
      if (!PRAYER_FILTERS.has(prayer)) {
        throw new Error(`Item ${itemId}: invalid target_praying "${String(raw.prayer)}"`);
      }
      out.prayer = prayer;
      if (raw.negate) out.negate = true;
      return out;
    }
    case "in_multi_combat": {
      if (raw.negate) out.negate = true;
      return out;
    }
    default:
      throw new Error(`Item ${itemId}: unsupported special condition "${type}"`);
  }
}

function normalizeBuff(raw, itemId, index) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Item ${itemId}: specialAttack.custom.buffs[${index}] must be an object`);
  }
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  if (!BUFF_TYPES.has(type)) {
    throw new Error(`Item ${itemId}: unknown special buff type "${String(raw.type)}"`);
  }
  const defaultTrigger = type === "stat_boost" || type === "temp_combat_buff" ? "on_cast" : "on_hit";
  const trigger = typeof raw.trigger === "string" ? raw.trigger.trim() : defaultTrigger;
  if (!BUFF_TRIGGERS.has(trigger)) {
    throw new Error(`Item ${itemId}: invalid buff trigger "${String(raw.trigger)}"`);
  }
  const chance = intInRange(raw.chance, 1, 100, 100, "buff.chance", itemId);
  const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
  const onlyWhenConditionsMet = Boolean(raw.onlyWhenConditionsMet);
  const base = {
    type,
    trigger,
    chance,
    ...(onlyWhenConditionsMet ? { onlyWhenConditionsMet: true } : {}),
    ...(enabled ? {} : { enabled: false }),
  };

  switch (type) {
    case "stat_boost": {
      const skill = typeof raw.skill === "string" ? raw.skill.trim().toUpperCase() : "STRENGTH";
      if (!BOOST_SKILLS.has(skill)) throw new Error(`Item ${itemId}: invalid stat_boost.skill "${String(raw.skill)}"`);
      const flat = intInRange(raw.flat, 0, 30, 5, "stat_boost.flat", itemId);
      const percent = intInRange(raw.percent, 0, 50, 0, "stat_boost.percent", itemId);
      if (flat === 0 && percent === 0) throw new Error(`Item ${itemId}: stat_boost requires flat > 0 or percent > 0`);
      return { ...base, skill, flat, percent };
    }
    case "temp_combat_buff": {
      const durationTicks = intInRange(raw.durationTicks, 5, 200, 30, "temp_combat_buff.durationTicks", itemId);
      const damagePercent = intInRange(raw.damagePercent, -50, 150, 0, "temp_combat_buff.damagePercent", itemId);
      const accuracyPercent = intInRange(raw.accuracyPercent, -50, 150, 0, "temp_combat_buff.accuracyPercent", itemId);
      const damageReductionPercent = intInRange(raw.damageReductionPercent, 0, 60, 0, "temp_combat_buff.damageReductionPercent", itemId);
      if (damagePercent === 0 && accuracyPercent === 0 && damageReductionPercent === 0) {
        throw new Error(`Item ${itemId}: temp_combat_buff requires at least one non-zero buff value`);
      }
      const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 120) : "";
      return {
        ...base,
        durationTicks,
        damagePercent,
        accuracyPercent,
        damageReductionPercent,
        ...(message ? { message } : {}),
      };
    }
    case "heal": {
      const flat = intInRange(raw.flat, 0, 99, 0, "heal.flat", itemId);
      const damagePercent = intInRange(raw.damagePercent, 0, 100, 25, "heal.damagePercent", itemId);
      if (flat === 0 && damagePercent === 0) throw new Error(`Item ${itemId}: heal requires flat > 0 or damagePercent > 0`);
      const overheal = Boolean(raw.overheal);
      return { ...base, flat, damagePercent, ...(overheal ? { overheal: true } : {}) };
    }
    case "prayer_restore": {
      const flat = intInRange(raw.flat, 0, 99, 0, "prayer_restore.flat", itemId);
      const damagePercent = intInRange(raw.damagePercent, 0, 100, 25, "prayer_restore.damagePercent", itemId);
      if (flat === 0 && damagePercent === 0) throw new Error(`Item ${itemId}: prayer_restore requires flat > 0 or damagePercent > 0`);
      return { ...base, flat, damagePercent };
    }
    case "special_refund": {
      const percent = intInRange(raw.percent, 5, 100, 25, "special_refund.percent", itemId);
      return { ...base, percent };
    }
    case "stat_drain": {
      const skill = typeof raw.skill === "string" ? raw.skill.trim().toUpperCase() : "DEFENCE";
      if (!DRAIN_SKILLS.has(skill)) throw new Error(`Item ${itemId}: invalid stat_drain.skill "${String(raw.skill)}"`);
      const flat = intInRange(raw.flat, 0, 50, 0, "stat_drain.flat", itemId);
      const percent = intInRange(raw.percent, 0, 50, 0, "stat_drain.percent", itemId);
      const damagePercent = intInRange(raw.damagePercent, 0, 100, 0, "stat_drain.damagePercent", itemId);
      if (flat === 0 && percent === 0 && damagePercent === 0) {
        throw new Error(`Item ${itemId}: stat_drain requires flat, percent, or damagePercent > 0`);
      }
      return { ...base, skill, flat, percent, damagePercent };
    }
    case "poison": {
      const tier = typeof raw.tier === "string" ? raw.tier : "p++";
      if (!POISON_TIERS.has(tier)) throw new Error(`Item ${itemId}: invalid poison tier "${String(raw.tier)}"`);
      if (tier === "custom") {
        const startDamage = intInRange(raw.startDamage, 1, 20, 6, "poison.startDamage", itemId);
        return { ...base, tier, startDamage };
      }
      return { ...base, tier };
    }
    case "venom": {
      const startDamage = intInRange(raw.startDamage, 2, 20, 6, "venom.startDamage", itemId);
      return { ...base, startDamage };
    }
    case "burn": {
      const damage = intInRange(raw.damage, 1, 50, 10, "burn.damage", itemId);
      const severity = typeof raw.severity === "string" ? raw.severity : "normal";
      if (!BURN_SEVERITIES.has(severity)) throw new Error(`Item ${itemId}: invalid burn severity "${String(raw.severity)}"`);
      return { ...base, damage, severity };
    }
    case "freeze": {
      const ticks = intInRange(raw.ticks, 1, 50, 10, "freeze.ticks", itemId);
      return { ...base, ticks };
    }
    case "bonus_hit": {
      const minDamage = intInRange(raw.minDamage, 1, 100, 3, "bonus_hit.minDamage", itemId);
      const maxDamage = intInRange(raw.maxDamage, 1, 100, 12, "bonus_hit.maxDamage", itemId);
      if (maxDamage < minDamage) throw new Error(`Item ${itemId}: bonus_hit.maxDamage must be >= minDamage`);
      const graphicId = intInRange(raw.graphicId, -1, 65534, -1, "bonus_hit.graphicId", itemId);
      const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 120) : "";
      return {
        ...base,
        minDamage,
        maxDamage,
        ...(graphicId >= 0 ? { graphicId } : {}),
        ...(message ? { message } : {}),
      };
    }
    case "prayer_disable": {
      const ticks = intInRange(raw.ticks, 1, 50, 8, "prayer_disable.ticks", itemId);
      return { ...base, ticks };
    }
    default:
      throw new Error(`Item ${itemId}: unsupported special buff "${type}"`);
  }
}

function normalizeCustomSpecialConfig(raw, itemId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Item ${itemId}: specialAttack.custom must be an object`);
  }
  const style = typeof raw.style === "string" ? raw.style.trim().toLowerCase() : "melee";
  if (!SPECIAL_STYLES.has(style)) {
    throw new Error(`Item ${itemId}: invalid specialAttack.custom.style "${String(raw.style)}"`);
  }
  const hitCount = style === "utility"
    ? 0
    : intInRange(raw.hitCount, 1, 4, 1, "specialAttack.custom.hitCount", itemId);
  const accuracyMultiplier = style === "utility"
    ? 1
    : numInRange(raw.accuracyMultiplier, 0.25, 5, 1.25, "specialAttack.custom.accuracyMultiplier", itemId);
  const damageMultiplier = style === "utility"
    ? 1
    : numInRange(raw.damageMultiplier, 0.25, 4, 1.15, "specialAttack.custom.damageMultiplier", itemId);

  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 64) : "";
  const shout = typeof raw.shout === "string" ? raw.shout.trim().slice(0, 80) : "";
  const message = typeof raw.message === "string" ? raw.message.trim().slice(0, 140) : "";

  const animationId = raw.animationId === undefined || raw.animationId === null
    ? -1
    : intInRange(raw.animationId, -1, 65534, -1, "specialAttack.custom.animationId", itemId);
  const graphicId = raw.graphicId === undefined || raw.graphicId === null
    ? -1
    : intInRange(raw.graphicId, -1, 65534, -1, "specialAttack.custom.graphicId", itemId);
  const graphicHeight = raw.graphicHeight === undefined || raw.graphicHeight === null
    ? 100
    : Number(raw.graphicHeight);
  if (!GRAPHIC_HEIGHTS.has(graphicHeight)) {
    throw new Error(`Item ${itemId}: specialAttack.custom.graphicHeight must be 0, 50, or 100`);
  }
  const targetGraphicId = raw.targetGraphicId === undefined || raw.targetGraphicId === null
    ? -1
    : intInRange(raw.targetGraphicId, -1, 65534, -1, "specialAttack.custom.targetGraphicId", itemId);

  let aoe;
  if (raw.aoe && typeof raw.aoe === "object" && !Array.isArray(raw.aoe) && style !== "utility") {
    const radius = intInRange(raw.aoe.radius, 1, 2, 1, "specialAttack.custom.aoe.radius", itemId);
    const maxTargets = intInRange(raw.aoe.maxTargets, 2, 9, 5, "specialAttack.custom.aoe.maxTargets", itemId);
    const requiresMultiCombat = raw.aoe.requiresMultiCombat === undefined ? true : Boolean(raw.aoe.requiresMultiCombat);
    aoe = { radius, maxTargets, requiresMultiCombat };
  }

  const rawConditions = raw.conditions === undefined ? [] : raw.conditions;
  if (!Array.isArray(rawConditions) || rawConditions.length > MAX_CONDITIONS) {
    throw new Error(`Item ${itemId}: specialAttack.custom.conditions must have at most ${MAX_CONDITIONS} entries`);
  }
  const conditions = rawConditions.map((entry, idx) => normalizeCondition(entry, itemId, idx));

  const rawBuffs = raw.buffs === undefined ? [] : raw.buffs;
  if (!Array.isArray(rawBuffs) || rawBuffs.length > MAX_BUFFS) {
    throw new Error(`Item ${itemId}: specialAttack.custom.buffs must have at most ${MAX_BUFFS} entries`);
  }
  const buffs = rawBuffs.map((entry, idx) => normalizeBuff(entry, itemId, idx));

  return {
    ...(name ? { name } : {}),
    ...(shout ? { shout } : {}),
    ...(message ? { message } : {}),
    style,
    hitCount,
    accuracyMultiplier,
    damageMultiplier,
    ...(style !== "utility" && raw.guaranteedHit ? { guaranteedHit: true } : {}),
    ...(style !== "utility" && raw.ignoreProtectionPrayer ? { ignoreProtectionPrayer: true } : {}),
    ...(aoe ? { aoe } : {}),
    ...(animationId >= 0 ? { animationId } : {}),
    ...(graphicId >= 0 ? { graphicId, graphicHeight } : {}),
    ...(targetGraphicId >= 0 ? { targetGraphicId } : {}),
    conditions,
    buffs,
  };
}

/**
 * Validates and normalizes `specialAttack` for an item row.
 * Supports both standard `{ from?, energy? }` and customizable `{ from?, energy?, custom }`.
 */
function normalizeSpecialAttack(raw, itemId) {
  const isObj = raw && typeof raw === "object" && !Array.isArray(raw);
  const allowed = new Set(["from", "energy", "custom"]);
  if (!isObj || !Object.keys(raw).every((key) => allowed.has(key))) {
    throw new Error(`[custom-items] invalid specialAttack for item ${itemId}: { "from"?: <another item id>, "energy"?: 1-100, "custom"?: { ... } }`);
  }
  const hasFrom = raw.from !== undefined;
  const hasEnergy = raw.energy !== undefined;
  const hasCustom = raw.custom !== undefined;
  if (!hasFrom && !hasEnergy && !hasCustom) {
    throw new Error(`[custom-items] invalid specialAttack for item ${itemId}: { "from"?: <another item id>, "energy"?: 1-100 }, at least one`);
  }
  if (hasFrom && (!Number.isInteger(raw.from) || raw.from <= 0 || raw.from === itemId)) {
    throw new Error(`[custom-items] invalid specialAttack for item ${itemId}: from must be another item id`);
  }
  if (hasEnergy && (!Number.isInteger(raw.energy) || raw.energy < 1 || raw.energy > 100)) {
    throw new Error(`[custom-items] invalid specialAttack for item ${itemId}: energy must be 1..100`);
  }
  const out = {};
  if (hasFrom) out.from = raw.from;
  if (hasEnergy) out.energy = raw.energy;
  if (hasCustom) {
    out.custom = normalizeCustomSpecialConfig(raw.custom, itemId);
    if (!hasEnergy) out.energy = 50;
  }
  return out;
}

module.exports = {
  MAX_CONDITIONS,
  MAX_BUFFS,
  SPECIAL_STYLES,
  CONDITION_MODES,
  CONDITION_TYPES,
  COMPARATORS,
  TARGET_CATEGORIES,
  TARGET_STATUSES,
  PRAYER_FILTERS,
  BUFF_TRIGGERS,
  BUFF_TYPES,
  BOOST_SKILLS,
  DRAIN_SKILLS,
  POISON_TIERS,
  BURN_SEVERITIES,
  normalizeCondition,
  normalizeBuff,
  normalizeCustomSpecialConfig,
  normalizeSpecialAttack,
};
