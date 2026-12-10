/**
 * Pure data model, OSRS drop-rate math, Wiki rarity classification, expected-value calculator,
 * kill loot simulator, validation, and save payload builder for the Custom & Regular NPC Drop Editor.
 */

export type DropScope = "custom" | "regular";
export type DropBucket = "always" | "pre_roll" | "main" | "separate" | "tertiary";
export type DropRowKind = "item" | "shared" | "nothing";
export type OsrsRarityTier = "always" | "common" | "uncommon" | "rare" | "very-rare";

export type DropNpcSummary = {
    id: number;
    name: string;
    combatLevel: number;
    hitpoints: number;
    custom: boolean;
    exists?: boolean;
    hasDrops: boolean;
    tableId: string | null;
    dropCount: number;
    isCustomized: boolean;
    boss?: boolean;
};

export type SharedTableItem = {
    itemId: number;
    name: string;
    quantity: [number, number];
    noted: boolean;
    weight: number;
    outOf: number;
};

export type SharedTableSummary = {
    key: string;
    label: string;
    entryCount: number;
    items: SharedTableItem[];
};

export type DropItemMeta = {
    id: number;
    name: string;
    exists: boolean;
    value: number;
    bloodMoneyValue?: number;
    stackable?: boolean;
    tradeable?: boolean;
    custom?: boolean;
};

export type DropEntryJson = {
    item_id?: number;
    shared_table?: string;
    nothing?: boolean;
    name?: string;
    quantity?: [number, number];
    noted?: boolean;
    always?: boolean;
    pre_roll?: boolean;
    separate_roll?: boolean;
    once_per_kill?: boolean;
    weight?: number;
    out_of?: number;
    rarity?: number;
    rarity_raw?: string;
    section?: string;
    notes?: string[];
};

export type DropTableJson = {
    table_id?: string;
    label?: string;
    table_name?: string;
    main_max_roll?: number;
    rolls?: number;
    entries: DropEntryJson[];
    tertiary: DropEntryJson[];
};

export type DropRowDraft = {
    uid: string;
    bucket: DropBucket;
    kind: DropRowKind;
    itemId: number | null;
    sharedTable: string | null;
    name: string;
    minQty: number;
    maxQty: number;
    noted: boolean;
    weight: number;
    outOf: number;
    oncePerKill: boolean;
    section: string;
    notes: string[];
};

export type DropTableDraft = {
    npcId: number;
    npcName: string;
    isCustomNpc: boolean;
    tableId: string;
    label: string;
    tableName: string;
    mainMaxRoll: number;
    rolls: number;
    boss: boolean;
    rows: DropRowDraft[];
};

export type SimulatedLootRow = {
    itemId: number;
    name: string;
    noted: boolean;
    totalAmount: number;
    dropCount: number;
    unitValue: number;
    totalValue: number;
};

export type SimulatedLootSummary = {
    kills: number;
    totalValue: number;
    averagePerKill: number;
    items: SimulatedLootRow[];
};

export const DROP_BUCKETS: ReadonlyArray<{ id: DropBucket; label: string; shortLabel: string; description: string }> = [
    { id: "always", label: "Always (100%)", shortLabel: "Always", description: "Guaranteed every kill (e.g. bones, ashes)." },
    { id: "pre_roll", label: "Pre-Roll Uniques", shortLabel: "Pre-Roll", description: "Rolled before the main table; a hit replaces the main roll." },
    { id: "main", label: "Main Drop Table", shortLabel: "Main", description: "Weighted pool rolled N times per kill (out of Main Pool)." },
    { id: "separate", label: "Separate Rolls", shortLabel: "Separate", description: "Rolled independently alongside the main table." },
    { id: "tertiary", label: "Tertiary Drops", shortLabel: "Tertiary", description: "Bonus independent rolls once per kill (clues, pets, heads)." },
];

