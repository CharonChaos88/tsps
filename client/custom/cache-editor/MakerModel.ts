/**
 * Pure state, hydration, and save-payload helpers for the native NPC Maker and Item Maker
 * workspaces inside the cache editor. Kept free of React/DOM imports so every transformation can
 * be tested directly under tsx.
 */

import type { CacheDefinition, OverlayRow, SpecialWeaponRow } from "./CacheEditorModel";
import {
    type ItemTextureEffect,
    cloneItemTextureEffects,
    normalizeItemTextureEffects,
} from "../items/ItemTextureEffects";
import {
    type CustomNpcAppearanceConfig,
    DEFAULT_HUMANOID_ANIMS,
    type NpcGender,
    cloneCustomNpcAppearance,
    createDefaultNpcAppearance,
    normalizeCustomNpcAppearance,
} from "../npcs/CustomNpcAppearance";
import {
    type CustomNpcChatheadConfig,
    DEFAULT_CUSTOM_NPC_CHATHEAD,
    normalizeCustomNpcChathead,
} from "../npcs/CustomNpcChathead";
import {
    type CustomSpecialAttackConfig,
    type ItemSpecialAttackSpec,
    buildSpecialAttackPayload,
    cloneCustomSpecial,
} from "./CustomSpecialAttackModel";

/** Reference to a model assigned to a maker slot: cache ID, uploaded asset ID, or unloaded library path. */
export type ModelSlotRef =
    | { source: "cache"; id: number }
    | { source: "asset"; id: number; name?: string }
    | { source: "library"; path: string; name?: string; storedId?: number | null };

export type EquipmentSlotKey =
    | "NONE" | "HAT" | "FULL_HELMET" | "MED_HELMET" | "MASK" | "COIF"
    | "CAPE" | "HOODED_CAPE" | "AMULET" | "WEAPON" | "BODY" | "PLATEBODY"
    | "SHIELD" | "LEGS" | "GLOVES" | "BOOTS" | "RING" | "ARROWS";

export const EQUIPMENT_SLOTS: Record<EquipmentSlotKey, number> = {
    NONE: -1,
    HAT: 0,
    FULL_HELMET: 0,
    MED_HELMET: 0,
    MASK: 0,
    COIF: 0,
    CAPE: 1,
    HOODED_CAPE: 1,
    AMULET: 2,
    WEAPON: 3,
    BODY: 4,
    PLATEBODY: 4,
    SHIELD: 5,
    LEGS: 7,
    GLOVES: 9,
    BOOTS: 10,
    RING: 12,
    ARROWS: 13,
};

export const EQUIPMENT_SLOT_BUTTONS: ReadonlyArray<{ key: EquipmentSlotKey; label: string; slot: number }> = [
    { key: "HAT", label: "Head", slot: 0 },
    { key: "CAPE", label: "Cape", slot: 1 },
    { key: "AMULET", label: "Neck", slot: 2 },
    { key: "ARROWS", label: "Ammo", slot: 13 },
    { key: "WEAPON", label: "Weapon", slot: 3 },
    { key: "BODY", label: "Body", slot: 4 },
    { key: "SHIELD", label: "Shield", slot: 5 },
    { key: "LEGS", label: "Legs", slot: 7 },
    { key: "GLOVES", label: "Hands", slot: 9 },
    { key: "BOOTS", label: "Feet", slot: 10 },
    { key: "RING", label: "Ring", slot: 12 },
    { key: "NONE", label: "Inventory only", slot: -1 },
];

export const BONUS_LABELS = [
    "Stab attack", "Slash attack", "Crush attack", "Magic attack", "Ranged attack",
    "Stab defence", "Slash defence", "Crush defence", "Magic defence", "Ranged defence",
    "Melee strength", "Ranged strength", "Magic damage %", "Prayer",
] as const;

export const BONUS_GROUPS: ReadonlyArray<{ title: string; indices: readonly number[] }> = [
    { title: "Attack bonuses", indices: [0, 1, 2, 3, 4] },
    { title: "Defence bonuses", indices: [5, 6, 7, 8, 9] },
    { title: "Other bonuses", indices: [10, 11, 12, 13] },
];

export const SKILL_LABELS = [
    "Attack", "Defence", "Strength", "Hitpoints", "Ranged", "Prayer", "Magic",
    "Cooking", "Woodcutting", "Fletching", "Fishing", "Firemaking", "Crafting",
    "Smithing", "Mining", "Herblore", "Agility", "Thieving", "Slayer", "Farming",
    "Runecrafting", "Construction", "Hunter", "Sailing",
] as const;

export const ITEM_COPY_GROUPS = [
    { id: "all", label: "All base item gameplay" },
    { id: "equipment", label: "Equipment slot & weapon style" },
    { id: "bonuses", label: "14 Equipment bonuses" },
    { id: "requirements", label: "Wear requirements" },
    { id: "value", label: "Value, alch & flags" },
    { id: "camera", label: "Inventory model camera" },
] as const;

export const NPC_COPY_GROUPS = [
    { id: "all", label: "All base NPC gameplay" },
    { id: "combat", label: "Combat levels, HP, max hit & style" },
    { id: "behaviour", label: "Behaviour flags & timing" },
    { id: "animations", label: "Movement & combat animations" },
] as const;

export type ItemCopyGroup = (typeof ITEM_COPY_GROUPS)[number]["id"];
export type NpcCopyGroup = (typeof NPC_COPY_GROUPS)[number]["id"];

export type ItemCategory = "weapon" | "gear" | "ammo" | "consumable" | "noted" | "item";

export const ITEM_CATEGORY_LABELS: Record<ItemCategory, string> = {
    weapon: "Weapon",
    gear: "Gear",
    ammo: "Ammo",
    consumable: "Consumable",
    noted: "Noted",
    item: "Item",
};

const CONSUMABLE_ACTIONS = new Set(["eat", "drink", "bite", "sip", "consume", "guzzle", "heal"]);
const GEAR_ACTIONS = new Set(["wear", "equip"]);

/** Classifies an ItemMakerDraft as weapon, gear, ammo, consumable, or general item. */
export function classifyItemDraft(
    draft: Pick<ItemMakerDraft, "equipmentType" | "weaponInterface" | "inventoryActions">,
): ItemCategory {
    if (draft.equipmentType === "WEAPON" || Boolean(draft.weaponInterface && draft.weaponInterface.trim())) {
        return "weapon";
    }
    if (draft.equipmentType === "ARROWS") return "ammo";
    const slot = EQUIPMENT_SLOTS[draft.equipmentType] ?? -1;
    const actions = (draft.inventoryActions ?? [])
        .filter((entry): entry is string => typeof entry === "string")
        .map((entry) => entry.trim().toLowerCase());
    if (slot >= 0 || actions.some((action) => GEAR_ACTIONS.has(action))) return "gear";
    if (actions.includes("wield")) return "weapon";
    if (actions.some((action) => CONSUMABLE_ACTIONS.has(action))) return "consumable";
    return "item";
}

/** True when the item draft is a weapon (enables Weapon Effects and Special Attack tabs). */
export function isWeaponDraft(
    draft: Pick<ItemMakerDraft, "equipmentType" | "weaponInterface" | "inventoryActions">,
): boolean {
    return classifyItemDraft(draft) === "weapon";
}

/** True when any of the 14 equipment combat bonuses is non-zero. */
export function hasEquipmentStats(bonuses: readonly number[] | undefined | null): boolean {
    return Array.isArray(bonuses) && bonuses.some((value) => Number.isFinite(value) && Number(value) !== 0);
}

export type WeaponEffectType =
    | "poison"
    | "venom"
    | "burn"
    | "freeze"
    | "damage_boost"
    | "stat_boost"
    | "lifesteal"
    | "prayer_restore"
    | "stat_drain"
    | "bonus_damage";

export type WeaponPoisonTier = "p" | "p+" | "p++" | "custom";
export type WeaponBurnSeverity = "normal" | "incendiary";
export type WeaponBoostStyle = "all" | "melee" | "ranged" | "magic";
export type WeaponTargetCategory =
    | "any" | "npc" | "player"
    | "undead" | "demon" | "dragon" | "golem" | "vampyre"
    | "kalphite" | "fiery" | "leafy" | "shade" | "rat";
export type WeaponBoostSkill = "ATTACK" | "STRENGTH" | "DEFENCE" | "RANGED" | "MAGIC" | "PRAYER" | "HITPOINTS" | "ALL_COMBAT";
export type WeaponDrainSkill = "DEFENCE" | "ATTACK" | "STRENGTH" | "RANGED" | "MAGIC" | "PRAYER";

export type WeaponEffect =
    | { type: "poison"; enabled?: boolean; tier: WeaponPoisonTier; chance: number; startDamage?: number }
    | { type: "venom"; enabled?: boolean; chance: number; startDamage: number }
    | { type: "burn"; enabled?: boolean; chance: number; damage: number; severity: WeaponBurnSeverity }
    | { type: "freeze"; enabled?: boolean; chance: number; ticks: number }
    | { type: "damage_boost"; enabled?: boolean; style: WeaponBoostStyle; target: WeaponTargetCategory; damagePercent: number; accuracyPercent: number }
    | { type: "stat_boost"; enabled?: boolean; trigger: "passive" | "on_hit"; skill: WeaponBoostSkill; amount: number; percent: number; chance?: number }
    | { type: "lifesteal"; enabled?: boolean; chance: number; percent: number; minHeal: number; overheal?: boolean }
    | { type: "prayer_restore"; enabled?: boolean; chance: number; percent: number; flat: number }
    | { type: "stat_drain"; enabled?: boolean; chance: number; skill: WeaponDrainSkill; flat: number; percent: number }
    | { type: "bonus_damage"; enabled?: boolean; chance: number; minDamage: number; maxDamage: number; graphicId?: number; message?: string };

export const WEAPON_EFFECT_PRESETS: ReadonlyArray<{
    type: WeaponEffectType;
    label: string;
    category: "status" | "boost" | "combat";
    hint: string;
}> = [
    { type: "poison", label: "Poison", category: "status", hint: "Inflicts OSRS poison (p / p+ / p++ / custom) on hit" },
    { type: "venom", label: "Venom", category: "status", hint: "Inflicts escalating venom damage on hit" },
    { type: "burn", label: "Burn", category: "status", hint: "Applies stacking burn damage over time on hit" },
    { type: "freeze", label: "Freeze", category: "status", hint: "Binds/freezes the target in place on hit" },
    { type: "damage_boost", label: "Damage / Bane Boost", category: "boost", hint: "Passive % damage & accuracy bonus (any target or monster category)" },
    { type: "stat_boost", label: "Skill Boost", category: "boost", hint: "Boosts combat stats passively while wielded or on hit" },
    { type: "lifesteal", label: "Lifesteal", category: "combat", hint: "Heals HP based on damage dealt" },
    { type: "prayer_restore", label: "Prayer Restore", category: "combat", hint: "Restores Prayer points on hit" },
    { type: "stat_drain", label: "Stat Drain", category: "combat", hint: "Drains enemy combat stats (e.g. Defence) on hit" },
    { type: "bonus_damage", label: "Bonus Hit Proc", category: "combat", hint: "Deals an extra damage proc with optional graphic & chat text" },
];

export const WEAPON_TARGET_CATEGORIES: ReadonlyArray<{ value: WeaponTargetCategory; label: string }> = [
    { value: "any", label: "Any target" },
    { value: "npc", label: "All NPCs (PvM)" },
    { value: "player", label: "Players (PvP)" },
    { value: "dragon", label: "Dragons" },
    { value: "demon", label: "Demons" },
    { value: "undead", label: "Undead" },
    { value: "vampyre", label: "Vampyres" },
    { value: "golem", label: "Golems" },
    { value: "kalphite", label: "Kalphites" },
    { value: "fiery", label: "Fiery creatures" },
    { value: "leafy", label: "Leafy creatures" },
    { value: "shade", label: "Shades" },
    { value: "rat", label: "Rats" },
];

export const WEAPON_BOOST_SKILLS: ReadonlyArray<{ value: WeaponBoostSkill; label: string }> = [
    { value: "ALL_COMBAT", label: "All Combat (Atk/Str/Def/Rng/Mag)" },
    { value: "STRENGTH", label: "Strength" },
    { value: "ATTACK", label: "Attack" },
    { value: "DEFENCE", label: "Defence" },
    { value: "RANGED", label: "Ranged" },
    { value: "MAGIC", label: "Magic" },
    { value: "PRAYER", label: "Prayer" },
    { value: "HITPOINTS", label: "Hitpoints" },
];

export const WEAPON_DRAIN_SKILLS: ReadonlyArray<{ value: WeaponDrainSkill; label: string }> = [
    { value: "DEFENCE", label: "Defence" },
    { value: "ATTACK", label: "Attack" },
    { value: "STRENGTH", label: "Strength" },
    { value: "RANGED", label: "Ranged" },
    { value: "MAGIC", label: "Magic" },
    { value: "PRAYER", label: "Prayer (PvP)" },
];

export function createDefaultWeaponEffect(type: WeaponEffectType): WeaponEffect {
    switch (type) {
        case "poison": return { type: "poison", tier: "p++", chance: 25 };
        case "venom": return { type: "venom", chance: 25, startDamage: 6 };
        case "burn": return { type: "burn", chance: 25, damage: 10, severity: "normal" };
        case "freeze": return { type: "freeze", chance: 25, ticks: 10 };
        case "damage_boost": return { type: "damage_boost", style: "all", target: "any", damagePercent: 15, accuracyPercent: 10 };
        case "stat_boost": return { type: "stat_boost", trigger: "passive", skill: "STRENGTH", amount: 5, percent: 0 };
        case "lifesteal": return { type: "lifesteal", chance: 25, percent: 25, minHeal: 1 };
        case "prayer_restore": return { type: "prayer_restore", chance: 25, percent: 25, flat: 0 };
        case "stat_drain": return { type: "stat_drain", chance: 25, skill: "DEFENCE", flat: 5, percent: 0 };
        case "bonus_damage": return { type: "bonus_damage", chance: 20, minDamage: 2, maxDamage: 8 };
    }
}

export function cloneWeaponEffects(effects: readonly WeaponEffect[] | undefined | null): WeaponEffect[] {
    if (!Array.isArray(effects)) return [];
    return effects.map((entry) => ({ ...entry }));
}

