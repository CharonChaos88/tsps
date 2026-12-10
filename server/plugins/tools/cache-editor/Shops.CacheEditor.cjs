"use strict";

// Canonical file store for the Shop Editor:
// - Custom shops:  server/data/definitions/custom-shops.json
// - Regular shops: server/data/definitions/shops.json
//
// Writes compact one-line-per-shop JSON arrays atomically, checks optimistic revision hashes,
// validates all fields against ShopDefinitionLoader / ShopManager semantics, and optionally
// reloads live shops when writing to the running server's definitions directory.

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const CustomFiles = require("./CustomFiles.CacheEditor.cjs");

const CUSTOM_SHOPS_FILE = "custom-shops.json";
const REGULAR_SHOPS_FILE = "shops.json";
const MAX_SHOP_ITEMS = 1000;
const MAX_SHOP_ID = 999999;
const MAX_INT32 = 2147483647;

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

const revisionOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

function fileNameFor(scope) {
  if (scope === "custom") return CUSTOM_SHOPS_FILE;
  if (scope === "regular") return REGULAR_SHOPS_FILE;
  throw httpError(`Shop scope must be "custom" or "regular", not "${scope}"`);
}

function shopsPath(root, scope) {
  return path.join(root, "data", "definitions", fileNameFor(scope));
}

function readShops(root, scope) {
  const file = shopsPath(root, scope);
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw httpError(`Invalid JSON in server/data/definitions/${fileNameFor(scope)}: ${error.message}`, 500);
  }
  if (!Array.isArray(parsed)) {
    throw httpError(`server/data/definitions/${fileNameFor(scope)} must contain an array`, 500);
  }
  return parsed;
}

