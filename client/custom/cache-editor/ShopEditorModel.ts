/**
 * Pure data model, OSRS pricing calculator, formatting, validation, and payload builders for the
 * Custom & Regular Shop Editor. Kept free of React/DOM imports so it can be unit-tested directly.
 */

export type ShopScope = "custom" | "regular";

export type ShopStockRow = {
    id: number;
    amount: number;
    restockTicks?: number;
    price?: number;
};

export type ShopNpcInteraction = {
    npcIds: number[];
    optionSlot: number;
};

export type ShopJsonRow = {
    id: number;
    name: string;
    icon?: number;
    requiresPresets?: boolean;
    currency?: string;
    generalStore?: boolean;
    buysNothing?: boolean;
    sellsAt?: number;
    buysAt?: number;
    changePer?: number;
    defaultRestockTicks?: number;
    defaultDestockTicks?: number;
    soldItemDestockTicks?: number;
    originalStock: ShopStockRow[];
    prices?: Record<string, number>;
    npcInteractions?: ShopNpcInteraction[];
};

export type ShopCurrencyInfo = {
    key: string;
    name: string;
    itemId: number | null;
    unit: string | null;
    kind: "item" | "points" | "custom";
};

export type ShopItemMeta = {
    id: number;
    name: string;
    exists: boolean;
    value: number;
    bloodMoneyValue: number;
    stackable: boolean;
    tradeable: boolean;
    sellable: boolean;
    custom: boolean;
};

export type ShopNpcMeta = {
    id: number;
    name: string;
    exists: boolean;
    actions: Array<string | null>;
    custom: boolean;
};

export type ShopStockDraft = {
    uid: string;
    id: number;
    amount: number;
    restockTicks: number | null;
    price: number | null;
};

export type ShopDraft = {
    scope: ShopScope;
    isNew: boolean;
    previousId: number | null;
    id: number;
    name: string;
    icon: number | null;
    requiresPresets: boolean;
    currency: string;
    generalStore: boolean;
    buysNothing: boolean;
    sellsAt: number | null;
    buysAt: number | null;
    changePer: number | null;
    defaultRestockTicks: number | null;
    defaultDestockTicks: number | null;
    soldItemDestockTicks: number | null;
    stock: ShopStockDraft[];
    npcInteractions: ShopNpcInteraction[];
};

export type ShopQuantityPreviewMode = 0 | 1 | 5 | 10 | 50;

export const INFINITE_STOCK_AMOUNT = 2_000_000_000;
export const MAX_SHOP_ITEMS = 1000;
const SALES_TAX = 0.85;
const VALUE_PRICED_CURRENCIES = new Set(["COINS", "TOKKUL", "TRADING STICKS"]);
const BUYBACK_CURRENCIES = new Set(["COINS", "BLOOD_MONEY", "TOKKUL", "TRADING STICKS"]);

export const STOCK_QUICK_PRESETS: ReadonlyArray<{ label: string; amount: number }> = [
    { label: "0", amount: 0 },
    { label: "1", amount: 1 },
    { label: "5", amount: 5 },
    { label: "10", amount: 10 },
    { label: "100", amount: 100 },
    { label: "1K", amount: 1000 },
    { label: "5K", amount: 5000 },
    { label: "∞ (2B)", amount: INFINITE_STOCK_AMOUNT },
];