export const RARITY_PRESETS: ReadonlyArray<{ label: string; weight: number; outOf: number }> = [
    { label: "1/4", weight: 1, outOf: 4 },
    { label: "1/8", weight: 1, outOf: 8 },
    { label: "1/16", weight: 1, outOf: 16 },
    { label: "1/32", weight: 1, outOf: 32 },
    { label: "1/64", weight: 1, outOf: 64 },
    { label: "1/128", weight: 1, outOf: 128 },
    { label: "1/256", weight: 1, outOf: 256 },
    { label: "1/512", weight: 1, outOf: 512 },
    { label: "1/1K", weight: 1, outOf: 1000 },
    { label: "1/3K", weight: 1, outOf: 3000 },
    { label: "1/5K", weight: 1, outOf: 5000 },
];

let dropRowCounter = 1;
export function nextDropUid(prefix = "drop"): string {
    return `${prefix}-${dropRowCounter++}`;
}

export function createBlankDropTableDraft(npc: {
    id: number;
    name: string;
    custom: boolean;
    boss?: boolean;
}, tableId?: string): DropTableDraft {
    const resolvedTableId = tableId || (npc.custom ? `custom_npc_${npc.id}` : `npc_${npc.id}`);
    return {
        npcId: npc.id,
        npcName: npc.name,
        isCustomNpc: npc.custom,
        tableId: resolvedTableId,
        label: "Drops",
        tableName: `${npc.name} Drops`,
        mainMaxRoll: 128,
        rolls: 1,
        boss: Boolean(npc.boss),
        rows: [],
    };
}

function hydrateRow(entry: DropEntryJson, bucket: DropBucket, mainMaxRoll: number): DropRowDraft {
    const kind: DropRowKind = entry.nothing === true
        ? "nothing"
        : typeof entry.shared_table === "string" && entry.shared_table.trim()
            ? "shared"
            : "item";
    const minQty = Array.isArray(entry.quantity) && Number.isInteger(entry.quantity[0]) && entry.quantity[0] >= 1
        ? entry.quantity[0]
        : 1;
    const maxQty = Array.isArray(entry.quantity) && Number.isInteger(entry.quantity[1]) && entry.quantity[1] >= minQty
        ? entry.quantity[1]
        : minQty;
    const weight = Number.isFinite(entry.weight) && Number(entry.weight) > 0 ? Number(entry.weight) : 1;
    const outOf = Number.isFinite(entry.out_of) && Number(entry.out_of) > 0
        ? Number(entry.out_of)
        : (bucket === "main" ? mainMaxRoll : 128);

    return {
        uid: nextDropUid(bucket),
        bucket,
        kind,
        itemId: kind === "item" && Number.isInteger(entry.item_id) ? Number(entry.item_id) : null,
        sharedTable: kind === "shared" ? String(entry.shared_table) : null,
        name: String(entry.name || (kind === "nothing" ? "Nothing" : kind === "shared" ? entry.shared_table : `Item #${entry.item_id ?? 0}`)),
        minQty,
        maxQty,
        noted: entry.noted === true,
        weight,
        outOf,
        oncePerKill: entry.once_per_kill === true,
        section: String(entry.section ?? (bucket === "always" ? "100%" : bucket === "tertiary" ? "Tertiary" : "")),
        notes: Array.isArray(entry.notes) ? entry.notes.map(String) : [],
    };
}

export function hydrateDropTableDraft(
    npc: { id: number; name: string; custom: boolean; boss?: boolean },
    tableId: string,
    table: DropTableJson | null,
): DropTableDraft {
    if (!table) return createBlankDropTableDraft(npc, tableId);
    const mainMaxRoll = Number.isFinite(table.main_max_roll) && Number(table.main_max_roll) > 0
        ? Math.round(Number(table.main_max_roll))
        : 128;
    const rolls = Number.isInteger(table.rolls) && Number(table.rolls) >= 1 ? Number(table.rolls) : 1;

    const rows: DropRowDraft[] = [];
    for (const entry of table.entries ?? []) {
        const bucket: DropBucket = entry.always
            ? "always"
            : entry.pre_roll
                ? "pre_roll"
                : entry.separate_roll
                    ? "separate"
                    : "main";
        rows.push(hydrateRow(entry, bucket, mainMaxRoll));
    }
    for (const entry of table.tertiary ?? []) {
        rows.push(hydrateRow(entry, "tertiary", mainMaxRoll));
    }

    return {
        npcId: npc.id,
        npcName: npc.name,
        isCustomNpc: npc.custom,
        tableId: table.table_id || tableId,
        label: String(table.label || "Drops"),
        tableName: String(table.table_name || `${npc.name} Drops`),
        mainMaxRoll,
        rolls,
        boss: Boolean(npc.boss),
        rows,
    };
}

