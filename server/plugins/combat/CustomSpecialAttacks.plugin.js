"use strict";

// Data-driven customizable special attacks loaded from `custom-items.json` and `item-gameplay.json`
// (`specialAttack.custom`). Uses any existing weapon's special attack animation & graphic as a
// visual template (via `specialAttack.from`, or optional explicit overrides) while letting authors
// customize hit count, multipliers, AoE, conditions (require & bonus), and buffs/effects
// (stat boosts, timed combat auras, healing, prayer restore, special refund, stat drain, poison,
// venom, burn, freeze, bonus hit, and prayer disable). Applies live on save!

const fs = require("node:fs");
const path = require("node:path");
const { normalizeSpecialAttack } = require("./CustomSpecialAttack.Schema.cjs");
const { poisonSeverityFor } = require("./WeaponEffects.Schema.cjs");
const SpecialPreview = require("../tools/cache-editor/SpecialPreview.CacheEditor.cjs");

const ALL_COMBAT_SKILL_NAMES = ["ATTACK", "STRENGTH", "DEFENCE", "RANGED", "MAGIC"];
const OVERHEAL_CAP_BONUS = 15;

let pluginApi = null;
let core = null;
let randomFloat = () => Math.random();

/** itemId -> { energy, from, custom } */
const customSpecConfigsByItemId = new Map();
/** itemId -> registered CombatSpecial instance owned by this plugin */
const registeredSpecialsByItemId = new Map();
/** WeakMap<Player, Map<itemId, { expiresAt, damagePercent, accuracyPercent, damageReductionPercent }>> */
const activeTimedBuffs = new WeakMap();
/** WeakMap<Player, { itemId, bonusConditionsMet: boolean, cycle: number }> */
const lastSpecialContext = new WeakMap();

function serverRoot() {
  const dir = core?.GameConstants?.DEFINITIONS_DIRECTORY;
  if (dir) return path.resolve(process.cwd(), dir, "../..");
  return path.resolve(__dirname, "../..");
}

