// Read-only cache resources for the editor page, on the same origin the client already connects to.
// `api.registerContentEndpoint` is public and read-only by design, and everything served here is
// cache-derived data the browser could read out of its own cache — so nothing player-specific and
// nothing writable belongs in this file.
const path = require("node:path");
const inspect = require("./Inspect.CacheEditor");
const Document = require("./Document.CacheEditor.cjs");
const Assets = require("./Assets.CacheEditor.cjs");
const CustomFiles = require("./CustomFiles.CacheEditor.cjs");
const ShopsStore = require("./Shops.CacheEditor.cjs");
const DropsStore = require("./Drops.CacheEditor.cjs");
const SpecialPreview = require("./SpecialPreview.CacheEditor.cjs");

const SERVER_ROOT = path.resolve(__dirname, "../../..");

function need(query, name) {
  const value = query.get(name);
  if (value === null || value === "") throw new Error(`Missing ?${name}`);
  return value;
}

function number(query, name) {
  const value = Number(need(query, name));
  if (!Number.isInteger(value) || value < 0) throw new Error(`?${name} must be a non-negative integer`);
  return value;
}

function limitOf(query) {
  const limit = Number(query.get("limit") ?? 20);
  return Number.isInteger(limit) && limit > 0 && limit <= 100 ? limit : 20;
}

function editorTools(api) {
  const event = { tools: [] };
  api.emitCustomEvent?.("cache-editor:tools", event);
  return { tools: event.tools };
}

function worldAdminShortcuts(event) {
  if (process.env.BROWSER_HOST === "1") return;
  event.tools.push(
    { id: "npc-maker", label: "NPC Maker", params: { mode: "npc-maker" } },
    { id: "item-maker", label: "Item Maker", params: { mode: "item-maker" } },
    { id: "shop-editor", label: "Shop Editor", params: { mode: "shop-editor" } },
    { id: "drop-editor", label: "NPC Drop Editor", params: { mode: "drop-editor" } },
  );
}

function weaponInterfaceName(core, iface) {
  if (!iface || !core.WeaponInterfaces) return "";
  for (const [key, value] of Object.entries(core.WeaponInterfaces)) {
    if (value === iface) return key;
  }
  return "";
}

function equipmentTypeName(core, eqType, cached) {
  if (!eqType || !core.EquipmentType) return "NONE";
  for (const [key, value] of Object.entries(core.EquipmentType)) {
    if (value === eqType) return key;
  }
  const slot = typeof eqType.getSlot === "function" ? eqType.getSlot() : -1;
  const wp2 = Number.isInteger(cached?.wearPos2) ? cached.wearPos2 : -1;
  const wp3 = Number.isInteger(cached?.wearPos3) ? cached.wearPos3 : -1;
  if (slot === 0) {
    if (wp2 === 11 || wp3 === 11) return "FULL_HELMET";
    if (wp2 === 8 || wp3 === 8) return "MED_HELMET";
    return "HAT";
  }
  if (slot === 1) {
    return wp2 === 8 || wp3 === 8 ? "HOODED_CAPE" : "CAPE";
  }
  if (slot === 4) {
    return wp2 === 6 || wp3 === 6 ? "PLATEBODY" : "BODY";
  }
  for (const [key, value] of Object.entries(core.EquipmentType)) {
    if (typeof value?.getSlot === "function" && value.getSlot() === slot) return key;
  }
  return "NONE";
}

