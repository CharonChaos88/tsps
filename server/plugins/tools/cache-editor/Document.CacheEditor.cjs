"use strict";

// The cache editor's canonical document: definitions that are laid over the cache, never written into
// it. One row is `{ kind, id, baseId, fields }` — optionally based on a cache definition, with the
// fields this project overrides — which is the shape `custom-items.json` already proved, made general.
//
// Nothing here is applied to the running world yet: saving writes the document and says a restart is
// needed, exactly as the item overlay does. The point of the file is that every write is validated
// against the real cache, so a dangling link or a colliding id never reaches a loader.

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { deflateSync } = require("node:zlib");
const Fields = require("./Fields.CacheEditor");
const Inspect = require("./Inspect.CacheEditor");

const DOCUMENT = "custom-definitions.json";
const SOURCE = "cache-editor";
// Overlay ids start above the cache's own count per kind, so a cache revision that grows never
// collides with something this project authored.
const OVERLAY_ID_START = 50000;
// ContentData v1: 3-byte packet header + 5-byte compression header.
const TRANSPORT_BUDGET = 65535 - 8;

const revision = (document) => createHash("sha256").update(JSON.stringify(document)).digest("hex").slice(0, 16);

function documentPath(root) {
  return path.join(root, "data", "definitions", DOCUMENT);
}

function empty() {
  return { version: 1, rows: [], assets: [] };
}

/** Writes the whole document atomically; the one path every writer uses. */
function write(root, document) {
  const file = documentPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(document, null, 2)}