function definitionFilePath(name) {
  const dir = core?.GameConstants?.DEFINITIONS_DIRECTORY;
  if (dir) return path.resolve(process.cwd(), dir, name);
  return path.resolve(__dirname, "../../data/definitions", name);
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

function currentCycle() {
  return Number(core?.World?.getProcessCycle?.() ?? 0);
}

function asPlayer(entity) {
  return entity?.isPlayer?.() ? entity.getAsPlayer() : null;
}

function resolveSkillEnum(name) {
  return core?.Skill?.[name] ?? null;
}

function boostSkillsFor(name) {
  if (name === "ALL_COMBAT") {
    return ALL_COMBAT_SKILL_NAMES.map(resolveSkillEnum).filter(Boolean);
  }
  const single = resolveSkillEnum(name);
  return single ? [single] : [];
}

function entityMaxHp(entity) {
  if (!entity) return 1;
  if (entity.isPlayer?.()) {
    return Math.max(1, Number(entity.getAsPlayer().getSkillManager?.()?.getMaxLevel?.(core.Skill.HITPOINTS) ?? 99));
  }
  const def = entity.getAsNpc?.()?.getCurrentDefinition?.() ?? entity.getAsNpc?.()?.getDefinition?.();
  return Math.max(1, Number(def?.getHitpoints?.() ?? entity.getHitpoints?.() ?? 1));
}

function isTargetBurning(target) {
  if (!target || !pluginApi?.emitCustomEvent) return false;
  const query = { target, stacks: 0, remaining: 0 };
  pluginApi.emitCustomEvent("combat:burn-remaining", query);
  return query.stacks > 0;
}

function isTargetFrozen(target) {
  if (!target) return false;
  if (typeof target.isFrozen === "function" && target.isFrozen()) return true;
  const timers = target.getTimers?.();
  const freezeKey = core?.TimerKey?.FREEZE;
  if (timers && freezeKey !== undefined && typeof timers.has === "function") {
    return timers.has(freezeKey);
  }
  return false;
}

function isTargetPraying(target, filter) {
  if (!target?.isPlayer?.() || !core?.PrayerHandler) return false;
  const PH = core.PrayerHandler;
  const active = (id) => typeof PH.isActivated === "function" && PH.isActivated(target.getAsPlayer(), id);
  if (filter === "melee") return active(PH.PROTECT_FROM_MELEE);
  if (filter === "ranged") return active(PH.PROTECT_FROM_MISSILES);
  if (filter === "magic") return active(PH.PROTECT_FROM_MAGIC);
  return active(PH.PROTECT_FROM_MELEE) || active(PH.PROTECT_FROM_MISSILES) || active(PH.PROTECT_FROM_MAGIC);
}

function isEntityInMulti(entity) {
  if (!entity) return false;
  if (entity.getArea?.()?.isMulti?.()) return true;
  const loc = entity.getLocation?.();
  if (loc && core?.AreaManager?.inMulti) {
    try {
      return Boolean(core.AreaManager.inMulti(entity));
    } catch { /* fall through */ }
  }
  if (loc && core?.Wilderness?.isMulti) {
    return Boolean(core.Wilderness.isMulti(loc.getX(), loc.getY(), loc.getZ()));
  }
  return false;
}

function evaluateCondition(player, target, cond) {
  if (!cond || cond.enabled === false) return true;
  let result = false;

  switch (cond.type) {
    case "target_category": {
      if (!target) {
        result = false;
        break;
      }
      if (cond.category === "npc") result = target.isNpc?.() === true;
      else if (cond.category === "player") result = target.isPlayer?.() === true;
      else {
        result = target.isNpc?.() === true
          && target.getAsNpc?.()?.getCurrentDefinition?.()?.hasAttribute?.(cond.category) === true;
      }
      if (cond.negate) result = !result;
      break;
    }
    case "target_hp_percent": {
      if (!target) {
        result = false;
        break;
      }
      const cur = Math.max(0, Number(target.getHitpoints?.() ?? 0));
      const max = entityMaxHp(target);
      const pct = Math.round((cur / max) * 100);
      result = cond.comparator === "above" ? pct >= cond.threshold : pct <= cond.threshold;
      break;
    }
    case "self_hp_percent": {
      const sm = player?.getSkillManager?.();
      if (!sm) {
        result = false;
        break;
      }
      const cur = Math.max(0, Number(sm.getCurrentLevel(core.Skill.HITPOINTS)));
      const max = Math.max(1, Number(sm.getMaxLevel(core.Skill.HITPOINTS)));
      const pct = Math.round((cur / max) * 100);
      result = cond.comparator === "above" ? pct >= cond.threshold : pct <= cond.threshold;
      break;
    }
    case "self_prayer_percent": {
      const sm = player?.getSkillManager?.();
      if (!sm) {
        result = false;
        break;
      }
      const cur = Math.max(0, Number(sm.getCurrentLevel(core.Skill.PRAYER)));
      const max = Math.max(1, Number(sm.getMaxLevel(core.Skill.PRAYER)));
      const pct = Math.round((cur / max) * 100);
      result = cond.comparator === "above" ? pct >= cond.threshold : pct <= cond.threshold;
      break;
    }
    case "target_status": {
      if (!target) {
        result = false;
        break;
      }
      if (cond.status === "poisoned") result = Boolean(target.isPoisoned?.());
      else if (cond.status === "venomed") result = Boolean(target.isVenomed?.());
      else if (cond.status === "frozen") result = isTargetFrozen(target);
      else if (cond.status === "burning") result = isTargetBurning(target);
      if (cond.negate) result = !result;
      break;
    }
    case "target_praying": {
      if (!target) {
        result = false;
        break;
      }
      result = isTargetPraying(target, cond.prayer);
      if (cond.negate) result = !result;
      break;
    }
    case "in_multi_combat": {
      result = isEntityInMulti(player);
      if (cond.negate) result = !result;
      break;
    }
    default:
      result = true;
  }
  return result;
}

function defaultConditionFailMessage(cond) {
  if (cond.failMessage) return cond.failMessage;
  switch (cond.type) {
    case "target_category":
      return cond.negate
        ? `This special attack cannot be used against ${cond.category} targets.`
        : `This special attack requires a ${cond.category} target.`;
    case "target_hp_percent":
      return `This special attack requires your target to be ${cond.comparator === "above" ? "at or above" : "at or below"} ${cond.threshold}% HP.`;
    case "self_hp_percent":
      return `This special attack requires your HP to be ${cond.comparator === "above" ? "at or above" : "at or below"} ${cond.threshold}%.`;
    case "self_prayer_percent":
      return `This special attack requires your Prayer to be ${cond.comparator === "above" ? "at or above" : "at or below"} ${cond.threshold}%.`;
    case "target_status":
      return cond.negate
        ? `This special attack cannot be used while your target is ${cond.status}.`
        : `This special attack requires your target to be ${cond.status}.`;
    case "target_praying":
      return cond.negate
        ? "This special attack cannot be used while your target has a protection prayer active."
        : "This special attack requires your target to have a protection prayer active.";
    case "in_multi_combat":
      return cond.negate
        ? "This special attack can only be used in single-way combat."
        : "This special attack can only be used in a multi-combat area.";
    default:
      return "Special attack conditions are not met.";
  }
}

function isSelfOnlyCondition(cond) {
  return cond.type === "self_hp_percent" || cond.type === "self_prayer_percent" || cond.type === "in_multi_combat";
}

function firstFailedRequirement(player, target, custom, includeTargetConditions = true) {
  for (const cond of custom.conditions ?? []) {
    if (cond.enabled === false || cond.mode !== "require") continue;
    if (!includeTargetConditions && !isSelfOnlyCondition(cond)) continue;
    if (!evaluateCondition(player, target, cond)) {
      return defaultConditionFailMessage(cond);
    }
  }
  return null;
}

function evaluateBonusConditions(player, target, custom) {
  const bonusConds = (custom.conditions ?? []).filter((c) => c.enabled !== false && c.mode === "bonus");
  let damageBonusPct = 0;
  let accuracyBonusPct = 0;
  let allMet = true;
  for (const cond of bonusConds) {
    if (evaluateCondition(player, target, cond)) {
      damageBonusPct += cond.bonusDamagePercent || 0;
      accuracyBonusPct += cond.bonusAccuracyPercent || 0;
    } else {
      allMet = false;
    }
  }
  return { damageBonusPct, accuracyBonusPct, allMet };
}

function getLiveTimedBuffs(player) {
  const map = activeTimedBuffs.get(player);
  if (!map || map.size === 0) return [];
  const now = currentCycle();
  const live = [];
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAt <= now) {
      map.delete(key);
    } else {
      live.push(entry);
    }
  }
  if (map.size === 0) activeTimedBuffs.delete(player);
  return live;
}

