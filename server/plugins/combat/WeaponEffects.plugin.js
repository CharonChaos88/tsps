"use strict";

// Data-driven weapon effects loaded from `server/data/definitions/custom-items.json` (`effects` array).
// Supports status procs (poison, venom, burn, freeze), passive/on-hit combat & skill boosts,
// lifesteal, prayer restore, target stat drains, and bonus hit procs — without touching OSRS cache data.

const fs = require("node:fs");
const path = require("node:path");
const { normalizeWeaponEffects, poisonSeverityFor } = require("./WeaponEffects.Schema.cjs");

const ALL_COMBAT_SKILL_NAMES = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC"];
const OVERHEAL_CAP_BONUS = 15;

let pluginApi = null;
let core = null;
let customEffectsByItemId = new Map();
let gameplayEffectsByItemId = new Map();
let effectsByItemId = new Map();
let randomFloat = () => Math.random();
/** Tracks active passive weapon boosts applied per player so unequipping only removes what the weapon added. */
const appliedPassiveBoosts = new WeakMap();

function definitionFilePath(name) {
  const dir = core?.GameConstants?.DEFINITIONS_DIRECTORY;
  if (dir) return path.resolve(process.cwd(), dir, name);
  return path.resolve(__dirname, "../../data/definitions", name);
}

function rebuildMergedEffects() {
  const merged = new Map(gameplayEffectsByItemId);
  for (const [id, list] of customEffectsByItemId.entries()) {
    merged.set(id, list);
  }
  effectsByItemId = merged;
}

function loadEffectsFromRows(rows) {
  const next = new Map();
  if (!Array.isArray(rows)) return next;
  for (const row of rows) {
    if (!row || !Number.isInteger(row.id) || !Array.isArray(row.effects) || row.effects.length === 0) continue;
    try {
      const normalized = normalizeWeaponEffects(row.effects, row.id).filter((effect) => effect.enabled !== false);
      if (normalized.length > 0) next.set(row.id, normalized);
    } catch (error) {
      console.warn(`[weapon-effects] skipped invalid effects on item ${row.id}: ${error.message}`);
    }
  }
  return next;
}

function loadFileEffects(filename) {
  const file = definitionFilePath(filename);
  if (!fs.existsSync(file)) return new Map();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const rows = Array.isArray(parsed) ? parsed : Object.values(parsed ?? {});
    return loadEffectsFromRows(rows);
  } catch (error) {
    console.warn(`[weapon-effects] could not parse ${file}: ${error.message}`);
    return new Map();
  }
}

function reloadFromDisk() {
  gameplayEffectsByItemId = loadFileEffects("item-gameplay.json");
  customEffectsByItemId = loadFileEffects("custom-items.json");
  rebuildMergedEffects();
  return effectsByItemId.size;
}

function reloadFromEvent(payload) {
  if (Array.isArray(payload?.items)) {
    customEffectsByItemId = loadEffectsFromRows(payload.items);
    rebuildMergedEffects();
  } else {
    customEffectsByItemId = loadFileEffects("custom-items.json");
    rebuildMergedEffects();
  }
}

function reloadGameplayFromEvent(payload) {
  if (Number.isInteger(payload?.id)) {
    const id = payload.id;
    const raw = Array.isArray(payload.effects) ? payload.effects : [];
    const normalized = raw.length ? normalizeWeaponEffects(raw, id).filter((effect) => effect.enabled !== false) : [];
    if (normalized.length > 0) gameplayEffectsByItemId.set(id, normalized);
    else gameplayEffectsByItemId.delete(id);
    rebuildMergedEffects();
  } else {
    gameplayEffectsByItemId = loadFileEffects("item-gameplay.json");
    rebuildMergedEffects();
  }
}

function asPlayer(entity) {
  return entity?.isPlayer?.() ? entity.getAsPlayer() : null;
}

function wornWeaponItem(player) {
  return player?.getEquipment?.()?.get?.(core.Equipment.WEAPON_SLOT)
    ?? player?.getEquipment?.()?.getItems?.()?.[core.Equipment.WEAPON_SLOT]
    ?? null;
}

function effectsForPlayer(entity) {
  const player = asPlayer(entity);
  if (!player) return null;
  const weapon = wornWeaponItem(player);
  const id = weapon?.getId?.() ?? -1;
  if (id <= 0) return null;
  const list = effectsByItemId.get(id);
  return list && list.length > 0 ? { player, weapon, effects: list } : null;
}