function writeCompactJsonArrayAtomic(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  const body = rows.length
    ? `[\n${rows.map((row) => `  ${JSON.stringify(row)}`).join(",\n")}\n]\n`
    : "[]\n";
  try {
    fs.writeFileSync(temp, body, { flag: "wx" });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

const KNOWN_ITEM_CURRENCIES = [
  { key: "COINS", name: "Coins", itemId: 995, unit: "coins", kind: "item" },
  { key: "BLOOD_MONEY", name: "Blood money", itemId: 13307, unit: null, kind: "item" },
  { key: "TOKKUL", name: "Tokkul", itemId: 6529, unit: null, kind: "item" },
  { key: "TRADING STICKS", name: "Trading sticks", itemId: 6306, unit: "trade sticks", kind: "item" },
  { key: "MARK OF GRACE", name: "Mark of grace", itemId: 11849, unit: null, kind: "item" },
  { key: "GOLDEN NUGGET", name: "Golden nugget", itemId: 12012, unit: null, kind: "item" },
  { key: "STARDUST", name: "Stardust", itemId: 25527, unit: null, kind: "item" },
  { key: "UNIDENTIFIED MINERALS", name: "Unidentified minerals", itemId: 21341, unit: null, kind: "item" },
  { key: "HALLOWED MARK", name: "Hallowed mark", itemId: 24711, unit: null, kind: "item" },
  { key: "MOLCH PEARL", name: "Molch pearl", itemId: 22820, unit: null, kind: "item" },
  { key: "ABYSSAL PEARLS", name: "Abyssal pearls", itemId: 26792, unit: null, kind: "item" },
  { key: "CASTLE WARS TICKET", name: "Castle wars ticket", itemId: 4067, unit: null, kind: "item" },
  { key: "ARCHERY TICKET", name: "Archery ticket", itemId: 1464, unit: null, kind: "item" },
  { key: "BRIMHAVEN VOUCHER", name: "Brimhaven voucher", itemId: 29460, unit: null, kind: "item" },
  { key: "AGILITY ARENA TICKET", name: "Agility arena ticket", itemId: 2996, unit: null, kind: "item" },
  { key: "ECTO-TOKENS", name: "Ecto-token", itemId: 4278, unit: null, kind: "item" },
  { key: "MERMAID'S TEAR", name: "Mermaid's tear", itemId: 21655, unit: null, kind: "item" },
  { key: "PIECES OF EIGHT", name: "Pieces of eight", itemId: 8951, unit: null, kind: "item" },
  { key: "SPIRIT FLAKES", name: "Spirit flakes", itemId: 25588, unit: null, kind: "item" },
  { key: "ARCHAIC EMBLEM", name: "Archaic emblem", itemId: 12746, unit: null, kind: "item" },
  { key: "TERMITES", name: "Termites", itemId: 29398, unit: null, kind: "item" },
];

const KNOWN_POINT_CURRENCIES = [
  { key: "POINTS", name: "Shop points", itemId: null, unit: null, kind: "points" },
  { key: "BOUNTY HUNTER POINTS", name: "Bounty Hunter Points", itemId: null, unit: null, kind: "points" },
  { key: "DEADMAN POINTS", name: "Deadman Points", itemId: null, unit: null, kind: "points" },
  { key: "EVENT POINTS", name: "Event points", itemId: null, unit: null, kind: "points" },
  { key: "HONOUR POINTS", name: "Honour points", itemId: null, unit: null, kind: "points" },
  { key: "LAST MAN STANDING POINTS", name: "Last Man Standing Points", itemId: null, unit: null, kind: "points" },
  { key: "LEAGUE POINTS", name: "League Points", itemId: null, unit: null, kind: "points" },
  { key: "MAHOGANY HOMES POINTS", name: "Mahogany Homes Points", itemId: null, unit: null, kind: "points" },
  { key: "NMZ", name: "Nightmare Zone points", itemId: null, unit: null, kind: "points" },
  { key: "PVP ARENA POINTS", name: "PvP Arena Points", itemId: null, unit: null, kind: "points" },
  { key: "SPEEDRUN POINTS", name: "Speedrun Points", itemId: null, unit: null, kind: "points" },
  { key: "TITHE", name: "Tithe Farm points", itemId: null, unit: null, kind: "points" },
  { key: "VOLCANIC MINE POINTS", name: "Volcanic Mine points", itemId: null, unit: null, kind: "points" },
  { key: "ZEAL TOKENS", name: "Zeal Tokens", itemId: null, unit: null, kind: "points" },
];

function listCurrencies(root) {
  const byKey = new Map();
  for (const entry of [...KNOWN_ITEM_CURRENCIES, ...KNOWN_POINT_CURRENCIES]) {
    byKey.set(entry.key, { ...entry });
  }
  for (const scope of ["custom", "regular"]) {
    for (const shop of readShops(root, scope)) {
      if (typeof shop?.currency !== "string" || !shop.currency.trim()) continue;
      const key = shop.currency.trim().toUpperCase().replace(/\s+/g, " ");
      const normalizedKey = key === "BLOOD MONEY" ? "BLOOD_MONEY" : key;
      if (!byKey.has(normalizedKey)) {
        byKey.set(normalizedKey, { key: normalizedKey, name: shop.currency.trim(), itemId: null, unit: null, kind: "custom" });
      }
    }
  }
  return [...byKey.values()];
}

function snapshotScope(root, scope) {
  const shops = readShops(root, scope);
  return {
    scope,
    file: fileNameFor(scope),
    shops,
    revision: revisionOf(shops),
  };
}

function snapshotShops(root, scope = null) {
  if (scope === "custom" || scope === "regular") {
    return {
      ...snapshotScope(root, scope),
      currencies: listCurrencies(root),
    };
  }
  return {
    custom: snapshotScope(root, "custom"),
    regular: snapshotScope(root, "regular"),
    currencies: listCurrencies(root),
  };
}

function parseIdList(raw, maxCount = 500) {
  if (!raw) return [];
  const seen = new Set();
  const ids = [];
  for (const part of String(raw).split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const id = Number(trimmed);
    if (!Number.isInteger(id) || id < 0 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= maxCount) break;
  }
  return ids;
}

/**
 * Batch resolves item & NPC display names, values, and actions for the Shop Editor so an entire
 * shop stock grid and its keeper NPC bindings hydrate in one request.
 */
function lookupMetadata(core, root, { itemIds = [], npcIds = [] } = {}) {
  const items = {};
  const npcs = {};
  const customItemsById = new Map();
  const customNpcsById = new Map();
  try {
    for (const row of CustomFiles.readItems(root)) {
      if (Number.isInteger(row?.id)) customItemsById.set(row.id, row);
    }
  } catch { /* ignore unreadable custom-items.json */ }
  try {
    for (const row of CustomFiles.readNpcs(root)) {
      if (Number.isInteger(row?.id)) customNpcsById.set(row.id, row);
    }
  } catch { /* ignore unreadable custom-npcs.json */ }

  for (const rawId of itemIds) {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id < 0) continue;
    const customRow = customItemsById.get(id);
    const hasCache = core?.CacheDefinitions?.hasDefinition?.("item", id) === true;
    const cached = hasCache ? core.CacheDefinitions.getItem(id) : null;
    const def = core?.ItemDefinition?.forId?.(id) ?? null;
    const name = String(
      customRow?.objType?.name
      || def?.getName?.()
      || cached?.name
      || ""
    ).trim();
    const value = Number(
      customRow?.itemDef?.value
      ?? customRow?.objType?.price
      ?? def?.getValue?.()
      ?? cached?.price
      ?? 0
    ) || 0;
    const bloodMoneyValue = Number(def?.getBloodMoneyValue?.() ?? 0) || 0;
    items[id] = {
      id,
      name: name && name !== "null" ? name : `Item #${id}`,
      exists: Boolean(customRow || hasCache || (def && def.getName?.() && def.getName() !== "null")),
      value,
      bloodMoneyValue,
      stackable: Boolean(customRow?.itemDef?.stackable ?? def?.isStackable?.() ?? cached?.isStackable),
      tradeable: Boolean(customRow?.itemDef?.tradeable ?? def?.isTradeable?.() ?? cached?.isTradable),
      sellable: Boolean(customRow?.itemDef?.sellable ?? def?.isSellable?.() ?? true),
      custom: Boolean(customRow || core?.CacheDefinitions?.hasCustomDefinition?.("item", id)),
    };
  }

  for (const rawId of npcIds) {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id < 0) continue;
    const customRow = customNpcsById.get(id);
    const hasCache = core?.CacheDefinitions?.hasDefinition?.("npc", id) === true;
    const cached = hasCache ? core.CacheDefinitions.getNpc(id) : null;
    const def = core?.NpcDefinition?.forId?.(id) ?? null;
    const name = String(
      customRow?.npcType?.name
      || def?.getName?.()
      || cached?.name
      || ""
    ).trim();
    const rawActions = customRow?.npcType?.actions ?? cached?.actions ?? def?.getActions?.() ?? [];
    const actions = Array.from({ length: 5 }, (_, idx) => {
      const value = rawActions?.[idx];
      return typeof value === "string" && value.trim() && value !== "null" ? value.trim() : null;
    });
    npcs[id] = {
      id,
      name: name && name !== "null" ? name : `NPC #${id}`,
      exists: Boolean(customRow || hasCache || (def && def.getName?.() && def.getName() !== "null")),
      actions,
      custom: Boolean(customRow || core?.CacheDefinitions?.hasCustomDefinition?.("npc", id)),
    };
  }

  return { items, npcs };
}