function addTimedBuff(player, itemId, buff) {
  let map = activeTimedBuffs.get(player);
  if (!map) {
    map = new Map();
    activeTimedBuffs.set(player, map);
  }
  map.set(itemId, {
    expiresAt: currentCycle() + buff.durationTicks,
    damagePercent: buff.damagePercent || 0,
    accuracyPercent: buff.accuracyPercent || 0,
    damageReductionPercent: buff.damageReductionPercent || 0,
  });
  const secs = Math.round(buff.durationTicks * 0.6);
  const parts = [];
  if (buff.damagePercent) parts.push(`${buff.damagePercent > 0 ? "+" : ""}${buff.damagePercent}% damage`);
  if (buff.accuracyPercent) parts.push(`${buff.accuracyPercent > 0 ? "+" : ""}${buff.accuracyPercent}% accuracy`);
  if (buff.damageReductionPercent) parts.push(`${buff.damageReductionPercent}% damage reduction`);
  player.sendMessage?.(buff.message || `Your special buff activates (${parts.join(", ")}) for ${secs} seconds!`);
}

function applyDrainToTarget(target, skill, buff, damage) {
  if (!target || !skill) return;
  if (!target.isPlayer?.() && skill === core.Skill.PRAYER) return;
  if (target.isPlayer?.()) {
    const sm = target.getAsPlayer().getSkillManager();
    const current = Math.max(0, Math.floor(sm.getCurrentLevel(skill)));
    const amount = (buff.flat || 0)
      + Math.floor((current * (buff.percent || 0)) / 100)
      + Math.floor((damage * (buff.damagePercent || 0)) / 100);
    if (amount > 0) sm.decreaseCurrentLevel(skill, amount, 0);
    return;
  }
  const npc = target.getAsNpc?.();
  if (!npc?.getCurrentLevel || !npc?.setCurrentLevels) return;
  const current = Math.max(0, Math.floor(npc.getCurrentLevel(skill)));
  const amount = (buff.flat || 0)
    + Math.floor((current * (buff.percent || 0)) / 100)
    + Math.floor((damage * (buff.damagePercent || 0)) / 100);
  if (amount > 0) npc.setCurrentLevels(skill, Math.max(0, current - amount));
}