`, { flag: "wx" });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  return document;
}

const ACTION_LIST_FIELDS = new Set(["actions", "inventoryActions", "groundActions"]);

function read(root) {
  const file = documentPath(root);
  if (!fs.existsSync(file)) return empty();
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.rows)) {
    throw new Error(`${DOCUMENT} is not { version, rows }`);
  }
  const out = { ...parsed, assets: Array.isArray(parsed.assets) ? parsed.assets : [] };
  if (parsed.gameplay && typeof parsed.gameplay === "object" && !Array.isArray(parsed.gameplay)) {
    out.gameplay = parsed.gameplay;
  }
  return out;
}

/** The cache definition a row's base pairs come from, per kind. */
const BASE_GETTERS = { npc: "getNpc", item: "getItem", loc: "getObject" };

function cacheCount(core, kind) {
  const counts = core.CacheDefinitions.getBaseCounts?.() ?? core.CacheDefinitions.getCounts();
  switch (kind) {
    case "loc": return counts.objects;
    case "npc": return counts.npcs;
    case "item": return counts.items;
    default: throw new Error(`A ${kind} overlay is not supported: only loc, npc and item ids are ranged by the cache today`);
  }
}

function sourceConflict(core, row) {
  const owner = core.CacheDefinitions.getCustomDefinitionOwner(row?.kind, row?.id);
  if (owner !== undefined && owner !== SOURCE) return `${row.kind} ${row.id}: id already belongs to ${owner}`;
}

/** Everything wrong with one row, as sentences, so a save can refuse with a reason. */
function auditRow(core, row, seen, known = new Set()) {
  const problems = [];
  const kind = row?.kind;
  if (!kind) return ["every row needs a kind"];
  let total;
  try {
    total = cacheCount(core, kind);
  } catch (error) {
    return [error.message];
  }
  const entry = Fields.KINDS[kind];
  if (!Number.isInteger(row.id) || row.id < Math.max(OVERLAY_ID_START, total) || row.id >= 65535) {
    problems.push(`${kind} ${row.id}: overlay ids start at ${Math.max(OVERLAY_ID_START, total)} (cache has ${total})`);
  }
  if (kind === "item" && core.CacheDefinitions.getCustomItems?.().some(item => item.id === row.id)) problems.push(`item ${row.id}: id already belongs to custom-items`);
  const conflict = sourceConflict(core, row);
  if (conflict) problems.push(conflict);
  if (seen.has(`${kind}:${row.id}`)) problems.push(`${kind} ${row.id}: duplicate overlay id`);
  seen.add(`${kind}:${row.id}`);
  if (row.baseId !== null) {
    if (!Number.isInteger(row.baseId) || row.baseId < 0 || row.baseId >= total) {
      problems.push(`${kind} ${row.id}: baseId must be null or a cache id below ${total}`);
    } else if (Inspect.resolveId(core, kind, row.baseId) === "missing") {
      problems.push(`${kind} ${row.id}: base ${row.baseId} does not exist`);
    }
  }
  const fields = row.fields ?? {};
  if (typeof fields !== "object" || Array.isArray(fields)) problems.push(`${kind} ${row.id}: fields must be an object`);
  for (const [name, value] of Object.entries(fields)) {
    const meta = Fields.fieldOf(kind, name);
    if (!meta) {
      problems.push(`${kind} ${row.id}: no field "${name}" on a ${kind}`);
      continue;
    }
    const matches = (type, value) => {
      if (type.endsWith("[]")) return Array.isArray(value) && value.every(entry => entry === null && ACTION_LIST_FIELDS.has(name) || matches(type.slice(0, -2), entry));
      if (type === "int") return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
      if (type === "number") return Number.isFinite(value);
      if (type === "map") return value && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([key, entry]) => /^\d+$/.test(key) && Number(key) <= 0xffffff && (typeof entry === "string" || Number.isInteger(entry)));
      return typeof value === type;
    };
    if (!matches(meta.type, value)) {
      problems.push(`${kind} ${row.id}: ${name} should be ${meta.type}`);
      continue;
    }
    if (["size", "sizeX", "sizeY", "modelSizeX", "modelSizeY", "modelSizeHeight", "widthScale", "heightScale"].includes(name) && value < 1) problems.push(`${kind} ${row.id}: ${name} must be positive`);
    if (ACTION_LIST_FIELDS.has(name) && value.length > 5) problems.push(`${kind} ${row.id}: at most five actions are supported`);
    const targets = meta.type === "map" ? Object.keys(value).map(Number) : (Array.isArray(value) ? value.flat(Infinity) : [value]);
    if (meta.ref) for (const target of targets.filter(entry => Number.isInteger(entry) && entry !== -1)) {
      const state = known.has(`${meta.ref}:${target}`) ? "known" : Inspect.resolveId(core, meta.ref, target);
      if (state === "missing") problems.push(`${kind} ${row.id}: ${name} points at missing ${meta.ref} ${target}`);
      if (target === row.id && meta.ref === kind) problems.push(`${kind} ${row.id}: ${name} points at itself`);
    }

  }
  return problems;
}

function audit(core, row) {
  return auditRow(core, row, new Set());
}

/** Validates the whole document, including the budget the client transport would impose. */
function check(core, document) {
  const problems = [];
  const seen = new Set();
  const known = new Set(document.rows.map(row => `${row?.kind}:${row?.id}`));
  for (const row of document.rows) for (const problem of auditRow(core, row, seen, known)) problems.push(problem);
  if (!problems.length) {
    const bytes = deflateSync(Buffer.from(JSON.stringify({ gamemodeId: "server", datasets: [{ key: "customDefinitions", rows: document.rows }] })));
    if (bytes.length > TRANSPORT_BUDGET) problems.push(`definitions exceed the transport budget (${bytes.length} > ${TRANSPORT_BUDGET} bytes compressed)`);
  }
  for (const row of document.rows) problems.push(...pairProblems(core, row));
  for (const [key, data] of Object.entries(document.gameplay ?? {})) {
    const [kind, rawId] = key.split(":");
    const id = Number(rawId);
    if (!known.has(key)) problems.push(`gameplay ${key}: no matching overlay row`);
    else problems.push(...gameplayProblems(core, kind, id, data));
  }
  return { ok: problems.length === 0, problems };
}

const ITEM_GAMEPLAY_BOOLS = new Set(["doubleHanded", "stackable", "tradeable", "dropable", "sellable"]);
const ITEM_GAMEPLAY_INTS = {
  value: [0, 2147483647], highAlch: [0, 2147483647], lowAlch: [0, 2147483647], attackSpeed: [1, 20],
};
const NPC_GAMEPLAY_BOOLS = new Set(["aggressive", "poisonous", "venomous", "immunePoison", "immuneVenom"]);
const NPC_GAMEPLAY_INTS = {
  maxHit: [0, 10000], attackSpeed: [1, 100], walkRadius: [0, 50], huntRange: [0, 50],
  respawn: [0, 10000], attackAnim: [-1, 65534], blockAnim: [-1, 65534], deathAnim: [-1, 65534],
};

function gameplayProblems(core, kind, id, data) {
  const problems = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) return [`${kind} ${id}: gameplay must be an object`];
  if (kind === "item") {
    for (const [key, value] of Object.entries(data)) {
      if (key === "equipmentType") {
        if (typeof value !== "string" || (core?.EquipmentType && !core.EquipmentType[value])) problems.push(`item ${id}: invalid equipmentType ${String(value)}`);
      } else if (key === "weaponInterface") {
        if (value !== "" && (typeof value !== "string" || (core?.WeaponInterfaces && !core.WeaponInterfaces[value]))) problems.push(`item ${id}: invalid weaponInterface ${String(value)}`);
      } else if (ITEM_GAMEPLAY_BOOLS.has(key)) {
        if (typeof value !== "boolean") problems.push(`item ${id}: ${key} must be boolean`);
      } else if (ITEM_GAMEPLAY_INTS[key]) {
        const [min, max] = ITEM_GAMEPLAY_INTS[key];
        if (!Number.isInteger(value) || value < min || value > max) problems.push(`item ${id}: ${key} must be an integer ${min}..${max}`);
      } else if (key === "bonuses") {
        if (!Array.isArray(value) || value.length !== 14 || value.some((n, index) => !Number.isFinite(n) || Math.abs(n) > 10000 || (index !== 12 && !Number.isInteger(n)))) {
          problems.push(`item ${id}: bonuses must be 14 valid numbers`);
        }
      } else if (key === "requirements") {
        if (!Array.isArray(value) || (value.length !== 23 && value.length !== 24) || value.some((n) => !Number.isInteger(n) || n < 0 || n > 126)) {
          problems.push(`item ${id}: requirements must be 23 or 24 integers (0..126)`);
        }
      } else if (key === "specialAttack") {
        const valid = value && typeof value === "object" && !Array.isArray(value)
          && Object.keys(value).every((sub) => sub === "from" || sub === "energy")
          && (value.from !== undefined || value.energy !== undefined)
          && (value.from === undefined || (Number.isInteger(value.from) && value.from > 0 && value.from !== id))
          && (value.energy === undefined || (Number.isInteger(value.energy) && value.energy >= 1 && value.energy <= 100));
        if (!valid) problems.push(`item ${id}: invalid specialAttack`);
      } else {
        problems.push(`item ${id}: unknown gameplay field "${key}"`);
      }
    }
  } else if (kind === "npc") {
    for (const [key, value] of Object.entries(data)) {
      if (key === "attackType") {
        if (typeof value !== "string" || !["MELEE", "RANGED", "MAGIC", "melee", "ranged", "magic"].includes(value)) {
          problems.push(`npc ${id}: attackType must be MELEE, RANGED or MAGIC`);
        }
      } else if (NPC_GAMEPLAY_BOOLS.has(key)) {
        if (typeof value !== "boolean") problems.push(`npc ${id}: ${key} must be boolean`);
      } else if (NPC_GAMEPLAY_INTS[key]) {
        const [min, max] = NPC_GAMEPLAY_INTS[key];
        if (!Number.isInteger(value) || value < min || value > max) problems.push(`npc ${id}: ${key} must be an integer ${min}..${max}`);
      } else {
        problems.push(`npc ${id}: unknown gameplay field "${key}"`);
      }
    }
  } else {
    problems.push(`${kind} ${id}: gameplay overrides are only supported for item and npc`);
  }
  return problems;
}

/**
 * Applies server-side base-item inheritance and authored gameplay overrides for overlay definitions.
 * Runs at startup after ItemDefinitionLoader and NpcDefinitionLoader have populated base definitions.
 */
function applyGameplay(core, root) {
  const document = read(root);
  const gameplay = document.gameplay ?? {};
  let applied = 0;
  for (const row of document.rows) {
    if (!core.CacheDefinitions.hasCustomDefinition?.(row.kind, row.id)) continue;
    const key = `${row.kind}:${row.id}`;
    const extra = gameplay[key];
    if (row.kind === "item" && core.ItemDefinition?.registerCustom) {
      const props = {};
      const cached = core.CacheDefinitions.getItem(row.id);
      const paramBonuses = core.ItemDefinition.bonusesFromParams?.(cached?.params);
      if (paramBonuses) props.bonuses = paramBonuses;
      if (extra && typeof extra === "object") {
        for (const [field, value] of Object.entries(extra)) {
          if (field === "specialAttack") continue;
          if (field === "equipmentType") {
            if (core.EquipmentType?.[value]) props.equipmentType = core.EquipmentType[value];
          } else if (field === "weaponInterface") {
            if (value && core.WeaponInterfaces?.[value]) props.weaponInterface = core.WeaponInterfaces[value];
          } else {
            props[field] = value;
          }
        }
      }
      if (row.baseId !== null || Object.keys(props).length > 0) {
        core.ItemDefinition.registerCustom(row.id, row.baseId ?? -1, props);
        applied++;
      }
      if (extra?.specialAttack && core.CombatSpecial?.setItemSpecial) {
        core.CombatSpecial.setItemSpecial(row.id, { from: extra.specialAttack.from, drainAmount: extra.specialAttack.energy });
      }
    } else if (row.kind === "npc" && extra && typeof extra === "object" && core.NpcDefinition?.forId) {
      const def = core.NpcDefinition.forId(row.id);
      if (!def) continue;
      if (core.NpcDefinitionLoader?.applyCustomCombat && (extra.maxHit !== undefined || extra.attackType !== undefined)) {
        core.NpcDefinitionLoader.applyCustomCombat(row.id, def, {
          maxHit: extra.maxHit,
          attackType: typeof extra.attackType === "string" ? extra.attackType.toLowerCase() : undefined,
        });
      }
      for (const field of ["attackSpeed", "aggressive", "poisonous", "venomous", "immunePoison", "immuneVenom", "attackAnim", "blockAnim", "deathAnim", "walkRadius", "huntRange", "respawn"]) {
        if (extra[field] !== undefined) def[field] = extra[field];
      }
      applied++;
    }
  }
  return applied;
}

/** The recolour/retexture pair and loc model-group problems of one row. */
function pairProblems(core, row) {
  const problems = [];
  for (const pair of [["recolorFrom", "recolorTo"], ["retextureFrom", "retextureTo"]]) {
    const [from, to] = pair.map(key => row.fields?.[key]);
    if ((from?.length ?? 0) !== (to?.length ?? 0)) problems.push(`${row.kind} ${row.id}: ${pair.join(" and ")} must have matching lengths`);
  }
  const from = row.fields?.recolorFrom;
  const to = row.fields?.recolorTo;
  if (Array.isArray(from) && Array.isArray(to)) {
    for (const value of [...from, ...to]) {
      if (!Number.isInteger(value) || value < 0 || value > 65535) {
        problems.push(`${row.kind} ${row.id}: recolour values must be between 0 and 65535`);
        break;
      }
    }
    // The client's NPC, item and loc model loaders all apply the pairs one after another.
    const getBase = BASE_GETTERS[row.kind];
    if (getBase && from.length === to.length) {
      const base = Number.isInteger(row.baseId) && row.baseId >= 0 && row.baseId < cacheCount(core, row.kind)
        ? core.CacheDefinitions[getBase](row.baseId) : null;
      const baseFrom = base?.recolorFrom ?? [];
      const baseTo = base?.recolorTo ?? [];
      let newlyChained = false;
      for (let i = 0; i < from.length; i++) {
        for (let earlier = 0; earlier < i; earlier++) {
          if (from[earlier] === to[earlier] || to[earlier] !== from[i]) continue;
          const inherited = baseFrom[earlier] === from[earlier] && baseTo[earlier] === to[earlier]
            && baseFrom[i] === from[i] && baseTo[i] === to[i];
          if (!inherited) {
            problems.push(`${row.kind} ${row.id}: recolour pair ${i + 1} would recolour an earlier pair's result`);
            newlyChained = true;
            break;
          }
        }
        if (newlyChained) break;
      }
    }
  }
  if (row.kind === "loc" && row.fields?.models && row.fields?.types && row.fields.models.length !== row.fields.types.length) problems.push(`loc ${row.id}: models and types must have matching groups`);
  return problems;
}