export function buildDropTablePayload(draft: DropTableDraft): DropTableJson {
    const entries: DropEntryJson[] = [];
    const tertiary: DropEntryJson[] = [];

    for (const row of draft.rows) {
        const out: DropEntryJson = {};
        if (row.kind === "nothing") {
            out.nothing = true;
            out.name = row.name.trim() || "Nothing";
        } else if (row.kind === "shared" && row.sharedTable) {
            out.shared_table = row.sharedTable;
            out.name = row.name.trim() || row.sharedTable;
        } else {
            out.item_id = Math.max(1, Math.floor(row.itemId ?? 0));
            out.name = row.name.trim() || `Item #${out.item_id}`;
            const min = Math.max(1, Math.floor(row.minQty || 1));
            const max = Math.max(min, Math.floor(row.maxQty || min));
            out.quantity = [min, max];
            if (row.noted) out.noted = true;
        }

        if (row.bucket === "always") {
            out.always = true;
            out.rarity_raw = "Always";
            out.section = row.section.trim() || "100%";
        } else {
            const weight = Math.max(0.0001, Number(row.weight) || 1);
            const outOf = row.bucket === "main"
                ? Math.max(1, Math.round(draft.mainMaxRoll || 128))
                : Math.max(1, Number(row.outOf) || 128);
            out.weight = Math.round(weight * 10000) / 10000;
            out.out_of = Math.round(outOf * 10000) / 10000;
            out.rarity = out.weight / out.out_of;
            if (row.bucket === "pre_roll") out.pre_roll = true;
            if (row.bucket === "separate") out.separate_roll = true;
            if ((row.bucket === "pre_roll" || row.bucket === "separate") && row.oncePerKill) {
                out.once_per_kill = true;
            }
            if (row.section.trim()) out.section = row.section.trim();
        }

        if (row.notes.length > 0) out.notes = [...row.notes];

        if (row.bucket === "tertiary") tertiary.push(out);
        else entries.push(out);
    }

    return {
        table_id: draft.tableId,
        label: draft.label.trim() || "Drops",
        table_name: draft.tableName.trim() || `${draft.npcName} Drops`,
        main_max_roll: Math.max(1, Math.round(draft.mainMaxRoll || 128)),
        ...(draft.rolls > 1 ? { rolls: Math.floor(draft.rolls) } : {}),
        entries,
        tertiary,
    };
}

export function computeMainPoolStats(draft: DropTableDraft): {
    totalWeight: number;
    mainMaxRoll: number;
    effectivePool: number;
    emptyWeight: number;
    fillPercent: number;
    overflow: boolean;
} {
    const mainRows = draft.rows.filter((r) => r.bucket === "main");
    const totalWeight = Math.round(mainRows.reduce((sum, r) => sum + (Number.isFinite(r.weight) && r.weight > 0 ? r.weight : 0), 0) * 10000) / 10000;
    const mainMaxRoll = Math.max(1, Math.round(draft.mainMaxRoll || 128));
    const effectivePool = Math.max(mainMaxRoll, totalWeight);
    const emptyWeight = Math.max(0, Math.round((mainMaxRoll - totalWeight) * 10000) / 10000);
    const fillPercent = Math.min(100, (totalWeight / mainMaxRoll) * 100);
    return {
        totalWeight,
        mainMaxRoll,
        effectivePool,
        emptyWeight,
        fillPercent,
        overflow: totalWeight > mainMaxRoll,
    };
}