export function summarizeWeaponEffect(effect: WeaponEffect): string {
    switch (effect.type) {
        case "poison": {
            const start = effect.tier === "p" ? 4 : effect.tier === "p+" ? 5 : effect.tier === "p++" ? 6 : (effect.startDamage ?? 6);
            return `${effect.chance}% on hit · Poison (${effect.tier}, starts at ${start})`;
        }
        case "venom":
            return `${effect.chance}% on hit · Venom (starts at ${effect.startDamage}, ramps to 20)`;
        case "burn":
            return `${effect.chance}% on hit · ${effect.severity === "incendiary" ? "Incendiary burn" : "Burn"} (${effect.damage} total dmg)`;
        case "freeze":
            return `${effect.chance}% on hit · Freeze for ${effect.ticks} ticks (${(effect.ticks * 0.6).toFixed(1)}s)`;
        case "damage_boost": {
            const parts: string[] = [];
            if (effect.damagePercent) parts.push(`${effect.damagePercent > 0 ? "+" : ""}${effect.damagePercent}% dmg`);
            if (effect.accuracyPercent) parts.push(`${effect.accuracyPercent > 0 ? "+" : ""}${effect.accuracyPercent}% acc`);
            const target = effect.target === "any" ? "all targets" : `vs ${effect.target}`;
            return `${parts.length ? parts.join(" & ") : "0%"} (${effect.style}, ${target})`;
        }
        case "stat_boost": {
            const skillLabel = WEAPON_BOOST_SKILLS.find((s) => s.value === effect.skill)?.label ?? effect.skill;
            const amountParts = [effect.amount ? `+${effect.amount}` : "", effect.percent ? `+${effect.percent}%` : ""].filter(Boolean).join(" ");
            return effect.trigger === "passive"
                ? `Passive while wielded · ${amountParts || "+0"} ${skillLabel}`
                : `${effect.chance ?? 25}% on hit · ${amountParts || "+0"} ${skillLabel}`;
        }
        case "lifesteal":
            return `${effect.chance}% on hit · Heal ${effect.percent}% of dmg (min ${effect.minHeal}${effect.overheal ? ", overheals" : ""})`;
        case "prayer_restore": {
            const parts = [effect.percent ? `${effect.percent}% of dmg` : "", effect.flat ? `+${effect.flat} flat` : ""].filter(Boolean).join(" + ");
            return `${effect.chance}% on hit · Restore ${parts || "0"} Prayer`;
        }
        case "stat_drain": {
            const parts = [effect.flat ? `${effect.flat} lvls` : "", effect.percent ? `${effect.percent}%` : ""].filter(Boolean).join(" + ");
            return `${effect.chance}% on hit · Drain target ${effect.skill.toLowerCase()} by ${parts || "0"}`;
        }
        case "bonus_damage":
            return `${effect.chance}% on hit · Extra ${effect.minDamage}–${effect.maxDamage} hit${effect.graphicId !== undefined && effect.graphicId >= 0 ? ` (gfx ${effect.graphicId})` : ""}`;
    }
}

export type ItemWeaponAttackAnim = { label: string; sequenceId: number };

export type ItemAnimationProfile = {
    stand: number;
    walk: number;
    run: number;
    block: number;
    attacks: ItemWeaponAttackAnim[];
};

export type ItemPreviewAnimationOption = {
    key: string;
    group: "stance" | "attack" | "special" | "none";
    label: string;
    shortLabel: string;
    sequenceId?: number;
    spotAnimId?: number;
    spotAnimHeight?: number;
};

export type ServerItemGameplay = {
    kind: "item";
    id: number;
    name: string;
    examine: string;
    equipmentType: string;
    weaponInterface: string;
    weaponInterfaces?: string[];
    weaponInterfaceAnimations?: Record<string, ItemWeaponAttackAnim[]>;
    animations?: ItemAnimationProfile;
    doubleHanded: boolean;
    stackable: boolean;
    tradeable: boolean;
    dropable: boolean;
    sellable: boolean;
    value: number;
    highAlch: number;
    lowAlch: number;
    weight: number;
    attackSpeed: number;
    attackRange: number;
    bonuses: number[];
    requirements: number[];
    specialAttack: ItemSpecialAttackSpec | null;
};

export type ServerNpcGameplay = {
    kind: "npc";
    id: number;
    name: string;
    examine: string;
    combatLevel: number;
    hitpoints: number;
    maxHit: number;
    attackSpeed: number;
    attackType: "MELEE" | "RANGED" | "MAGIC";
    aggressive: boolean;
    attackable: boolean;
    poisonous: boolean;
    venomous: boolean;
    immunePoison: boolean;
    immuneVenom: boolean;
    size: number;
    respawn: number;
    walkRadius: number;
    huntRange: number;
    attackAnim: number;
    blockAnim: number;
    deathAnim: number;
};

export type ItemMakerDraft = {
    id: number;
    baseId: number | null;
    baseName: string | null;
    name: string;
    examine: string;
    isMembers: boolean;
    // Models
    model: ModelSlotRef | null;
    maleModel: ModelSlotRef | null;
    maleModel1: ModelSlotRef | null;
    maleModel2: ModelSlotRef | null;
    femaleModel: ModelSlotRef | null;
    femaleModel1: ModelSlotRef | null;
    femaleModel2: ModelSlotRef | null;
    maleHeadModel: ModelSlotRef | null;
    femaleHeadModel: ModelSlotRef | null;
    // Transform & lighting
    resizeX: number;
    resizeY: number;
    resizeZ: number;
    ambient: number;
    contrast: number;
    // Worn model offsets (from cache ObjType, used for accurate base-model placement)
    manwearXOff: number;
    manwearYOff: number;
    manwearZOff: number;
    womanwearXOff: number;
    womanwearYOff: number;
    womanwearZOff: number;
    // Weapon/player preview animations (from base ItemDefinition + weapon style)
    baseWeaponInterface: string;
    standAnim: number;
    walkAnim: number;
    runAnim: number;
    blockAnim: number;
    attackAnims: ItemWeaponAttackAnim[];
    // Inventory model camera
    zoom2d: number;
    xan2d: number;
    yan2d: number;
    zan2d: number;
    offsetX2d: number;
    offsetY2d: number;
    // Actions
    inventoryActions: Array<string | null>;
    groundActions: Array<string | null>;
    // Recolors
    recolorFrom: number[];
    recolorTo: number[];
    retextureFrom: number[];
    retextureTo: number[];
    // Base-item gameplay
    equipmentType: EquipmentSlotKey;
    wearPos2: number;
    wearPos3: number;
    weaponInterface: string;
    doubleHanded: boolean;
    attackSpeed: number;
    attackRange: number;
    bonuses: number[];
    requirements: number[];
    value: number;
    highAlch: number;
    lowAlch: number;
    weight: number;
    stackable: boolean;
    tradeable: boolean;
    dropable: boolean;
    sellable: boolean;
    specialFrom: number;
    specialEnergy: number;
    /** Optional customizable special attack with buffs & conditions (uses `specialFrom` as animation template). */
    specialCustom: CustomSpecialAttackConfig | null;
    /** Composable server-side weapon effects saved on the item's `custom-items.json` row. */
    effects: WeaponEffect[];
    /** Per-color-slot and per-texture-slot custom animated texture effects (e.g. Fire cape lava). */
    textureEffects: ItemTextureEffect[];
    /** Original base cache params to preserve unrelated params when saving. */
    baseParams: Record<string, string | number>;
};

export type NpcCustomChatheadDraft = Omit<CustomNpcChatheadConfig, "modelIds"> & {
    modelIds: ModelSlotRef[];
};

export function createDefaultNpcChatheadDraft(
    source: "body" | "custom" = "body",
    modelIds: ModelSlotRef[] = [],
): NpcCustomChatheadDraft {
    return {
        ...DEFAULT_CUSTOM_NPC_CHATHEAD,
        source,
        modelIds: modelIds.map((ref) => ({ ...ref })),
    };
}

export function cloneNpcChatheadDraft(draft: NpcCustomChatheadDraft | null | undefined): NpcCustomChatheadDraft | null {
    if (!draft) return null;
    return {
        ...draft,
        modelIds: draft.modelIds.map((ref) => ({ ...ref })),
    };
}

export type NpcMakerDraft = {
    id: number;
    baseId: number | null;
    baseName: string | null;
    name: string;
    desc: string;
    modelIds: ModelSlotRef[];
    chatheadModelIds: ModelSlotRef[];
    /** Optional player-style humanoid appearance & worn equipment loadout (custom NPCs). */
    playerAppearance: CustomNpcAppearanceConfig | null;
    /** Optional created/framed chathead (works for both Custom NPCs and Regular NPCs without native chatheads). */
    customChathead: NpcCustomChatheadDraft | null;
    size: number;
    widthScale: number;
    heightScale: number;
    ambient: number;
    contrast: number;
    actions: Array<string | null>;
    // Animations
    idleSeqId: number;
    walkSeqId: number;
    runSeqId: number;
    turnLeftSeqId: number;
    turnRightSeqId: number;
    attackAnim: number;
    blockAnim: number;
    deathAnim: number;
    // Combat & behaviour
    combatLevel: number;
    hitpoints: number;
    maxHit: number;
    attackSpeed: number;
    attackType: "MELEE" | "RANGED" | "MAGIC";
    attackLevel: number;
    strengthLevel: number;
    defenceLevel: number;
    rangedLevel: number;
    magicLevel: number;
    attackBonusMelee: number;
    attackBonusMagic: number;
    attackBonusRanged: number;
    defenceStab: number;
    defenceSlash: number;
    defenceCrush: number;
    defenceMagic: number;
    defenceRanged: number;
    aggressive: boolean;
    attackable: boolean;
    poisonous: boolean;
    venomous: boolean;
    immunePoison: boolean;
    immuneVenom: boolean;
    slayerLevel: number;
    respawn: number;
    walkRadius: number;
    huntRange: number;
    attackRange: number;
    // Display flags
    isVisible: boolean;
    isClickable: boolean;
    isInteractable: boolean;
    isClipped: boolean;
    drawMapDot: boolean;
    isFollower: boolean;
    // Recolors
    recolorFrom: number[];
    recolorTo: number[];
    retextureFrom: number[];
    retextureTo: number[];
};

export const NPC_COMBAT_PRESETS: ReadonlyArray<{
    id: string;
    label: string;
    values: Pick<NpcMakerDraft, "combatLevel" | "hitpoints" | "maxHit" | "attackSpeed" | "attackLevel" | "strengthLevel" | "defenceLevel" | "rangedLevel" | "magicLevel">;
}> = [
    { id: "critter", label: "Low mob (Lv 12)", values: { combatLevel: 12, hitpoints: 18, maxHit: 3, attackSpeed: 4, attackLevel: 10, strengthLevel: 10, defenceLevel: 10, rangedLevel: 1, magicLevel: 1 } },
    { id: "fighter", label: "Mid fighter (Lv 85)", values: { combatLevel: 85, hitpoints: 95, maxHit: 12, attackSpeed: 4, attackLevel: 70, strengthLevel: 70, defenceLevel: 65, rangedLevel: 1, magicLevel: 1 } },
    { id: "miniboss", label: "Demi-boss (Lv 180)", values: { combatLevel: 180, hitpoints: 250, maxHit: 24, attackSpeed: 4, attackLevel: 150, strengthLevel: 150, defenceLevel: 130, rangedLevel: 120, magicLevel: 120 } },
    { id: "boss", label: "Boss (Lv 350)", values: { combatLevel: 350, hitpoints: 650, maxHit: 42, attackSpeed: 5, attackLevel: 260, strengthLevel: 260, defenceLevel: 220, rangedLevel: 240, magicLevel: 240 } },
];

export function modelRefFromId(id: unknown): ModelSlotRef | null {
    if (!Number.isInteger(id) || (id as number) < 0) return null;
    const numeric = id as number;
    return numeric >= 1000000 ? { source: "asset", id: numeric } : { source: "cache", id: numeric };
}

export function formatModelSlotRef(ref: ModelSlotRef | null): string {
    if (!ref) return "None (-1)";
    if (ref.source === "library") {
        return ref.storedId ? `${ref.path} (asset ${ref.storedId})` : `${ref.path} (not in cache · auto-imports on save)`;
    }
    if (ref.source === "asset") return ref.name ? `Asset ${ref.id} (${ref.name})` : `Asset ${ref.id}`;
    return `Cache model ${ref.id}`;
}

export function equipmentKeyFromWearPos(wearPos: unknown, wearPos2?: unknown, wearPos3?: unknown): EquipmentSlotKey {
    if (wearPos === 3 && wearPos2 === 5) return "WEAPON";
    if (wearPos === 4 && wearPos2 === 6) return "PLATEBODY";
    if (wearPos === 0 && (wearPos2 === 11 || wearPos3 === 11)) return "FULL_HELMET";
    const found = (Object.entries(EQUIPMENT_SLOTS) as Array<[EquipmentSlotKey, number]>).find(([, slot]) => slot === wearPos);
    return found ? found[0] : "NONE";
}

/** Canonical OSRS wearPos2/wearPos3 body-kit coverage for an equipment slot key. */
export function defaultWearCoverageForSlot(
    slot: EquipmentSlotKey,
    doubleHanded = false,
): { wearPos2: number; wearPos3: number } {
    if (slot === "WEAPON" && doubleHanded) return { wearPos2: 5, wearPos3: -1 };
    if (slot === "PLATEBODY") return { wearPos2: 6, wearPos3: -1 };
    if (slot === "FULL_HELMET" || slot === "MASK") return { wearPos2: 8, wearPos3: 11 };
    if (slot === "MED_HELMET" || slot === "COIF" || slot === "HOODED_CAPE") {
        return { wearPos2: 8, wearPos3: -1 };
    }
    return { wearPos2: -1, wearPos3: -1 };
}

export function defaultInventoryActionsForSlot(slot: EquipmentSlotKey): Array<string | null> {
    if (slot === "NONE") return [null, null, null, null, "Drop"];
    const action = slot === "WEAPON" || slot === "SHIELD" ? "Wield" : "Wear";
    return [null, action, null, null, "Drop"];
}