function executeBuffs(player, target, weaponItem, itemId, custom, trigger, damage, conditionsMet) {
  const sm = player?.getSkillManager?.();
  for (const buff of custom.buffs ?? []) {
    if (buff.enabled === false || buff.trigger !== trigger) continue;
    if (buff.onlyWhenConditionsMet && !conditionsMet) continue;
    if (!rollChance(buff.chance)) continue;

    switch (buff.type) {
      case "stat_boost": {
        if (!sm) break;
        for (const skill of boostSkillsFor(buff.skill)) {
          const base = sm.getMaxLevel(skill);
          const delta = (buff.flat || 0) + Math.floor((base * (buff.percent || 0)) / 100);
          if (delta > 0) {
            const current = sm.getCurrentLevel(skill);
            sm.setCurrentLevels(skill, Math.max(current, base + delta));
          }
        }
        break;
      }
      case "temp_combat_buff": {
        addTimedBuff(player, itemId, buff);
        break;
      }
      case "heal": {
        if (!sm) break;
        const amount = (buff.flat || 0) + Math.floor((Math.max(0, damage) * (buff.damagePercent || 0)) / 100);
        if (amount <= 0) break;
        const maxHp = sm.getMaxLevel(core.Skill.HITPOINTS);
        const curHp = sm.getCurrentLevel(core.Skill.HITPOINTS);
        const cap = buff.overheal ? maxHp + OVERHEAL_CAP_BONUS : Math.max(curHp, maxHp);
        if (curHp < cap) {
          sm.setCurrentLevels(core.Skill.HITPOINTS, Math.min(cap, curHp + amount));
        }
        break;
      }
      case "prayer_restore": {
        if (!sm) break;
        const gain = (buff.flat || 0) + Math.floor((Math.max(0, damage) * (buff.damagePercent || 0)) / 100);
        if (gain <= 0) break;
        const maxP = sm.getMaxLevel(core.Skill.PRAYER);
        const curP = sm.getCurrentLevel(core.Skill.PRAYER);
        if (curP < maxP) {
          sm.increaseCurrentLevel(core.Skill.PRAYER, gain, Math.max(curP, maxP));
        }
        break;
      }
      case "special_refund": {
        const cur = Number(player.getSpecialPercentage?.() ?? 0);
        const next = Math.min(100, cur + buff.percent);
        if (next > cur && typeof player.setSpecialPercentage === "function") {
          player.setSpecialPercentage(next);
          core.CombatSpecial?.updateBar?.(player);
        }
        break;
      }
      case "stat_drain": {
        if (!target || target === player) break;
        const skill = resolveSkillEnum(buff.skill);
        if (skill) applyDrainToTarget(target, skill, buff, Math.max(0, damage));
        break;
      }
      case "poison": {
        if (!target || target === player) break;
        const severity = poisonSeverityFor(buff);
        core.CombatFactory?.poisonEntity?.(target, severity, 1, weaponItem, player);
        break;
      }
      case "venom": {
        if (!target || target === player) break;
        core.CombatFactory?.poisonEntity?.(target, buff.startDamage, 2, weaponItem, player);
        break;
      }
      case "burn": {
        if (!target || target === player) break;
        pluginApi?.emitCustomEvent?.("combat:burn", {
          attacker: player,
          target,
          severity: buff.severity || "normal",
          damage: buff.damage,
          source: weaponItem,
        });
        break;
      }
      case "freeze": {
        if (!target || target === player) break;
        core.CombatFactory?.freeze?.(target, buff.ticks * 0.6, undefined, player);
        break;
      }
      case "bonus_hit": {
        if (!target || target === player || (target.getHitpoints?.() ?? 0) <= 0) break;
        const rolled = rollRange(buff.minDamage, buff.maxDamage);
        if (rolled <= 0) break;
        const hitDamage = new core.HitDamage(rolled, core.HitMask.RED);
        if (typeof hitDamage.setSource === "function") hitDamage.setSource(player);
        target.getCombat?.()?.addDamage?.(player, rolled);
        target.getCombat?.()?.getHitQueue?.()?.addPendingDamage?.([hitDamage]);
        if (Number.isInteger(buff.graphicId) && buff.graphicId >= 0 && core.Graphic) {
          target.performGraphic?.(new core.Graphic(buff.graphicId));
        }
        if (buff.message) player.sendMessage?.(buff.message);
        break;
      }
      case "prayer_disable": {
        if (!target?.isPlayer?.() || target === player) break;
        core.CombatFactory?.disableProtectionPrayers?.(target.getAsPlayer(), buff.ticks * 0.6);
        break;
      }
      default:
        break;
    }
  }
}