/** Keeps saved rows on disk when a newly installed plugin claims an id. */
function apply(core, root) {
  const document = read(root);
  const rows = document.rows.filter(row => {
    const conflict = sourceConflict(core, row);
    if (conflict) console.warn(`[cache-editor] skipped overlay: ${conflict}`);
    return !conflict;
  });
  // A row that fails its checks is skipped on its own, so one bad entry does not drop the rest. Repeat
  // until stable: a row that pointed at a skipped row no longer resolves.
  let valid = rows;
  for (;;) {
    const seen = new Set();
    const known = new Set(valid.map(row => `${row?.kind}:${row?.id}`));
    const bad = new Set();
    for (const row of valid) {
      const problems = auditRow(core, row, seen, known);
      if (!problems.length) problems.push(...pairProblems(core, row));
      if (!problems.length) continue;
      console.warn(`[cache-editor] skipped overlay row: ${problems.join("; ")}`);
      bad.add(row);
    }
    if (!bad.size) break;
    valid = valid.filter(row => !bad.has(row));
  }
  const verdict = check(core, { ...document, rows: valid });
  if (!verdict.ok) throw new Error(verdict.problems.join("; "));
  return core.CacheDefinitions.registerCustomDefinitions(valid, SOURCE);
}

function snapshot(root) {
  const document = read(root);
  return { ...document, revision: revision(document), restartRequired: true };
}

