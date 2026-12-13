import type { IdkTypeLoader } from "../../rs/config/idktype/IdkTypeLoader";
import { EquipmentSlot } from "../../rs/config/player/Equipment";
import { Gender, PlayerAppearance } from "../../rs/config/player/PlayerAppearance";
import { PLAYER_BODY_RECOLOR_TO_1 } from "../../rs/config/player/PlayerDesignColors";

export type NpcEquipmentSlotKey =
    | "head"
    | "cape"
    | "amulet"
    | "weapon"
    | "body"
    | "shield"
    | "legs"
    | "gloves"
    | "boots";

export type NpcGender = "male" | "female";

/** Makeover Mage pronouns: 0 = He/Him, 1 = She/Her, 2 = They/Them. */
export type NpcPronouns = 0 | 1 | 2;

export type MakeoverCategoryKey =
    | "hair"
    | "facialHair"
    | "torso"
    | "arms"
    | "hands"
    | "legs"
    | "shoes";

export type MakeoverStyleEntry = {
    index: number;
    name: string;
    kitA: number;
    kitB: number;
};

export type MakeoverCatalog = Partial<Record<MakeoverCategoryKey, MakeoverStyleEntry[]>>;

export type CustomNpcAppearanceConfig = {
    gender: NpcGender;
    /** Optional pronouns matching OSRS Makeover Mage (0 = He/Him, 1 = She/Her, 2 = They/Them). */
    pronouns?: NpcPronouns;
    /** 7 IdentityKit IDs [head/hair, jaw/beard, torso, arms, hands, legs, feet]; -1 = gender default. */
    kits: number[];
    /** 5 OSRS player design color indices [hair, torso, legs, feet, skin]. */
    colors: number[];
    /** Equipped item IDs by worn slot (cache or custom items >= 50000). */
    equipment: Partial<Record<NpcEquipmentSlotKey, number>>;
};

export type CustomNpcAppearanceRow = CustomNpcAppearanceConfig & {
    npcId: number;
};

export type NpcEquipmentSlotMeta = {
    key: NpcEquipmentSlotKey;
    label: string;
    shortLabel: string;
    equipmentSlot: EquipmentSlot;
    /** 3-column paper-doll grid coordinates (1-based row & col) matching the OSRS equipment tab. */
    gridRow: number;
    gridCol: number;
    /** Matching EquipmentSlotKey names from ItemDefinition.equipmentType. */
    itemTypes: readonly string[];
};

export const NPC_EQUIPMENT_SLOTS: readonly NpcEquipmentSlotMeta[] = [
    { key: "head", label: "Head", shortLabel: "Head", equipmentSlot: EquipmentSlot.HEAD, gridRow: 1, gridCol: 2, itemTypes: ["HAT", "FULL_HELMET", "MED_HELMET", "MASK", "COIF"] },
    { key: "cape", label: "Cape", shortLabel: "Cape", equipmentSlot: EquipmentSlot.CAPE, gridRow: 2, gridCol: 1, itemTypes: ["CAPE", "HOODED_CAPE"] },
    { key: "amulet", label: "Neck", shortLabel: "Neck", equipmentSlot: EquipmentSlot.AMULET, gridRow: 2, gridCol: 2, itemTypes: ["AMULET"] },
    { key: "weapon", label: "Weapon", shortLabel: "Weapon", equipmentSlot: EquipmentSlot.WEAPON, gridRow: 3, gridCol: 1, itemTypes: ["WEAPON"] },
    { key: "body", label: "Body", shortLabel: "Body", equipmentSlot: EquipmentSlot.BODY, gridRow: 3, gridCol: 2, itemTypes: ["BODY", "PLATEBODY"] },
    { key: "shield", label: "Shield", shortLabel: "Shield", equipmentSlot: EquipmentSlot.SHIELD, gridRow: 3, gridCol: 3, itemTypes: ["SHIELD"] },
    { key: "legs", label: "Legs", shortLabel: "Legs", equipmentSlot: EquipmentSlot.LEGS, gridRow: 4, gridCol: 2, itemTypes: ["LEGS"] },
    { key: "gloves", label: "Hands", shortLabel: "Hands", equipmentSlot: EquipmentSlot.GLOVES, gridRow: 5, gridCol: 1, itemTypes: ["GLOVES"] },
    { key: "boots", label: "Feet", shortLabel: "Feet", equipmentSlot: EquipmentSlot.BOOTS, gridRow: 5, gridCol: 2, itemTypes: ["BOOTS"] },
];