export const SHOP_PRICING_PRESETS: ReadonlyArray<{
    id: string;
    label: string;
    note: string;
    apply: Partial<Pick<ShopDraft, "generalStore" | "buysNothing" | "sellsAt" | "buysAt" | "changePer">>;
}> = [
    {
        id: "specialist",
        label: "Specialist (100% / 60%)",
        note: "Standard OSRS specialist shop (sells at 100%, buys at 60%, 1% change/item)",
        apply: { generalStore: false, buysNothing: false, sellsAt: 1000, buysAt: 600, changePer: 10 },
    },
    {
        id: "general",
        label: "General Store (130% / 40%)",
        note: "Accepts any tradeable item; sells at 130%, buys at 40%, 3% change/item",
        apply: { generalStore: true, buysNothing: false, sellsAt: 1300, buysAt: 400, changePer: 30 },
    },
    {
        id: "premium",
        label: "Markup Shop (130% / 55%)",
        note: "Specialty boutique pricing (sells at 130%, buys at 55%, 3% change/item)",
        apply: { generalStore: false, buysNothing: false, sellsAt: 1300, buysAt: 550, changePer: 30 },
    },
    {
        id: "no-buyback",
        label: "Sell-Only (No Buyback)",
        note: "Players can only buy from this shop (inns, reward & custom shops)",
        apply: { generalStore: false, buysNothing: true, sellsAt: null, buysAt: null, changePer: null },
    },
    {
        id: "flat-custom",
        label: "Flat Custom Prices",
        note: "No stock-based price scaling; uses item value or per-item custom prices",
        apply: { generalStore: false, buysNothing: false, sellsAt: null, buysAt: null, changePer: null },
    },
];

let uidCounter = 1;
export function nextStockUid(itemId: number): string {
    return `slot-${itemId}-${uidCounter++}`;
}

export function normalizeCurrencyKey(raw: string | undefined | null): string {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed) return "COINS";
    const upper = trimmed.toUpperCase().replace(/\s+/g, " ");
    return upper === "BLOOD MONEY" ? "BLOOD_MONEY" : upper;
}

/** Display title shown in the OSRS shop window header (matches ShopManager.title). */
export function shopDisplayTitle(name: string): string {
    const clean = name.trim() || "Untitled Shop";
    return clean.replace(/ \(shop\)$/i, "");
}

/** Classic OSRS stack count formatting & color tiers. */
export function formatOsrsStack(amount: number): {
    text: string;
    title: string;
    tone: "zero" | "yellow" | "white" | "green" | "infinite";
} {
    const qty = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
    if (qty <= 0) return { text: "0", title: "Out of stock (0)", tone: "zero" };
    if (qty >= INFINITE_STOCK_AMOUNT) return { text: "∞", title: `Infinite stock (${qty.toLocaleString()})`, tone: "infinite" };
    if (qty >= 10_000_000) return { text: `${Math.floor(qty / 1_000_000)}M`, title: qty.toLocaleString(), tone: "green" };
    if (qty >= 100_000) return { text: `${Math.floor(qty / 1_000)}K`, title: qty.toLocaleString(), tone: "white" };
    return { text: String(qty), title: qty.toLocaleString(), tone: "yellow" };
}

