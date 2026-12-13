"use strict";

// Canonical store for the NPC Drop Editor (both Custom NPCs and Regular OSRS NPCs).
//
// Reads stock tables from `npc-drops.json`, `npc-drop-subtables.json`, and `npc-drop-overrides.json`,
// and writes ALL edits strictly to `server/data/definitions/npc-drops-custom.json` so generated
// Wiki dump files are never hand-modified.

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const CustomFiles = require("./CustomFiles.CacheEditor.cjs");
const ShopsStore = require("./Shops.CacheEditor.cjs");
const Inspect = require("./Inspect.CacheEditor");

const DROPS_FILE = "npc-drops.json";
const SUBTABLES_FILE = "npc-drop-subtables.json";
const OVERRIDES_FILE = "npc-drop-overrides.json";
const CUSTOM_DROPS_FILE = "npc-drops-custom.json";
const MAX_STACK = 2147483647;
const MAX_ENTRIES_PER_LIST = 500;
const NPC_BOSS_PARAM = 1361;

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

const revisionOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Mtime-keyed cache for large read-only dump files (`npc-drops.json` is ~6 MB).
const jsonFileCache = new Map();

function readCachedJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  const stat = fs.statSync(file);
  const cached = jsonFileCache.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.data;
  }
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  jsonFileCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, data: parsed });
  return parsed;
}

function defsDir(root) {
  return path.join(root, "data", "definitions");
}

function customDropsPath(root) {
  return path.join(defsDir(root), CUSTOM_DROPS_FILE);
}

function readDump(root) {
  const data = readCachedJson(path.join(defsDir(root), DROPS_FILE), null);
  return {
    tables: data?.tables && typeof data.tables === "object" ? data.tables : {},
    npcs: data?.npcs && typeof data.npcs === "object" ? data.npcs : {},
  };
}

function readSubtables(root) {
  return readCachedJson(path.join(defsDir(root), SUBTABLES_FILE), {}) || {};
}

function readOverrides(root) {
  return readCachedJson(path.join(defsDir(root), OVERRIDES_FILE), {}) || {};
}

function readCustomDrops(root) {
  const file = customDropsPath(root);
  if (!fs.existsSync(file)) return { tables: {}, npcs: {}, bossNpcs: {} };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw httpError(`Invalid JSON in server/data/definitions/${CUSTOM_DROPS_FILE}: ${error.message}`, 500);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw httpError(`Invalid root object in server/data/definitions/${CUSTOM_DROPS_FILE}`, 500);
  }
  return {
    ...parsed,
    tables: parsed.tables && typeof parsed.tables === "object" && !Array.isArray(parsed.tables) ? { ...parsed.tables } : {},
    npcs: parsed.npcs && typeof parsed.npcs === "object" && !Array.isArray(parsed.npcs) ? { ...parsed.npcs } : {},
    bossNpcs: parsed.bossNpcs && typeof parsed.bossNpcs === "object" && !Array.isArray(parsed.bossNpcs) ? { ...parsed.bossNpcs } : {},
  };
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function isCacheBoss(core, npcId) {
  try {
    const npc = core?.CacheDefinitions?.getNpc?.(npcId);
    const params = npc?.params;
    if (params && typeof params.get === "function") return params.get(NPC_BOSS_PARAM) === 1;
    if (params && typeof params === "object") return params[NPC_BOSS_PARAM] === 1 || params[String(NPC_BOSS_PARAM)] === 1;
  } catch { /* ignore */ }
  return false;
}

function npcInfo(core, root, npcId, customNpcsById = null) {
  const customMap = customNpcsById ?? new Map(CustomFiles.readNpcs(root).map((row) => [Number(row.id), row]));
  const customRow = customMap.get(npcId);
  const hasCache = core?.CacheDefinitions?.hasDefinition?.("npc", npcId) === true;
  const cached = hasCache ? core.CacheDefinitions.getNpc(npcId) : null;
  const def = core?.NpcDefinition?.forId?.(npcId) ?? null;
  const name = String(
    customRow?.npcType?.name
    || def?.getName?.()
    || cached?.name
    || ""
  ).trim();
  const combatLevel = Number(
    customRow?.npcType?.combatLevel
    ?? def?.getCombatLevel?.()
    ?? cached?.combatLevel
    ?? 0
  ) || 0;
  const hitpoints = Number(
    customRow?.npcType?.hitpoints
    ?? def?.getHitpoints?.()
    ?? cached?.hitpoints
    ?? 0
  ) || 0;
  return {
    id: npcId,
    name: name && name !== "null" ? name : `NPC #${npcId}`,
    combatLevel,
    hitpoints,
    custom: Boolean(customRow || core?.CacheDefinitions?.hasCustomDefinition?.("npc", npcId)),
    exists: Boolean(customRow || hasCache || (def && def.getName?.() && def.getName() !== "null")),
  };
}