export const NPC_EQUIPMENT_SLOT_KEYS: ReadonlySet<NpcEquipmentSlotKey> = new Set(
    NPC_EQUIPMENT_SLOTS.map((slot) => slot.key),
);

export const NPC_BODY_KIT_PARTS: ReadonlyArray<{
    part: number;
    category: MakeoverCategoryKey;
    label: string;
    colorIndex: number | null;
}> = [
    { part: 0, category: "hair", label: "Hair / Head", colorIndex: 0 },
    { part: 1, category: "facialHair", label: "Facial Hair / Jaw", colorIndex: 0 },
    { part: 2, category: "torso", label: "Top / Torso", colorIndex: 1 },
    { part: 3, category: "arms", label: "Sleeves / Arms", colorIndex: 1 },
    { part: 4, category: "hands", label: "Wristwear / Hands", colorIndex: null },
    { part: 5, category: "legs", label: "Legs", colorIndex: 2 },
    { part: 6, category: "shoes", label: "Shoes / Feet", colorIndex: 3 },
];

export const NPC_PRONOUN_OPTIONS: ReadonlyArray<{ value: NpcPronouns; label: string }> = [
    { value: 0, label: "He / Him" },
    { value: 1, label: "She / Her" },
    { value: 2, label: "They / Them" },
];

/** All 13 OSRS Makeover Mage skin colors (0-7 natural, 8-11 Halloween unlocks, 12 special). */
export const MAKEOVER_SKIN_COLORS: ReadonlyArray<{ index: number; label: string; special?: boolean }> = [
    { index: 0, label: "Fair" },
    { index: 1, label: "Light" },
    { index: 2, label: "Tan" },
    { index: 3, label: "Medium" },
    { index: 4, label: "Olive" },
    { index: 5, label: "Brown" },
    { index: 6, label: "Dark Brown" },
    { index: 7, label: "Deep" },
    { index: 8, label: "Zombie Green", special: true },
    { index: 9, label: "Shadow Black", special: true },
    { index: 10, label: "Ghost White", special: true },
    { index: 11, label: "Frost Blue", special: true },
    { index: 12, label: "Royal Purple", special: true },
];

export type MakeoverLookPreset = {
    id: string;
    label: string;
    skinColor: number;
    hairColor?: number;
    torsoColor?: number;
    legsColor?: number;
    feetColor?: number;
};

/** One-click Makeover Mage skin/color themes (including Halloween/special Makeover Mage skins). */
export const MAKEOVER_SKIN_PRESETS: readonly MakeoverLookPreset[] = [
    { id: "classic", label: "Classic", skinColor: 0, hairColor: 0, torsoColor: 0, legsColor: 0, feetColor: 0 },
    { id: "zombie", label: "Zombie (Green)", skinColor: 8, hairColor: 13, torsoColor: 11, legsColor: 11, feetColor: 3 },
    { id: "shadow", label: "Shadow (Black)", skinColor: 9, hairColor: 1, torsoColor: 12, legsColor: 12, feetColor: 3 },
    { id: "ghost", label: "Ghost (White)", skinColor: 10, hairColor: 1, torsoColor: 1, legsColor: 1, feetColor: 0 },
    { id: "frost", label: "Frost (Blue)", skinColor: 11, hairColor: 1, torsoColor: 6, legsColor: 6, feetColor: 3 },
    { id: "royal", label: "Arcane (Purple)", skinColor: 12, hairColor: 26, torsoColor: 14, legsColor: 14, feetColor: 3 },
];