/** Per-roll drop probability in [0, 1]. */
export function computeDropChance(row: DropRowDraft, draft: DropTableDraft): number {
    if (row.bucket === "always") return 1;
    const weight = Number.isFinite(row.weight) && row.weight > 0 ? row.weight : 0;
    if (weight <= 0) return 0;
    if (row.bucket === "main") {
        const pool = computeMainPoolStats(draft).effectivePool;
        return Math.min(1, weight / pool);
    }
    const outOf = Number.isFinite(row.outOf) && row.outOf > 0 ? row.outOf : 1;
    return Math.min(1, weight / outOf);
}

export function classifyOsrsRarity(chance: number, isAlways = false): {
    tier: OsrsRarityTier;
    label: string;
    fraction: string;
    percent: string;
} {
    if (isAlways || chance >= 1) {
        return { tier: "always", label: "Always", fraction: "Always", percent: "100%" };
    }
    if (!(chance > 0)) {
        return { tier: "very-rare", label: "Never", fraction: "0", percent: "0%" };
    }
    const denom = 1 / chance;
    const denomStr = denom >= 100
        ? Math.round(denom).toLocaleString()
        : (Math.round(denom * 100) / 100).toString();
    const pct = chance * 100;
    const percent = pct >= 10 ? `${pct.toFixed(1)}%` : pct >= 1 ? `${pct.toFixed(2)}%` : `${pct.toFixed(3)}%`;

    if (chance >= 1 / 20) return { tier: "common", label: "Common", fraction: `1/${denomStr}`, percent };
    if (chance >= 1 / 100) return { tier: "uncommon", label: "Uncommon", fraction: `1/${denomStr}`, percent };
    if (chance >= 1 / 500) return { tier: "rare", label: "Rare", fraction: `1/${denomStr}`, percent };
    return { tier: "very-rare", label: "Very rare", fraction: `1/${denomStr}`, percent };
}

export function formatQuantityRange(minQty: number, maxQty: number, noted = false): string {
    const range = minQty === maxQty ? minQty.toLocaleString() : `${minQty.toLocaleString()}–${maxQty.toLocaleString()}`;
    return noted ? `${range} (noted)` : range;
}

export function computeExpectedLootValue(
    draft: DropTableDraft,
    itemMeta: Readonly<Record<number, DropItemMeta>>,
): number {
    const rolls = Math.max(1, Math.floor(draft.rolls || 1));
    let total = 0;
    for (const row of draft.rows) {
        if (row.kind !== "item" || !row.itemId) continue;
        const unitVal = itemMeta[row.itemId]?.value ?? 0;
        if (unitVal <= 0) continue;
        const avgQty = (row.minQty + row.maxQty) / 2;
        const chance = computeDropChance(row, draft);
        const mult = row.bucket === "main" || ((row.bucket === "pre_roll" || row.bucket === "separate") && !row.oncePerKill)
            ? rolls
            : 1;
        total += chance * avgQty * unitVal * mult;
    }
    return Math.round(total);
}