/** Replaces or appends one row. The caller's revision must match, so two editors cannot interleave. */
function upsert(root, { row, gameplay, revision: expected }) {
  const document = read(root);
  if (expected && expected !== revision(document)) {
    throw Object.assign(new Error("The document changed since it was loaded; reload before saving"), { status: 409 });
  }
  if (!row || typeof row !== "object") throw Object.assign(new Error("Missing row"), { status: 400 });
  const problems = auditRowCore(null, row);
  if (problems.length) throw Object.assign(new Error(problems.join("; ")), { status: 400 });
  const rows = document.rows.filter((entry) => !(entry.kind === row.kind && entry.id === row.id));
  rows.push({ kind: row.kind, id: row.id, baseId: row.baseId, fields: row.fields ?? {} });
  rows.sort((left, right) => left.kind.localeCompare(right.kind) || left.id - right.id);
  const next = { ...document, rows };
  if (gameplay !== undefined) {
    const map = { ...(document.gameplay ?? {}) };
    const key = `${row.kind}:${row.id}`;
    if (gameplay && typeof gameplay === "object" && !Array.isArray(gameplay) && Object.keys(gameplay).length > 0) {
      map[key] = gameplay;
    } else {
      delete map[key];
    }
    if (Object.keys(map).length > 0) next.gameplay = map;
    else delete next.gameplay;
  }
  return next;
}