function rollChance(percent) {
  if (percent >= 100) return true;
  if (percent <= 0) return false;
  return randomFloat() * 100 < percent;
}

function rollRange(min, max) {
  if (max <= min) return min;
  return min + Math.floor(randomFloat() * (max - min + 1));
}

function scalePercent(value, percent) {
  if (!percent || !Number.isFinite(value) || value <= 0) return value;
  return Math.max(1, Math.floor((value * (100 + percent)) / 100));
}

function targetMatchesCategory(entity, category) {
  if (category === "any") return true;
  const target = core.hitTargetOf?.(entity) ?? entity?.getCombat?.()?.getTarget?.() ?? null;
  if (!target) return false;
  if (category === "npc") return target.isNpc?.() === true;
  if (category === "player") return target.isPlayer?.() === true;
  return target.isNpc?.() === true
    && target.getAsNpc?.()?.getCurrentDefinition?.()?.hasAttribute?.(category) === true;
}

function applyDamageOrAccuracyBoost(entity, value, style, field) {
  const active = effectsForPlayer(entity);
  if (!active) return value;
  let result = value;
  for (const effect of active.effects) {
    if (effect.type !== "damage_boost") continue;
    if (effect.style !== "all" && effect.style !== style) continue;
    const pct = effect[field];
    if (!pct) continue;
    if (!targetMatchesCategory(entity, effect.target)) continue;
    result = scalePercent(result, pct);
  }
  return result;
}

function meleeDamageModifier(entity, value) { return applyDamageOrAccuracyBoost(entity, value, "melee", "damagePercent"); }
function meleeAccuracyModifier(entity, value) { return applyDamageOrAccuracyBoost(entity, value, "melee", "accuracyPercent"); }
function rangedDamageModifier(entity, value) { return applyDamageOrAccuracyBoost(entity, value, "ranged", "damagePercent"); }
function rangedAccuracyModifier(entity, value) { return applyDamageOrAccuracyBoost(entity, value, "ranged", "accuracyPercent"); }
function magicDamageModifier(entity, value) { return applyDamageOrAccuracyBoost(entity, value, "magic", "damagePercent"); }
function magicAccuracyModifier(entity, value) { return applyDamageOrAccuracyBoost(entity, value, "magic", "accuracyPercent"); }

function resolveSkillEnum(name) {
  return core?.Skill?.[name] ?? null;
}

function skillMatchesBoost(skill, boostSkillName) {
  if (!skill) return false;
  if (boostSkillName === "ALL_COMBAT") {
    return ALL_COMBAT_SKILL_NAMES.some((name) => resolveSkillEnum(name) === skill);
  }
  return resolveSkillEnum(boostSkillName) === skill;
}

function boostSkillsFor(boostSkillName) {
  if (boostSkillName === "ALL_COMBAT") {
    return ALL_COMBAT_SKILL_NAMES.map(resolveSkillEnum).filter(Boolean);
  }
  const single = resolveSkillEnum(boostSkillName);
  return single ? [single] : [];
}

function computeBoostDelta(baseLevel, effect) {
  return Math.max(0, (effect.amount || 0) + Math.floor((baseLevel * (effect.percent || 0)) / 100));
}

function passiveBoostTotalForSkill(player, skill) {
  const active = effectsForPlayer(player);
  if (!active) return 0;
  const skillManager = player.getSkillManager?.();
  if (!skillManager) return 0;
  const base = skillManager.getMaxLevel(skill);
  let total = 0;
  for (const effect of active.effects) {
    if (effect.type !== "stat_boost" || effect.trigger !== "passive") continue;
    if (!skillMatchesBoost(skill, effect.skill)) continue;
    total += computeBoostDelta(base, effect);
  }
  return total;
}

function restingLevelModifier(player, skill, level) {
  const bonus = passiveBoostTotalForSkill(player, skill);
  return bonus > 0 ? level + bonus : level;
}

/**
 * Syncs immediate visible skill levels when equipping or unequipping a weapon with passive stat_boost
 * effects, without stripping higher potion boosts.
 */