export function createBlankItemDraft(id: number): ItemMakerDraft {
    return {
        id,
        baseId: null,
        baseName: null,
        name: "",
        examine: "",
        isMembers: false,
        model: null,
        maleModel: null,
        maleModel1: null,
        maleModel2: null,
        femaleModel: null,
        femaleModel1: null,
        femaleModel2: null,
        maleHeadModel: null,
        femaleHeadModel: null,
        resizeX: 128,
        resizeY: 128,
        resizeZ: 128,
        ambient: 0,
        contrast: 0,
        manwearXOff: 0,
        manwearYOff: 0,
        manwearZOff: 0,
        womanwearXOff: 0,
        womanwearYOff: 0,
        womanwearZOff: 0,
        baseWeaponInterface: "",
        standAnim: 808,
        walkAnim: 819,
        runAnim: 824,
        blockAnim: 424,
        attackAnims: [],
        zoom2d: 2000,
        xan2d: 0,
        yan2d: 0,
        zan2d: 0,
        offsetX2d: 0,
        offsetY2d: 0,
        inventoryActions: [null, null, null, null, "Drop"],
        groundActions: [null, null, "Take", null, null],
        recolorFrom: [],
        recolorTo: [],
        retextureFrom: [],
        retextureTo: [],
        equipmentType: "NONE",
        wearPos2: -1,
        wearPos3: -1,
        weaponInterface: "",
        doubleHanded: false,
        attackSpeed: 4,
        attackRange: 1,
        bonuses: Array(14).fill(0),
        requirements: Array(24).fill(0),
        value: 0,
        highAlch: 0,
        lowAlch: 0,
        weight: 0,
        stackable: false,
        tradeable: false,
        dropable: true,
        sellable: false,
        specialFrom: -1,
        specialEnergy: 50,
        specialCustom: null,
        effects: [],
        textureEffects: [],
        baseParams: {},
    };
}

export function createBlankNpcDraft(id: number): NpcMakerDraft {
    return {
        id,
        baseId: null,
        baseName: null,
        name: "",
        desc: "",
        modelIds: [],
        chatheadModelIds: [],
        playerAppearance: null,
        customChathead: null,
        size: 1,
        widthScale: 128,
        heightScale: 128,
        ambient: 0,
        contrast: 0,
        actions: [null, "Attack", null, null, null],
        idleSeqId: -1,
        walkSeqId: -1,
        runSeqId: -1,
        turnLeftSeqId: -1,
        turnRightSeqId: -1,
        attackAnim: -1,
        blockAnim: -1,
        deathAnim: -1,
        combatLevel: 1,
        hitpoints: 10,
        maxHit: 1,
        attackSpeed: 4,
        attackType: "MELEE",
        attackLevel: 1,
        strengthLevel: 1,
        defenceLevel: 1,
        rangedLevel: 1,
        magicLevel: 1,
        attackBonusMelee: 0,
        attackBonusMagic: 0,
        attackBonusRanged: 0,
        defenceStab: 0,
        defenceSlash: 0,
        defenceCrush: 0,
        defenceMagic: 0,
        defenceRanged: 0,
        aggressive: false,
        attackable: true,
        poisonous: false,
        venomous: false,
        immunePoison: false,
        immuneVenom: false,
        slayerLevel: 0,
        respawn: 25,
        walkRadius: 3,
        huntRange: 3,
        attackRange: 0,
        isVisible: true,
        isClickable: true,
        isInteractable: true,
        isClipped: true,
        drawMapDot: true,
        isFollower: false,
        recolorFrom: [],
        recolorTo: [],
        retextureFrom: [],
        retextureTo: [],
    };
}

function normalizeActions(value: unknown, fallback: Array<string | null>): Array<string | null> {
    if (!Array.isArray(value)) return [...fallback];
    return Array.from({ length: 5 }, (_, index) => {
        const entry = value[index];
        return typeof entry === "string" && entry.trim() !== "" ? entry : null;
    });
}

function numArray(value: unknown): number[] {
    return Array.isArray(value) ? value.map((entry) => Number(entry) || 0) : [];
}

function cleanParams(value: unknown): Record<string, string | number> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: Record<string, string | number> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (/^\d+$/.test(key) && (typeof entry === "string" || typeof entry === "number")) out[key] = entry;
    }
    return out;
}

/** Populates an ItemMakerDraft from a cache base item (definition + server gameplay) and optional saved row. */
export function hydrateItemDraft(
    id: number,
    baseDef: CacheDefinition | null,
    baseGameplay: ServerItemGameplay | null,
    savedRow?: OverlayRow | null,
    savedGameplay?: Record<string, unknown> | null,
): ItemMakerDraft {
    const draft = createBlankItemDraft(id);
    const values = { ...(baseDef?.values ?? {}), ...(savedRow?.fields ?? {}) } as Record<string, unknown>;
    const gp = { ...(baseGameplay ?? {}), ...(savedGameplay ?? {}) } as Partial<ServerItemGameplay>;

    draft.baseId = savedRow ? savedRow.baseId : (baseDef?.id ?? null);
    draft.baseName = baseDef?.name ?? baseGameplay?.name ?? null;
    draft.name = typeof values.name === "string" ? values.name : (baseDef ? `${baseDef.name ?? "Item"} (custom)` : "");
    if (!savedRow && baseDef?.name) {
        draft.name = `Custom ${baseDef.name}`;
    }
    draft.examine = typeof values.examine === "string" ? values.examine : (gp.examine ?? "");
    draft.isMembers = Boolean(values.isMembers ?? false);

    draft.model = modelRefFromId(values.model);
    draft.maleModel = modelRefFromId(values.maleModel);
    draft.maleModel1 = modelRefFromId(values.maleModel1);
    draft.maleModel2 = modelRefFromId(values.maleModel2);
    draft.femaleModel = modelRefFromId(values.femaleModel);
    draft.femaleModel1 = modelRefFromId(values.femaleModel1);
    draft.femaleModel2 = modelRefFromId(values.femaleModel2);
    draft.maleHeadModel = modelRefFromId(values.maleHeadModel);
    draft.femaleHeadModel = modelRefFromId(values.femaleHeadModel);

    draft.resizeX = Number.isInteger(values.resizeX) ? (values.resizeX as number) : 128;
    draft.resizeY = Number.isInteger(values.resizeY) ? (values.resizeY as number) : 128;
    draft.resizeZ = Number.isInteger(values.resizeZ) ? (values.resizeZ as number) : 128;
    draft.ambient = Number.isInteger(values.ambient) ? (values.ambient as number) : 0;
    draft.contrast = Number.isInteger(values.contrast) ? (values.contrast as number) : 0;
    draft.manwearXOff = Number.isInteger(values.manwearXOff) ? (values.manwearXOff as number) : 0;
    draft.manwearYOff = Number.isInteger(values.manwearYOff) ? (values.manwearYOff as number) : 0;
    draft.manwearZOff = Number.isInteger(values.manwearZOff) ? (values.manwearZOff as number) : 0;
    draft.womanwearXOff = Number.isInteger(values.womanwearXOff) ? (values.womanwearXOff as number) : 0;
    draft.womanwearYOff = Number.isInteger(values.womanwearYOff) ? (values.womanwearYOff as number) : 0;
    draft.womanwearZOff = Number.isInteger(values.womanwearZOff) ? (values.womanwearZOff as number) : 0;

    draft.zoom2d = Number.isInteger(values.zoom2d) ? (values.zoom2d as number) : 2000;
    draft.xan2d = Number.isInteger(values.xan2d) ? (values.xan2d as number) : 0;
    draft.yan2d = Number.isInteger(values.yan2d) ? (values.yan2d as number) : 0;
    draft.zan2d = Number.isInteger(values.zan2d) ? (values.zan2d as number) : 0;
    draft.offsetX2d = Number.isInteger(values.offsetX2d) ? (values.offsetX2d as number) : 0;
    draft.offsetY2d = Number.isInteger(values.offsetY2d) ? (values.offsetY2d as number) : 0;

    const eqRaw = typeof gp.equipmentType === "string" && gp.equipmentType in EQUIPMENT_SLOTS
        ? (gp.equipmentType as EquipmentSlotKey)
        : equipmentKeyFromWearPos(values.wearPos, values.wearPos2, values.wearPos3);
    draft.equipmentType = eqRaw;
    draft.weaponInterface = typeof gp.weaponInterface === "string" ? gp.weaponInterface : "";
    draft.baseWeaponInterface = typeof baseGameplay?.weaponInterface === "string" ? baseGameplay.weaponInterface : draft.weaponInterface;
    draft.doubleHanded = typeof gp.doubleHanded === "boolean" ? gp.doubleHanded : (values.wearPos === 3 && values.wearPos2 === 5);
    const defaultCoverage = defaultWearCoverageForSlot(eqRaw, draft.doubleHanded);
    // Inspect omits default -1 wearPos2/wearPos3 fields; when a real cache baseDef is present,
    // an omitted field means -1 (no extra body-kit part hidden), not the slot's fallback coverage.
    const hasCacheCoverage = Boolean(baseDef) || Number.isInteger(values.wearPos);
    draft.wearPos2 = Number.isInteger(values.wearPos2)
        ? (values.wearPos2 as number)
        : (hasCacheCoverage ? -1 : defaultCoverage.wearPos2);
    draft.wearPos3 = Number.isInteger(values.wearPos3)
        ? (values.wearPos3 as number)
        : (hasCacheCoverage ? -1 : defaultCoverage.wearPos3);

    const anims = gp.animations ?? baseGameplay?.animations;
    draft.standAnim = Number.isInteger(anims?.stand) && (anims!.stand >= 0) ? anims!.stand : 808;
    draft.walkAnim = Number.isInteger(anims?.walk) && (anims!.walk >= 0) ? anims!.walk : 819;
    draft.runAnim = Number.isInteger(anims?.run) && (anims!.run >= 0) ? anims!.run : 824;
    draft.blockAnim = Number.isInteger(anims?.block) && (anims!.block >= 0) ? anims!.block : 424;
    draft.attackAnims = Array.isArray(anims?.attacks)
        ? anims!.attacks.filter((entry) => entry && Number.isInteger(entry.sequenceId) && entry.sequenceId > 0).map((entry) => ({ ...entry }))
        : [];

    draft.inventoryActions = normalizeActions(values.inventoryActions, defaultInventoryActionsForSlot(eqRaw));
    draft.groundActions = normalizeActions(values.groundActions, [null, null, "Take", null, null]);

    draft.recolorFrom = numArray(values.recolorFrom);
    draft.recolorTo = numArray(values.recolorTo);
    draft.retextureFrom = numArray(values.retextureFrom);
    draft.retextureTo = numArray(values.retextureTo);

    draft.baseParams = cleanParams(baseDef?.values?.params);
    const mergedParams = cleanParams(values.params);
    const paramSpeed = Number(mergedParams["14"]);
    const paramRange = Number(mergedParams["13"]);
    draft.attackSpeed = Number.isInteger(gp.attackSpeed) && (gp.attackSpeed as number) > 0
        ? (gp.attackSpeed as number)
        : (Number.isInteger(paramSpeed) && paramSpeed > 0 ? paramSpeed : 4);
    draft.attackRange = Number.isInteger(gp.attackRange) && (gp.attackRange as number) > 0
        ? (gp.attackRange as number)
        : (Number.isInteger(paramRange) && paramRange > 0 ? paramRange : 1);

    draft.bonuses = Array.from({ length: 14 }, (_, index) => Number(gp.bonuses?.[index] ?? 0) || 0);
    draft.requirements = Array.from({ length: 24 }, (_, index) => Number(gp.requirements?.[index] ?? 0) || 0);

    draft.value = Number.isFinite(gp.value) ? Math.max(0, Math.round(gp.value as number)) : (Number.isInteger(values.price) ? (values.price as number) : 0);
    draft.highAlch = Number.isFinite(gp.highAlch) ? Math.max(0, Math.round(gp.highAlch as number)) : Math.floor(draft.value * 0.6);
    draft.lowAlch = Number.isFinite(gp.lowAlch) ? Math.max(0, Math.round(gp.lowAlch as number)) : Math.floor(draft.value * 0.4);
    draft.weight = Number.isFinite(values.weight) ? Number(values.weight) : (Number.isFinite(gp.weight) ? Number(gp.weight) : 0);

    draft.stackable = typeof gp.stackable === "boolean" ? gp.stackable : values.stackability === 1;
    draft.tradeable = typeof gp.tradeable === "boolean" ? gp.tradeable : Boolean(values.isTradable);
    draft.dropable = typeof gp.dropable === "boolean" ? gp.dropable : draft.inventoryActions[4]?.toLowerCase() === "drop";
    draft.sellable = typeof gp.sellable === "boolean" ? gp.sellable : false;

    const special = gp.specialAttack;
    draft.specialFrom = Number.isInteger(special?.from) ? (special!.from as number) : -1;
    draft.specialEnergy = Number.isInteger(special?.energy) ? (special!.energy as number) : 50;
    draft.specialCustom = special?.custom ? cloneCustomSpecial(special.custom) : null;

    return draft;
}

/** Copies a chosen gameplay group from a source base item without touching the authored models. */
export function copyItemGameplayGroup(
    current: ItemMakerDraft,
    sourceDef: CacheDefinition | null,
    sourceGameplay: ServerItemGameplay | null,
    group: ItemCopyGroup,
): ItemMakerDraft {
    const donor = hydrateItemDraft(current.id, sourceDef, sourceGameplay);
    const next: ItemMakerDraft = { ...current, bonuses: [...current.bonuses], requirements: [...current.requirements], inventoryActions: [...current.inventoryActions] };
    if (group === "all" || group === "equipment") {
        next.equipmentType = donor.equipmentType;
        next.wearPos2 = donor.wearPos2;
        next.wearPos3 = donor.wearPos3;
        next.weaponInterface = donor.weaponInterface;
        next.baseWeaponInterface = donor.baseWeaponInterface;
        next.doubleHanded = donor.doubleHanded;
        next.attackSpeed = donor.attackSpeed;
        next.attackRange = donor.attackRange;
        next.inventoryActions = [...donor.inventoryActions];
        next.specialFrom = donor.specialFrom;
        next.specialEnergy = donor.specialEnergy;
        next.specialCustom = cloneCustomSpecial(donor.specialCustom);
        next.standAnim = donor.standAnim;
        next.walkAnim = donor.walkAnim;
        next.runAnim = donor.runAnim;
        next.blockAnim = donor.blockAnim;
        next.attackAnims = donor.attackAnims.map((entry) => ({ ...entry }));
    }
    if (group === "all" || group === "bonuses") {
        next.bonuses = [...donor.bonuses];
    }
    if (group === "all" || group === "requirements") {
        next.requirements = [...donor.requirements];
    }
    if (group === "all" || group === "value") {
        next.value = donor.value;
        next.highAlch = donor.highAlch;
        next.lowAlch = donor.lowAlch;
        next.weight = donor.weight;
        next.isMembers = donor.isMembers;
        next.stackable = donor.stackable;
        next.tradeable = donor.tradeable;
        next.dropable = donor.dropable;
        next.sellable = donor.sellable;
    }
    if (group === "all" || group === "camera") {
        next.zoom2d = donor.zoom2d;
        next.xan2d = donor.xan2d;
        next.yan2d = donor.yan2d;
        next.zan2d = donor.zan2d;
        next.offsetX2d = donor.offsetX2d;
        next.offsetY2d = donor.offsetY2d;
    }
    return next;
}

