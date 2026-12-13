export const MAX_CUSTOM_SPECIAL_CONDITIONS = 5;
export const MAX_CUSTOM_SPECIAL_BUFFS = 5;

export type CustomSpecialStyle = "melee" | "ranged" | "magic" | "utility";
export type CustomSpecialConditionMode = "require" | "bonus";
export type CustomSpecialComparator = "below" | "above";
export type CustomSpecialTargetCategory =
    | "npc" | "player"
    | "undead" | "demon" | "dragon" | "golem" | "vampyre"
    | "kalphite" | "fiery" | "leafy" | "shade" | "rat";
export type CustomSpecialTargetStatus = "poisoned" | "venomed" | "frozen" | "burning";
export type CustomSpecialPrayerFilter = "any_protection" | "melee" | "ranged" | "magic";

type ConditionBase = {
    mode: CustomSpecialConditionMode;
    enabled?: boolean;
    bonusDamagePercent?: number;
    bonusAccuracyPercent?: number;
    failMessage?: string;
};

export type CustomSpecialCondition =
    | (ConditionBase & { type: "target_category"; category: CustomSpecialTargetCategory; negate?: boolean })
    | (ConditionBase & { type: "target_hp_percent"; comparator: CustomSpecialComparator; threshold: number })
    | (ConditionBase & { type: "self_hp_percent"; comparator: CustomSpecialComparator; threshold: number })
    | (ConditionBase & { type: "self_prayer_percent"; comparator: CustomSpecialComparator; threshold: number })
    | (ConditionBase & { type: "target_status"; status: CustomSpecialTargetStatus; negate?: boolean })
    | (ConditionBase & { type: "target_praying"; prayer: CustomSpecialPrayerFilter; negate?: boolean })
    | (ConditionBase & { type: "in_multi_combat"; negate?: boolean });

export type CustomSpecialConditionType = CustomSpecialCondition["type"];

export type CustomSpecialBuffTrigger = "on_cast" | "on_hit" | "on_kill";
export type CustomSpecialBoostSkill =
    | "ATTACK" | "STRENGTH" | "DEFENCE" | "RANGED" | "MAGIC" | "PRAYER" | "HITPOINTS" | "ALL_COMBAT"
    | "WOODCUTTING" | "MINING" | "FISHING" | "SLAYER";
export type CustomSpecialDrainSkill = "DEFENCE" | "ATTACK" | "STRENGTH" | "RANGED" | "MAGIC" | "PRAYER";

type BuffBase = {
    trigger: CustomSpecialBuffTrigger;
    chance: number;
    onlyWhenConditionsMet?: boolean;
    enabled?: boolean;
};

export type CustomSpecialBuff =
    | (BuffBase & { type: "stat_boost"; skill: CustomSpecialBoostSkill; flat: number; percent: number })
    | (BuffBase & {
        type: "temp_combat_buff";
        durationTicks: number;
        damagePercent: number;
        accuracyPercent: number;
        damageReductionPercent: number;
        message?: string;
    })
    | (BuffBase & { type: "heal"; flat: number; damagePercent: number; overheal?: boolean })
    | (BuffBase & { type: "prayer_restore"; flat: number; damagePercent: number })
    | (BuffBase & { type: "special_refund"; percent: number })
    | (BuffBase & { type: "stat_drain"; skill: CustomSpecialDrainSkill; flat: number; percent: number; damagePercent: number })
    | (BuffBase & { type: "poison"; tier: "p" | "p+" | "p++" | "custom"; startDamage?: number })
    | (BuffBase & { type: "venom"; startDamage: number })
    | (BuffBase & { type: "burn"; damage: number; severity: "normal" | "incendiary" })
    | (BuffBase & { type: "freeze"; ticks: number })
    | (BuffBase & { type: "bonus_hit"; minDamage: number; maxDamage: number; graphicId?: number; message?: string })
    | (BuffBase & { type: "prayer_disable"; ticks: number });

export type CustomSpecialBuffType = CustomSpecialBuff["type"];