function syncPassiveStatBoosts(player) {
  if (!player?.getSkillManager) return;
  const skillManager = player.getSkillManager();
  let previous = appliedPassiveBoosts.get(player);
  const next = new Map();
  const active = effectsForPlayer(player);

  if (active) {
    for (const effect of active.effects) {
      if (effect.type !== "stat_boost" || effect.trigger !== "passive") continue;
      for (const skill of boostSkillsFor(effect.skill)) {
        const base = skillManager.getMaxLevel(skill);
        const delta = computeBoostDelta(base, effect);
        if (delta > 0) next.set(skill, (next.get(skill) || 0) + delta);
      }
    }
  }

  const touched = new Set([...(previous?.keys?.() ?? []), ...next.keys()]);
  for (const skill of touched) {
    const oldBonus = previous?.get(skill) ?? 0;
    const newBonus = next.get(skill) ?? 0;
    if (oldBonus === newBonus) continue;
    const base = skillManager.getMaxLevel(skill);
    const current = skillManager.getCurrentLevel(skill);
    if (newBonus > oldBonus) {
      const target = Math.max(current, base + newBonus);
      if (target > current) skillManager.setCurrentLevels(skill, target);
    } else {
      const drop = oldBonus - newBonus;
      const floor = base + newBonus;
      if (current > floor) {
        skillManager.setCurrentLevels(skill, Math.max(floor, current - drop));
      }
    }
  }

  if (next.size > 0) appliedPassiveBoosts.set(player, next);
  else appliedPassiveBoosts.delete(player);
}

function onEquipmentChanged(event) {
  if (event?.player) syncPassiveStatBoosts(event.player);
}

function onPlayerLogin(event) {
  if (event?.player) syncPassiveStatBoosts(event.player);
}

function applyDrainToTarget(target, skill, effect) {
  if (!target.isPlayer?.() && skill === core.Skill.PRAYER) return;
  if (target.isPlayer?.()) {
    const sm = target.getAsPlayer().getSkillManager();
    const current = Math.max(0, Math.floor(sm.getCurrentLevel(skill)));
    const amount = (effect.flat || 0) + Math.floor((current * (effect.percent || 0)) / 100);
    if (amount > 0) sm.decreaseCurrentLevel(skill, amount, 0);
    return;
  }
  const npc = target.getAsNpc?.();
  if (!npc?.getCurrentLevel || !npc?.setCurrentLevels) return;
  const current = Math.max(0, Math.floor(npc.getCurrentLevel(skill)));
  const amount = (effect.flat || 0) + Math.floor((current * (effect.percent || 0)) / 100);
  if (amount > 0) npc.setCurrentLevels(skill, Math.max(0, current - amount));
}

function applyBonusDamage(player, target, effect) {
  const rolled = rollRange(effect.minDamage, effect.maxDamage);
  if (rolled <= 0 || target.getHitpoints?.() <= 0) return;
  const hitDamage = new core.HitDamage(rolled, core.HitMask.RED);
  if (typeof hitDamage.setSource === "function") hitDamage.setSource(player);
  target.getCombat?.()?.addDamage?.(player, rolled);
  target.getCombat?.()?.getHitQueue?.()?.addPendingDamage?.([hitDamage]);
  if (Number.isInteger(effect.graphicId) && effect.graphicId >= 0 && core.Graphic) {
    target.performGraphic?.(new core.Graphic(effect.graphicId));
  }
  if (effect.message) {
    player.sendMessage?.(effect.message);
  }
}