/** Removes one authored overlay row (and its gameplay entry, if any). */
function removeRow(root, { kind, id, revision: expected }) {
  const document = read(root);
  if (expected && expected !== revision(document)) {
    throw Object.assign(new Error("The document changed since it was loaded; reload before saving"), { status: 409 });
  }
  if (!kind || !Number.isInteger(id)) throw Object.assign(new Error("Missing kind or id"), { status: 400 });
  const rows = document.rows.filter((entry) => !(entry.kind === kind && entry.id === id));
  const next = { ...document, rows };
  if (document.gameplay) {
    const map = { ...document.gameplay };
    delete map[`${kind}:${id}`];
    if (Object.keys(map).length > 0) next.gameplay = map;
    else delete next.gameplay;
  }
  return next;
}

// `upsert` validates shape only; the cache-dependent checks need the core and run in `save`.
function auditRowCore(_core, row) {
  if (!row.kind || !Fields.KINDS[row.kind]) return [`unknown kind ${String(row.kind)}`];
  if (!Number.isInteger(row.id) || row.id < 0) return ["id must be a non-negative integer"];
  if (row.baseId !== null && (!Number.isInteger(row.baseId) || row.baseId < 0)) return ["baseId must be null or a non-negative integer"];
  if (row.fields !== undefined && (typeof row.fields !== "object" || Array.isArray(row.fields) || row.fields === null)) {
    return ["fields must be an object"];
  }
  return [];
}

/** Shape first, then the cache-dependent audit, then an atomic replace. */
function save(core, root, payload) {
  const next = payload?.remove ? removeRow(root, { ...payload.remove, revision: payload.revision }) : upsert(root, payload);
  const verdict = check(core, next);
  if (!verdict.ok) throw Object.assign(new Error(verdict.problems.join("; ")), { status: 400 });
  const file = documentPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx" });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  return snapshot(root);
}

module.exports = { DOCUMENT, SOURCE, OVERLAY_ID_START, documentPath, read, write, snapshot, check, audit, apply, applyGameplay, upsert, removeRow, save, revision };