/** Collects visual model + animation metadata so the Drop Editor can showcase the NPC in 3D. */
function npcPreviewMeta(core, root, npcId, customNpcsById = null) {
  const customMap = customNpcsById ?? new Map(CustomFiles.readNpcs(root).map((row) => [Number(row.id), row]));
  const customRow = customMap.get(npcId) ?? null;
  const hasCache = core?.CacheDefinitions?.hasDefinition?.("npc", npcId) === true;
  const cached = hasCache ? core.CacheDefinitions.getNpc(npcId) : null;
  const baseCached = (!cached && Number.isInteger(customRow?.baseNpcId) && core?.CacheDefinitions?.hasDefinition?.("npc", customRow.baseNpcId))
    ? core.CacheDefinitions.getNpc(customRow.baseNpcId)
    : null;
  const visual = customRow?.npcType ?? cached ?? baseCached ?? {};
  const fallbackVisual = cached ?? baseCached ?? {};
  const def = core?.NpcDefinition?.forId?.(npcId) ?? null;
  const combatDoc = CustomFiles.readNpcCombatDefs(root);
  const combatRow = combatDoc?.npcs?.[String(npcId)] ?? null;

  const seq = (...candidates) => {
    for (const candidate of candidates) {
      const n = Number(candidate);
      if (Number.isInteger(n) && n >= 0) return n;
    }
    return -1;
  };
  const intArray = (primary, fallback) => {
    const src = Array.isArray(primary) ? primary : Array.isArray(fallback) ? fallback : [];
    return src.map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  };

  return {
    modelIds: intArray(visual.modelIds, fallbackVisual.modelIds),
    recolorFrom: intArray(visual.recolorFrom, fallbackVisual.recolorFrom),
    recolorTo: intArray(visual.recolorTo, fallbackVisual.recolorTo),
    retextureFrom: intArray(visual.retextureFrom, fallbackVisual.retextureFrom),
    retextureTo: intArray(visual.retextureTo, fallbackVisual.retextureTo),
    ambient: Number.isInteger(visual.ambient) ? visual.ambient : (Number.isInteger(fallbackVisual.ambient) ? fallbackVisual.ambient : 0),
    contrast: Number.isInteger(visual.contrast) ? visual.contrast : (Number.isInteger(fallbackVisual.contrast) ? fallbackVisual.contrast : 0),
    widthScale: Number.isInteger(visual.widthScale) ? visual.widthScale : (Number.isInteger(fallbackVisual.widthScale) ? fallbackVisual.widthScale : 128),
    heightScale: Number.isInteger(visual.heightScale) ? visual.heightScale : (Number.isInteger(fallbackVisual.heightScale) ? fallbackVisual.heightScale : 128),
    ...(customRow?.models && Object.keys(customRow.models).length > 0 ? { models: customRow.models } : {}),
    animations: {
      idle: seq(visual.idleSeqId, fallbackVisual.idleSeqId),
      walk: seq(visual.walkSeqId, fallbackVisual.walkSeqId),
      run: seq(visual.runSeqId, fallbackVisual.runSeqId),
      attack: seq(customRow?.npcDef?.attackAnim, combatRow?.anims?.attack, def?.getAttackAnim?.()),
      block: seq(customRow?.npcDef?.blockAnim, combatRow?.anims?.block, def?.getDefenceAnim?.()),
      death: seq(customRow?.npcDef?.deathAnim, combatRow?.anims?.death, def?.getDeathAnim?.()),
    },
  };
}

/** Resolves effective table IDs for an NPC across dump + overrides + custom. */
function effectiveTableIdsForNpc(dump, overrides, custom, npcId) {
  const key = String(npcId);
  if (Object.prototype.hasOwnProperty.call(custom.npcs ?? {}, key)) {
    const mapping = custom.npcs[key];
    return Array.isArray(mapping?.tables) ? mapping.tables.filter((t) => typeof t === "string" && t.trim()) : [];
  }
  if (overrides.removeNpcs && Object.prototype.hasOwnProperty.call(overrides.removeNpcs, key)) {
    return [];
  }
  const tables = [...(Array.isArray(dump.npcs[key]?.tables) ? dump.npcs[key].tables : [])];
  const added = overrides.addNpcs?.[key]?.tables;
  if (Array.isArray(added)) {
    for (const ref of added) {
      if (!tables.includes(ref)) tables.push(ref);
    }
  }
  return tables;
}