export function formatCompactPrice(price: number): string {
    if (!Number.isFinite(price) || price <= 0) return "Free";
    if (price >= 10_000_000) return `${(price / 1_000_000).toFixed(price % 1_000_000 === 0 ? 0 : 1)}M`;
    if (price >= 100_000) return `${Math.floor(price / 1_000)}K`;
    if (price >= 10_000) return `${(price / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
    return price.toLocaleString();
}

export function formatTicksDuration(ticks: number | null): string {
    if (ticks === null || !Number.isFinite(ticks) || ticks <= 0) return "Default (4t · 2.4s)";
    const seconds = ticks * 0.6;
    if (seconds < 60) return `${ticks}t (${seconds % 1 === 0 ? seconds : seconds.toFixed(1)}s)`;
    const minutes = seconds / 60;
    if (minutes < 60) return `${ticks}t (${minutes % 1 === 0 ? minutes : minutes.toFixed(1)}m)`;
    const hours = minutes / 60;
    return `${ticks}t (${hours.toFixed(1)}h)`;
}

export function formatRatePercent(perMille: number | null): string {
    if (perMille === null || !Number.isFinite(perMille)) return "Unset";
    const pct = perMille / 10;
    return `${pct % 1 === 0 ? pct : pct.toFixed(1)}%`;
}

export function computeNextFreeShopId(
    scope: ShopScope,
    customShops: readonly ShopJsonRow[],
    regularShops: readonly ShopJsonRow[],
): number {
    const used = new Set<number>();
    for (const s of customShops) used.add(Number(s.id));
    for (const s of regularShops) used.add(Number(s.id));

    if (scope === "custom") {
        let candidate = 1;
        for (const s of customShops) {
            if (Number.isInteger(s.id) && s.id >= candidate && s.id < 1000) candidate = s.id + 1;
        }
        while (used.has(candidate)) candidate++;
        return candidate;
    }

    let candidate = 1500;
    for (const s of regularShops) {
        if (Number.isInteger(s.id) && s.id >= candidate) candidate = s.id + 1;
    }
    while (used.has(candidate)) candidate++;
    return candidate;
}

export function createBlankShopDraft(scope: ShopScope, nextId: number): ShopDraft {
    return {
        scope,
        isNew: true,
        previousId: null,
        id: nextId,
        name: scope === "custom" ? "New Custom Shop" : "New Regular Shop",
        icon: scope === "custom" ? 995 : null,
        requiresPresets: false,
        currency: "COINS",
        generalStore: false,
        buysNothing: false,
        sellsAt: scope === "regular" ? 1000 : null,
        buysAt: scope === "regular" ? 600 : null,
        changePer: scope === "regular" ? 10 : null,
        defaultRestockTicks: null,
        defaultDestockTicks: null,
        soldItemDestockTicks: null,
        stock: [],
        npcInteractions: [],
    };
}

export function hydrateShopDraft(scope: ShopScope, row: ShopJsonRow): ShopDraft {
    const priceMap = new Map<number, number>();
    if (row.prices && typeof row.prices === "object") {
        for (const [k, v] of Object.entries(row.prices)) {
            const id = Number(k);
            const price = Number(v);
            if (Number.isInteger(id) && id > 0 && Number.isFinite(price) && price > 0) {
                priceMap.set(id, Math.floor(price));
            }
        }
    }

    const stock: ShopStockDraft[] = (Array.isArray(row.originalStock) ? row.originalStock : []).map((entry) => {
        const id = Number(entry.id);
        const amount = Number.isFinite(entry.amount) ? Math.max(0, Math.floor(entry.amount)) : 0;
        const restockTicks = Number.isInteger(entry.restockTicks) && (entry.restockTicks ?? 0) > 0
            ? Number(entry.restockTicks)
            : null;
        // Exact ShopDefinitionLoader precedence: shop.prices[id] overrides entry.price.
        const mapPrice = priceMap.get(id);
        const entryPrice = Number.isFinite(entry.price) && Number(entry.price) > 0 ? Math.floor(Number(entry.price)) : null;
        return {
            uid: nextStockUid(id),
            id,
            amount,
            restockTicks,
            price: mapPrice ?? entryPrice ?? null,
        };
    });

    const npcInteractions: ShopNpcInteraction[] = (Array.isArray(row.npcInteractions) ? row.npcInteractions : [])
        .filter((entry) => entry && Array.isArray(entry.npcIds) && Number.isInteger(entry.optionSlot))
        .map((entry) => ({
            npcIds: entry.npcIds.map(Number).filter((id) => Number.isInteger(id) && id >= 0),
            optionSlot: Number(entry.optionSlot),
        }))
        .filter((entry) => entry.npcIds.length > 0);

    return {
        scope,
        isNew: false,
        previousId: Number(row.id),
        id: Number(row.id),
        name: String(row.name ?? ""),
        icon: Number.isInteger(row.icon) && Number(row.icon) > 0 ? Number(row.icon) : null,
        requiresPresets: row.requiresPresets === true,
        currency: normalizeCurrencyKey(row.currency),
        generalStore: typeof row.generalStore === "boolean"
            ? row.generalStore
            : (Number(row.id) === 0 || /general store/i.test(String(row.name ?? ""))),
        buysNothing: row.buysNothing === true,
        sellsAt: Number.isInteger(row.sellsAt) ? Number(row.sellsAt) : null,
        buysAt: Number.isInteger(row.buysAt) ? Number(row.buysAt) : null,
        changePer: Number.isInteger(row.changePer) ? Number(row.changePer) : null,
        defaultRestockTicks: Number.isInteger(row.defaultRestockTicks) ? Number(row.defaultRestockTicks) : null,
        defaultDestockTicks: Number.isInteger(row.defaultDestockTicks) ? Number(row.defaultDestockTicks) : null,
        soldItemDestockTicks: Number.isInteger(row.soldItemDestockTicks) ? Number(row.soldItemDestockTicks) : null,
        stock,
        npcInteractions,
    };
}

export function duplicateShopDraft(source: ShopDraft, targetScope: ShopScope, nextId: number): ShopDraft {
    return {
        ...source,
        scope: targetScope,
        isNew: true,
        previousId: null,
        id: nextId,
        name: `${source.name.trim() || "Shop"} Copy`,
        icon: targetScope === "custom" ? (source.icon ?? source.stock[0]?.id ?? 995) : null,
        requiresPresets: targetScope === "custom" ? source.requiresPresets : false,
        stock: source.stock.map((entry) => ({ ...entry, uid: nextStockUid(entry.id) })),
        npcInteractions: [],
    };
}

export function buildShopSavePayload(draft: ShopDraft): ShopJsonRow {
    const currency = normalizeCurrencyKey(draft.currency);
    const originalStock: ShopStockRow[] = [];
    const prices: Record<string, number> = {};

    for (const slot of draft.stock) {
        const entry: ShopStockRow = {
            id: Math.floor(slot.id),
            amount: Math.max(0, Math.floor(slot.amount)),
        };
        if (slot.restockTicks !== null && slot.restockTicks > 0) {
            entry.restockTicks = Math.floor(slot.restockTicks);
        }
        if (slot.price !== null && slot.price > 0) {
            if (draft.scope === "custom") {
                prices[String(entry.id)] = Math.floor(slot.price);
            } else {
                entry.price = Math.floor(slot.price);
            }
        }
        originalStock.push(entry);
    }

    const row: ShopJsonRow = {
        id: Math.floor(draft.id),
        name: draft.name.trim(),
        originalStock,
    };

    if (draft.scope === "custom" && draft.icon !== null && draft.icon > 0) {
        row.icon = Math.floor(draft.icon);
    }
    if (draft.scope === "custom" && draft.requiresPresets) {
        row.requiresPresets = true;
    }
    if (currency !== "COINS" || draft.scope === "regular") {
        row.currency = currency;
    }
    if (draft.scope === "regular" || draft.generalStore) {
        row.generalStore = draft.generalStore;
    }
    if (draft.buysNothing) {
        row.buysNothing = true;
    }
    if (draft.sellsAt !== null) row.sellsAt = Math.floor(draft.sellsAt);
    if (draft.buysAt !== null) row.buysAt = Math.floor(draft.buysAt);
    if (draft.changePer !== null) row.changePer = Math.floor(draft.changePer);
    if (draft.defaultRestockTicks !== null && draft.defaultRestockTicks > 0) {
        row.defaultRestockTicks = Math.floor(draft.defaultRestockTicks);
    }
    if (draft.defaultDestockTicks !== null && draft.defaultDestockTicks > 0) {
        row.defaultDestockTicks = Math.floor(draft.defaultDestockTicks);
    }
    if (draft.soldItemDestockTicks !== null && draft.soldItemDestockTicks > 0) {
        row.soldItemDestockTicks = Math.floor(draft.soldItemDestockTicks);
    }
    if (draft.scope === "custom" && Object.keys(prices).length > 0) {
        row.prices = prices;
    }
    const cleanKeepers = draft.npcInteractions
        .filter((entry) => entry.npcIds.length > 0 && entry.optionSlot >= 1 && entry.optionSlot <= 5)
        .map((entry) => ({ npcIds: [...entry.npcIds], optionSlot: entry.optionSlot }));
    if (cleanKeepers.length > 0 || draft.scope === "regular") {
        row.npcInteractions = cleanKeepers;
    }
    return row;
}

/** Effective item base value used by ShopManager.itemPrice. */
export function baseItemValue(draft: ShopDraft, slot: ShopStockDraft, meta: ShopItemMeta | undefined): number {
    if (slot.price !== null && slot.price > 0) return slot.price;
    if (!meta) return 0;
    return normalizeCurrencyKey(draft.currency) === "BLOOD_MONEY"
        ? meta.bloodMoneyValue
        : meta.value;
}

/**
 * Mirrors ShopManager.ts `ratedBuyPrice` + `itemPrice`.
 * `boughtIndex` is 0 for the first item purchased, 1 for the second, etc.
 */
export function computeShopBuyPrice(
    draft: ShopDraft,
    slot: ShopStockDraft,
    meta: ShopItemMeta | undefined,
    boughtIndex = 0,
): number {
    if (slot.price !== null && slot.price > 0) return slot.price;
    const currency = normalizeCurrencyKey(draft.currency);
    const value = baseItemValue(draft, slot, meta);
    if (VALUE_PRICED_CURRENCIES.has(currency) && draft.sellsAt !== null) {
        if (!(value > 0)) return 0;
        const changePer = draft.changePer ?? 0;
        // At normal stock, offset starts at 0 and decreases by 1 per item bought.
        const rate = draft.sellsAt - changePer * (-boughtIndex);
        const highest = Math.floor((value * (draft.sellsAt + 5000)) / 1000);
        const lowest = Math.max(1, Math.floor(value / 10), Math.floor((value * (draft.sellsAt - 1000)) / 1000));
        return Math.min(highest, Math.max(lowest, Math.floor((value * rate) / 1000)));
    }
    return value;
}

/** Mirrors ShopManager.ts `sellPrice` for an item stocked in this shop. */
export function computeShopSellPrice(
    draft: ShopDraft,
    slot: ShopStockDraft,
    meta: ShopItemMeta | undefined,
): number | null {
    if (draft.buysNothing) return null;
    const currency = normalizeCurrencyKey(draft.currency);
    const value = baseItemValue(draft, slot, meta);
    if (VALUE_PRICED_CURRENCIES.has(currency) && draft.buysAt !== null) {
        if (!(value > 0)) return 0;
        const rate = draft.buysAt;
        const highest = Math.floor((value * (1000 + draft.buysAt)) / 1000);
        return Math.max(Math.floor(value / 10), Math.min(highest, Math.floor((value * rate) / 1000)));
    }
    if (!BUYBACK_CURRENCIES.has(currency)) {
        if (draft.buysAt !== null && draft.buysAt > 0) {
            return Math.floor((value * draft.buysAt) / 1000);
        }
        return null;
    }
    return value > 1 ? Math.floor(value * SALES_TAX) : value;
}

export function currencyInfoFor(
    currencyKey: string,
    currencies: readonly ShopCurrencyInfo[],
): ShopCurrencyInfo {
    const key = normalizeCurrencyKey(currencyKey);
    const found = currencies.find((entry) => entry.key === key);
    if (found) return found;
    return {
        key,
        name: key === "COINS" ? "Coins" : key === "BLOOD_MONEY" ? "Blood money" : key === "POINTS" ? "Points" : currencyKey,
        itemId: key === "COINS" ? 995 : key === "BLOOD_MONEY" ? 13307 : null,
        unit: key === "COINS" ? "coins" : null,
        kind: "custom",
    };
}

export function formatCurrencyAmount(price: number, info: ShopCurrencyInfo): string {
    const formatted = Math.max(0, Math.floor(price)).toLocaleString();
    if (info.unit) {
        const unit = info.unit === "coins" && price === 1 ? "coin" : info.unit;
        return `${formatted} ${unit}`;
    }
    return `${formatted} x ${info.name}`;
}

/** Formats the exact OSRS shop chatbox message(s) for the active quantity preview mode. */
export function formatShopPreviewMessages(
    draft: ShopDraft,
    slot: ShopStockDraft | null,
    meta: ShopItemMeta | undefined,
    currencies: readonly ShopCurrencyInfo[],
    mode: ShopQuantityPreviewMode,
): { buyLine: string; sellLine: string } {
    if (!slot) {
        return {
            buyLine: "Click any item in the shop to inspect its price, stock, and restock rate.",
            sellLine: draft.buysNothing
                ? "This shop does not buy items from players."
                : draft.generalStore
                    ? "General store: buys any tradeable item from players."
                    : "Specialist shop: buys back items in its own stock.",
        };
    }
    const itemName = meta?.name ?? `Item #${slot.id}`;
    const currency = currencyInfoFor(draft.currency, currencies);
    const unitPrice = computeShopBuyPrice(draft, slot, meta, 0);
    const sellPrice = computeShopSellPrice(draft, slot, meta);

    let buyLine: string;
    if (unitPrice <= 0) {
        buyLine = `${itemName}: has no price set (cannot be bought until a value or custom price is set).`;
    } else if (mode === 0 || mode === 1) {
        buyLine = currency.unit
            ? `${itemName}: currently costs ${formatCurrencyAmount(unitPrice, currency)}.`
            : `${itemName} currently costs ${formatCurrencyAmount(unitPrice, currency)}.`;
    } else {
        const buyCount = slot.amount > 0 ? Math.min(mode, slot.amount) : mode;
        let total = 0;
        for (let i = 0; i < buyCount; i++) {
            total += computeShopBuyPrice(draft, slot, meta, i);
        }
        const suffix = slot.amount <= 0 ? " (currently out of stock)" : buyCount < mode ? ` (capped at stock ${slot.amount})` : "";
        buyLine = `Buy ${buyCount} × ${itemName}: ${formatCurrencyAmount(total, currency)}${suffix}.`;
    }

    const sellLine = sellPrice === null
        ? "You cannot sell to this shop."
        : `${itemName}: shop will buy for ${formatCurrencyAmount(sellPrice, currency)}.`;

    return { buyLine, sellLine };
}