function describeGameplay(core, kind, id) {
  if (kind === "item") {
    if (core.CacheDefinitions.hasDefinition?.("item", id) === false) throw new Error(`No item ${id} in this cache`);
    const def = core.ItemDefinition?.forId?.(id);
    const cached = core.CacheDefinitions.getItem(id);
    const special = core.CombatSpecial?.getForWeaponId?.(id);
    const weaponInterfaces = Object.keys(core.WeaponInterfaces ?? {}).filter((key) => typeof core.WeaponInterfaces[key] === "object" && core.WeaponInterfaces[key] !== null).sort();
    const weaponInterfaceAnimations = SpecialPreview.describeWeaponInterfaceAnimations(core, SERVER_ROOT);
    const animations = SpecialPreview.describeItemAnimations(core, id, SERVER_ROOT);
    const rawReqs = Array.isArray(def?.getRequirements?.()) ? def.getRequirements() : Array.isArray(def?.requirements) ? def.requirements : [];
    const rawBonuses = Array.isArray(def?.getBonuses?.()) ? def.getBonuses() : Array.isArray(def?.bonuses) ? def.bonuses : [];
    return {
      kind: "item",
      id,
      name: def?.getName?.() || cached?.name || "",
      examine: def?.getExamine?.() || cached?.examine || "",
      equipmentType: equipmentTypeName(core, def?.getEquipmentType?.() ?? def?.equipmentType, cached),
      weaponInterface: weaponInterfaceName(core, def?.getWeaponInterface?.() ?? def?.weaponInterface),
      weaponInterfaces,
      weaponInterfaceAnimations,
      animations,
      doubleHanded: Boolean(def?.isDoubleHanded?.() ?? def?.doubleHanded),
      stackable: Boolean(def?.isStackable?.() ?? def?.stackable),
      tradeable: Boolean(def?.isTradeable?.() ?? def?.tradeable),
      dropable: Boolean(def?.isDropable?.() ?? def?.dropable ?? true),
      sellable: Boolean(def?.isSellable?.() ?? def?.sellable),
      value: Number(def?.getValue?.() ?? cached?.price ?? 0) || 0,
      highAlch: Number(def?.getHighAlchValue?.() ?? def?.highAlch ?? 0) || 0,
      lowAlch: Number(def?.getLowAlchValue?.() ?? def?.lowAlch ?? 0) || 0,
      weight: Number(def?.getWeight?.() ?? cached?.weight ?? 0) || 0,
      attackSpeed: Number(def?.getAttackSpeed?.() ?? def?.attackSpeed ?? -1),
      attackRange: Number(def?.getAttackRange?.() ?? def?.attackRange ?? -1),
      bonuses: Array.from({ length: 14 }, (_, index) => Number(rawBonuses[index] ?? 0) || 0),
      requirements: Array.from({ length: 24 }, (_, index) => Number(rawReqs[index] ?? 0) || 0),
      specialAttack: special ? { from: id, energy: Number(special.getDrainAmount?.() ?? special.drainAmount ?? 50) || 50 } : null,
    };
  }
  if (kind === "npc") {
    if (core.CacheDefinitions.hasDefinition?.("npc", id) === false) throw new Error(`No npc ${id} in this cache`);
    const def = core.NpcDefinition?.forId?.(id);
    const cached = core.CacheDefinitions.getNpc(id);
    const rawType = def?.getAttackType?.() ?? def?.attackType;
    const attackType = rawType === core.CombatType?.RANGED || String(rawType).toUpperCase() === "RANGED" ? "RANGED"
      : rawType === core.CombatType?.MAGIC || String(rawType).toUpperCase() === "MAGIC" ? "MAGIC" : "MELEE";
    return {
      kind: "npc",
      id,
      name: def?.getName?.() || cached?.name || "",
      examine: def?.getExamine?.() || cached?.desc || "",
      combatLevel: Number(def?.getCombatLevel?.() ?? cached?.combatLevel ?? 0) || 0,
      hitpoints: Number(def?.getHitpoints?.() ?? cached?.hitpoints ?? 10) || 10,
      maxHit: Number(def?.getMaxHit?.() ?? def?.maxHit ?? 1) || 0,
      attackSpeed: Number(def?.getAttackSpeed?.() ?? cached?.attackSpeed ?? 4) || 4,
      attackType,
      aggressive: Boolean(def?.isAggressive?.() ?? def?.aggressive),
      attackable: Boolean(def?.isAttackable?.() ?? cached?.actions?.includes?.("Attack")),
      poisonous: Boolean(def?.isPoisonous?.() ?? def?.poisonous),
      venomous: Boolean(def?.isVenomous?.() ?? def?.venomous),
      immunePoison: Boolean(def?.isImmuneToPoison?.() ?? def?.immunePoison),
      immuneVenom: Boolean(def?.isImmuneToVenom?.() ?? def?.immuneVenom),
      size: Number(def?.getSize?.() ?? cached?.size ?? 1) || 1,
      respawn: Number(def?.getRespawn?.() ?? def?.respawn ?? 25) || 0,
      walkRadius: Number(def?.getWalkRadius?.() ?? def?.walkRadius ?? 0) || 0,
      huntRange: Number(def?.getHuntRange?.() ?? def?.huntRange ?? 3) || 0,
      attackAnim: Number(def?.getAttackAnim?.() ?? def?.attackAnim ?? -1),
      blockAnim: Number(def?.getDefenceAnim?.() ?? def?.blockAnim ?? -1),
      deathAnim: Number(def?.getDeathAnim?.() ?? def?.deathAnim ?? -1),
    };
  }
  throw new Error(`Gameplay metadata is only available for item and npc, not "${kind}"`);
}