/** Populates an NpcMakerDraft from a cache base NPC (definition + server gameplay) and optional saved row. */
export function hydrateNpcDraft(
    id: number,
    baseDef: CacheDefinition | null,
    baseGameplay: ServerNpcGameplay | null,
    savedRow?: OverlayRow | null,
    savedGameplay?: Record<string, unknown> | null,
): NpcMakerDraft {
    const draft = createBlankNpcDraft(id);
    const values = { ...(baseDef?.values ?? {}), ...(savedRow?.fields ?? {}) } as Record<string, unknown>;
    const gp = { ...(baseGameplay ?? {}), ...(savedGameplay ?? {}) } as Partial<ServerNpcGameplay>;

    draft.baseId = savedRow ? savedRow.baseId : (baseDef?.id ?? null);
    draft.baseName = baseDef?.name ?? baseGameplay?.name ?? null;
    draft.name = typeof values.name === "string" ? values.name : "";
    if (!savedRow && baseDef?.name) draft.name = `Custom ${baseDef.name}`;
    draft.desc = typeof values.desc === "string" ? values.desc : (gp.examine ?? "");

    const rawModels = Array.isArray(values.modelIds) ? values.modelIds : [];
    draft.modelIds = rawModels.map(modelRefFromId).filter((entry): entry is ModelSlotRef => entry !== null);
    const rawHeads = Array.isArray(values.chatheadModelIds) ? values.chatheadModelIds : [];
    draft.chatheadModelIds = rawHeads.map(modelRefFromId).filter((entry): entry is ModelSlotRef => entry !== null);

    draft.size = Number.isInteger(values.size) ? Math.max(1, values.size as number) : (gp.size ?? 1);
    draft.widthScale = Number.isInteger(values.widthScale) ? Math.max(1, values.widthScale as number) : 128;
    draft.heightScale = Number.isInteger(values.heightScale) ? Math.max(1, values.heightScale as number) : 128;
    draft.ambient = Number.isInteger(values.ambient) ? (values.ambient as number) : 0;
    draft.contrast = Number.isInteger(values.contrast) ? (values.contrast as number) : 0;

    draft.actions = normalizeActions(values.actions, [null, gp.attackable === false ? null : "Attack", null, null, null]);

    draft.idleSeqId = Number.isInteger(values.idleSeqId) ? (values.idleSeqId as number) : -1;
    draft.walkSeqId = Number.isInteger(values.walkSeqId) ? (values.walkSeqId as number) : -1;
    draft.runSeqId = Number.isInteger(values.runSeqId) ? (values.runSeqId as number) : -1;
    draft.turnLeftSeqId = Number.isInteger(values.turnLeftSeqId) ? (values.turnLeftSeqId as number) : -1;
    draft.turnRightSeqId = Number.isInteger(values.turnRightSeqId) ? (values.turnRightSeqId as number) : -1;

    draft.attackAnim = Number.isInteger(gp.attackAnim) ? (gp.attackAnim as number) : -1;
    draft.blockAnim = Number.isInteger(gp.blockAnim) ? (gp.blockAnim as number) : -1;
    draft.deathAnim = Number.isInteger(gp.deathAnim) ? (gp.deathAnim as number) : -1;

    draft.combatLevel = Number.isInteger(values.combatLevel) ? Math.max(0, values.combatLevel as number) : (gp.combatLevel ?? 1);
    draft.hitpoints = Number.isInteger(values.hitpoints) ? Math.max(1, values.hitpoints as number) : (gp.hitpoints ?? 10);
    draft.maxHit = Number.isInteger(gp.maxHit) ? Math.max(0, gp.maxHit as number) : 1;
    draft.attackSpeed = Number.isInteger(values.attackSpeed) && (values.attackSpeed as number) > 0
        ? (values.attackSpeed as number)
        : (Number.isInteger(gp.attackSpeed) && (gp.attackSpeed as number) > 0 ? (gp.attackSpeed as number) : 4);
    draft.attackType = gp.attackType === "RANGED" || gp.attackType === "MAGIC" ? gp.attackType : "MELEE";

    draft.attackLevel = Number.isInteger(values.attackLevel) ? (values.attackLevel as number) : 1;
    draft.strengthLevel = Number.isInteger(values.strengthLevel) ? (values.strengthLevel as number) : 1;
    draft.defenceLevel = Number.isInteger(values.defenceLevel) ? (values.defenceLevel as number) : 1;
    draft.rangedLevel = Number.isInteger(values.rangedLevel) ? (values.rangedLevel as number) : 1;
    draft.magicLevel = Number.isInteger(values.magicLevel) ? (values.magicLevel as number) : 1;

    draft.aggressive = Boolean(gp.aggressive ?? false);
    draft.poisonous = Boolean(gp.poisonous ?? false);
    draft.venomous = Boolean(gp.venomous ?? false);
    draft.immunePoison = Boolean(gp.immunePoison ?? false);
    draft.immuneVenom = Boolean(gp.immuneVenom ?? false);
    draft.respawn = Number.isInteger(gp.respawn) ? Math.max(0, gp.respawn as number) : 25;
    draft.walkRadius = Number.isInteger(gp.walkRadius) ? Math.max(0, gp.walkRadius as number) : 3;
    draft.huntRange = Number.isInteger(gp.huntRange) ? Math.max(0, gp.huntRange as number) : 3;

    draft.isVisible = values.isVisible !== false;
    draft.isClickable = values.isClickable !== false;
    draft.isInteractable = values.isInteractable !== false;
    draft.isClipped = values.isClipped !== false;
    draft.drawMapDot = values.drawMapDot !== false;
    draft.isFollower = Boolean(values.isFollower ?? false);

    draft.recolorFrom = numArray(values.recolorFrom);
    draft.recolorTo = numArray(values.recolorTo);
    draft.retextureFrom = numArray(values.retextureFrom);
    draft.retextureTo = numArray(values.retextureTo);

    return draft;
}

export function copyNpcGameplayGroup(
    current: NpcMakerDraft,
    sourceDef: CacheDefinition | null,
    sourceGameplay: ServerNpcGameplay | null,
    group: NpcCopyGroup,
): NpcMakerDraft {
    const donor = hydrateNpcDraft(current.id, sourceDef, sourceGameplay);
    const next: NpcMakerDraft = { ...current, actions: [...current.actions] };
    if (group === "all" || group === "combat") {
        next.combatLevel = donor.combatLevel;
        next.hitpoints = donor.hitpoints;
        next.maxHit = donor.maxHit;
        next.attackSpeed = donor.attackSpeed;
        next.attackType = donor.attackType;
        next.attackLevel = donor.attackLevel;
        next.strengthLevel = donor.strengthLevel;
        next.defenceLevel = donor.defenceLevel;
        next.rangedLevel = donor.rangedLevel;
        next.magicLevel = donor.magicLevel;
    }
    if (group === "all" || group === "behaviour") {
        next.size = donor.size;
        next.aggressive = donor.aggressive;
        next.poisonous = donor.poisonous;
        next.venomous = donor.venomous;
        next.immunePoison = donor.immunePoison;
        next.immuneVenom = donor.immuneVenom;
        next.respawn = donor.respawn;
        next.walkRadius = donor.walkRadius;
        next.huntRange = donor.huntRange;
        next.actions = [...donor.actions];
    }
    if (group === "all" || group === "animations") {
        next.idleSeqId = donor.idleSeqId;
        next.walkSeqId = donor.walkSeqId;
        next.runSeqId = donor.runSeqId;
        next.turnLeftSeqId = donor.turnLeftSeqId;
        next.turnRightSeqId = donor.turnRightSeqId;
        next.attackAnim = donor.attackAnim;
        next.blockAnim = donor.blockAnim;
        next.deathAnim = donor.deathAnim;
    }
    return next;
}

/** Collects every unloaded library path referenced by a list of model refs (deduplicated, in order). */
export function pendingLibraryPaths(refs: ReadonlyArray<ModelSlotRef | null>): string[] {
    const paths: string[] = [];
    for (const ref of refs) {
        if (ref && ref.source === "library" && !ref.storedId && !paths.includes(ref.path)) {
            paths.push(ref.path);
        }
    }
    return paths;
}

/** Resolves a ModelSlotRef to a real numeric ID using an imported-path map, or -1 if unset. */
export function resolveSlotModelId(ref: ModelSlotRef | null, importedIds: ReadonlyMap<string, number>): number {
    if (!ref) return -1;
    if (ref.source === "library") {
        const id = ref.storedId ?? importedIds.get(ref.path);
        if (!Number.isInteger(id)) throw new Error(`Library model "${ref.path}" has not been imported yet`);
        return id as number;
    }
    return ref.id;
}

/**
 * Builds the `{ row, gameplay }` payload for POST /definitions from an ItemMakerDraft.
 * Encodes bonuses, attack speed and attack range into cache params as well as server gameplay
 * so both client tooltips and server combat see the authored stats.
 */
export function buildItemSavePayload(
    draft: ItemMakerDraft,
    importedIds: ReadonlyMap<string, number>,
): { row: OverlayRow; gameplay: Record<string, unknown> } {
    const name = draft.name.trim();
    if (!name) throw new Error("Give the custom item a name");
    const invModel = resolveSlotModelId(draft.model, importedIds);
    if (invModel < 0) throw new Error("Select an inventory model for the custom item");

    const wearPos = EQUIPMENT_SLOTS[draft.equipmentType] ?? -1;
    const defaultCov = defaultWearCoverageForSlot(draft.equipmentType, draft.doubleHanded);
    const wearPos2 = draft.equipmentType === "WEAPON"
        ? (draft.doubleHanded ? 5 : -1)
        : (Number.isInteger(draft.wearPos2) ? draft.wearPos2 : defaultCov.wearPos2);
    const wearPos3 = Number.isInteger(draft.wearPos3) ? draft.wearPos3 : defaultCov.wearPos3;

    // Encode equipment stat params in OSRS's canonical param IDs (matches ItemDefinition.ts).
    const params: Record<string, string | number> = { ...draft.baseParams };
    const hasNonZeroBonus = draft.bonuses.some((value) => value !== 0);
    if (hasNonZeroBonus || wearPos >= 0) {
        for (let i = 0; i <= 10; i++) params[String(i)] = Math.round(draft.bonuses[i] || 0);
        params["11"] = Math.round(draft.bonuses[13] || 0); // Prayer
        if (wearPos === 13) {
            params["12"] = Math.round(draft.bonuses[11] || 0); // Ammo ranged strength
            delete params["189"];
        } else {
            params["189"] = Math.round(draft.bonuses[11] || 0); // Gear ranged strength
            delete params["12"];
        }
        params["299"] = Math.round((draft.bonuses[12] || 0) * 10); // Magic damage tenths of %
    }
    if (draft.equipmentType === "WEAPON") {
        params["14"] = Math.max(1, Math.min(20, Math.round(draft.attackSpeed || 4)));
        params["13"] = Math.max(1, Math.min(20, Math.round(draft.attackRange || 1)));
    }

    const fields: Record<string, unknown> = {
        name,
        examine: draft.examine,
        isMembers: draft.isMembers,
        model: invModel,
        maleModel: resolveSlotModelId(draft.maleModel, importedIds),
        maleModel1: resolveSlotModelId(draft.maleModel1, importedIds),
        maleModel2: resolveSlotModelId(draft.maleModel2, importedIds),
        femaleModel: resolveSlotModelId(draft.femaleModel, importedIds),
        femaleModel1: resolveSlotModelId(draft.femaleModel1, importedIds),
        femaleModel2: resolveSlotModelId(draft.femaleModel2, importedIds),
        maleHeadModel: resolveSlotModelId(draft.maleHeadModel, importedIds),
        femaleHeadModel: resolveSlotModelId(draft.femaleHeadModel, importedIds),
        resizeX: Math.round(draft.resizeX || 128),
        resizeY: Math.round(draft.resizeY || 128),
        resizeZ: Math.round(draft.resizeZ || 128),
        manwearXOff: Math.max(-512, Math.min(512, Math.round(draft.manwearXOff || 0))),
        manwearYOff: Math.max(-512, Math.min(512, Math.round(draft.manwearYOff || 0))),
        manwearZOff: Math.max(-512, Math.min(512, Math.round(draft.manwearZOff || 0))),
        womanwearXOff: Math.max(-512, Math.min(512, Math.round(draft.womanwearXOff || 0))),
        womanwearYOff: Math.max(-512, Math.min(512, Math.round(draft.womanwearYOff || 0))),
        womanwearZOff: Math.max(-512, Math.min(512, Math.round(draft.womanwearZOff || 0))),
        ambient: Math.round(draft.ambient || 0),
        contrast: Math.round(draft.contrast || 0),
        zoom2d: Math.max(1, Math.round(draft.zoom2d || 2000)),
        xan2d: Math.round(draft.xan2d || 0),
        yan2d: Math.round(draft.yan2d || 0),
        zan2d: Math.round(draft.zan2d || 0),
        offsetX2d: Math.round(draft.offsetX2d || 0),
        offsetY2d: Math.round(draft.offsetY2d || 0),
        price: Math.max(0, Math.round(draft.value || 0)),
        weight: Number.isFinite(draft.weight) ? draft.weight : 0,
        wearPos,
        wearPos2,
        ...(wearPos3 >= 0 ? { wearPos3 } : {}),
        stackability: draft.stackable ? 1 : 0,
        isTradable: draft.tradeable,
        isUntradable: !draft.tradeable,
        inventoryActions: draft.inventoryActions.slice(0, 5),
        groundActions: draft.groundActions.slice(0, 5),
        recolorFrom: draft.recolorFrom,
        recolorTo: draft.recolorTo,
        retextureFrom: draft.retextureFrom,
        retextureTo: draft.retextureTo,
        note: -1,
        noteTemplate: -1,
        unnotedId: -1,
        notedId: -1,
        placeholder: -1,
        placeholderTemplate: -1,
    };
    if (Object.keys(params).length > 0) fields.params = params;

    const gameplay: Record<string, unknown> = {
        equipmentType: draft.equipmentType,
        doubleHanded: draft.doubleHanded,
        stackable: draft.stackable,
        tradeable: draft.tradeable,
        dropable: draft.dropable,
        sellable: draft.sellable,
        value: Math.max(0, Math.round(draft.value || 0)),
        highAlch: Math.max(0, Math.round(draft.highAlch || 0)),
        lowAlch: Math.max(0, Math.round(draft.lowAlch || 0)),
        attackSpeed: Math.max(1, Math.min(20, Math.round(draft.attackSpeed || 4))),
        bonuses: draft.bonuses.map((value, index) => (index === 12 ? Number(value) || 0 : Math.round(Number(value) || 0))),
        requirements: draft.requirements.slice(0, 24).map((value) => Math.max(0, Math.min(126, Math.round(Number(value) || 0)))),
    };
    if (draft.weaponInterface) gameplay.weaponInterface = draft.weaponInterface;
    const specialPayload = buildSpecialAttackPayload(draft.id, draft.specialFrom, draft.specialEnergy, draft.specialCustom);
    if (specialPayload) {
        gameplay.specialAttack = specialPayload;
    }

    return {
        row: { kind: "item", id: draft.id, baseId: draft.baseId, fields },
        gameplay,
    };
}