export type CustomSpecialAttackConfig = {
    name?: string;
    shout?: string;
    message?: string;
    style: CustomSpecialStyle;
    hitCount: number;
    accuracyMultiplier: number;
    damageMultiplier: number;
    guaranteedHit?: boolean;
    ignoreProtectionPrayer?: boolean;
    aoe?: {
        radius: number;
        maxTargets: number;
        requiresMultiCombat?: boolean;
    };
    animationId?: number;
    graphicId?: number;
    graphicHeight?: 0 | 50 | 100;
    targetGraphicId?: number;
    conditions: CustomSpecialCondition[];
    buffs: CustomSpecialBuff[];
};

export type ItemSpecialAttackSpec = {
    from?: number;
    energy?: number;
    custom?: CustomSpecialAttackConfig;
};

export const SPECIAL_CONDITION_TYPES: ReadonlyArray<{ type: CustomSpecialConditionType; label: string }> = [
    { type: "target_hp_percent", label: "Target HP %" },
    { type: "self_hp_percent", label: "Caster HP %" },
    { type: "self_prayer_percent", label: "Caster Prayer %" },
    { type: "target_category", label: "Target Type / Monster" },
    { type: "target_status", label: "Target Status (Poison/Freeze/Burn)" },
    { type: "target_praying", label: "Target Protection Prayer" },
    { type: "in_multi_combat", label: "Multi-Combat Area" },
];

export const SPECIAL_TARGET_CATEGORIES: ReadonlyArray<{ value: CustomSpecialTargetCategory; label: string }> = [
    { value: "npc", label: "NPCs / Monsters" },
    { value: "player", label: "Players (PvP)" },
    { value: "undead", label: "Undead" },
    { value: "demon", label: "Demons" },
    { value: "dragon", label: "Dragons" },
    { value: "golem", label: "Golems" },
    { value: "vampyre", label: "Vampyres" },
    { value: "kalphite", label: "Kalphites" },
    { value: "fiery", label: "Fiery creatures" },
    { value: "leafy", label: "Leafy creatures" },
    { value: "shade", label: "Shades" },
    { value: "rat", label: "Rats" },
];

export const SPECIAL_BOOST_SKILLS: ReadonlyArray<{ value: CustomSpecialBoostSkill; label: string }> = [
    { value: "ALL_COMBAT", label: "All Combat (Atk/Str/Def/Rng/Mag)" },
    { value: "STRENGTH", label: "Strength" },
    { value: "ATTACK", label: "Attack" },
    { value: "DEFENCE", label: "Defence" },
    { value: "RANGED", label: "Ranged" },
    { value: "MAGIC", label: "Magic" },
    { value: "PRAYER", label: "Prayer" },
    { value: "HITPOINTS", label: "Hitpoints" },
    { value: "WOODCUTTING", label: "Woodcutting" },
    { value: "MINING", label: "Mining" },
    { value: "FISHING", label: "Fishing" },
    { value: "SLAYER", label: "Slayer" },
];

export const SPECIAL_DRAIN_SKILLS: ReadonlyArray<{ value: CustomSpecialDrainSkill; label: string }> = [
    { value: "DEFENCE", label: "Defence" },
    { value: "ATTACK", label: "Attack" },
    { value: "STRENGTH", label: "Strength" },
    { value: "RANGED", label: "Ranged" },
    { value: "MAGIC", label: "Magic" },
    { value: "PRAYER", label: "Prayer" },
];

export const SPECIAL_BUFF_TYPES: ReadonlyArray<{ type: CustomSpecialBuffType; label: string; group: "buff" | "sustain" | "debuff" }> = [
    { type: "temp_combat_buff", label: "Timed Combat Aura", group: "buff" },
    { type: "stat_boost", label: "Skill Level Boost", group: "buff" },
    { type: "heal", label: "Heal / Lifesteal", group: "sustain" },
    { type: "prayer_restore", label: "Restore Prayer", group: "sustain" },
    { type: "special_refund", label: "Refund Special Energy", group: "sustain" },
    { type: "stat_drain", label: "Drain Target Stat", group: "debuff" },
    { type: "bonus_hit", label: "Bonus Damage Hit", group: "debuff" },
    { type: "burn", label: "Inflict Burn", group: "debuff" },
    { type: "poison", label: "Inflict Poison", group: "debuff" },
    { type: "venom", label: "Inflict Venom", group: "debuff" },
    { type: "freeze", label: "Freeze Target", group: "debuff" },
    { type: "prayer_disable", label: "Disable Protection Prayers", group: "debuff" },
];