function listSpecialWeapons(core, queryText = "") {
  const specials = core.CombatSpecial?.all?.() ?? [];
  const byId = new Map();
  for (const special of specials) {
    const specialId = String(special?.getId?.() ?? "");
    const ids = Array.isArray(special?.getIdentifiers?.()) ? special.getIdentifiers() : [];
    for (const rawId of ids) {
      const id = Number(rawId);
      if (!Number.isInteger(id) || id < 0 || byId.has(id)) continue;
      if (core.CacheDefinitions?.hasDefinition?.("item", id) === false) continue;
      const cached = core.CacheDefinitions?.getItem?.(id);
      if (cached && (cached.noteTemplate !== -1 || cached.placeholderTemplate !== -1)) continue;
      const name = String(cached?.name || core.ItemDefinition?.forId?.(id)?.getName?.() || "").trim();
      if (!name || name === "null") continue;
      const energy = Number(special?.getDrainAmountForWeaponId?.(id) ?? special?.getDrainAmount?.() ?? 50) || 50;
      const preview = SpecialPreview.resolveSpecialPreview(core, special, id, SERVER_ROOT);
      byId.set(id, {
        id,
        name,
        specialId,
        energy,
        animationId: preview.animationId,
        graphicId: preview.graphicId,
        graphicHeight: preview.graphicHeight,
      });
    }
  }
  const needle = String(queryText ?? "").trim().toLowerCase();
  const numeric = /^\d+$/.test(needle) ? Number(needle) : null;
  const rows = [...byId.values()].filter((row) => {
    if (!needle) return true;
    if (numeric !== null) return row.id === numeric || String(row.id).includes(needle);
    return row.name.toLowerCase().includes(needle)
      || row.specialId.toLowerCase().replace(/_/g, " ").includes(needle);
  });
  rows.sort((left, right) => left.name.localeCompare(right.name) || left.id - right.id);
  return { weapons: rows };
}