function resolveTemplateVisuals(specEntry) {
  const custom = specEntry.custom;
  let animationId = Number.isInteger(custom.animationId) && custom.animationId >= 0 ? custom.animationId : null;
  let graphicId = Number.isInteger(custom.graphicId) && custom.graphicId >= 0 ? custom.graphicId : null;
  let graphicHeight = Number.isInteger(custom.graphicHeight) ? custom.graphicHeight : 100;

  if (specEntry.from && (animationId === null || graphicId === null)) {
    const donor = core.CombatSpecial?.getForWeaponId?.(specEntry.from);
    if (donor) {
      try {
        const preview = SpecialPreview.resolveSpecialPreview(core, donor, specEntry.from, serverRoot());
        if (animationId === null && Number.isInteger(preview?.animationId) && preview.animationId >= 0) {
          animationId = preview.animationId;
        }
        if (graphicId === null && Number.isInteger(preview?.graphicId) && preview.graphicId >= 0) {
          graphicId = preview.graphicId;
          graphicHeight = Number.isInteger(preview.graphicHeight) ? preview.graphicHeight : 0;
        }
      } catch {
        // Ignore template preview resolution failures.
      }
    }
  }
  return { animationId, graphicId, graphicHeight };
}

function createGraphic(graphicId, height) {
  if (!core?.Graphic || !Number.isInteger(graphicId) || graphicId < 0) return null;
  if (typeof core.Graphic.atHeight === "function") {
    return core.Graphic.atHeight(graphicId, height);
  }
  const gh = height >= 100 ? core.GraphicHeight?.HIGH
    : height >= 50 ? core.GraphicHeight?.MIDDLE
      : core.GraphicHeight?.LOW;
  return gh !== undefined ? new core.Graphic(graphicId, gh) : new core.Graphic(graphicId);
}