export function createDefaultCustomSpecial(style: CustomSpecialStyle = "melee"): CustomSpecialAttackConfig {
    return {
        name: "",
        style,
        hitCount: style === "utility" ? 0 : 1,
        accuracyMultiplier: 1.5,
        damageMultiplier: 1.25,
        conditions: [],
        buffs: [],
    };
}

export function createDefaultSpecialCondition(type: CustomSpecialConditionType): CustomSpecialCondition {
    switch (type) {
        case "target_hp_percent":
            return { type, mode: "bonus", comparator: "below", threshold: 35, bonusDamagePercent: 30, bonusAccuracyPercent: 15 };
        case "self_hp_percent":
            return { type, mode: "bonus", comparator: "below", threshold: 50, bonusDamagePercent: 25, bonusAccuracyPercent: 10 };
        case "self_prayer_percent":
            return { type, mode: "require", comparator: "above", threshold: 25 };
        case "target_category":
            return { type, mode: "bonus", category: "demon", bonusDamagePercent: 25, bonusAccuracyPercent: 20 };
        case "target_status":
            return { type, mode: "bonus", status: "poisoned", bonusDamagePercent: 30, bonusAccuracyPercent: 15 };
        case "target_praying":
            return { type, mode: "bonus", prayer: "any_protection", bonusDamagePercent: 20, bonusAccuracyPercent: 25 };
        case "in_multi_combat":
            return { type, mode: "bonus", bonusDamagePercent: 15, bonusAccuracyPercent: 10 };
    }
}

export function createDefaultSpecialBuff(type: CustomSpecialBuffType): CustomSpecialBuff {
    switch (type) {
        case "temp_combat_buff":
            return { type, trigger: "on_cast", chance: 100, durationTicks: 30, damagePercent: 15, accuracyPercent: 15, damageReductionPercent: 0 };
        case "stat_boost":
            return { type, trigger: "on_cast", chance: 100, skill: "STRENGTH", flat: 8, percent: 10 };
        case "heal":
            return { type, trigger: "on_hit", chance: 100, flat: 0, damagePercent: 35 };
        case "prayer_restore":
            return { type, trigger: "on_hit", chance: 100, flat: 0, damagePercent: 25 };
        case "special_refund":
            return { type, trigger: "on_kill", chance: 100, percent: 50 };
        case "stat_drain":
            return { type, trigger: "on_hit", chance: 100, skill: "DEFENCE", flat: 0, percent: 25, damagePercent: 0 };
        case "poison":
            return { type, trigger: "on_hit", chance: 100, tier: "p++" };
        case "venom":
            return { type, trigger: "on_hit", chance: 100, startDamage: 6 };
        case "burn":
            return { type, trigger: "on_hit", chance: 100, damage: 15, severity: "normal" };
        case "freeze":
            return { type, trigger: "on_hit", chance: 100, ticks: 15 };
        case "bonus_hit":
            return { type, trigger: "on_hit", chance: 100, minDamage: 5, maxDamage: 15 };
        case "prayer_disable":
            return { type, trigger: "on_hit", chance: 100, ticks: 8 };
    }
}