/** Resolves a single table by tableId, applying custom replacement/edits and repo overrides. */
function resolveTable(dump, overrides, custom, tableId) {
  const customEdit = custom.tables?.[tableId];
  let table = null;
  if (customEdit?.replacement && typeof customEdit.replacement === "object" && !Array.isArray(customEdit.replacement)) {
    table = structuredClone(customEdit.replacement);
  } else if (dump.tables[tableId]) {
    table = structuredClone(dump.tables[tableId]);
    if (customEdit && typeof customEdit === "object") {
      for (const [key, patch] of Object.entries(customEdit.setEntries ?? {})) {
        const match = /^(entries|tertiary):(\d+)$/.exec(key);
        const entry = match ? table[match[1]]?.[Number(match[2])] : undefined;
        if (!entry) continue;
        if (Number.isFinite(patch.weight) && patch.weight > 0) entry.weight = patch.weight;
        if (Number.isFinite(patch.out_of) && patch.out_of > 0) entry.out_of = patch.out_of;
        if (Number.isFinite(entry.weight) && entry.out_of > 0) entry.rarity = entry.weight / entry.out_of;
        if (Array.isArray(patch.quantity) && patch.quantity.length === 2) entry.quantity = patch.quantity;
      }
      for (const field of ["entries", "tertiary"]) {
        const removed = new Set((customEdit.removeEntries ?? []).filter((r) => r?.field === field).map((r) => r.index));
        if (removed.size > 0 && Array.isArray(table[field])) {
          table[field] = table[field].filter((_row, idx) => !removed.has(idx));
        }
      }
      for (const [key, field] of [["addEntries", "entries"], ["addTertiary", "tertiary"]]) {
        for (const entry of customEdit[key] ?? []) {
          table[field] ??= [];
          if (!table[field].some((existing) => existing.item_id === entry.item_id)) table[field].push(structuredClone(entry));
        }
      }
    }
  }
  if (!table) return null;

  // Apply repo overrides only when not already customized via full replacement (or append missing entries).
  const repoOverride = overrides.tables?.[tableId];
  if (repoOverride && !customEdit?.replacement) {
    for (const [key, field] of [["addEntries", "entries"], ["addTertiary", "tertiary"]]) {
      for (const entry of repoOverride[key] ?? []) {
        table[field] ??= [];
        if (!table[field].some((existing) => existing.item_id === entry.item_id)) table[field].push(structuredClone(entry));
      }
    }
    const removedSections = new Set(repoOverride.removeSections ?? []);
    if (removedSections.size > 0) {
      for (const field of ["entries", "tertiary"]) {
        if (Array.isArray(table[field])) {
          table[field] = table[field].filter((entry) => !removedSections.has(entry.section));
        }
      }
    }
  }

  table.table_id = table.table_id || tableId;
  table.entries = Array.isArray(table.entries) ? table.entries : [];
  table.tertiary = Array.isArray(table.tertiary) ? table.tertiary : [];
  return table;
}