export const NPC_BODY_COLOR_SLOTS: ReadonlyArray<{ index: number; label: string }> = [
    { index: 0, label: "Hair" },
    { index: 1, label: "Torso" },
    { index: 2, label: "Legs" },
    { index: 3, label: "Feet" },
    { index: 4, label: "Skin" },
];

/** Default OSRS human animation IDs applied when converting an NPC to Player Gear mode. */
export const DEFAULT_HUMANOID_ANIMS = {
    idleSeqId: 808,
    walkSeqId: 819,
    runSeqId: 824,
    turnLeftSeqId: 821,
    turnRightSeqId: 822,
    attackAnim: 422,
    blockAnim: 424,
    deathAnim: 836,
} as const;

export type NpcGearPreset = {
    id: string;
    label: string;
    attackType: "MELEE" | "RANGED" | "MAGIC";
    equipment: Partial<Record<NpcEquipmentSlotKey, number>>;
};

export const NPC_GEAR_PRESETS: readonly NpcGearPreset[] = [
    {
        id: "melee_fighter",
        label: "Melee Fighter",
        attackType: "MELEE",
        equipment: {
            head: 10828,   // Helm of Neitiznot
            cape: 6570,    // Fire cape
            amulet: 6585,  // Amulet of fury
            weapon: 4151,  // Abyssal whip
            body: 10551,   // Fighter torso
            shield: 12954, // Dragon defender
            legs: 11834,   // Bandos tassets
            gloves: 7462,  // Barrows gloves
            boots: 11840,  // Dragon boots
        },
    },
    {
        id: "torva_boss",
        label: "Torva Champion",
        attackType: "MELEE",
        equipment: {
            head: 26382,   // Torva full helm
            cape: 21295,   // Infernal cape
            amulet: 19553, // Amulet of torture
            weapon: 22325, // Scythe of Vitur
            body: 26384,   // Torva platebody
            legs: 26386,   // Torva platelegs
            gloves: 22981, // Ferocious gloves
            boots: 13239,  // Primordial boots
        },
    },
    {
        id: "ranged_archer",
        label: "Armadyl Ranger",
        attackType: "RANGED",
        equipment: {
            head: 11826,   // Armadyl helmet
            cape: 22109,   // Ava's assembler
            amulet: 19547, // Necklace of anguish
            weapon: 20997, // Twisted bow
            body: 11828,   // Armadyl chestplate
            legs: 11830,   // Armadyl chainskirt
            gloves: 7462,  // Barrows gloves
            boots: 13237,  // Pegasian boots
        },
    },
    {
        id: "ancestral_mage",
        label: "Ancestral Mage",
        attackType: "MAGIC",
        equipment: {
            head: 21018,   // Ancestral hat
            cape: 21791,   // Imbued Saradomin cape
            amulet: 12002, // Occult necklace
            weapon: 21006, // Kodai wand
            body: 21021,   // Ancestral robe top
            shield: 12825, // Arcane spirit shield
            legs: 21024,   // Ancestral robe bottom
            gloves: 19544, // Tormented bracelet
            boots: 13235,  // Eternal boots
        },
    },
    {
        id: "unarmed",
        label: "Unarmed Citizen",
        attackType: "MELEE",
        equipment: {},
    },
];

export function createDefaultNpcAppearance(gender: NpcGender = "male"): CustomNpcAppearanceConfig {
    return {
        gender,
        pronouns: gender === "female" ? 1 : 0,
        kits: [-1, -1, -1, -1, -1, -1, -1],
        colors: [0, 0, 0, 0, 0],
        equipment: {},
    };
}

export function cloneCustomNpcAppearance(
    config: CustomNpcAppearanceConfig | null | undefined,
): CustomNpcAppearanceConfig | null {
    if (!config) return null;
    const gender: NpcGender = config.gender === "female" ? "female" : "male";
    const pronouns: NpcPronouns | undefined =
        config.pronouns === 0 || config.pronouns === 1 || config.pronouns === 2
            ? config.pronouns
            : undefined;
    return {
        gender,
        ...(pronouns !== undefined ? { pronouns } : {}),
        kits: Array.from({ length: 7 }, (_, i) => (Number.isInteger(config.kits?.[i]) ? config.kits[i] : -1)),
        colors: Array.from({ length: 5 }, (_, i) => (Number.isInteger(config.colors?.[i]) ? config.colors[i] : 0)),
        equipment: { ...(config.equipment ?? {}) },
    };
}