function register(api) {
  const { core } = api;
  api.registerContentEndpoint("cache-editor-tools", editorTools.bind(null, api));
  api.onCustomEvent?.("WorldAdmin:tools", worldAdminShortcuts);
  // Apply the overlay document once at startup, so an authored row is live on the next boot without
  // an encoder or a cache repack. Load failures are reported, never silently ignored.
  const root = path.resolve(__dirname, "../../..");
  let applied = 0;
  let customNpcCount = 0;
  try {
    // NPC/object spawn loaders run before startup hooks, so definitions must exist at registration.
    applied = Document.apply(core, root);
  } catch (error) {
      console.error("[cache-editor] overlay document not applied:", error.message);
  }
  try {
    customNpcCount = CustomFiles.applyNpcs(core, root);
  } catch (error) {
    console.error("[custom-npcs] custom-npcs.json not applied:", error.message);
  }
  api.onServerStartup(() => {
    try {
      const models = [...Assets.customModels(root), ...CustomFiles.customNpcModels(root)];
      for (const model of models) {
        if (core.encodeContentData("server", [{ key: "customModels", rows: [model] }]).length > 65535) throw new Error(`Model ${model.id} exceeds the transport budget`);
      }
      if (models.length) {
        const oldModels = core.CacheDefinitions.getCustomModels();
        if (models.some(model => oldModels.some(old => old.id === model.id && old.data !== model.data))) throw new Error("Custom model IDs collide with custom items");
        const merged = new Map();
        for (const row of oldModels) merged.set(row.id, row);
        for (const row of models) merged.set(row.id, row);
        core.CacheDefinitions.setCustomModels([...merged.values()]);
      }
      const gameplayApplied = Document.applyGameplay(core, root) + CustomFiles.applyNpcGameplay(core, root);
      inspect.setAssetNames(Assets.assetNames(root));
      if (applied || customNpcCount || models.length || gameplayApplied) {
        console.log(`[cache-editor] applied ${applied} overlay definition(s), ${customNpcCount} custom NPC(s), ${models.length} model asset(s), ${gameplayApplied} gameplay profile(s)`);
      }
    } catch (error) {
      console.error("[cache-editor] overlay document not applied:", error.message);
    }
  });

  const pushChatheadsToPlayer = (player, includeEmpty = false) => {
    if (!player?.getSession?.()) return;
    const rows = CustomFiles.allNpcChatheads(root);
    if (!includeEmpty && rows.length === 0) return;
    player.getPacketSender().sendContentData("server", [{ key: "customNpcChatheads", rows }]);
  };
  const broadcastChatheads = () => {
    const players = core.World?.getPlayers?.();
    if (!players) return;
    for (const player of players) {
      if (player) pushChatheadsToPlayer(player, true);
    }
  };
  api.onCustomEvent?.("cache-editor:npc-gameplay-saved", broadcastChatheads);
  api.onCustomEvent?.("cache-editor:custom-npcs-saved", broadcastChatheads);

  // Every login replaces the client overlay, including an empty world.
  api.onPlayerLogin(({ player }) => {
    if (!player.getSession()) return;
    const sender = player.getPacketSender();
    for (const dataset of core.CacheDefinitions.getCustomDefinitionDatasets()) {
      sender.sendContentData("server", [dataset]);
    }
    pushChatheadsToPlayer(player);
  });
  api.registerContentEndpoint("cache-kinds", () => ({ kinds: inspect.kinds(core) }));
  // Every custom model (custom items' and the model assets, including newly uploaded ones before
  // restart), as players get them at login: the editor page never logs in, and its previews draw them.
  api.registerContentEndpoint("cache-custom-models", () => {
    const merged = new Map();
    for (const row of core.CacheDefinitions.getCustomModels()) merged.set(row.id, row);
    for (const row of Assets.customModels(root)) merged.set(row.id, row);
    try {
      for (const row of CustomFiles.customNpcModels(root)) merged.set(row.id, row);
    } catch { /* ignore unreadable custom-npcs model during live read */ }
    return { rows: [...merged.values()] };
  });
  api.registerContentEndpoint("custom-npcs", () => CustomFiles.readNpcs(root));
  api.registerContentEndpoint("cache-shops", (query) => {
    const scope = query.get("scope");
    return ShopsStore.snapshotShops(root, scope === "custom" || scope === "regular" ? scope : null);
  });
  api.registerContentEndpoint("cache-shop-lookup", (query) => ShopsStore.lookupMetadata(core, root, {
    itemIds: ShopsStore.parseIdList(query.get("items")),
    npcIds: ShopsStore.parseIdList(query.get("npcs")),
  }));
  api.registerContentEndpoint("cache-npc-drops", (query) => {
    const npcId = query.get("npcId");
    if (npcId !== null && npcId !== "") {
      return DropsStore.getNpcDrops(core, root, Number(npcId), query.get("tableId"));
    }
    if (query.has("q")) {
      return DropsStore.searchNpcs(core, root, {
        q: query.get("q") || "",
        scope: query.get("scope") || "regular",
        limit: Number(query.get("limit") || 40),
      });
    }
    return DropsStore.snapshotIndex(core, root);
  });
  api.registerContentEndpoint("cache-gameplay", (query) => describeGameplay(core, need(query, "kind"), number(query, "id")));
  api.registerContentEndpoint("cache-special-weapons", (query) => listSpecialWeapons(core, query.get("q") ?? ""));
  api.registerContentEndpoint("cache-inspect", (query) => inspect.describe(core, {
    kind: need(query, "kind"),
    id: number(query, "id"),
    skipUnset: query.get("unset") !== "1",
  }));
  api.registerContentEndpoint("cache-search", (query) => ({
    hits: inspect.search(core, {
      kind: query.get("kind") || null,
      text: need(query, "text"),
      limit: limitOf(query),
      baseOnly: query.get("baseOnly") === "1",
    }),
  }));
  // The field table a form is generated from: every reference field, with the kind it points at, so
  // a picker can search that kind by gameval name instead of asking for an id.
  api.registerContentEndpoint("cache-fields", (query) => ({
    kind: need(query, "kind"),
    fields: inspect.fields(need(query, "kind"), { referencesOnly: query.get("all") !== "1" }),
  }));
  /**
   * The asset lookup: the cache's own groups in one index, plus everything uploaded here. The cache
   * has no names for models or sprites, so an uploaded asset's name is the only human label there is.
   */
  api.registerContentEndpoint("cache-assets", (query) => {
    const kind = need(query, "kind");
    const entry = Assets.kindOf(kind);
    const needle = String(query.get("q") ?? "").trim().toLowerCase();
    const offset = Math.max(0, Number(query.get("offset") ?? 0) | 0);
    const limit = Math.min(500, Math.max(1, Number(query.get("limit") ?? 100) | 0));
    const mine = Assets.assetsOf(root).filter((asset) => asset.kind === kind);
    // Animations and graphics have no index of their own to page through: only the uploads are listed.
    if (entry.folder) return { kind, index: null, total: mine.length, offset: 0, limit: mine.length, cache: [], mine };
    const store = core.CachePipeline?.getStore?.();
    const cacheIds = [];
    if (store) {
      // `core` exposes both, so no relative path into dist.
      const { CacheIndexDat2 } = core;
      const { IndexType } = require("../../../dist/game/cache/codec/rs/cache/IndexType");
      const indexType = kind === "model" ? IndexType.DAT2.models : kind === "sprite" ? IndexType.DAT2.sprites : IndexType.DAT2.textures;
      const index = CacheIndexDat2.fromStore(indexType, store);
      const ids = index.getArchiveIds();
      for (let position = offset; position < ids.length && cacheIds.length < limit; position += 1) cacheIds.push(ids[position]);
      return {
        kind,
        index: entry.index,
        total: ids.length,
        offset,
        limit,
        cache: cacheIds,
        mine,
      };
    }
    return { kind, index: entry.index, total: mine.length, offset, limit, cache: [], mine };
  });
  api.registerContentEndpoint("cache-used-by", (query) => inspect.usedBy(core, {
    kind: need(query, "kind"),
    id: number(query, "id"),
    limit: limitOf(query),
  }));
}

module.exports = {
  name: "CacheEditorCatalog",
  description: "Serves read-only cache data to the cache editor page and applies its saved overlay rows at startup so authored changes are live on the next boot.",
  _test: { describeGameplay, listSpecialWeapons, worldAdminShortcuts },
  register,
};