function summarizeSharedTables(root) {
  const raw = readSubtables(root);
  const out = [];
  for (const [key, table] of Object.entries(raw)) {
    if (!table || typeof table !== "object") continue;
    const rawEntries = Array.isArray(table.entries)
      ? table.entries
      : Array.isArray(table.categories)
        ? table.categories.flatMap((c) => (Array.isArray(c.entries) ? c.entries : []))
        : [];
    const items = [];
    for (const row of rawEntries) {
      if (Number.isInteger(row?.item_id)) {
        const qtyMatch = /^(\d+)(?:\s*[-–]\s*(\d+))?/.exec(String(row.quantity_raw ?? "1").trim());
        const min = qtyMatch ? Number(qtyMatch[1]) : 1;
        const max = qtyMatch && qtyMatch[2] ? Number(qtyMatch[2]) : min;
        const rarityMatch = /^(\d+)\s*\/\s*(\d+)$/.exec(String(row.rarity_raw ?? "").trim());
        items.push({
          itemId: row.item_id,
          name: String(row.name ?? `Item #${row.item_id}`),
          quantity: [min, max],
          noted: /\(noted\)/i.test(String(row.quantity_raw ?? "")),
          weight: rarityMatch ? Number(rarityMatch[1]) : 1,
          outOf: rarityMatch ? Number(rarityMatch[2]) : Math.max(1, rawEntries.length),
        });
      }
    }
    out.push({
      key,
      label: String(table.wiki_label || table.name || key),
      entryCount: rawEntries.length,
      items: items.slice(0, 40),
    });
  }
  out.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

function countDrops(table) {
  if (!table) return 0;
  return (Array.isArray(table.entries) ? table.entries.length : 0)
    + (Array.isArray(table.tertiary) ? table.tertiary.length : 0);
}

/** Builds the sidebar index: all Custom NPCs, all customized Regular NPCs, and shared subtables. */
function snapshotIndex(core, root) {
  const dump = readDump(root);
  const overrides = readOverrides(root);
  const custom = readCustomDrops(root);
  const customNpcsList = CustomFiles.readNpcs(root);
  const customNpcIds = new Set(customNpcsList.map((row) => Number(row.id)));
  const customNpcsById = new Map(customNpcsList.map((row) => [Number(row.id), row]));

  const customNpcs = customNpcsList.map((row) => {
    const id = Number(row.id);
    const info = npcInfo(core, root, id, customNpcsById);
    const tableIds = effectiveTableIdsForNpc(dump, overrides, custom, id);
    const tableId = tableIds[0] ?? null;
    const table = tableId ? resolveTable(dump, overrides, custom, tableId) : null;
    return {
      ...info,
      hasDrops: Boolean(table && countDrops(table) > 0),
      tableId,
      dropCount: countDrops(table),
      isCustomized: Boolean(tableId && (custom.tables?.[tableId] || custom.npcs?.[String(id)])),
      boss: Boolean(custom.bossNpcs?.[String(id)] || overrides.bossNpcs?.[String(id)] || isCacheBoss(core, id)),
    };
  });

  // Collect every regular NPC customized either directly via `custom.npcs` or via a customized table in `custom.tables`.
  const editedRegularMap = new Map();
  const customizedTableIds = new Set(Object.keys(custom.tables ?? {}));
  for (const [rawId, mapping] of Object.entries(custom.npcs ?? {})) {
    const id = Number(rawId);
    if (!Number.isInteger(id) || customNpcIds.has(id)) continue;
    const tableId = Array.isArray(mapping?.tables) ? mapping.tables[0] ?? null : null;
    const table = tableId ? resolveTable(dump, overrides, custom, tableId) : null;
    const info = npcInfo(core, root, id, customNpcsById);
    editedRegularMap.set(id, {
      ...info,
      hasDrops: Boolean(table && countDrops(table) > 0),
      tableId,
      dropCount: countDrops(table),
      isCustomized: true,
      boss: Boolean(custom.bossNpcs?.[rawId] || overrides.bossNpcs?.[rawId] || isCacheBoss(core, id)),
    });
  }
  if (customizedTableIds.size > 0) {
    for (const [rawId, npcEntry] of Object.entries(dump.npcs)) {
      const id = Number(rawId);
      if (!Number.isInteger(id) || customNpcIds.has(id) || editedRegularMap.has(id)) continue;
      const matchedTable = (npcEntry?.tables ?? []).find((t) => customizedTableIds.has(t));
      if (!matchedTable) continue;
      const table = resolveTable(dump, overrides, custom, matchedTable);
      const info = npcInfo(core, root, id, customNpcsById);
      editedRegularMap.set(id, {
        ...info,
        hasDrops: Boolean(table && countDrops(table) > 0),
        tableId: matchedTable,
        dropCount: countDrops(table),
        isCustomized: true,
        boss: Boolean(custom.bossNpcs?.[rawId] || overrides.bossNpcs?.[rawId] || isCacheBoss(core, id)),
      });
    }
  }

  // Also include a curated starter list of popular/searchable regular NPCs from the dump so the Regular tab is immediately rich.
  const regularSample = [];
  const seenRegular = new Set();
  for (const [rawId, npcEntry] of Object.entries(dump.npcs)) {
    if (regularSample.length >= 80) break;
    const id = Number(rawId);
    if (!Number.isInteger(id) || customNpcIds.has(id)) continue;
    const tableId = npcEntry?.tables?.[0];
    if (!tableId || seenRegular.has(tableId)) continue;
    seenRegular.add(tableId);
    const table = resolveTable(dump, overrides, custom, tableId);
    const info = npcInfo(core, root, id, customNpcsById);
    regularSample.push({
      ...info,
      name: info.name || String(npcEntry.name || `NPC #${id}`),
      hasDrops: Boolean(table && countDrops(table) > 0),
      tableId,
      dropCount: countDrops(table),
      isCustomized: Boolean(customizedTableIds.has(tableId) || custom.npcs?.[rawId]),
      boss: Boolean(custom.bossNpcs?.[rawId] || overrides.bossNpcs?.[rawId] || isCacheBoss(core, id)),
    });
  }

  return {
    file: CUSTOM_DROPS_FILE,
    revision: revisionOf(custom),
    customNpcs,
    editedRegularNpcs: [...editedRegularMap.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id),
    regularSample,
    sharedTables: summarizeSharedTables(root),
    totalRegularNpcs: Object.keys(dump.npcs).length,
    totalRegularTables: Object.keys(dump.tables).length,
  };
}

/** Searches regular or custom NPCs by name, ID, or drop table ID. */
function searchNpcs(core, root, { q = "", scope = "regular", limit = 40 } = {}) {
  const dump = readDump(root);
  const overrides = readOverrides(root);
  const custom = readCustomDrops(root);
  const customNpcsList = CustomFiles.readNpcs(root);
  const customNpcsById = new Map(customNpcsList.map((row) => [Number(row.id), row]));
  const needle = String(q ?? "").trim().toLowerCase();
  const numeric = /^\d+$/.test(needle) ? Number(needle) : null;
  const maxResults = Math.min(100, Math.max(1, Number(limit) || 40));

  if (scope === "custom") {
    const hits = customNpcsList
      .filter((row) => {
        if (!needle) return true;
        const name = String(row.npcType?.name ?? "").toLowerCase();
        return (numeric !== null && Number(row.id) === numeric) || name.includes(needle) || String(row.id).includes(needle);
      })
      .slice(0, maxResults)
      .map((row) => {
        const id = Number(row.id);
        const info = npcInfo(core, root, id, customNpcsById);
        const tableId = effectiveTableIdsForNpc(dump, overrides, custom, id)[0] ?? null;
        const table = tableId ? resolveTable(dump, overrides, custom, tableId) : null;
        return {
          ...info,
          hasDrops: Boolean(table && countDrops(table) > 0),
          tableId,
          dropCount: countDrops(table),
          isCustomized: Boolean(tableId && (custom.tables?.[tableId] || custom.npcs?.[String(id)])),
        };
      });
    return { hits };
  }

  const hitsById = new Map();
  const addHit = (id) => {
    if (hitsById.has(id) || customNpcsById.has(id)) return;
    const info = npcInfo(core, root, id, customNpcsById);
    const tableIds = effectiveTableIdsForNpc(dump, overrides, custom, id);
    const tableId = tableIds[0] ?? null;
    const table = tableId ? resolveTable(dump, overrides, custom, tableId) : null;
    hitsById.set(id, {
      ...info,
      hasDrops: Boolean(table && countDrops(table) > 0),
      tableId,
      dropCount: countDrops(table),
      isCustomized: Boolean((tableId && custom.tables?.[tableId]) || custom.npcs?.[String(id)]),
      boss: Boolean(custom.bossNpcs?.[String(id)] || overrides.bossNpcs?.[String(id)] || isCacheBoss(core, id)),
    });
  };

  // 1. Direct ID lookup (works for ANY regular NPC, even ones without a dump table yet!)
  if (numeric !== null) {
    if (dump.npcs[String(numeric)] || core?.CacheDefinitions?.hasDefinition?.("npc", numeric)) {
      addHit(numeric);
    }
  }

  // 2. Match NPCs in `npc-drops.json` (preferring NPCs with drop tables!)
  if (needle) {
    for (const [rawId, entry] of Object.entries(dump.npcs)) {
      if (hitsById.size >= maxResults) break;
      const id = Number(rawId);
      const name = String(entry?.name ?? "").toLowerCase();
      const tables = Array.isArray(entry?.tables) ? entry.tables : [];
      if (
        (numeric !== null && id === numeric)
        || name.includes(needle)
        || rawId.includes(needle)
        || tables.some((t) => t.toLowerCase().includes(needle))
      ) {
        addHit(id);
      }
    }
    // 3. Fill remaining slots from cache NPC search so regular NPCs without drops yet can also be given drop tables!
    if (hitsById.size < maxResults && core) {
      try {
        const cacheHits = Inspect.search(core, { kind: "npc", text: needle, limit: maxResults });
        for (const hit of cacheHits) {
          if (hitsById.size >= maxResults) break;
          if (Number.isInteger(hit.id)) addHit(hit.id);
        }
      } catch { /* ignore */ }
    }
  }

  const hits = [...hitsById.values()].sort((a, b) => {
    if (numeric !== null) {
      if (a.id === numeric && b.id !== numeric) return -1;
      if (b.id === numeric && a.id !== numeric) return 1;
    }
    if (a.hasDrops !== b.hasDrops) return a.hasDrops ? -1 : 1;
    return a.name.localeCompare(b.name) || a.id - b.id;
  });

  return { hits: hits.slice(0, maxResults) };
}

/** Loads the full resolved drop table, item metadata, and shared-NPC info for a single NPC. */
function getNpcDrops(core, root, npcId, requestedTableId = null) {
  const id = Number(npcId);
  if (!Number.isInteger(id) || id < 0) throw httpError("npcId must be a non-negative integer");

  const dump = readDump(root);
  const overrides = readOverrides(root);
  const custom = readCustomDrops(root);
  const customNpcsList = CustomFiles.readNpcs(root);
  const customNpcsById = new Map(customNpcsList.map((row) => [Number(row.id), row]));

  const info = npcInfo(core, root, id, customNpcsById);
  const availableTableIds = effectiveTableIdsForNpc(dump, overrides, custom, id);
  const defaultTableIds = Array.isArray(dump.npcs[String(id)]?.tables) ? dump.npcs[String(id)].tables : [];
  const activeTableId = (requestedTableId && availableTableIds.includes(requestedTableId))
    ? requestedTableId
    : (availableTableIds[0] ?? (info.custom ? `custom_npc_${id}` : `npc_${id}`));

  const table = resolveTable(dump, overrides, custom, activeTableId);

  // Find all NPCs sharing `activeTableId` so the editor can warn & offer "Detach as NPC-only table".
  const sharedByNpcs = [];
  if (activeTableId) {
    const seen = new Set([id]);
    for (const [rawOtherId, entry] of Object.entries(dump.npcs)) {
      const otherId = Number(rawOtherId);
      if (seen.has(otherId)) continue;
      if (custom.npcs?.[rawOtherId]) continue;
      if ((entry?.tables ?? []).includes(activeTableId)) {
        seen.add(otherId);
        sharedByNpcs.push({ id: otherId, name: String(entry?.name || `NPC #${otherId}`) });
        if (sharedByNpcs.length >= 25) break;
      }
    }
    for (const [rawOtherId, mapping] of Object.entries(custom.npcs ?? {})) {
      const otherId = Number(rawOtherId);
      if (seen.has(otherId)) continue;
      if ((mapping?.tables ?? []).includes(activeTableId)) {
        seen.add(otherId);
        sharedByNpcs.push({ id: otherId, name: String(mapping?.name || `NPC #${otherId}`) });
      }
    }
  }

  // Batch hydrate item metadata for every item on the active table.
  const itemIds = new Set();
  for (const list of [table?.entries ?? [], table?.tertiary ?? []]) {
    for (const row of list) {
      if (Number.isInteger(row?.item_id) && row.item_id > 0) itemIds.add(row.item_id);
      for (const bonus of row?.bonus_drops ?? []) {
        if (Number.isInteger(bonus?.item_id) && bonus.item_id > 0) itemIds.add(bonus.item_id);
      }
    }
  }
  const { items } = ShopsStore.lookupMetadata(core, root, { itemIds: [...itemIds], npcIds: [] });

  const hasDefaultTable = Boolean(defaultTableIds.length > 0 || dump.tables[activeTableId]);
  const isCustomized = Boolean(custom.tables?.[activeTableId] || custom.npcs?.[String(id)] || custom.bossNpcs?.[String(id)]);
  const boss = Boolean(custom.bossNpcs?.[String(id)] || overrides.bossNpcs?.[String(id)] || isCacheBoss(core, id));
  const preview = npcPreviewMeta(core, root, id, customNpcsById);

  return {
    revision: revisionOf(custom),
    npc: { ...info, boss },
    preview,
    tableId: activeTableId,
    availableTables: availableTableIds.map((tid) => ({
      tableId: tid,
      label: String(resolveTable(dump, overrides, custom, tid)?.table_name || resolveTable(dump, overrides, custom, tid)?.label || tid),
    })),
    table,
    hasDefaultTable,
    isCustomized,
    sharedByNpcs,
    items,
  };
}

function normalizeDropEntry(raw, index, listName) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw httpError(`${listName}[${index}] must be an object`);
  }
  const entry = {};

  if (raw.nothing === true) {
    entry.nothing = true;
    entry.name = String(raw.name || "Nothing").trim() || "Nothing";
  } else if (typeof raw.shared_table === "string" && raw.shared_table.trim()) {
    entry.shared_table = raw.shared_table.trim();
    entry.name = String(raw.name || entry.shared_table).trim();
  } else {
    const itemId = Number(raw.item_id);
    if (!Number.isInteger(itemId) || itemId <= 0 || itemId > 999999) {
      throw httpError(`${listName}[${index}].item_id must be a positive integer`);
    }
    entry.item_id = itemId;
    entry.name = String(raw.name || `Item #${itemId}`).trim();
    const rawQty = Array.isArray(raw.quantity) ? raw.quantity : [1, 1];
    const min = Number(rawQty[0]);
    const max = Number(rawQty[1] ?? rawQty[0]);
    if (!Number.isInteger(min) || min < 1 || !Number.isInteger(max) || max < min || max > MAX_STACK) {
      throw httpError(`${listName}[${index}].quantity must be [min, max] with 1 <= min <= max <= ${MAX_STACK}`);
    }
    entry.quantity = [min, max];
    if (raw.noted === true) entry.noted = true;
  }

  if (listName === "entries" && raw.always === true) {
    entry.always = true;
    entry.rarity_raw = "Always";
    entry.section = String(raw.section || "100%").trim() || "100%";
  } else {
    const weight = Number(raw.weight);
    const outOf = Number(raw.out_of);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 10_000_000) {
      throw httpError(`${listName}[${index}].weight must be a positive number`);
    }
    if (!Number.isFinite(outOf) || outOf <= 0 || outOf > 100_000_000) {
      throw httpError(`${listName}[${index}].out_of must be a positive number`);
    }
    entry.weight = Math.round(weight * 10000) / 10000;
    entry.out_of = Math.round(outOf * 10000) / 10000;
    entry.rarity = entry.weight / entry.out_of;
    if (listName === "entries") {
      if (raw.pre_roll === true) entry.pre_roll = true;
      else if (raw.separate_roll === true) entry.separate_roll = true;
      if (raw.once_per_kill === true) entry.once_per_kill = true;
    }
    if (typeof raw.section === "string" && raw.section.trim()) {
      entry.section = raw.section.trim().slice(0, 64);
    }
  }

  if (Array.isArray(raw.notes) && raw.notes.length > 0) {
    const cleanNotes = raw.notes.map((n) => String(n).trim()).filter(Boolean).slice(0, 8);
    if (cleanNotes.length > 0) entry.notes = cleanNotes;
  }

  return entry;
}