export function normalizeCustomNpcAppearance(raw: unknown): CustomNpcAppearanceConfig | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const gender: NpcGender = obj.gender === "female" ? "female" : "male";
    const rawPronouns = obj.pronouns === undefined || obj.pronouns === null ? undefined : Number(obj.pronouns);
    const pronouns: NpcPronouns | undefined =
        rawPronouns === 0 || rawPronouns === 1 || rawPronouns === 2 ? rawPronouns : undefined;
    const rawKits = Array.isArray(obj.kits) ? obj.kits : [];
    const kits = Array.from({ length: 7 }, (_, i) => {
        const val = Number(rawKits[i]);
        return Number.isInteger(val) && val >= -1 && val <= 65534 ? val : -1;
    });
    const rawColors = Array.isArray(obj.colors) ? obj.colors : [];
    const colors = Array.from({ length: 5 }, (_, i) => {
        const max = Math.max(1, (PLAYER_BODY_RECOLOR_TO_1[i]?.length ?? 1)) - 1;
        const val = Number(rawColors[i]);
        return Number.isInteger(val) && val >= 0 ? Math.min(max, val) : 0;
    });
    const equipment: Partial<Record<NpcEquipmentSlotKey, number>> = {};
    if (obj.equipment && typeof obj.equipment === "object" && !Array.isArray(obj.equipment)) {
        for (const [key, value] of Object.entries(obj.equipment as Record<string, unknown>)) {
            if (!NPC_EQUIPMENT_SLOT_KEYS.has(key as NpcEquipmentSlotKey)) continue;
            const itemId = Number(value);
            if (Number.isInteger(itemId) && itemId >= 0 && itemId < 65535) {
                equipment[key as NpcEquipmentSlotKey] = itemId;
            }
        }
    }
    return {
        gender,
        ...(pronouns !== undefined ? { pronouns } : {}),
        kits,
        colors,
        equipment,
    };
}

/**
 * Switches a player-geared NPC between Body Type A (Male) and Body Type B (Female),
 * preserving matching Makeover styles across body types when a Makeover catalog is loaded.
 */
export function switchNpcBodyType(
    appearance: CustomNpcAppearanceConfig,
    nextGender: NpcGender,
    catalog?: MakeoverCatalog | null,
): CustomNpcAppearanceConfig {
    if (appearance.gender === nextGender) return appearance;
    const prevKey = appearance.gender === "female" ? "kitB" : "kitA";
    const nextKey = nextGender === "female" ? "kitB" : "kitA";
    const nextKits = NPC_BODY_KIT_PARTS.map(({ part, category }) => {
        const currentKit = appearance.kits[part] ?? -1;
        if (currentKit < 0) return -1;
        const styles = catalog?.[category];
        if (styles?.length) {
            const matched = styles.find((entry) => entry[prevKey] === currentKit);
            if (matched && matched[nextKey] >= 0) return matched[nextKey];
        }
        return -1;
    });
    return {
        ...appearance,
        gender: nextGender,
        kits: nextKits,
    };
}

/** Maps an OSRS equipment slot number or ItemDefinition equipmentType string to our 9 worn NPC slots. */
export function npcEquipmentSlotFromItem(
    wearPos?: number | null,
    equipmentType?: string | null,
): NpcEquipmentSlotKey | null {
    if (typeof equipmentType === "string" && equipmentType.trim()) {
        const upper = equipmentType.trim().toUpperCase();
        const found = NPC_EQUIPMENT_SLOTS.find((slot) => slot.itemTypes.includes(upper));
        if (found) return found.key;
    }
    if (typeof wearPos === "number" && Number.isInteger(wearPos) && wearPos >= 0) {
        const found = NPC_EQUIPMENT_SLOTS.find((slot) => slot.equipmentSlot === wearPos);
        if (found) return found.key;
    }
    return null;
}