export function validateShopDraft(
    draft: ShopDraft,
    customShops: readonly ShopJsonRow[],
    regularShops: readonly ShopJsonRow[],
): string[] {
    const problems: string[] = [];
    if (!Number.isInteger(draft.id) || draft.id < 0 || draft.id > 999999) {
        problems.push("Shop ID must be an integer between 0 and 999999.");
    }
    if (!draft.name.trim()) {
        problems.push("Shop name is required.");
    }
    if (draft.stock.length > MAX_SHOP_ITEMS) {
        problems.push(`Shop cannot exceed ${MAX_SHOP_ITEMS} items.`);
    }
    const otherList = draft.scope === "custom" ? regularShops : customShops;
    const otherMatch = otherList.find((row) => Number(row.id) === draft.id);
    if (otherMatch) {
        problems.push(`ID #${draft.id} is already used by "${otherMatch.name}" in ${draft.scope === "custom" ? "shops.json" : "custom-shops.json"}.`);
    }
    if (draft.isNew || (draft.previousId !== null && draft.previousId !== draft.id)) {
        const sameList = draft.scope === "custom" ? customShops : regularShops;
        const sameMatch = sameList.find((row) => Number(row.id) === draft.id);
        if (sameMatch) {
            problems.push(`ID #${draft.id} is already used by "${sameMatch.name}".`);
        }
    }
    for (let i = 0; i < draft.stock.length; i++) {
        const slot = draft.stock[i];
        if (!Number.isInteger(slot.id) || slot.id <= 0) {
            problems.push(`Slot #${i + 1} has an invalid item ID.`);
            break;
        }
        if (!Number.isInteger(slot.amount) || slot.amount < 0) {
            problems.push(`Slot #${i + 1} has a negative stock amount.`);
            break;
        }
    }
    return problems;
}