/** Builds the `{ row, gameplay }` payload for POST /definitions from an NpcMakerDraft. */
export function buildNpcSavePayload(
    draft: NpcMakerDraft,
    importedIds: ReadonlyMap<string, number>,
): { row: OverlayRow; gameplay: Record<string, unknown> } {
    const name = draft.name.trim();
    if (!name) throw new Error("Give the custom NPC a name");
    const modelIds = draft.modelIds.map((ref) => resolveSlotModelId(ref, importedIds)).filter((id) => id >= 0);
    if (!modelIds.length) throw new Error("Add at least one body model for the custom NPC");
    const chatheadModelIds = draft.chatheadModelIds.map((ref) => resolveSlotModelId(ref, importedIds)).filter((id) => id >= 0);

    const fields: Record<string, unknown> = {
        name,
        desc: draft.desc,
        modelIds,
        chatheadModelIds,
        size: Math.max(1, Math.round(draft.size || 1)),
        widthScale: Math.max(1, Math.round(draft.widthScale || 128)),
        heightScale: Math.max(1, Math.round(draft.heightScale || 128)),
        ambient: Math.round(draft.ambient || 0),
        contrast: Math.round(draft.contrast || 0),
        actions: draft.actions.slice(0, 5),
        idleSeqId: Math.round(draft.idleSeqId),
        walkSeqId: Math.round(draft.walkSeqId),
        runSeqId: Math.round(draft.runSeqId),
        turnLeftSeqId: Math.round(draft.turnLeftSeqId),
        turnRightSeqId: Math.round(draft.turnRightSeqId),
        combatLevel: Math.max(0, Math.round(draft.combatLevel || 0)),
        hitpoints: Math.max(1, Math.round(draft.hitpoints || 1)),
        attackSpeed: Math.max(1, Math.round(draft.attackSpeed || 4)),
        attackLevel: Math.max(0, Math.round(draft.attackLevel || 0)),
        strengthLevel: Math.max(0, Math.round(draft.strengthLevel || 0)),
        defenceLevel: Math.max(0, Math.round(draft.defenceLevel || 0)),
        rangedLevel: Math.max(0, Math.round(draft.rangedLevel || 0)),
        magicLevel: Math.max(0, Math.round(draft.magicLevel || 0)),
        isVisible: draft.isVisible,
        isClickable: draft.isClickable,
        isInteractable: draft.isInteractable,
        isClipped: draft.isClipped,
        drawMapDot: draft.drawMapDot,
        isFollower: draft.isFollower,
        recolorFrom: draft.recolorFrom,
        recolorTo: draft.recolorTo,
        retextureFrom: draft.retextureFrom,
        retextureTo: draft.retextureTo,
    };

    const gameplay: Record<string, unknown> = {
        maxHit: Math.max(0, Math.min(10000, Math.round(draft.maxHit || 0))),
        attackType: draft.attackType,
        attackSpeed: Math.max(1, Math.min(100, Math.round(draft.attackSpeed || 4))),
        aggressive: draft.aggressive,
        poisonous: draft.poisonous,
        venomous: draft.venomous,
        immunePoison: draft.immunePoison,
        immuneVenom: draft.immuneVenom,
        respawn: Math.max(0, Math.min(10000, Math.round(draft.respawn || 0))),
        walkRadius: Math.max(0, Math.min(50, Math.round(draft.walkRadius || 0))),
        huntRange: Math.max(0, Math.min(50, Math.round(draft.huntRange || 0))),
        attackAnim: Math.round(draft.attackAnim),
        blockAnim: Math.round(draft.blockAnim),
        deathAnim: Math.round(draft.deathAnim),
    };

    return {
        row: { kind: "npc", id: draft.id, baseId: draft.baseId, fields },
        gameplay,
    };
}

/** Creates a duplicate of an ItemMakerDraft with a fresh custom ID and "(copy)" name suffix. */
export function duplicateItemDraft(source: ItemMakerDraft, nextId: number): ItemMakerDraft {
    const baseName = source.name.trim() || `Custom item ${source.id}`;
    return {
        ...source,
        id: nextId,
        name: baseName.endsWith(" (copy)") ? baseName : `${baseName} (copy)`,
        inventoryActions: [...source.inventoryActions],
        groundActions: [...source.groundActions],
        recolorFrom: [...source.recolorFrom],
        recolorTo: [...source.recolorTo],
        retextureFrom: [...source.retextureFrom],
        retextureTo: [...source.retextureTo],
        bonuses: [...source.bonuses],
        requirements: [...source.requirements],
        effects: cloneWeaponEffects(source.effects),
        textureEffects: cloneItemTextureEffects(source.textureEffects),
        specialCustom: cloneCustomSpecial(source.specialCustom),
        attackAnims: source.attackAnims.map((entry) => ({ ...entry })),
        baseParams: { ...source.baseParams },
    };
}

/** Canonical OSRS human animations for testing wearable gear (armour, capes, helms, shields, boots, gloves). */
const GEAR_PREVIEW_ACTIONS: ReadonlyArray<{ key: string; label: string; shortLabel: string; sequenceId: number }> = [
    { key: "attack:0", label: "Punch (422)", shortLabel: "Punch", sequenceId: 422 },
    { key: "attack:1", label: "Kick (423)", shortLabel: "Kick", sequenceId: 423 },
    { key: "attack:2", label: "Slash swing (390)", shortLabel: "Slash", sequenceId: 390 },
    { key: "attack:3", label: "Cast spell (711)", shortLabel: "Cast", sequenceId: 711 },
];

/** Builds the ordered animation list for previewing a worn weapon or piece of gear on a base player model. */
export function buildItemPreviewAnimations(
    draft: Pick<ItemMakerDraft, "equipmentType" | "weaponInterface" | "baseWeaponInterface" | "inventoryActions" | "standAnim" | "walkAnim" | "runAnim" | "blockAnim" | "attackAnims"> & { specialCustom?: CustomSpecialAttackConfig | null },
    weaponInterfaceAnimations: Readonly<Record<string, readonly ItemWeaponAttackAnim[]>>,
    specialWeapon: SpecialWeaponRow | null,
): ItemPreviewAnimationOption[] {
    const stand = Number.isInteger(draft.standAnim) && draft.standAnim >= 0 ? draft.standAnim : 808;
    const walk = Number.isInteger(draft.walkAnim) && draft.walkAnim >= 0 ? draft.walkAnim : 819;
    const run = Number.isInteger(draft.runAnim) && draft.runAnim >= 0 ? draft.runAnim : 824;
    const block = Number.isInteger(draft.blockAnim) && draft.blockAnim >= 0
        ? draft.blockAnim
        : (draft.equipmentType === "SHIELD" ? 1156 : 424);
    const isWeapon = isWeaponDraft(draft);

    const options: ItemPreviewAnimationOption[] = [
        { key: "idle", group: "stance", label: `${isWeapon ? "Idle / Hold" : "Idle / Wear"} (${stand})`, shortLabel: "Idle", sequenceId: stand },
        { key: "walk", group: "stance", label: `Walk (${walk})`, shortLabel: "Walk", sequenceId: walk },
        { key: "run", group: "stance", label: `Run (${run})`, shortLabel: "Run", sequenceId: run },
    ];

    const ifaceAnims = draft.weaponInterface ? weaponInterfaceAnimations[draft.weaponInterface] : undefined;
    const ifaceChanged = Boolean(draft.weaponInterface && draft.weaponInterface !== draft.baseWeaponInterface);
    const resolvedAttacks: ItemWeaponAttackAnim[] = ifaceChanged && ifaceAnims?.length
        ? [...ifaceAnims]
        : (draft.attackAnims.length > 0
            ? draft.attackAnims
            : (ifaceAnims?.length
                ? [...ifaceAnims]
                : (isWeapon ? [{ label: "Attack", sequenceId: 422 }] : [])));

    if (isWeapon) {
        resolvedAttacks.forEach((attack, index) => {
            if (!Number.isInteger(attack.sequenceId) || attack.sequenceId <= 0) return;
            options.push({
                key: `attack:${index}`,
                group: "attack",
                label: `Attack · ${attack.label} (${attack.sequenceId})`,
                shortLabel: resolvedAttacks.length === 1 ? "Attack" : attack.label.split("/")[0].trim(),
                sequenceId: attack.sequenceId,
            });
        });
    } else {
        for (const action of GEAR_PREVIEW_ACTIONS) {
            options.push({
                key: action.key,
                group: "attack",
                label: action.label,
                shortLabel: action.shortLabel,
                sequenceId: action.sequenceId,
            });
        }
    }

    options.push({
        key: "block",
        group: "stance",
        label: `${draft.equipmentType === "SHIELD" ? "Shield block" : "Block"} (${block})`,
        shortLabel: "Block",
        sequenceId: block,
    });
    if (draft.equipmentType === "SHIELD" && block !== 1156) {
        options.push({
            key: "shield_block",
            group: "stance",
            label: "Shield raise (1156)",
            shortLabel: "Shield",
            sequenceId: 1156,
        });
    }
    options.push({ key: "death", group: "stance", label: "Death (836)", shortLabel: "Death", sequenceId: 836 });

    const customSpec = draft.specialCustom ?? null;
    if (specialWeapon || customSpec) {
        const customSeq = customSpec && Number.isInteger(customSpec.animationId) && (customSpec.animationId as number) >= 0
            ? (customSpec.animationId as number)
            : undefined;
        const templateSeq = specialWeapon && Number.isInteger(specialWeapon.animationId) && (specialWeapon.animationId as number) > 0
            ? (specialWeapon.animationId as number)
            : undefined;
        const seqId = customSeq ?? templateSeq ?? resolvedAttacks[0]?.sequenceId;
        const customGfx = customSpec && Number.isInteger(customSpec.graphicId) && (customSpec.graphicId as number) >= 0
            ? (customSpec.graphicId as number)
            : undefined;
        const templateGfx = specialWeapon && Number.isInteger(specialWeapon.graphicId) && (specialWeapon.graphicId as number) >= 0
            ? (specialWeapon.graphicId as number)
            : undefined;
        const gfxId = customGfx ?? templateGfx;
        const gfxHeight = customGfx !== undefined
            ? (customSpec?.graphicHeight ?? 100)
            : (specialWeapon && Number.isInteger(specialWeapon.graphicHeight) ? (specialWeapon.graphicHeight as number) : 0);
        const details = [
            seqId !== undefined ? `seq ${seqId}` : null,
            gfxId !== undefined ? `gfx ${gfxId}` : null,
        ].filter(Boolean).join(" + ");
        const title = customSpec?.name?.trim() || specialWeapon?.name || "Custom special";
        options.push({
            key: "special",
            group: "special",
            label: `Special · ${title}${details ? ` (${details})` : ""}`,
            shortLabel: "Special",
            ...(seqId !== undefined ? { sequenceId: seqId } : {}),
            ...(gfxId !== undefined ? { spotAnimId: gfxId, spotAnimHeight: gfxHeight } : {}),
        });
    }

    options.push({ key: "none", group: "none", label: "Still pose", shortLabel: "Still" });
    return options;
}

/** Enables player-geared humanoid mode on an NPC draft and seeds default human animations if unset. */
export function enablePlayerAppearanceOnNpcDraft(
    draft: NpcMakerDraft,
    gender: NpcGender = "male",
): NpcMakerDraft {
    return {
        ...draft,
        playerAppearance: draft.playerAppearance
            ? cloneCustomNpcAppearance(draft.playerAppearance)
            : createDefaultNpcAppearance(gender),
        idleSeqId: draft.idleSeqId >= 0 ? draft.idleSeqId : DEFAULT_HUMANOID_ANIMS.idleSeqId,
        walkSeqId: draft.walkSeqId >= 0 ? draft.walkSeqId : DEFAULT_HUMANOID_ANIMS.walkSeqId,
        runSeqId: draft.runSeqId >= 0 ? draft.runSeqId : DEFAULT_HUMANOID_ANIMS.runSeqId,
        turnLeftSeqId: draft.turnLeftSeqId >= 0 ? draft.turnLeftSeqId : DEFAULT_HUMANOID_ANIMS.turnLeftSeqId,
        turnRightSeqId: draft.turnRightSeqId >= 0 ? draft.turnRightSeqId : DEFAULT_HUMANOID_ANIMS.turnRightSeqId,
        attackAnim: draft.attackAnim >= 0 ? draft.attackAnim : DEFAULT_HUMANOID_ANIMS.attackAnim,
        blockAnim: draft.blockAnim >= 0 ? draft.blockAnim : DEFAULT_HUMANOID_ANIMS.blockAnim,
        deathAnim: draft.deathAnim >= 0 ? draft.deathAnim : DEFAULT_HUMANOID_ANIMS.deathAnim,
    };
}