function buildCombatMethod(itemId, specEntry) {
  const { Animation, CombatMethod, CombatSpecial, CombatType, Equipment, MeleeCombatMethod, RangedCombatMethod, MagicCombatMethod } = core;
  const custom = specEntry.custom;
  const drain = specEntry.energy ?? 50;

  const BaseClass = custom.style === "ranged" && RangedCombatMethod
    ? RangedCombatMethod
    : custom.style === "magic" && MagicCombatMethod
      ? MagicCombatMethod
      : custom.style === "utility" && CombatMethod
        ? CombatMethod
        : (MeleeCombatMethod || CombatMethod);

  return new (class CustomSpecialCombatMethod extends BaseClass {
    type() {
      if (custom.style === "ranged") return CombatType.RANGED;
      if (custom.style === "magic") return CombatType.MAGIC;
      return CombatType.MELEE;
    }

    hits(character, target) {
      if (custom.style === "utility") return null;
      return super.hits ? super.hits(character, target) : [new core.PendingHit(character, target, this)];
    }

    canAttack(character, target) {
      const player = asPlayer(character);
      if (player) {
        const fail = firstFailedRequirement(player, target, custom, true);
        if (fail) {
          player.sendMessage?.(fail);
          player.setSpecialActivated?.(false);
          CombatSpecial.updateBar?.(player);
          return false;
        }
      }
      if (custom.style === "ranged" && typeof super.canAttack === "function") {
        return super.canAttack(character, target);
      }
      return typeof super.canAttack === "function" ? super.canAttack(character, target) : true;
    }

    start(character, target) {
      const player = asPlayer(character);
      if (player && custom.style === "utility") {
        const fail = firstFailedRequirement(player, target, custom, false);
        if (fail) {
          player.sendMessage?.(fail);
          return;
        }
      }

      CombatSpecial.drain(character, drain);

      const visuals = resolveTemplateVisuals(specEntry);
      if (visuals.animationId !== null && Animation) {
        character.performAnimation?.(new Animation(visuals.animationId));
      } else if (typeof character.getAttackAnim === "function" && Animation) {
        const fallbackAnim = character.getAttackAnim(target);
        if (fallbackAnim > 0) character.performAnimation?.(new Animation(fallbackAnim));
      }
      const gfx = createGraphic(visuals.graphicId, visuals.graphicHeight);
      if (gfx) character.performGraphic?.(gfx);

      if (custom.shout && typeof character.forceChat === "function") {
        character.forceChat(custom.shout);
      }
      if (player && custom.message) {
        player.sendMessage?.(custom.message);
      }

      if (player) {
        const { allMet } = evaluateBonusConditions(player, target, custom);
        lastSpecialContext.set(player, { itemId, bonusConditionsMet: allMet, cycle: currentCycle() });
        const weapon = player.getEquipment?.()?.get?.(Equipment.WEAPON_SLOT) ?? null;
        executeBuffs(player, target, weapon, itemId, custom, "on_cast", 0, allMet);
      }
    }

    handleAfterHitEffects(hit) {
      const player = asPlayer(hit?.getAttacker?.());
      const target = hit?.getTarget?.();
      if (!player || !target) return;
      const damage = Math.max(0, Math.floor(hit.getTotalDamage?.() ?? 0));
      if (damage > 0 && Number.isInteger(custom.targetGraphicId) && custom.targetGraphicId >= 0 && core.Graphic) {
        target.performGraphic?.(new core.Graphic(custom.targetGraphicId));
      }
      const ctx = lastSpecialContext.get(player);
      const conditionsMet = ctx && ctx.itemId === itemId
        ? ctx.bonusConditionsMet
        : evaluateBonusConditions(player, target, custom).allMet;
      const weapon = player.getEquipment?.()?.get?.(Equipment.WEAPON_SLOT) ?? null;

      if (damage > 0) {
        executeBuffs(player, target, weapon, itemId, custom, "on_hit", damage, conditionsMet);
      }
      if ((target.getHitpoints?.() ?? 1) <= 0) {
        executeBuffs(player, target, weapon, itemId, custom, "on_kill", damage, conditionsMet);
      }
    }
  })();
}

function buildTraits(custom, player) {
  if (custom.style === "utility") {
    return { skipAttack: true };
  }
  const target = player?.getCombat?.()?.getTarget?.() ?? null;
  const { damageBonusPct, accuracyBonusPct } = player
    ? evaluateBonusConditions(player, target, custom)
    : { damageBonusPct: 0, accuracyBonusPct: 0 };

  const damageMultiplier = Math.max(0.1, Number((custom.damageMultiplier * (1 + damageBonusPct / 100)).toFixed(4)));
  const accuracyMultiplier = Math.max(0.1, Number((custom.accuracyMultiplier * (1 + accuracyBonusPct / 100)).toFixed(4)));

  return {
    hitCount: custom.hitCount,
    accuracyMultiplier,
    damageMultiplier,
    ...(custom.guaranteedHit ? { guaranteedHit: true } : {}),
    ...(custom.ignoreProtectionPrayer ? { ignoreProtectionPrayer: true } : {}),
    ...(custom.style === "magic" ? { damageType: "magic" } : {}),
    ...(custom.aoe ? {
      targeting: {
        pattern: "surrounding",
        width: 1,
        radius: custom.aoe.radius,
        maxTargets: custom.aoe.maxTargets,
        requiresMultiCombat: custom.aoe.requiresMultiCombat !== false,
      },
    } : {}),
  };
}

function unregisterItemSpecial(itemId) {
  const existing = registeredSpecialsByItemId.get(itemId);
  if (existing && core?.CombatSpecial) {
    core.CombatSpecial.unregister(existing.getId(), existing);
  }
  registeredSpecialsByItemId.delete(itemId);
  customSpecConfigsByItemId.delete(itemId);
}