function onCombatHitResolved(event) {
  const { attacker, target, hit } = event ?? {};
  if (!attacker || !target || !hit) return;
  // Never re-proc on status damage or hits that disable after-hit effects (burns, recoil, bonus procs).
  if (hit.getHandleAfterHitEffects?.() === false || hit.isStatusDamage?.() === true) return;
  const damage = Math.floor(hit.getTotalDamage?.() ?? 0);
  if (damage <= 0 || target.getHitpoints?.() <= 0) return;

  const active = effectsForPlayer(attacker);
  if (!active) return;
  const { player, weapon, effects } = active;
  const skillManager = player.getSkillManager?.();

  for (const effect of effects) {
    switch (effect.type) {
      case "poison": {
        if (!rollChance(effect.chance)) break;
        const severity = poisonSeverityFor(effect);
        core.CombatFactory?.poisonEntity?.(target, severity, 1, weapon, player);
        break;
      }
      case "venom": {
        if (!rollChance(effect.chance)) break;
        core.CombatFactory?.poisonEntity?.(target, effect.startDamage, 2, weapon, player);
        break;
      }
      case "burn": {
        if (!rollChance(effect.chance)) break;
        pluginApi?.emitCustomEvent?.("combat:burn", {
          attacker: player,
          target,
          severity: effect.severity || "normal",
          damage: effect.damage,
          source: weapon,
        });
        break;
      }
      case "freeze": {
        if (!rollChance(effect.chance)) break;
        core.CombatFactory?.freeze?.(target, effect.ticks * 0.6, undefined, player);
        break;
      }
      case "stat_boost": {
        if (effect.trigger !== "on_hit" || !skillManager) break;
        if (!rollChance(effect.chance)) break;
        for (const skill of boostSkillsFor(effect.skill)) {
          const base = skillManager.getMaxLevel(skill);
          const delta = computeBoostDelta(base, effect);
          if (delta > 0) skillManager.increaseCurrentLevel(skill, delta, base + delta);
        }
        break;
      }
      case "lifesteal": {
        if (!skillManager || !rollChance(effect.chance)) break;
        const heal = Math.max(effect.minHeal || 0, Math.floor((damage * effect.percent) / 100));
        if (heal <= 0) break;
        const maxHp = skillManager.getMaxLevel(core.Skill.HITPOINTS);
        const currentHp = skillManager.getCurrentLevel(core.Skill.HITPOINTS);
        const cap = effect.overheal ? maxHp + OVERHEAL_CAP_BONUS : Math.max(currentHp, maxHp);
        if (currentHp < cap) {
          skillManager.setCurrentLevels(core.Skill.HITPOINTS, Math.min(cap, currentHp + heal));
        }
        break;
      }
      case "prayer_restore": {
        if (!skillManager || !rollChance(effect.chance)) break;
        const gain = (effect.flat || 0) + Math.floor((damage * (effect.percent || 0)) / 100);
        if (gain <= 0) break;
        const maxPrayer = skillManager.getMaxLevel(core.Skill.PRAYER);
        const currentPrayer = skillManager.getCurrentLevel(core.Skill.PRAYER);
        skillManager.increaseCurrentLevel(core.Skill.PRAYER, gain, Math.max(currentPrayer, maxPrayer));
        break;
      }
      case "stat_drain": {
        if (!rollChance(effect.chance)) break;
        const skill = resolveSkillEnum(effect.skill);
        if (skill) applyDrainToTarget(target, skill, effect);
        break;
      }
      case "bonus_damage": {
        if (!rollChance(effect.chance)) break;
        applyBonusDamage(player, target, effect);
        break;
      }
      default:
        break;
    }
  }
}

function initPlugin(api) {
  pluginApi = api;
  core = api.core;
  reloadFromDisk();
}

module.exports = {
  name: "WeaponEffects",
  description: "Executes data-driven weapon effects (poison, venom, burn, freeze, damage/accuracy boosts, passive & on-hit stat boosts, lifesteal, prayer restore, stat drains, and bonus hit procs) configured on custom items in custom-items.json.",
  register(api) {
    initPlugin(api);
    api.registerMeleeHitModifier(meleeDamageModifier);
    api.registerMeleeAttackAccuracyModifier(meleeAccuracyModifier);
    api.registerRangedHitModifier(rangedDamageModifier);
    api.registerRangedAttackAccuracyModifier(rangedAccuracyModifier);
    api.registerMagicHitModifier(magicDamageModifier);
    api.registerMagicAttackAccuracyModifier(magicAccuracyModifier);
    api.registerRestingLevelModifier(restingLevelModifier);
    api.onCombatHitResolved(onCombatHitResolved);
    api.onPlayerLogin(onPlayerLogin);
    api.onCustomEvent("equipment:changed", onEquipmentChanged);
    api.onCustomEvent("cache-editor:custom-items-saved", reloadFromEvent);
    api.onCustomEvent("cache-editor:item-gameplay-saved", reloadGameplayFromEvent);
  },
  _test: {
    setRows(rows) {
      gameplayEffectsByItemId = new Map();
      customEffectsByItemId = loadEffectsFromRows(rows);
      rebuildMergedEffects();
    },
    setRandom(fn) { randomFloat = fn; },
    resetRandom() { randomFloat = () => Math.random(); },
    getLoadedCount() { return effectsByItemId.size; },
    onCombatHitResolved,
    onEquipmentChanged,
    restingLevelModifier,
    meleeDamageModifier,
    meleeAccuracyModifier,
    rangedDamageModifier,
    rangedAccuracyModifier,
    magicDamageModifier,
    magicAccuracyModifier,
    reloadFromDisk,
  },
};