/** Infers an NPC attack type (MELEE / RANGED / MAGIC) from an equipped weapon's gameplay profile. */
export function inferAttackTypeFromWeaponGameplay(
    gameplay: Pick<ServerItemGameplay, "weaponInterface" | "bonuses"> | null | undefined,
): "MELEE" | "RANGED" | "MAGIC" {
    const iface = String(gameplay?.weaponInterface ?? "").toUpperCase();
    if (
        iface.includes("BOW") || iface.includes("CROSSBOW") || iface.includes("DART")
        || iface.includes("KNIFE") || iface.includes("THROWNAXE") || iface.includes("JAVELIN")
        || iface.includes("BLOWPIPE") || iface.includes("CHINCHOMPA") || iface.includes("BALLISTA")
        || iface.includes("SALAMANDER")
    ) {
        return "RANGED";
    }
    if (iface.includes("STAFF") || iface.includes("WAND") || iface.includes("TRIDENT") || iface.includes("POWERED")) {
        return "MAGIC";
    }
    const bonuses = gameplay?.bonuses;
    if (Array.isArray(bonuses) && bonuses.length >= 5) {
        const melee = Math.max(bonuses[0] || 0, bonuses[1] || 0, bonuses[2] || 0);
        const magic = bonuses[3] || 0;
        const ranged = bonuses[4] || 0;
        if (ranged > melee && ranged >= magic && ranged > 0) return "RANGED";
        if (magic > melee && magic > ranged && magic > 0) return "MAGIC";
    }
    return "MELEE";
}

/** Syncs a weapon's OSRS player stance/attack/block animations, speed, and style onto a player-geared NPC draft. */
export function applyWeaponGameplayToNpcDraft(
    draft: NpcMakerDraft,
    gameplay: Partial<ServerItemGameplay> | null | undefined,
): NpcMakerDraft {
    if (!gameplay) {
        return {
            ...draft,
            idleSeqId: DEFAULT_HUMANOID_ANIMS.idleSeqId,
            walkSeqId: DEFAULT_HUMANOID_ANIMS.walkSeqId,
            runSeqId: DEFAULT_HUMANOID_ANIMS.runSeqId,
            turnLeftSeqId: DEFAULT_HUMANOID_ANIMS.turnLeftSeqId,
            turnRightSeqId: DEFAULT_HUMANOID_ANIMS.turnRightSeqId,
            attackAnim: DEFAULT_HUMANOID_ANIMS.attackAnim,
            blockAnim: DEFAULT_HUMANOID_ANIMS.blockAnim,
            deathAnim: draft.deathAnim >= 0 ? draft.deathAnim : DEFAULT_HUMANOID_ANIMS.deathAnim,
            attackSpeed: 4,
            attackType: "MELEE",
        };
    }
    const anims = gameplay.animations;
    const stand = Number.isInteger(anims?.stand) && (anims!.stand >= 0) ? anims!.stand : DEFAULT_HUMANOID_ANIMS.idleSeqId;
    const walk = Number.isInteger(anims?.walk) && (anims!.walk >= 0) ? anims!.walk : DEFAULT_HUMANOID_ANIMS.walkSeqId;
    const run = Number.isInteger(anims?.run) && (anims!.run >= 0) ? anims!.run : DEFAULT_HUMANOID_ANIMS.runSeqId;
    const block = Number.isInteger(anims?.block) && (anims!.block >= 0) ? anims!.block : DEFAULT_HUMANOID_ANIMS.blockAnim;
    const primaryAttack = anims?.attacks?.find((entry) => Number.isInteger(entry?.sequenceId) && entry.sequenceId > 0)?.sequenceId
        ?? DEFAULT_HUMANOID_ANIMS.attackAnim;
    const speed = Number.isInteger(gameplay.attackSpeed) && (gameplay.attackSpeed as number) > 0
        ? (gameplay.attackSpeed as number)
        : draft.attackSpeed;
    const attackType = inferAttackTypeFromWeaponGameplay(gameplay as Pick<ServerItemGameplay, "weaponInterface" | "bonuses">);
    return {
        ...draft,
        idleSeqId: stand,
        walkSeqId: walk,
        runSeqId: run,
        turnLeftSeqId: draft.turnLeftSeqId >= 0 ? draft.turnLeftSeqId : DEFAULT_HUMANOID_ANIMS.turnLeftSeqId,
        turnRightSeqId: draft.turnRightSeqId >= 0 ? draft.turnRightSeqId : DEFAULT_HUMANOID_ANIMS.turnRightSeqId,
        attackAnim: primaryAttack,
        blockAnim: block,
        deathAnim: draft.deathAnim >= 0 ? draft.deathAnim : DEFAULT_HUMANOID_ANIMS.deathAnim,
        attackSpeed: speed,
        attackType,
    };
}

/** Creates a duplicate of an NpcMakerDraft with a fresh custom ID and "(copy)" name suffix. */
export function duplicateNpcDraft(source: NpcMakerDraft, nextId: number): NpcMakerDraft {
    const baseName = source.name.trim() || `Custom NPC ${source.id}`;
    return {
        ...source,
        id: nextId,
        name: baseName.endsWith(" (copy)") ? baseName : `${baseName} (copy)`,
        modelIds: source.modelIds.map((ref) => ({ ...ref })),
        chatheadModelIds: source.chatheadModelIds.map((ref) => ({ ...ref })),
        playerAppearance: cloneCustomNpcAppearance(source.playerAppearance),
        customChathead: cloneNpcChatheadDraft(source.customChathead),
        actions: [...source.actions],
        recolorFrom: [...source.recolorFrom],
        recolorTo: [...source.recolorTo],
        retextureFrom: [...source.retextureFrom],
        retextureTo: [...source.retextureTo],
    };
}

/** Canonical record shape in `server/data/definitions/custom-items.json`. */
export type CustomItemJsonRow = {
    id: number;
    baseItemId?: number;
    objType: Record<string, unknown>;
    itemDef?: Record<string, unknown>;
    models?: Record<string, string>;
    specialAttack?: ItemSpecialAttackSpec;
    effects?: WeaponEffect[];
    textureEffects?: ItemTextureEffect[];
};

/** Canonical record shape in `server/data/definitions/custom-npcs.json`. */
export type CustomNpcJsonRow = {
    id: number;
    baseNpcId?: number;
    npcType: Record<string, unknown>;
    npcDef?: Record<string, unknown>;
    playerAppearance?: CustomNpcAppearanceConfig;
    chathead?: CustomNpcChatheadConfig;
    models?: Record<string, string>;
};

/** Summary row returned by `GET /item-gameplay` listing regular OSRS items customized in `item-gameplay.json`. */
export type RegularItemSummary = {
    id: number;
    name: string;
    edited: boolean;
    effectsCount: number;
    textureEffectsCount?: number;
    hasSpecial: boolean;
};

/** Canonical row shape in `server/data/definitions/item-gameplay.json`. */
export type RegularItemGameplayRow = {
    id: number;
    name?: string;
    examine?: string;
    edited?: boolean;
    equipmentType?: string;
    weaponInterface?: string;
    doubleHanded?: boolean;
    stackable?: boolean;
    tradeable?: boolean;
    dropable?: boolean;
    sellable?: boolean;
    value?: number;
    highAlch?: number;
    lowAlch?: number;
    weight?: number;
    attackSpeed?: number;
    attackRange?: number;
    bonuses?: number[];
    requirements?: number[];
    specialAttack?: ItemSpecialAttackSpec;
    effects?: WeaponEffect[];
    textureEffects?: ItemTextureEffect[];
};

/**
 * Hydrates an ItemMakerDraft for editing an existing regular OSRS item (`id < baseCount`).
 * Uses cache definition for live 3D Drop + Worn previews, live server gameplay for current values,
 * and overlays any saved `item-gameplay.json` fields (including `effects` and `specialAttack`).
 */
export function hydrateRegularItemDraft(
    id: number,
    cacheDef: CacheDefinition | null,
    serverGameplay: ServerItemGameplay | null,
    gameplayRow: RegularItemGameplayRow | null,
): ItemMakerDraft {
    const mergedGameplay: Record<string, unknown> = {
        ...(serverGameplay ?? {}),
        ...(gameplayRow?.edited ? gameplayRow : {}),
        ...(gameplayRow?.specialAttack ? { specialAttack: gameplayRow.specialAttack } : {}),
    };
    const draft = hydrateItemDraft(id, cacheDef, serverGameplay, null, mergedGameplay);
    // Keep the exact OSRS item name (never prefix "Custom ").
    draft.id = id;
    draft.baseId = null;
    draft.baseName = null;
    draft.name = cacheDef?.name ?? serverGameplay?.name ?? gameplayRow?.name ?? `Item ${id}`;
    if (gameplayRow?.edited && typeof gameplayRow.examine === "string") draft.examine = gameplayRow.examine;
    draft.effects = cloneWeaponEffects(gameplayRow?.effects);
    draft.textureEffects = normalizeItemTextureEffects(gameplayRow?.textureEffects);
    return draft;
}

/** Builds the `POST /item-gameplay` payload for overwriting a regular OSRS item in `item-gameplay.json`. */
export function buildRegularItemGameplayPayload(draft: ItemMakerDraft): {
    id: number;
    examine: string;
    equipmentType: EquipmentSlotKey;
    weaponInterface: string;
    doubleHanded: boolean;
    stackable: boolean;
    tradeable: boolean;
    dropable: boolean;
    sellable: boolean;
    value: number;
    highAlch: number;
    lowAlch: number;
    weight: number;
    attackSpeed: number;
    attackRange: number;
    bonuses: number[];
    requirements: number[];
    specialAttack: ItemSpecialAttackSpec | null;
    effects: WeaponEffect[];
    textureEffects: ItemTextureEffect[];
} {
    return {
        id: draft.id,
        examine: draft.examine,
        equipmentType: draft.equipmentType,
        weaponInterface: draft.weaponInterface,
        doubleHanded: draft.doubleHanded,
        stackable: draft.stackable,
        tradeable: draft.tradeable,
        dropable: draft.dropable,
        sellable: draft.sellable,
        value: Math.max(0, Math.round(draft.value || 0)),
        highAlch: Math.max(0, Math.round(draft.highAlch || 0)),
        lowAlch: Math.max(0, Math.round(draft.lowAlch || 0)),
        weight: Number.isFinite(draft.weight) ? draft.weight : 0,
        attackSpeed: Math.max(1, Math.min(20, Math.round(draft.attackSpeed || 4))),
        attackRange: Math.max(1, Math.min(20, Math.round(draft.attackRange || 1))),
        bonuses: draft.bonuses.map((value, index) => (index === 12 ? Number(value) || 0 : Math.round(Number(value) || 0))),
        requirements: draft.requirements.slice(0, 24).map((value) => Math.max(0, Math.min(126, Math.round(Number(value) || 0)))),
        specialAttack: buildSpecialAttackPayload(draft.id, draft.specialFrom, draft.specialEnergy, draft.specialCustom),
        effects: cloneWeaponEffects(draft.effects),
        textureEffects: cloneItemTextureEffects(draft.textureEffects),
    };
}

function modelRefWithPathMap(id: unknown, modelPathsById: ReadonlyMap<number, string>): ModelSlotRef | null {
    if (!Number.isInteger(id) || (id as number) < 0) return null;
    const numeric = id as number;
    const libraryPath = modelPathsById.get(numeric);
    if (libraryPath) return { source: "library", path: libraryPath, name: libraryPath, storedId: numeric };
    return modelRefFromId(numeric);
}

/** Hydrates an ItemMakerDraft from an existing `custom-items.json` record + optional cache base item. */
export function hydrateItemFromCustomRow(
    row: CustomItemJsonRow,
    baseDef: CacheDefinition | null,
    baseGameplay: ServerItemGameplay | null,
    modelPathsById: ReadonlyMap<number, string>,
): ItemMakerDraft {
    const savedOverlay: OverlayRow = {
        kind: "item",
        id: row.id,
        baseId: Number.isInteger(row.baseItemId) ? (row.baseItemId as number) : null,
        fields: row.objType ?? {},
    };
    const savedGameplay: Record<string, unknown> = {
        ...(row.itemDef ?? {}),
        ...(row.specialAttack ? { specialAttack: row.specialAttack } : {}),
    };
    const draft = hydrateItemDraft(row.id, baseDef, baseGameplay, savedOverlay, savedGameplay);
    const values = { ...(baseDef?.values ?? {}), ...(row.objType ?? {}) } as Record<string, unknown>;
    draft.model = modelRefWithPathMap(values.model, modelPathsById);
    draft.maleModel = modelRefWithPathMap(values.maleModel, modelPathsById);
    draft.maleModel1 = modelRefWithPathMap(values.maleModel1, modelPathsById);
    draft.maleModel2 = modelRefWithPathMap(values.maleModel2, modelPathsById);
    draft.femaleModel = modelRefWithPathMap(values.femaleModel, modelPathsById);
    draft.femaleModel1 = modelRefWithPathMap(values.femaleModel1, modelPathsById);
    draft.femaleModel2 = modelRefWithPathMap(values.femaleModel2, modelPathsById);
    draft.maleHeadModel = modelRefWithPathMap(values.maleHeadModel, modelPathsById);
    draft.femaleHeadModel = modelRefWithPathMap(values.femaleHeadModel, modelPathsById);
    draft.effects = cloneWeaponEffects(row.effects);
    draft.textureEffects = normalizeItemTextureEffects(row.textureEffects);
    return draft;
}