function registerItemSpecial(itemId, rawSpecial) {
  unregisterItemSpecial(itemId);
  if (!rawSpecial || typeof rawSpecial !== "object" || !rawSpecial.custom) return false;
  const normalized = normalizeSpecialAttack(rawSpecial, itemId);
  if (!normalized.custom) return false;

  const custom = normalized.custom;
  const drainAmount = normalized.energy ?? 50;
  const specialId = `custom_special_${itemId}`;
  const method = buildCombatMethod(itemId, normalized);
  const baseTraits = buildTraits(custom, null);

  const registered = core.CombatSpecial.register({
    id: specialId,
    itemIds: [itemId],
    drainAmount,
    overrideDrainAmount: true,
    strengthMultiplier: custom.damageMultiplier,
    accuracyMultiplier: custom.accuracyMultiplier,
    traits: baseTraits,
    traitsFor: (player) => buildTraits(custom, player),
    combatMethod: method,
    metadata: {
      customSpecial: true,
      templateFrom: normalized.from ?? null,
      name: custom.name ?? null,
    },
  });

  if (registered) {
    customSpecConfigsByItemId.set(itemId, normalized);
    registeredSpecialsByItemId.set(itemId, registered);
    return true;
  }
  return false;
}

function refreshOnlinePlayersForItems(touchedIds) {
  const players = core?.World?.getPlayers?.();
  if (!players || !core?.CombatSpecial || !core?.Equipment) return;
  for (const player of players) {
    if (!player) continue;
    const weaponId = player.getEquipment?.()?.get?.(core.Equipment.WEAPON_SLOT)?.getId?.();
    if (weaponId !== undefined && touchedIds.has(weaponId)) {
      core.CombatSpecial.assign(player);
      core.CombatSpecial.updateBar(player);
    }
  }
}

function loadRowsFromDisk(filename) {
  const file = definitionFilePath(filename);
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : Object.values(parsed ?? {});
  } catch (error) {
    console.warn(`[custom-specials] could not parse ${file}: ${error.message}`);
    return [];
  }
}

function reloadAllFromDisk() {
  const previousIds = new Set(registeredSpecialsByItemId.keys());
  const gameplayRows = loadRowsFromDisk("item-gameplay.json");
  const customRows = loadRowsFromDisk("custom-items.json");

  const desired = new Map();
  for (const row of [...gameplayRows, ...customRows]) {
    if (!row || !Number.isInteger(row.id) || !row.specialAttack?.custom) continue;
    desired.set(row.id, row.specialAttack);
  }

  for (const oldId of previousIds) {
    if (!desired.has(oldId)) unregisterItemSpecial(oldId);
  }
  let count = 0;
  for (const [id, spec] of desired.entries()) {
    try {
      if (registerItemSpecial(id, spec)) count++;
    } catch (error) {
      console.warn(`[custom-specials] skipped invalid custom special on item ${id}: ${error.message}`);
    }
  }
  const touched = new Set([...previousIds, ...desired.keys()]);
  refreshOnlinePlayersForItems(touched);
  return count;
}

function onCustomItemsSaved(payload) {
  const rows = Array.isArray(payload?.items) ? payload.items : loadRowsFromDisk("custom-items.json");
  const touched = new Set();
  for (const id of [...registeredSpecialsByItemId.keys()]) {
    if (id >= 50000) {
      unregisterItemSpecial(id);
      touched.add(id);
    }
  }
  for (const row of rows) {
    if (!row || !Number.isInteger(row.id)) continue;
    if (row.specialAttack?.custom) {
      try {
        registerItemSpecial(row.id, row.specialAttack);
        touched.add(row.id);
      } catch (error) {
        console.warn(`[custom-specials] invalid custom special on item ${row.id}: ${error.message}`);
      }
    }
  }
  refreshOnlinePlayersForItems(touched);
}

function onItemGameplaySaved(payload) {
  if (!Number.isInteger(payload?.id)) {
    reloadAllFromDisk();
    return;
  }
  const id = payload.id;
  if (payload.specialAttack?.custom) {
    try {
      registerItemSpecial(id, payload.specialAttack);
    } catch (error) {
      console.warn(`[custom-specials] invalid custom special on item ${id}: ${error.message}`);
    }
  } else {
    unregisterItemSpecial(id);
  }
  refreshOnlinePlayersForItems(new Set([id]));
}