/** Converts our 9-slot equipment map into a 14-slot EquipmentSlot array for PlayerModelLoader. */
export function equipmentToSlotArray(
    equipment: Partial<Record<NpcEquipmentSlotKey, number>> | undefined,
): number[] {
    const slots = new Array<number>(14).fill(-1);
    if (!equipment) return slots;
    for (const meta of NPC_EQUIPMENT_SLOTS) {
        const itemId = equipment[meta.key];
        if (typeof itemId === "number" && Number.isInteger(itemId) && itemId >= 0) {
            slots[meta.equipmentSlot] = itemId;
        }
    }
    return slots;
}

/** Counts how many worn equipment slots are currently filled. */
export function equippedSlotCount(config: CustomNpcAppearanceConfig | null | undefined): number {
    if (!config?.equipment) return 0;
    let count = 0;
    for (const meta of NPC_EQUIPMENT_SLOTS) {
        const id = config.equipment[meta.key];
        if (typeof id === "number" && Number.isInteger(id) && id >= 0) count++;
    }
    return count;
}

/**
 * Builds a live PlayerAppearance instance from a CustomNpcAppearanceConfig so both
 * PlayerModelLoader (3D body) and PlayerChatheadFactory (dialogue chathead) render it natively.
 */
export function buildPlayerAppearanceFromConfig(
    config: CustomNpcAppearanceConfig,
    idkTypeLoader: IdkTypeLoader,
): PlayerAppearance {
    const genderEnum = config.gender === "female" ? Gender.FEMALE : Gender.MALE;
    const defaults = genderEnum === Gender.FEMALE
        ? PlayerAppearance.defaultFemale(idkTypeLoader)
        : PlayerAppearance.defaultMale(idkTypeLoader);
    const kits = Array.from({ length: 7 }, (_, i) => {
        const chosen = config.kits?.[i];
        return typeof chosen === "number" && Number.isInteger(chosen) && chosen >= 0
            ? chosen
            : (defaults.kits[i] ?? -1);
    });
    const colors = Array.from({ length: 5 }, (_, i) => {
        const max = Math.max(1, (PLAYER_BODY_RECOLOR_TO_1[i]?.length ?? 1)) - 1;
        const val = config.colors?.[i];
        return typeof val === "number" && Number.isInteger(val) && val >= 0 ? Math.min(max, val) : 0;
    });
    const equip = equipmentToSlotArray(config.equipment);
    const appearance = new PlayerAppearance(genderEnum, colors, kits, equip, { prayer: -1 });
    if (config.pronouns === 0 || config.pronouns === 1 || config.pronouns === 2) {
        appearance.pronouns = config.pronouns;
    }
    return appearance;
}

/**
 * Lists ALL valid IdentityKit IDs for a given body part (0..6) and gender, placing starter
 * selectable kits first followed by salon/Makeover Mage/Thessalia/Yrsa kits.
 */
export function listIdentityKitsForPart(
    idkTypeLoader: IdkTypeLoader | undefined,
    gender: NpcGender,
    partIndex: number,
): number[] {
    if (!idkTypeLoader) return [];
    const expectedPart = partIndex + (gender === "female" ? 7 : 0);
    const count = idkTypeLoader.getCount?.() ?? 0;
    const selectable: number[] = [];
    const makeoverExtras: number[] = [];
    for (let id = 0; id < count; id++) {
        try {
            const kit = idkTypeLoader.load(id) as any;
            if (!kit) continue;
            const rawPart = kit.bodyPartId ?? kit.bodyPartyId;
            if ((rawPart | 0) !== expectedPart) continue;
            if (kit.nonSelectable) makeoverExtras.push(id);
            else selectable.push(id);
        } catch {
            // Ignore unreadable kit ids.
        }
    }
    const combined = [...selectable, ...makeoverExtras];
    if (gender === "female" && partIndex === 1 && !combined.includes(PlayerAppearance.TYPE_B_CLEAN_SHAVEN_JAW_KIT)) {
        combined.unshift(PlayerAppearance.TYPE_B_CLEAN_SHAVEN_JAW_KIT);
    }
    return combined;
}