/** Simulates `kills` kills of this drop table using the same bucket rules as NpcDrops.plugin.js. */
export function simulateNpcKills(
    draft: DropTableDraft,
    kills: number,
    sharedTables: readonly SharedTableSummary[],
    itemMeta: Readonly<Record<number, DropItemMeta>>,
    rng: () => number = Math.random,
): SimulatedLootSummary {
    const count = Math.max(1, Math.min(10000, Math.floor(kills)));
    const sharedByKey = new Map(sharedTables.map((t) => [t.key, t]));
    const rolls = Math.max(1, Math.floor(draft.rolls || 1));
    const alwaysRows = draft.rows.filter((r) => r.bucket === "always");
    const preRows = draft.rows.filter((r) => r.bucket === "pre_roll");
    const mainRows = draft.rows.filter((r) => r.bucket === "main");
    const sepRows = draft.rows.filter((r) => r.bucket === "separate");
    const tertRows = draft.rows.filter((r) => r.bucket === "tertiary");
    const mainPool = computeMainPoolStats(draft).effectivePool;

    const totals = new Map<string, SimulatedLootRow>();

    const recordItem = (itemId: number, fallbackName: string, amount: number, noted: boolean) => {
        if (itemId <= 0 || amount <= 0) return;
        const key = `${itemId}:${noted ? 1 : 0}`;
        const meta = itemMeta[itemId];
        const unitValue = meta?.value ?? 0;
        const existing = totals.get(key);
        if (existing) {
            existing.totalAmount += amount;
            existing.dropCount += 1;
            existing.totalValue = existing.totalAmount * existing.unitValue;
        } else {
            totals.set(key, {
                itemId,
                name: meta?.name ?? fallbackName,
                noted,
                totalAmount: amount,
                dropCount: 1,
                unitValue,
                totalValue: amount * unitValue,
            });
        }
    };

    const rollQty = (min: number, max: number) => min + Math.floor(rng() * Math.max(1, max - min + 1));

    const resolveRow = (row: DropRowDraft) => {
        if (row.kind === "nothing") return;
        if (row.kind === "shared" && row.sharedTable) {
            const sub = sharedByKey.get(row.sharedTable);
            if (!sub || !sub.items.length) return;
            const outOf = Math.max(sub.items[0]?.outOf ?? 0, sub.items.reduce((s, e) => s + e.weight, 0), 1);
            let r = rng() * outOf;
            for (const entry of sub.items) {
                r -= entry.weight;
                if (r < 0) {
                    recordItem(entry.itemId, entry.name, rollQty(entry.quantity[0], entry.quantity[1]), entry.noted);
                    return;
                }
            }
            return;
        }
        if (row.itemId) {
            recordItem(row.itemId, row.name, rollQty(row.minQty, row.maxQty), row.noted);
        }
    };

    for (let k = 0; k < count; k++) {
        for (const row of alwaysRows) resolveRow(row);

        for (let r = 0; r < rolls; r++) {
            const first = r === 0;
            let preHit = false;
            for (const row of preRows) {
                if (row.oncePerKill && !first) continue;
                if (rng() * Math.max(1, row.outOf) < row.weight) {
                    resolveRow(row);
                    preHit = true;
                    break;
                }
            }
            for (const row of sepRows) {
                if (row.oncePerKill && !first) continue;
                if (rng() * Math.max(1, row.outOf) < row.weight) {
                    resolveRow(row);
                }
            }
            if (!preHit && mainRows.length > 0) {
                let roll = rng() * mainPool;
                for (const row of mainRows) {
                    roll -= row.weight;
                    if (roll < 0) {
                        resolveRow(row);
                        break;
                    }
                }
            }
        }

        for (const row of tertRows) {
            if (rng() * Math.max(1, row.outOf) < row.weight) {
                resolveRow(row);
            }
        }
    }

    const items = [...totals.values()].sort((a, b) => b.totalValue - a.totalValue || b.totalAmount - a.totalAmount);
    const totalValue = items.reduce((sum, item) => sum + item.totalValue, 0);
    return {
        kills: count,
        totalValue,
        averagePerKill: Math.round(totalValue / count),
        items,
    };
}

export function validateDropTableDraft(draft: DropTableDraft): string[] {
    const problems: string[] = [];
    if (!Number.isInteger(draft.npcId) || draft.npcId < 0) problems.push("Invalid NPC ID.");
    if (!draft.tableId.trim()) problems.push("Table ID is required.");
    if (!Number.isInteger(draft.rolls) || draft.rolls < 1 || draft.rolls > 20) problems.push("Rolls per kill must be 1..20.");
    if (!Number.isFinite(draft.mainMaxRoll) || draft.mainMaxRoll < 1) problems.push("Main pool denominator must be at least 1.");
    for (let i = 0; i < draft.rows.length; i++) {
        const row = draft.rows[i];
        if (row.kind === "item" && (!Number.isInteger(row.itemId) || (row.itemId ?? 0) <= 0)) {
            problems.push(`Row #${i + 1} needs a valid item ID.`);
            break;
        }
        if (row.kind === "item" && (row.minQty < 1 || row.maxQty < row.minQty)) {
            problems.push(`Row #${i + 1} ("${row.name}") has an invalid quantity range.`);
            break;
        }
        if (row.bucket !== "always" && (!(row.weight > 0) || !(row.outOf > 0))) {
            problems.push(`Row #${i + 1} ("${row.name}") needs a positive weight and denominator.`);
            break;
        }
    }
    return problems;
}