function onSpecialAttackDisabled(event) {
  const player = asPlayer(event?.player);
  if (!player || !event?.specialAttackId || !String(event.specialAttackId).startsWith("custom_special_")) return;
  const itemId = Number(String(event.specialAttackId).slice("custom_special_".length));
  const entry = customSpecConfigsByItemId.get(itemId);
  if (!entry?.custom) return;
  const target = player.getCombat?.()?.getTarget?.() ?? null;
  // Check self-conditions always; check target conditions when a target is currently engaged.
  const fail = firstFailedRequirement(player, target, entry.custom, Boolean(target));
  if (fail) {
    event.disabled = fail;
  }
}

function scalePercent(value, percent) {
  if (!percent || !Number.isFinite(value) || value <= 0) return value;
  return Math.max(1, Math.floor((value * (100 + percent)) / 100));
}

function applyTimedOffenseModifier(entity, value, field) {
  const player = asPlayer(entity);
  if (!player) return value;
  const buffs = getLiveTimedBuffs(player);
  if (buffs.length === 0) return value;
  let totalPct = 0;
  for (const buff of buffs) totalPct += buff[field] || 0;
  return totalPct ? scalePercent(value, totalPct) : value;
}

function applyTimedIncomingDamageReduction(entity, hitDamage) {
  const player = asPlayer(entity);
  if (!player || !(hitDamage?.getDamage?.() > 0)) return;
  const buffs = getLiveTimedBuffs(player);
  if (buffs.length === 0) return;
  let reduction = 0;
  for (const buff of buffs) reduction = Math.max(reduction, buff.damageReductionPercent || 0);
  if (reduction > 0) {
    hitDamage.multiplyDamage(Math.max(0.1, (100 - Math.min(60, reduction)) / 100));
  }
}

function clearTimedBuffsForPlayer(player) {
  if (player) activeTimedBuffs.delete(player);
}

module.exports = {
  name: "CustomSpecialAttacks",
  description: "Registers and executes customizable weapon special attacks (with animation templates, conditions, and buffs/effects) from custom-items.json and item-gameplay.json.",
  register(api) {
    pluginApi = api;
    core = api.core;
    api.onServerStartup(() => {
      const count = reloadAllFromDisk();
      if (count > 0) console.log(`[custom-specials] registered ${count} customizable special attack(s)`);
    });
    api.onSpecialAttackDisabled(onSpecialAttackDisabled);
    api.registerMeleeHitModifier((entity, val) => applyTimedOffenseModifier(entity, val, "damagePercent"));
    api.registerRangedHitModifier((entity, val) => applyTimedOffenseModifier(entity, val, "damagePercent"));
    api.registerMagicHitModifier((entity, val) => applyTimedOffenseModifier(entity, val, "damagePercent"));
    api.registerMeleeAttackAccuracyModifier((entity, val) => applyTimedOffenseModifier(entity, val, "accuracyPercent"));
    api.registerRangedAttackAccuracyModifier((entity, val) => applyTimedOffenseModifier(entity, val, "accuracyPercent"));
    api.registerMagicAttackAccuracyModifier((entity, val) => applyTimedOffenseModifier(entity, val, "accuracyPercent"));
    api.registerIncomingDamageModifier(applyTimedIncomingDamageReduction);
    api.onPlayerDeath?.(({ player }) => clearTimedBuffsForPlayer(player));
    api.onCustomEvent?.("rejuvenation-pool:restored", ({ player }) => clearTimedBuffsForPlayer(player));
    api.onCustomEvent?.("cache-editor:custom-items-saved", onCustomItemsSaved);
    api.onCustomEvent?.("cache-editor:item-gameplay-saved", onItemGameplaySaved);
  },
  _test: {
    init(api) {
      pluginApi = api;
      core = api.core;
    },
    setRandom(fn) { randomFloat = fn; },
    resetRandom() { randomFloat = () => Math.random(); },
    registerItemSpecial,
    unregisterItemSpecial,
    evaluateCondition,
    evaluateBonusConditions,
    firstFailedRequirement,
    applyTimedOffenseModifier,
    applyTimedIncomingDamageReduction,
    getLiveTimedBuffs,
    clearTimedBuffsForPlayer,
    onSpecialAttackDisabled,
  },
};