function normalizeOptionalInt(value, field, min, max) {
  if (value === undefined || value === null || value === "") return undefined;
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw httpError(`${field} must be an integer between ${min} and ${max}`);
  }
  return num;
}

function normalizeCurrency(value) {
  if (value === undefined || value === null || value === "") return "COINS";
  if (typeof value !== "string") throw httpError("currency must be a string");
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) throw httpError("currency must be 1..64 characters");
  const upper = trimmed.toUpperCase().replace(/\s+/g, " ");
  return upper === "BLOOD MONEY" ? "BLOOD_MONEY" : upper;
}

function normalizeNpcInteractions(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw httpError("npcInteractions must be an array");
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw httpError("Each npcInteractions entry must be an object");
    }
    const optionSlot = Number(entry.optionSlot);
    if (!Number.isInteger(optionSlot) || optionSlot < 1 || optionSlot > 5) {
      throw httpError("npcInteractions[].optionSlot must be an integer 1..5");
    }
    if (!Array.isArray(entry.npcIds)) {
      throw httpError("npcInteractions[].npcIds must be an array");
    }
    const seen = new Set();
    const npcIds = [];
    for (const rawNpcId of entry.npcIds) {
      const npcId = Number(rawNpcId);
      if (!Number.isInteger(npcId) || npcId < 0 || npcId > MAX_SHOP_ID) {
        throw httpError(`Invalid NPC ID in npcInteractions: ${rawNpcId}`);
      }
      if (!seen.has(npcId)) {
        seen.add(npcId);
        npcIds.push(npcId);
      }
    }
    if (npcIds.length > 0) {
      out.push({ npcIds, optionSlot });
    }
  }
  return out;
}