/** Hydrates an NpcMakerDraft from an existing `custom-npcs.json` record + optional cache base NPC. */
export function hydrateNpcFromCustomRow(
    row: CustomNpcJsonRow,
    baseDef: CacheDefinition | null,
    baseGameplay: ServerNpcGameplay | null,
    modelPathsById: ReadonlyMap<number, string>,
): NpcMakerDraft {
    const savedOverlay: OverlayRow = {
        kind: "npc",
        id: row.id,
        baseId: Number.isInteger(row.baseNpcId) ? (row.baseNpcId as number) : null,
        fields: row.npcType ?? {},
    };
    const draft = hydrateNpcDraft(row.id, baseDef, baseGameplay, savedOverlay, row.npcDef ?? null);
    const values = { ...(baseDef?.values ?? {}), ...(row.npcType ?? {}) } as Record<string, unknown>;
    const rawModels = Array.isArray(values.modelIds) ? values.modelIds : [];
    draft.modelIds = rawModels.map((id) => modelRefWithPathMap(id, modelPathsById)).filter((entry): entry is ModelSlotRef => entry !== null);
    const rawHeads = Array.isArray(values.chatheadModelIds) ? values.chatheadModelIds : [];
    draft.chatheadModelIds = rawHeads.map((id) => modelRefWithPathMap(id, modelPathsById)).filter((entry): entry is ModelSlotRef => entry !== null);
    draft.playerAppearance = normalizeCustomNpcAppearance(row.playerAppearance);
    const parsedChathead = normalizeCustomNpcChathead(row.chathead);
    draft.customChathead = parsedChathead
        ? {
            ...parsedChathead,
            modelIds: (parsedChathead.modelIds ?? [])
                .map((id) => modelRefWithPathMap(id, modelPathsById))
                .filter((entry): entry is ModelSlotRef => entry !== null),
        }
        : null;
    return draft;
}

/**
 * Builds the `POST /custom-items` payload strictly targeting `server/data/definitions/custom-items.json`.
 * Never uses a custom ID (`>= 50000`) as `baseItemId`; passes library `.dat` paths in `slotLibraryPaths`
 * so the server allocates/reuses `1000000+` model IDs directly in `custom-items.json`'s `models` map.
 */
export function buildCustomItemJsonPayload(draft: ItemMakerDraft, baseItemLimit = 50000): {
    id: number;
    baseItemId?: number;
    objType: Record<string, unknown>;
    itemDef: Record<string, unknown>;
    specialAttack?: ItemSpecialAttackSpec;
    effects?: WeaponEffect[];
    textureEffects: ItemTextureEffect[];
    slotLibraryPaths: Record<string, string>;
} {
    const name = draft.name.trim();
    if (!name) throw new Error("Give the custom item a name");
    if (!draft.model) throw new Error("Select a Drop / Inventory model for the custom item");

    const wearPos = EQUIPMENT_SLOTS[draft.equipmentType] ?? -1;
    const defaultCov = defaultWearCoverageForSlot(draft.equipmentType, draft.doubleHanded);
    const wearPos2 = draft.equipmentType === "WEAPON"
        ? (draft.doubleHanded ? 5 : -1)
        : (Number.isInteger(draft.wearPos2) ? draft.wearPos2 : defaultCov.wearPos2);
    const wearPos3 = Number.isInteger(draft.wearPos3) ? draft.wearPos3 : defaultCov.wearPos3;
    const slotLibraryPaths: Record<string, string> = {};
    const slotValue = (field: string, ref: ModelSlotRef | null): number => {
        if (!ref) return -1;
        if (ref.source === "library") {
            slotLibraryPaths[field] = ref.path;
            return ref.storedId ?? -1;
        }
        return ref.id;
    };

    const objType: Record<string, unknown> = {
        name,
        examine: draft.examine,
        isMembers: draft.isMembers,
        model: slotValue("model", draft.model),
        maleModel: slotValue("maleModel", draft.maleModel),
        maleModel1: slotValue("maleModel1", draft.maleModel1),
        maleModel2: slotValue("maleModel2", draft.maleModel2),
        femaleModel: slotValue("femaleModel", draft.femaleModel),
        femaleModel1: slotValue("femaleModel1", draft.femaleModel1),
        femaleModel2: slotValue("femaleModel2", draft.femaleModel2),
        maleHeadModel: slotValue("maleHeadModel", draft.maleHeadModel),
        femaleHeadModel: slotValue("femaleHeadModel", draft.femaleHeadModel),
        resizeX: Math.round(draft.resizeX || 128),
        resizeY: Math.round(draft.resizeY || 128),
        resizeZ: Math.round(draft.resizeZ || 128),
        manwearXOff: Math.max(-512, Math.min(512, Math.round(draft.manwearXOff || 0))),
        manwearYOff: Math.max(-512, Math.min(512, Math.round(draft.manwearYOff || 0))),
        manwearZOff: Math.max(-512, Math.min(512, Math.round(draft.manwearZOff || 0))),
        womanwearXOff: Math.max(-512, Math.min(512, Math.round(draft.womanwearXOff || 0))),
        womanwearYOff: Math.max(-512, Math.min(512, Math.round(draft.womanwearYOff || 0))),
        womanwearZOff: Math.max(-512, Math.min(512, Math.round(draft.womanwearZOff || 0))),
        ambient: Math.round(draft.ambient || 0),
        contrast: Math.round(draft.contrast || 0),
        zoom2d: Math.max(1, Math.round(draft.zoom2d || 2000)),
        xan2d: Math.round(draft.xan2d || 0),
        yan2d: Math.round(draft.yan2d || 0),
        zan2d: Math.round(draft.zan2d || 0),
        offsetX2d: Math.round(draft.offsetX2d || 0),
        offsetY2d: Math.round(draft.offsetY2d || 0),
        price: Math.max(0, Math.round(draft.value || 0)),
        weight: Number.isFinite(draft.weight) ? draft.weight : 0,
        wearPos,
        wearPos2,
        ...(wearPos3 >= 0 ? { wearPos3 } : {}),
        stackability: draft.stackable ? 1 : 0,
        isTradable: draft.tradeable,
        inventoryActions: Array.from({ length: 5 }, (_, i) => draft.inventoryActions[i] ?? null),
        groundActions: Array.from({ length: 5 }, (_, i) => draft.groundActions[i] ?? null),
        recolorFrom: draft.recolorFrom,
        recolorTo: draft.recolorTo,
        retextureFrom: draft.retextureFrom,
        retextureTo: draft.retextureTo,
        note: -1,
        noteTemplate: -1,
        unnotedId: -1,
        notedId: -1,
        placeholder: -1,
        placeholderTemplate: -1,
    };

    const itemDef: Record<string, unknown> = {
        equipmentType: draft.equipmentType,
        doubleHanded: draft.doubleHanded,
        stackable: draft.stackable,
        tradeable: draft.tradeable,
        dropable: draft.dropable,
        sellable: draft.sellable,
        value: Math.max(0, Math.round(draft.value || 0)),
        highAlch: Math.max(0, Math.round(draft.highAlch || 0)),
        lowAlch: Math.max(0, Math.round(draft.lowAlch || 0)),
        attackSpeed: Math.max(1, Math.min(20, Math.round(draft.attackSpeed || 4))),
        attackRange: Math.max(1, Math.min(20, Math.round(draft.attackRange || 1))),
        bonuses: draft.bonuses.map((value, index) => (index === 12 ? Number(value) || 0 : Math.round(Number(value) || 0))),
        requirements: draft.requirements.slice(0, 24).map((value) => Math.max(0, Math.min(126, Math.round(Number(value) || 0)))),
    };
    if (draft.weaponInterface) itemDef.weaponInterface = draft.weaponInterface;

    const validBase = draft.baseId !== null && Number.isInteger(draft.baseId) && draft.baseId >= 0 && draft.baseId < baseItemLimit;
    const specialPayload = buildSpecialAttackPayload(draft.id, draft.specialFrom, draft.specialEnergy, draft.specialCustom);
    return {
        id: draft.id,
        ...(validBase ? { baseItemId: draft.baseId! } : {}),
        objType,
        itemDef,
        ...(specialPayload ? { specialAttack: specialPayload } : {}),
        ...(draft.effects.length > 0 ? { effects: cloneWeaponEffects(draft.effects) } : {}),
        textureEffects: cloneItemTextureEffects(draft.textureEffects),
        slotLibraryPaths,
    };
}

/**
 * Builds the `POST /custom-npcs` payload strictly targeting `server/data/definitions/custom-npcs.json`.
 */
export function buildCustomNpcJsonPayload(draft: NpcMakerDraft, baseNpcLimit = 50000): {
    id: number;
    baseNpcId?: number;
    npcType: Record<string, unknown>;
    npcDef: Record<string, unknown>;
    playerAppearance?: CustomNpcAppearanceConfig | null;
    chathead?: CustomNpcChatheadConfig | null;
    modelLibraryPaths: Array<string | null>;
    chatheadLibraryPaths: Array<string | null>;
    chatheadCustomLibraryPaths?: Array<string | null>;
} {
    const name = draft.name.trim();
    if (!name) throw new Error("Give the custom NPC a name");
    const playerAppearance = draft.playerAppearance ? normalizeCustomNpcAppearance(draft.playerAppearance) : null;
    if (!playerAppearance && !draft.modelIds.length) {
        throw new Error("Add at least one body model for the custom NPC, or switch to Player Gear & Weapons mode");
    }

    const modelLibraryPaths: Array<string | null> = [];
    const modelIds: number[] = [];
    for (const ref of draft.modelIds) {
        if (ref.source === "library") {
            modelLibraryPaths.push(ref.path);
            modelIds.push(ref.storedId ?? -1);
        } else {
            modelLibraryPaths.push(null);
            modelIds.push(ref.id);
        }
    }

    const chatheadLibraryPaths: Array<string | null> = [];
    const chatheadModelIds: number[] = [];
    for (const ref of draft.chatheadModelIds) {
        if (ref.source === "library") {
            chatheadLibraryPaths.push(ref.path);
            chatheadModelIds.push(ref.storedId ?? -1);
        } else {
            chatheadLibraryPaths.push(null);
            chatheadModelIds.push(ref.id);
        }
    }

    const npcType: Record<string, unknown> = {
        name,
        desc: draft.desc,
        modelIds,
        chatheadModelIds,
        size: Math.max(1, Math.round(draft.size || 1)),
        widthScale: Math.max(1, Math.round(draft.widthScale || 128)),
        heightScale: Math.max(1, Math.round(draft.heightScale || 128)),
        ambient: Math.round(draft.ambient || 0),
        contrast: Math.round(draft.contrast || 0),
        actions: draft.actions.slice(0, 5),
        idleSeqId: Math.round(draft.idleSeqId),
        walkSeqId: Math.round(draft.walkSeqId),
        runSeqId: Math.round(draft.runSeqId),
        turnLeftSeqId: Math.round(draft.turnLeftSeqId),
        turnRightSeqId: Math.round(draft.turnRightSeqId),
        combatLevel: Math.max(0, Math.round(draft.combatLevel || 0)),
        hitpoints: Math.max(1, Math.round(draft.hitpoints || 1)),
        attackSpeed: Math.max(1, Math.round(draft.attackSpeed || 4)),
        attackLevel: Math.max(0, Math.round(draft.attackLevel || 0)),
        strengthLevel: Math.max(0, Math.round(draft.strengthLevel || 0)),
        defenceLevel: Math.max(0, Math.round(draft.defenceLevel || 0)),
        rangedLevel: Math.max(0, Math.round(draft.rangedLevel || 0)),
        magicLevel: Math.max(0, Math.round(draft.magicLevel || 0)),
        isVisible: draft.isVisible,
        isClickable: draft.isClickable,
        isInteractable: draft.isInteractable,
        isClipped: draft.isClipped,
        drawMapDot: draft.drawMapDot,
        isFollower: draft.isFollower,
        recolorFrom: draft.recolorFrom,
        recolorTo: draft.recolorTo,
        retextureFrom: draft.retextureFrom,
        retextureTo: draft.retextureTo,
    };

    const npcDef: Record<string, unknown> = {
        maxHit: Math.max(0, Math.min(10000, Math.round(draft.maxHit || 0))),
        attackType: draft.attackType,
        attackSpeed: Math.max(1, Math.min(100, Math.round(draft.attackSpeed || 4))),
        aggressive: draft.aggressive,
        poisonous: draft.poisonous,
        venomous: draft.venomous,
        immunePoison: draft.immunePoison,
        immuneVenom: draft.immuneVenom,
        respawn: Math.max(0, Math.min(10000, Math.round(draft.respawn || 0))),
        walkRadius: Math.max(0, Math.min(50, Math.round(draft.walkRadius || 0))),
        huntRange: Math.max(0, Math.min(50, Math.round(draft.huntRange || 0))),
        attackAnim: Math.round(draft.attackAnim),
        blockAnim: Math.round(draft.blockAnim),
        deathAnim: Math.round(draft.deathAnim),
    };

    let chatheadPayload: CustomNpcChatheadConfig | undefined;
    let chatheadCustomLibraryPaths: Array<string | null> | undefined;
    if (draft.customChathead) {
        const ch = draft.customChathead;
        const customIds: number[] = [];
        const customPaths: Array<string | null> = [];
        if (ch.source === "custom") {
            if (!ch.modelIds.length) throw new Error("Add at least one model to the custom chathead, or switch source to NPC body model");
            for (const ref of ch.modelIds) {
                if (ref.source === "library") {
                    customPaths.push(ref.path);
                    customIds.push(ref.storedId ?? -1);
                } else {
                    customPaths.push(null);
                    customIds.push(ref.id);
                }
            }
            chatheadCustomLibraryPaths = customPaths;
        }
        chatheadPayload = {
            source: ch.source,
            ...(ch.source === "custom" ? { modelIds: customIds } : {}),
            cropBottom: Math.max(0, Math.min(95, Math.round(ch.cropBottom || 0))),
            cropTop: Math.max(0, Math.min(60, Math.round(ch.cropTop || 0))),
            cropBack: Math.max(0, Math.min(80, Math.round(ch.cropBack || 0))),
            zoom: Math.max(25, Math.min(400, Math.round(ch.zoom || 100))),
            yaw: Math.max(-180, Math.min(180, Math.round(ch.yaw || 0))),
            pitch: Math.max(-60, Math.min(60, Math.round(ch.pitch || 0))),
            offsetX: Math.max(-128, Math.min(128, Math.round(ch.offsetX || 0))),
            offsetY: Math.max(-128, Math.min(128, Math.round(ch.offsetY || 0))),
            animationId: Math.max(-1, Math.min(65534, Math.round(ch.animationId ?? -1))),
        };
    }

    const validBase = draft.baseId !== null && Number.isInteger(draft.baseId) && draft.baseId >= 0 && draft.baseId < baseNpcLimit;
    return {
        id: draft.id,
        ...(validBase ? { baseNpcId: draft.baseId! } : {}),
        npcType,
        npcDef,
        ...(playerAppearance ? { playerAppearance } : {}),
        ...(chatheadPayload ? { chathead: chatheadPayload } : {}),
        modelLibraryPaths,
        chatheadLibraryPaths,
        ...(chatheadCustomLibraryPaths ? { chatheadCustomLibraryPaths } : {}),
    };
}