export const CUSTOM_SPECIAL_PRESETS: ReadonlyArray<{
    id: string;
    label: string;
    hint: string;
    energy: number;
    defaultTemplateFrom?: number;
    config: CustomSpecialAttackConfig;
}> = [
    {
        id: "executioner",
        label: "Executioner Strike",
        hint: "+35% damage when target is below 35% HP, refunds 50% spec on kill",
        energy: 50,
        defaultTemplateFrom: 11802, // Armadyl godsword
        config: {
            name: "Executioner Strike",
            style: "melee",
            hitCount: 1,
            accuracyMultiplier: 1.75,
            damageMultiplier: 1.2,
            conditions: [
                { type: "target_hp_percent", mode: "bonus", comparator: "below", threshold: 35, bonusDamagePercent: 35, bonusAccuracyPercent: 25 },
            ],
            buffs: [
                { type: "special_refund", trigger: "on_kill", chance: 100, percent: 50 },
                { type: "stat_boost", trigger: "on_kill", chance: 100, skill: "STRENGTH", flat: 6, percent: 5 },
            ],
        },
    },
    {
        id: "vampiric_cleave",
        label: "Vampiric Cleave (AoE)",
        hint: "Hits up to 5 nearby foes, heals 40% of damage dealt + restores Prayer",
        energy: 50,
        defaultTemplateFrom: 11806, // Saradomin godsword
        config: {
            name: "Vampiric Cleave",
            style: "melee",
            hitCount: 1,
            accuracyMultiplier: 1.5,
            damageMultiplier: 1.15,
            aoe: { radius: 1, maxTargets: 5, requiresMultiCombat: true },
            conditions: [],
            buffs: [
                { type: "heal", trigger: "on_hit", chance: 100, flat: 5, damagePercent: 40, overheal: true },
                { type: "prayer_restore", trigger: "on_hit", chance: 100, flat: 3, damagePercent: 20 },
            ],
        },
    },
    {
        id: "berserker_fury",
        label: "Berserker Fury",
        hint: "Double hit that deals +40% damage below 50% HP and grants an 18s fury aura",
        energy: 35,
        defaultTemplateFrom: 5698, // Dragon dagger(p++)
        config: {
            name: "Berserker Fury",
            shout: "Feel my wrath!",
            style: "melee",
            hitCount: 2,
            accuracyMultiplier: 1.35,
            damageMultiplier: 1.1,
            conditions: [
                { type: "self_hp_percent", mode: "bonus", comparator: "below", threshold: 50, bonusDamagePercent: 40, bonusAccuracyPercent: 20 },
            ],
            buffs: [
                { type: "temp_combat_buff", trigger: "on_cast", chance: 100, durationTicks: 30, damagePercent: 15, accuracyPercent: 10, damageReductionPercent: 0 },
                { type: "stat_boost", trigger: "on_cast", chance: 100, skill: "STRENGTH", flat: 10, percent: 10, onlyWhenConditionsMet: true },
            ],
        },
    },
    {
        id: "battle_aura",
        label: "Warlord Aura (Utility)",
        hint: "Instant self-buff: +15% damage, +25% damage reduction for 30s, +All Combat boost",
        energy: 50,
        defaultTemplateFrom: 1377, // Dragon battleaxe
        config: {
            name: "Warlord Aura",
            shout: "Stand strong!",
            style: "utility",
            hitCount: 0,
            accuracyMultiplier: 1,
            damageMultiplier: 1,
            conditions: [],
            buffs: [
                { type: "temp_combat_buff", trigger: "on_cast", chance: 100, durationTicks: 50, damagePercent: 15, accuracyPercent: 15, damageReductionPercent: 25 },
                { type: "stat_boost", trigger: "on_cast", chance: 100, skill: "ALL_COMBAT", flat: 8, percent: 10 },
                { type: "heal", trigger: "on_cast", chance: 100, flat: 15, damagePercent: 0 },
            ],
        },
    },
    {
        id: "venom_detonate",
        label: "Venom Detonate",
        hint: "Guaranteed hit that inflicts venom, and deals +35% + bonus hit if target is already poisoned/venomed",
        energy: 40,
        defaultTemplateFrom: 27690, // Voidwaker
        config: {
            name: "Venom Detonate",
            style: "melee",
            hitCount: 1,
            accuracyMultiplier: 1.5,
            damageMultiplier: 1.15,
            guaranteedHit: true,
            conditions: [
                { type: "target_status", mode: "bonus", status: "poisoned", bonusDamagePercent: 35, bonusAccuracyPercent: 0 },
            ],
            buffs: [
                { type: "venom", trigger: "on_hit", chance: 100, startDamage: 8 },
                { type: "bonus_hit", trigger: "on_hit", chance: 100, minDamage: 8, maxDamage: 18, onlyWhenConditionsMet: true, message: "The venom violently detonates!" },
            ],
        },
    },
    {
        id: "prayer_breaker",
        label: "Judgement Breaker",
        hint: "Ignores protection prayers; if target is praying, deals +30% damage and disables prayers",
        energy: 50,
        defaultTemplateFrom: 4587, // Dragon scimitar
        config: {
            name: "Judgement Breaker",
            style: "melee",
            hitCount: 1,
            accuracyMultiplier: 1.8,
            damageMultiplier: 1.15,
            ignoreProtectionPrayer: true,
            conditions: [
                { type: "target_praying", mode: "bonus", prayer: "any_protection", bonusDamagePercent: 30, bonusAccuracyPercent: 20 },
            ],
            buffs: [
                { type: "prayer_disable", trigger: "on_hit", chance: 100, ticks: 10, onlyWhenConditionsMet: true },
                { type: "stat_drain", trigger: "on_hit", chance: 100, skill: "DEFENCE", flat: 5, percent: 15, damagePercent: 0 },
            ],
        },
    },
];