function normalizeShopPayload(scope, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw httpError("Missing shop payload");
  }
  const id = Number(input.id);
  if (!Number.isInteger(id) || id < 0 || id > MAX_SHOP_ID) {
    throw httpError(`Shop id must be an integer 0..${MAX_SHOP_ID}`);
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 120) {
    throw httpError("Shop name is required (1..120 characters)");
  }

  const currency = normalizeCurrency(input.currency);
  const icon = normalizeOptionalInt(input.icon, "icon", 1, MAX_SHOP_ID);
  const requiresPresets = input.requiresPresets === true ? true : undefined;
  const generalStore = typeof input.generalStore === "boolean" ? input.generalStore : undefined;
  const buysNothing = input.buysNothing === true ? true : undefined;
  const sellsAt = normalizeOptionalInt(input.sellsAt, "sellsAt", 0, 100000);
  const buysAt = normalizeOptionalInt(input.buysAt, "buysAt", 0, 100000);
  const changePer = normalizeOptionalInt(input.changePer, "changePer", 0, 100000);
  const defaultRestockTicks = normalizeOptionalInt(input.defaultRestockTicks, "defaultRestockTicks", 1, 1000000);
  const defaultDestockTicks = normalizeOptionalInt(input.defaultDestockTicks, "defaultDestockTicks", 1, 1000000);
  const soldItemDestockTicks = normalizeOptionalInt(input.soldItemDestockTicks, "soldItemDestockTicks", 1, 1000000);

  if (!Array.isArray(input.originalStock)) {
    throw httpError("originalStock must be an array");
  }
  if (input.originalStock.length > MAX_SHOP_ITEMS) {
    throw httpError(`Shop cannot contain more than ${MAX_SHOP_ITEMS} items`);
  }

  // Merge any incoming prices map with per-entry prices (entry.price takes priority over stale map).
  const incomingPriceMap = new Map();
  if (input.prices && typeof input.prices === "object" && !Array.isArray(input.prices)) {
    for (const [rawItemId, rawPrice] of Object.entries(input.prices)) {
      const itemId = Number(rawItemId);
      const price = Number(rawPrice);
      if (Number.isInteger(itemId) && itemId > 0 && Number.isInteger(price) && price > 0 && price <= MAX_INT32) {
        incomingPriceMap.set(itemId, price);
      }
    }
  }

  const stock = [];
  const priceMapEntries = new Map();
  for (let index = 0; index < input.originalStock.length; index++) {
    const rawEntry = input.originalStock[index];
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      throw httpError(`originalStock[${index}] must be an object`);
    }
    const itemId = Number(rawEntry.id);
    if (!Number.isInteger(itemId) || itemId <= 0 || itemId > MAX_SHOP_ID) {
      throw httpError(`originalStock[${index}].id must be a positive integer`);
    }
    const amount = Number(rawEntry.amount);
    if (!Number.isInteger(amount) || amount < 0 || amount > MAX_INT32) {
      throw httpError(`originalStock[${index}].amount must be an integer 0..${MAX_INT32}`);
    }
    const restockTicks = normalizeOptionalInt(rawEntry.restockTicks, `originalStock[${index}].restockTicks`, 1, 1000000);
    const hasExplicitPrice = rawEntry.price !== undefined;
    const explicitPrice = normalizeOptionalInt(rawEntry.price, `originalStock[${index}].price`, 1, MAX_INT32);
    const resolvedPrice = hasExplicitPrice ? explicitPrice : incomingPriceMap.get(itemId);

    const row = { id: itemId, amount };
    if (restockTicks !== undefined) row.restockTicks = restockTicks;
    if (scope === "custom") {
      if (resolvedPrice !== undefined) priceMapEntries.set(itemId, resolvedPrice);
    } else if (resolvedPrice !== undefined) {
      row.price = resolvedPrice;
    }
    stock.push(row);
  }

  const npcInteractions = normalizeNpcInteractions(input.npcInteractions);

  const normalized = { id, name };
  if (scope === "custom" && icon !== undefined) normalized.icon = icon;
  if (scope === "custom" && requiresPresets) normalized.requiresPresets = true;
  if (currency !== "COINS" || scope === "regular") normalized.currency = currency;
  if (generalStore !== undefined) normalized.generalStore = generalStore;
  if (buysNothing) normalized.buysNothing = true;
  if (sellsAt !== undefined) normalized.sellsAt = sellsAt;
  if (buysAt !== undefined) normalized.buysAt = buysAt;
  if (changePer !== undefined) normalized.changePer = changePer;
  if (defaultRestockTicks !== undefined) normalized.defaultRestockTicks = defaultRestockTicks;
  if (defaultDestockTicks !== undefined) normalized.defaultDestockTicks = defaultDestockTicks;
  if (soldItemDestockTicks !== undefined) normalized.soldItemDestockTicks = soldItemDestockTicks;
  normalized.originalStock = stock;
  if (scope === "custom" && priceMapEntries.size > 0) {
    const sorted = [...priceMapEntries.entries()].sort((a, b) => a[0] - b[0]);
    normalized.prices = Object.fromEntries(sorted.map(([itemId, price]) => [String(itemId), price]));
  }
  if (npcInteractions !== undefined && (npcInteractions.length > 0 || scope === "regular")) {
    normalized.npcInteractions = npcInteractions;
  }
  return normalized;
}