function normalizeDropTable(tableId, raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw httpError("Missing drop table payload");
  }
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  const tertiary = Array.isArray(raw.tertiary) ? raw.tertiary : [];
  if (entries.length > MAX_ENTRIES_PER_LIST || tertiary.length > MAX_ENTRIES_PER_LIST) {
    throw httpError(`Drop lists cannot exceed ${MAX_ENTRIES_PER_LIST} rows`);
  }

  const normalizedEntries = entries.map((row, idx) => normalizeDropEntry(row, idx, "entries"));
  const normalizedTertiary = tertiary.map((row, idx) => normalizeDropEntry(row, idx, "tertiary"));

  const mainWeightSum = normalizedEntries
    .filter((e) => !e.always && !e.pre_roll && !e.separate_roll)
    .reduce((sum, e) => sum + (Number(e.weight) || 0), 0);

  let mainMaxRoll = Number(raw.main_max_roll);
  if (!Number.isFinite(mainMaxRoll) || mainMaxRoll <= 0) {
    mainMaxRoll = mainWeightSum > 0 ? Math.ceil(mainWeightSum) : 128;
  }
  mainMaxRoll = Math.max(1, Math.min(100_000_000, Math.round(mainMaxRoll)));

  const rolls = raw.rolls !== undefined && raw.rolls !== null && raw.rolls !== ""
    ? Number(raw.rolls)
    : 1;
  if (!Number.isInteger(rolls) || rolls < 1 || rolls > 20) {
    throw httpError("rolls must be an integer between 1 and 20");
  }

  const out = {
    table_id: tableId,
    label: String(raw.label || "Drops").trim() || "Drops",
    table_name: String(raw.table_name || `${tableId} Drops`).trim(),
    main_max_roll: mainMaxRoll,
    ...(rolls !== 1 ? { rolls } : {}),
    entries: normalizedEntries,
    tertiary: normalizedTertiary,
  };
  return out;
}