export function cloneCustomSpecial(config: CustomSpecialAttackConfig | null | undefined): CustomSpecialAttackConfig | null {
    if (!config) return null;
    return {
        ...config,
        ...(config.aoe ? { aoe: { ...config.aoe } } : {}),
        conditions: Array.isArray(config.conditions) ? config.conditions.map((c) => ({ ...c })) : [],
        buffs: Array.isArray(config.buffs) ? config.buffs.map((b) => ({ ...b })) : [],
    };
}

export function buildSpecialAttackPayload(
    itemId: number,
    specialFrom: number,
    specialEnergy: number,
    specialCustom: CustomSpecialAttackConfig | null,
): ItemSpecialAttackSpec | null {
    const energy = Math.max(1, Math.min(100, Math.round(specialEnergy || 50)));
    const validFrom = Number.isInteger(specialFrom) && specialFrom > 0 && specialFrom !== itemId ? specialFrom : undefined;

    if (specialCustom) {
        const cloned = cloneCustomSpecial(specialCustom)!;
        return {
            ...(validFrom !== undefined ? { from: validFrom } : {}),
            energy,
            custom: {
                ...(cloned.name?.trim() ? { name: cloned.name.trim() } : {}),
                ...(cloned.shout?.trim() ? { shout: cloned.shout.trim() } : {}),
                ...(cloned.message?.trim() ? { message: cloned.message.trim() } : {}),
                style: cloned.style,
                hitCount: cloned.style === "utility" ? 0 : Math.max(1, Math.min(4, Math.round(cloned.hitCount || 1))),
                accuracyMultiplier: cloned.style === "utility" ? 1 : Math.max(0.25, Math.min(5, Number(cloned.accuracyMultiplier) || 1)),
                damageMultiplier: cloned.style === "utility" ? 1 : Math.max(0.25, Math.min(4, Number(cloned.damageMultiplier) || 1)),
                ...(cloned.style !== "utility" && cloned.guaranteedHit ? { guaranteedHit: true } : {}),
                ...(cloned.style !== "utility" && cloned.ignoreProtectionPrayer ? { ignoreProtectionPrayer: true } : {}),
                ...(cloned.style !== "utility" && cloned.aoe ? {
                    aoe: {
                        radius: Math.max(1, Math.min(2, Math.round(cloned.aoe.radius || 1))),
                        maxTargets: Math.max(2, Math.min(9, Math.round(cloned.aoe.maxTargets || 5))),
                        requiresMultiCombat: cloned.aoe.requiresMultiCombat !== false,
                    },
                } : {}),
                ...(Number.isInteger(cloned.animationId) && (cloned.animationId as number) >= 0 ? { animationId: cloned.animationId } : {}),
                ...(Number.isInteger(cloned.graphicId) && (cloned.graphicId as number) >= 0 ? {
                    graphicId: cloned.graphicId,
                    graphicHeight: cloned.graphicHeight ?? 100,
                } : {}),
                ...(Number.isInteger(cloned.targetGraphicId) && (cloned.targetGraphicId as number) >= 0 ? { targetGraphicId: cloned.targetGraphicId } : {}),
                conditions: cloned.conditions.slice(0, MAX_CUSTOM_SPECIAL_CONDITIONS),
                buffs: cloned.buffs.slice(0, MAX_CUSTOM_SPECIAL_BUFFS),
            },
        };
    }

    if (validFrom !== undefined) {
        return { from: validFrom, energy };
    }
    return null;
}