function isLiveDefinitionsRoot(core, root) {
  const liveDir = core?.GameConstants?.DEFINITIONS_DIRECTORY;
  if (!liveDir || !root) return false;
  return path.resolve(root, "data", "definitions") === path.resolve(liveDir);
}

function reloadLiveShops(core, root) {
  if (!isLiveDefinitionsRoot(core, root)) return null;
  if (!core?.ShopDefinitionLoader || !core?.ShopManager) return null;
  try {
    new core.ShopDefinitionLoader().load();
    return core.ShopManager.reload();
  } catch (error) {
    console.warn(`[cache-editor] Shop live reload failed: ${error.message}`);
    return null;
  }
}

/**
 * Adds, updates, reorders, or removes a shop in `custom-shops.json` or `shops.json`.
 */
function saveShop(core, root, payload) {
  const scope = payload?.scope;
  fileNameFor(scope);
  const otherScope = scope === "custom" ? "regular" : "custom";

  const existing = readShops(root, scope);
  if (payload?.revision && payload.revision !== revisionOf(existing)) {
    throw httpError(`${fileNameFor(scope)} changed since it was loaded; reload before saving`, 409);
  }

  // Delete a shop by ID.
  if (payload?.removeId !== undefined) {
    const removeId = Number(payload.removeId);
    if (!Number.isInteger(removeId) || removeId < 0) throw httpError("Invalid removeId");
    const nextList = existing.filter((entry) => Number(entry?.id) !== removeId);
    if (nextList.length === existing.length) {
      throw httpError(`Shop #${removeId} was not found in ${fileNameFor(scope)}`, 404);
    }
    writeCompactJsonArrayAtomic(shopsPath(root, scope), nextList);
    const reloadedCount = reloadLiveShops(core, root);
    return {
      ...snapshotScope(root, scope),
      currencies: listCurrencies(root),
      removedId: removeId,
      reloadedCount,
    };
  }

  // Reorder shops (used for custom shops sidebar order in ::shops).
  if (Array.isArray(payload?.order)) {
    const orderIds = payload.order.map(Number);
    if (orderIds.length !== existing.length || new Set(orderIds).size !== existing.length) {
      throw httpError("order must contain every shop ID in the file exactly once");
    }
    const byId = new Map(existing.map((entry) => [Number(entry.id), entry]));
    const reordered = [];
    for (const id of orderIds) {
      const found = byId.get(id);
      if (!found) throw httpError(`Unknown shop ID ${id} in order`);
      reordered.push(found);
    }
    writeCompactJsonArrayAtomic(shopsPath(root, scope), reordered);
    const reloadedCount = reloadLiveShops(core, root);
    return {
      ...snapshotScope(root, scope),
      currencies: listCurrencies(root),
      reloadedCount,
    };
  }

  const normalized = normalizeShopPayload(scope, payload?.shop);
  const previousId = payload?.previousId !== undefined && payload?.previousId !== null
    ? Number(payload.previousId)
    : null;
  if (previousId !== null && (!Number.isInteger(previousId) || previousId < 0)) {
    throw httpError("Invalid previousId");
  }

  // Guard against colliding with a shop ID in the other file.
  const otherShops = readShops(root, otherScope);
  const otherCollision = otherShops.find((entry) => Number(entry?.id) === normalized.id);
  if (otherCollision) {
    throw httpError(
      `Shop ID ${normalized.id} is already used by "${otherCollision.name}" in ${fileNameFor(otherScope)}`,
      409
    );
  }

  // Guard against accidental overwrite when renaming an ID onto a different existing shop in the same file.
  if (previousId !== null && previousId !== normalized.id) {
    const sameCollision = existing.find((entry) => Number(entry?.id) === normalized.id);
    if (sameCollision) {
      throw httpError(
        `Shop ID ${normalized.id} is already used by "${sameCollision.name}" in ${fileNameFor(scope)}`,
        409
      );
    }
  }

  const matchId = previousId !== null ? previousId : normalized.id;
  const existingIndex = existing.findIndex((entry) => Number(entry?.id) === matchId);
  const nextList = [...existing];
  if (existingIndex >= 0) {
    nextList[existingIndex] = normalized;
  } else {
    nextList.push(normalized);
  }

  writeCompactJsonArrayAtomic(shopsPath(root, scope), nextList);
  const reloadedCount = reloadLiveShops(core, root);
  return {
    ...snapshotScope(root, scope),
    currencies: listCurrencies(root),
    saved: normalized,
    reloadedCount,
  };
}

module.exports = {
  CUSTOM_SHOPS_FILE,
  REGULAR_SHOPS_FILE,
  MAX_SHOP_ITEMS,
  KNOWN_ITEM_CURRENCIES,
  KNOWN_POINT_CURRENCIES,
  shopsPath,
  readShops,
  snapshotScope,
  snapshotShops,
  listCurrencies,
  parseIdList,
  lookupMetadata,
  normalizeShopPayload,
  saveShop,
  reloadLiveShops,
  revisionOf,
};