export type RegularNpcSummary = {
    id: number;
    name: string;
    combatLevel?: number;
    hitpoints?: number;
    maxHit?: number;
    attackType?: string;
    hasChathead?: boolean;
    edited: boolean;
};

export type RegularNpcGameplayRow = {
    id?: number;
    name?: string;
    edited?: boolean;
    examine?: string;
    combatLevel?: number;
    hitpoints?: number;
    maxHit?: number;
    attackSpeed?: number;
    attackType?: string;
    attackLevel?: number;
    strengthLevel?: number;
    defenceLevel?: number;
    rangedLevel?: number;
    magicLevel?: number;
    attackBonusMelee?: number;
    attackBonusMagic?: number;
    attackBonusRanged?: number;
    defenceStab?: number;
    defenceSlash?: number;
    defenceCrush?: number;
    defenceMagic?: number;
    defenceRanged?: number;
    aggressive?: boolean;
    attackable?: boolean;
    poisonous?: boolean;
    venomous?: boolean;
    immunePoison?: boolean;
    immuneVenom?: boolean;
    slayerLevel?: number;
    respawn?: number;
    walkRadius?: number;
    huntRange?: number;
    attackRange?: number;
    anims?: { attack?: number; block?: number; death?: number; spawn?: number | null };
    chathead?: CustomNpcChatheadConfig | null;
    chatheadLibraryPaths?: Array<string | null>;
};

/**
 * Hydrates an NpcMakerDraft for editing a regular OSRS NPC (ID < 50000) backed by
 * `server/data/definitions/npc-combat-defs.json`. Preserves cache visuals for live 3D preview
 * and loads all live combat stats, bonuses, flags, examine text, and combat animations.
 */
export function hydrateRegularNpcDraft(
    id: number,
    cacheDef: CacheDefinition | null,
    live: RegularNpcGameplayRow | null,
    storedRow?: RegularNpcGameplayRow | null,
): NpcMakerDraft {
    const draft = hydrateNpcDraft(id, cacheDef, null, { kind: "npc", id, baseId: null, fields: {} });
    const src = { ...(live ?? {}), ...(storedRow?.edited ? storedRow : {}) };
    const storedAnims = storedRow?.edited ? storedRow.anims : undefined;
    const liveAnims = live?.anims;

    draft.id = id;
    draft.baseId = null;
    draft.baseName = null;
    draft.name = cacheDef?.name ?? live?.name ?? storedRow?.name ?? `NPC ${id}`;
    draft.desc = typeof src.examine === "string" ? src.examine : draft.desc;
    if (Number.isInteger(src.combatLevel)) draft.combatLevel = src.combatLevel as number;
    if (Number.isInteger(src.hitpoints)) draft.hitpoints = Math.max(1, src.hitpoints as number);
    if (Number.isInteger(src.maxHit)) draft.maxHit = Math.max(0, src.maxHit as number);
    if (Number.isInteger(src.attackSpeed) && (src.attackSpeed as number) >= 1) draft.attackSpeed = src.attackSpeed as number;
    if (typeof src.attackType === "string") {
        const upper = src.attackType.trim().toUpperCase();
        draft.attackType = upper === "RANGED" || upper === "MAGIC" ? upper : "MELEE";
    }
    if (Number.isInteger(src.attackLevel)) draft.attackLevel = src.attackLevel as number;
    if (Number.isInteger(src.strengthLevel)) draft.strengthLevel = src.strengthLevel as number;
    if (Number.isInteger(src.defenceLevel)) draft.defenceLevel = src.defenceLevel as number;
    if (Number.isInteger(src.rangedLevel)) draft.rangedLevel = src.rangedLevel as number;
    if (Number.isInteger(src.magicLevel)) draft.magicLevel = src.magicLevel as number;
    if (Number.isFinite(src.attackBonusMelee)) draft.attackBonusMelee = Math.trunc(src.attackBonusMelee as number);
    if (Number.isFinite(src.attackBonusMagic)) draft.attackBonusMagic = Math.trunc(src.attackBonusMagic as number);
    if (Number.isFinite(src.attackBonusRanged)) draft.attackBonusRanged = Math.trunc(src.attackBonusRanged as number);
    if (Number.isFinite(src.defenceStab)) draft.defenceStab = Math.trunc(src.defenceStab as number);
    if (Number.isFinite(src.defenceSlash)) draft.defenceSlash = Math.trunc(src.defenceSlash as number);
    if (Number.isFinite(src.defenceCrush)) draft.defenceCrush = Math.trunc(src.defenceCrush as number);
    if (Number.isFinite(src.defenceMagic)) draft.defenceMagic = Math.trunc(src.defenceMagic as number);
    if (Number.isFinite(src.defenceRanged)) draft.defenceRanged = Math.trunc(src.defenceRanged as number);
    if (typeof src.aggressive === "boolean") draft.aggressive = src.aggressive;
    if (typeof src.attackable === "boolean") draft.attackable = src.attackable;
    if (typeof src.poisonous === "boolean") draft.poisonous = src.poisonous;
    if (typeof src.venomous === "boolean") draft.venomous = src.venomous;
    if (typeof src.immunePoison === "boolean") draft.immunePoison = src.immunePoison;
    if (typeof src.immuneVenom === "boolean") draft.immuneVenom = src.immuneVenom;
    if (Number.isInteger(src.slayerLevel)) draft.slayerLevel = Math.max(0, src.slayerLevel as number);
    if (Number.isInteger(src.respawn)) draft.respawn = Math.max(0, src.respawn as number);
    if (Number.isInteger(src.walkRadius)) draft.walkRadius = Math.max(0, src.walkRadius as number);
    if (Number.isInteger(src.huntRange)) draft.huntRange = Math.max(0, src.huntRange as number);
    if (Number.isInteger(src.attackRange)) draft.attackRange = Math.max(0, src.attackRange as number);
    if (Number.isInteger(storedAnims?.attack ?? liveAnims?.attack)) draft.attackAnim = (storedAnims?.attack ?? liveAnims?.attack) as number;
    if (Number.isInteger(storedAnims?.block ?? liveAnims?.block)) draft.blockAnim = (storedAnims?.block ?? liveAnims?.block) as number;
    if (Number.isInteger(storedAnims?.death ?? liveAnims?.death)) draft.deathAnim = (storedAnims?.death ?? liveAnims?.death) as number;
    const parsedChathead = normalizeCustomNpcChathead(storedRow?.chathead ?? live?.chathead);
    draft.customChathead = parsedChathead
        ? {
            ...parsedChathead,
            modelIds: (parsedChathead.modelIds ?? [])
                .map(modelRefFromId)
                .filter((entry): entry is ModelSlotRef => entry !== null),
        }
        : null;
    return draft;
}

export type ItemCamera2D = {
    zoom2d: number;
    xan2d: number;
    yan2d: number;
    zan2d: number;
    offsetX2d: number;
    offsetY2d: number;
};

export const DEFAULT_ITEM_CAMERA_2D: Readonly<ItemCamera2D> = {
    zoom2d: 2000,
    xan2d: 0,
    yan2d: 0,
    zan2d: 0,
    offsetX2d: 0,
    offsetY2d: 0,
};

const OSRS_ANGLE_UNITS_PER_DEG = 2048 / 360;

/** Applies pointer drag deltas directly to OSRS 2048-unit inventory camera angles (`xan2d`, `yan2d`, or `zan2d` with Shift). */
export function applyItemCameraDrag(
    start: ItemCamera2D,
    dx: number,
    dy: number,
    rollMode = false,
): ItemCamera2D {
    const deltaX = Math.round(dx * 0.6 * OSRS_ANGLE_UNITS_PER_DEG);
    const deltaY = Math.round(dy * 0.6 * OSRS_ANGLE_UNITS_PER_DEG);
    if (rollMode) {
        return {
            ...start,
            zan2d: (start.zan2d + deltaX) & 2047,
        };
    }
    return {
        ...start,
        yan2d: (start.yan2d + deltaX) & 2047,
        xan2d: (start.xan2d + deltaY) & 2047,
    };
}

/** Scales OSRS `zoom2d` (`factor < 1` zooms closer / bigger icon, `factor > 1` zooms farther / smaller icon). */
export function applyItemCameraZoom(current: ItemCamera2D, factor: number): ItemCamera2D {
    const base = Math.max(100, Math.min(20000, Math.round(current.zoom2d || 2000)));
    const next = Math.max(100, Math.min(20000, Math.round(base * factor)));
    return { ...current, zoom2d: next };
}

/** Applies pointer pan deltas to OSRS `offsetX2d` and `offsetY2d` scaled to match the preview canvas size. */
export function applyItemCameraPan(
    start: ItemCamera2D,
    dx: number,
    dy: number,
    viewportSize: number,
): ItemCamera2D {
    const safeSize = Math.max(36, viewportSize || 240);
    const scale = (36 / safeSize) * (Math.max(100, start.zoom2d || 2000) / 512);
    return {
        ...start,
        offsetX2d: Math.max(-2000, Math.min(2000, Math.round(start.offsetX2d + dx * scale))),
        offsetY2d: Math.max(-2000, Math.min(2000, Math.round(start.offsetY2d + dy * scale))),
    };
}

/** Builds the `POST /npc-gameplay` payload overwriting a regular NPC's entry in `npc-combat-defs.json`. */
export function buildRegularNpcGameplayPayload(draft: NpcMakerDraft): RegularNpcGameplayRow & { id: number } {
    if (!Number.isInteger(draft.id) || draft.id < 0 || draft.id >= 50000) {
        throw new Error("Select a regular OSRS NPC (ID below 50000) to edit");
    }
    let chatheadPayload: CustomNpcChatheadConfig | null = null;
    let chatheadLibraryPaths: Array<string | null> | undefined;
    if (draft.customChathead) {
        const ch = draft.customChathead;
        const customIds: number[] = [];
        const customPaths: Array<string | null> = [];
        if (ch.source === "custom") {
            if (!ch.modelIds.length) throw new Error("Add at least one model to the custom chathead, or switch source to NPC body model");
            for (const ref of ch.modelIds) {
                if (ref.source === "library") {
                    customPaths.push(ref.path);
                    customIds.push(ref.storedId ?? -1);
                } else {
                    customPaths.push(null);
                    customIds.push(ref.id);
                }
            }
            chatheadLibraryPaths = customPaths;
        }
        chatheadPayload = {
            source: ch.source,
            ...(ch.source === "custom" ? { modelIds: customIds } : {}),
            cropBottom: Math.max(0, Math.min(95, Math.round(ch.cropBottom || 0))),
            cropTop: Math.max(0, Math.min(60, Math.round(ch.cropTop || 0))),
            cropBack: Math.max(0, Math.min(80, Math.round(ch.cropBack || 0))),
            zoom: Math.max(25, Math.min(400, Math.round(ch.zoom || 100))),
            yaw: Math.max(-180, Math.min(180, Math.round(ch.yaw || 0))),
            pitch: Math.max(-60, Math.min(60, Math.round(ch.pitch || 0))),
            offsetX: Math.max(-128, Math.min(128, Math.round(ch.offsetX || 0))),
            offsetY: Math.max(-128, Math.min(128, Math.round(ch.offsetY || 0))),
            animationId: Math.max(-1, Math.min(65534, Math.round(ch.animationId ?? -1))),
        };
    }
    return {
        id: draft.id,
        examine: draft.desc.trim(),
        combatLevel: Math.max(0, Math.min(2000, Math.round(draft.combatLevel || 0))),
        hitpoints: Math.max(1, Math.min(100000, Math.round(draft.hitpoints || 1))),
        maxHit: Math.max(0, Math.min(10000, Math.round(draft.maxHit || 0))),
        attackSpeed: Math.max(1, Math.min(100, Math.round(draft.attackSpeed || 4))),
        attackType: draft.attackType,
        attackLevel: Math.max(0, Math.min(2000, Math.round(draft.attackLevel || 0))),
        strengthLevel: Math.max(0, Math.min(2000, Math.round(draft.strengthLevel || 0))),
        defenceLevel: Math.max(0, Math.min(2000, Math.round(draft.defenceLevel || 0))),
        rangedLevel: Math.max(0, Math.min(2000, Math.round(draft.rangedLevel || 0))),
        magicLevel: Math.max(0, Math.min(2000, Math.round(draft.magicLevel || 0))),
        attackBonusMelee: Math.max(-1000, Math.min(5000, Math.round(draft.attackBonusMelee || 0))),
        attackBonusMagic: Math.max(-1000, Math.min(5000, Math.round(draft.attackBonusMagic || 0))),
        attackBonusRanged: Math.max(-1000, Math.min(5000, Math.round(draft.attackBonusRanged || 0))),
        defenceStab: Math.max(-1000, Math.min(5000, Math.round(draft.defenceStab || 0))),
        defenceSlash: Math.max(-1000, Math.min(5000, Math.round(draft.defenceSlash || 0))),
        defenceCrush: Math.max(-1000, Math.min(5000, Math.round(draft.defenceCrush || 0))),
        defenceMagic: Math.max(-1000, Math.min(5000, Math.round(draft.defenceMagic || 0))),
        defenceRanged: Math.max(-1000, Math.min(5000, Math.round(draft.defenceRanged || 0))),
        aggressive: draft.aggressive,
        attackable: draft.attackable,
        poisonous: draft.poisonous,
        venomous: draft.venomous,
        immunePoison: draft.immunePoison,
        immuneVenom: draft.immuneVenom,
        slayerLevel: Math.max(0, Math.min(120, Math.round(draft.slayerLevel || 0))),
        respawn: Math.max(0, Math.min(10000, Math.round(draft.respawn || 0))),
        walkRadius: Math.max(0, Math.min(50, Math.round(draft.walkRadius || 0))),
        huntRange: Math.max(0, Math.min(50, Math.round(draft.huntRange || 0))),
        attackRange: Math.max(0, Math.min(30, Math.round(draft.attackRange || 0))),
        anims: {
            attack: Math.max(-1, Math.min(65534, Math.round(draft.attackAnim))),
            block: Math.max(-1, Math.min(65534, Math.round(draft.blockAnim))),
            death: Math.max(-1, Math.min(65534, Math.round(draft.deathAnim))),
        },
        chathead: chatheadPayload,
        ...(chatheadLibraryPaths ? { chatheadLibraryPaths } : {}),
    };
}