export function summarizeSpecialCondition(cond: CustomSpecialCondition): string {
    const prefix = cond.mode === "require" ? "Require" : "Bonus if";
    let body = "";
    switch (cond.type) {
        case "target_hp_percent":
            body = `target HP ${cond.comparator === "above" ? "≥" : "≤"} ${cond.threshold}%`;
            break;
        case "self_hp_percent":
            body = `your HP ${cond.comparator === "above" ? "≥" : "≤"} ${cond.threshold}%`;
            break;
        case "self_prayer_percent":
            body = `your Prayer ${cond.comparator === "above" ? "≥" : "≤"} ${cond.threshold}%`;
            break;
        case "target_category":
            body = `target is ${cond.negate ? "NOT " : ""}${cond.category}`;
            break;
        case "target_status":
            body = `target is ${cond.negate ? "NOT " : ""}${cond.status}`;
            break;
        case "target_praying":
            body = `target ${cond.negate ? "not " : ""}praying (${cond.prayer.replace("_", " ")})`;
            break;
        case "in_multi_combat":
            body = cond.negate ? "in single-way combat" : "in multi-combat";
            break;
    }
    if (cond.mode === "bonus") {
        const bonuses = [
            cond.bonusDamagePercent ? `${cond.bonusDamagePercent > 0 ? "+" : ""}${cond.bonusDamagePercent}% dmg` : null,
            cond.bonusAccuracyPercent ? `${cond.bonusAccuracyPercent > 0 ? "+" : ""}${cond.bonusAccuracyPercent}% acc` : null,
        ].filter(Boolean);
        return `${prefix} ${body}${bonuses.length ? ` → ${bonuses.join(", ")}` : ""}`;
    }
    return `${prefix}: ${body}`;
}

export function summarizeSpecialBuff(buff: CustomSpecialBuff): string {
    const trig = buff.trigger === "on_cast" ? "On cast" : buff.trigger === "on_kill" ? "On kill" : "On hit";
    const chance = buff.chance < 100 ? ` (${buff.chance}%)` : "";
    const gated = buff.onlyWhenConditionsMet ? " [if conds met]" : "";
    let detail = "";
    switch (buff.type) {
        case "temp_combat_buff": {
            const parts = [
                buff.damagePercent ? `${buff.damagePercent > 0 ? "+" : ""}${buff.damagePercent}% dmg` : null,
                buff.accuracyPercent ? `${buff.accuracyPercent > 0 ? "+" : ""}${buff.accuracyPercent}% acc` : null,
                buff.damageReductionPercent ? `-${buff.damageReductionPercent}% dmg taken` : null,
            ].filter(Boolean);
            detail = `${parts.join(", ")} for ${Math.round(buff.durationTicks * 0.6)}s`;
            break;
        }
        case "stat_boost":
            detail = `Boost ${buff.skill.toLowerCase().replace("_", " ")} +${buff.flat}${buff.percent ? ` +${buff.percent}%` : ""}`;
            break;
        case "heal":
            detail = `Heal ${[buff.flat ? `${buff.flat} HP` : null, buff.damagePercent ? `${buff.damagePercent}% dmg` : null].filter(Boolean).join(" + ")}${buff.overheal ? " (overheal)" : ""}`;
            break;
        case "prayer_restore":
            detail = `Restore ${[buff.flat ? `${buff.flat} Prayer` : null, buff.damagePercent ? `${buff.damagePercent}% dmg` : null].filter(Boolean).join(" + ")}`;
            break;
        case "special_refund":
            detail = `Refund ${buff.percent}% special energy`;
            break;
        case "stat_drain":
            detail = `Drain target ${buff.skill.toLowerCase()} ${[buff.flat ? `${buff.flat}` : null, buff.percent ? `${buff.percent}%` : null, buff.damagePercent ? `${buff.damagePercent}% dmg` : null].filter(Boolean).join(" + ")}`;
            break;
        case "poison":
            detail = `Poison (${buff.tier === "custom" ? `start ${buff.startDamage ?? 6}` : buff.tier})`;
            break;
        case "venom":
            detail = `Venom (start ${buff.startDamage})`;
            break;
        case "burn":
            detail = `Burn ${buff.damage} dmg (${buff.severity})`;
            break;
        case "freeze":
            detail = `Freeze ${buff.ticks} ticks (${Math.round(buff.ticks * 0.6)}s)`;
            break;
        case "bonus_hit":
            detail = `Bonus hit ${buff.minDamage}–${buff.maxDamage} dmg`;
            break;
        case "prayer_disable":
            detail = `Disable protection prayers ${buff.ticks} ticks`;
            break;
    }
    return `${trig}${chance}: ${detail}${gated}`;
}