function cleanCustomDropsDoc(custom) {
  const out = {};
  if (custom.tables && Object.keys(custom.tables).length > 0) out.tables = custom.tables;
  if (custom.npcs && Object.keys(custom.npcs).length > 0) out.npcs = custom.npcs;
  if (custom.bossNpcs && Object.keys(custom.bossNpcs).length > 0) out.bossNpcs = custom.bossNpcs;
  return out;
}

/** Saves or resets an NPC's drop table in `server/data/definitions/npc-drops-custom.json`. */
function saveNpcDrops(core, root, payload) {
  const dump = readDump(root);
  const overrides = readOverrides(root);
  const custom = readCustomDrops(root);

  if (payload?.revision && payload.revision !== revisionOf(custom)) {
    throw httpError(`${CUSTOM_DROPS_FILE} changed since it was loaded; reload before saving`, 409);
  }

  const npcId = Number(payload?.npcId);
  if (!Number.isInteger(npcId) || npcId < 0) {
    throw httpError("npcId must be a non-negative integer");
  }
  const npcKey = String(npcId);
  const info = npcInfo(core, root, npcId);
  const defaultTables = Array.isArray(dump.npcs[npcKey]?.tables) ? dump.npcs[npcKey].tables : [];

  // Reset to stock OSRS default (or remove custom drop table for custom NPCs).
  if (payload?.reset === true) {
    const requestedTableId = typeof payload?.tableId === "string" && payload.tableId.trim()
      ? payload.tableId.trim()
      : (effectiveTableIdsForNpc(dump, overrides, custom, npcId)[0] ?? null);
    if (requestedTableId && custom.tables[requestedTableId]) {
      delete custom.tables[requestedTableId];
    }
    if (custom.npcs[npcKey]) {
      const mapped = custom.npcs[npcKey].tables ?? [];
      for (const tid of mapped) {
        if (!dump.tables[tid] && custom.tables[tid]) delete custom.tables[tid];
      }
      delete custom.npcs[npcKey];
    }
    if (custom.bossNpcs[npcKey]) delete custom.bossNpcs[npcKey];
    writeJsonAtomic(customDropsPath(root), cleanCustomDropsDoc(custom));
    return {
      ...getNpcDrops(core, root, npcId),
      index: snapshotIndex(core, root),
      reset: true,
    };
  }

  let tableId = typeof payload?.tableId === "string" && payload.tableId.trim()
    ? payload.tableId.trim().replace(/[^a-zA-Z0-9_-]+/g, "_")
    : (defaultTables[0] || (info.custom ? `custom_npc_${npcId}` : `npc_${npcId}`));

  if (payload?.detach === true) {
    tableId = info.custom ? `custom_npc_${npcId}` : `npc_${npcId}`;
  }

  const normalized = normalizeDropTable(tableId, payload?.table);
  custom.tables[tableId] = { replacement: normalized };

  // Ensure the NPC points to `tableId` whenever it is a custom NPC, detached, or not already mapped in dump.npcs.
  const alreadyMappedInDump = defaultTables.includes(tableId) && !overrides.removeNpcs?.[npcKey];
  if (!alreadyMappedInDump || payload?.detach === true || custom.npcs[npcKey]) {
    const existingTables = Array.isArray(custom.npcs[npcKey]?.tables)
      ? custom.npcs[npcKey].tables.filter((t) => t !== tableId)
      : defaultTables.filter((t) => t !== tableId);
    const nextTables = payload?.detach === true ? [tableId] : [tableId, ...existingTables];
    custom.npcs[npcKey] = {
      name: String(payload?.npcName || info.name || `NPC #${npcId}`).trim(),
      tables: nextTables,
    };
  }

  // Boss flag override
  if (typeof payload?.boss === "boolean") {
    const defaultBoss = Boolean(overrides.bossNpcs?.[npcKey] || isCacheBoss(core, npcId));
    if (payload.boss && !defaultBoss) {
      custom.bossNpcs[npcKey] = info.name;
    } else if (!payload.boss) {
      delete custom.bossNpcs[npcKey];
    }
  }

  writeJsonAtomic(customDropsPath(root), cleanCustomDropsDoc(custom));
  return {
    ...getNpcDrops(core, root, npcId, tableId),
    index: snapshotIndex(core, root),
    saved: true,
  };
}

module.exports = {
  CUSTOM_DROPS_FILE,
  customDropsPath,
  readCustomDrops,
  snapshotIndex,
  searchNpcs,
  getNpcDrops,
  saveNpcDrops,
  normalizeDropTable,
  revisionOf,
};
