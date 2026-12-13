"use strict";

// Canonical file store for Item Maker (`server/data/definitions/custom-items.json`) and
// NPC Maker (`server/data/definitions/custom-npcs.json`).
//
// Nothing is written into the OSRS cache or `custom-definitions.json`. Both files hold arrays of
// standalone custom entries that reference raw `.dat` models under `server/data/models/` and are
// applied on startup without touching stock cache definitions.

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { deflateSync } = require("node:zlib");
const Assets = require("./Assets.CacheEditor.cjs");
const { normalizeWeaponEffects } = require("../../combat/WeaponEffects.Schema.cjs");
const { normalizeSpecialAttack } = require("../../combat/CustomSpecialAttack.Schema.cjs");

const CUSTOM_ITEMS_FILE = "custom-items.json";
const CUSTOM_NPCS_FILE = "custom-npcs.json";
const ITEM_GAMEPLAY_FILE = "item-gameplay.json";
const NPC_COMBAT_DEFS_FILE = "npc-combat-defs.json";
const CUSTOM_NPCS_SOURCE = "custom-npcs";
const MODEL_PATH_RE = /^[a-zA-Z0-9._/-]+\.dat$/;
const ITEM_MODEL_FIELDS = [
  "model", "maleModel", "maleModel1", "maleModel2",
  "femaleModel", "femaleModel1", "femaleModel2",
  "maleHeadModel", "maleHeadModel2", "femaleHeadModel", "femaleHeadModel2",
];
const ITEM_BOOL_FIELDS = new Set(["doubleHanded", "stackable", "tradeable", "dropable", "sellable"]);
const TEXTURE_EFFECT_PATTERNS = new Set(["flame", "water", "noise", "runes", "stripes", "checker", "gradient", "stars"]);
const TEXTURE_EFFECT_WRAPS = new Set(["repeat", "mirror", "clamp"]);
const TEXTURE_EFFECT_PROJECTIONS = new Set(["box", "xy", "xz", "yz", "existing"]);
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_ITEM_TEXTURE_EFFECTS = 16;
const NPC_BOOL_FIELDS = new Set(["aggressive", "poisonous", "venomous", "immunePoison", "immuneVenom"]);
const NPC_INT_LIMITS = {
  maxHit: [0, 10000],
  attackSpeed: [1, 100],
  walkRadius: [0, 50],
  huntRange: [0, 50],
  respawn: [0, 10000],
  attackAnim: [-1, 65534],
  blockAnim: [-1, 65534],
  deathAnim: [-1, 65534],
};
const PACKET_LIMIT = 65535;

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

const revisionOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

function itemsPath(root) {
  return path.join(root, "data", "definitions", CUSTOM_ITEMS_FILE);
}

function npcsPath(root) {
  return path.join(root, "data", "definitions", CUSTOM_NPCS_FILE);
}

function itemGameplayPath(root) {
  return path.join(root, "data", "definitions", ITEM_GAMEPLAY_FILE);
}

function npcCombatDefsPath(root) {
  return path.join(root, "data", "definitions", NPC_COMBAT_DEFS_FILE);
}

function modelsRoot(root) {
  return path.join(root, "data", "models");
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

/** Compact one-line-per-row JSON array writer matching `item-gameplay.json`'s canonical format. */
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

function readJsonArray(file, label) {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw httpError(`Invalid JSON in server/data/definitions/${label}: ${error.message}`, 500);
  }
  return Array.isArray(parsed) ? parsed : Object.values(parsed ?? {});
}

function readItems(root) {
  return readJsonArray(itemsPath(root), CUSTOM_ITEMS_FILE);
}

function readNpcs(root) {
  return readJsonArray(npcsPath(root), CUSTOM_NPCS_FILE);
}

function readItemGameplay(root) {
  return readJsonArray(itemGameplayPath(root), ITEM_GAMEPLAY_FILE);
}

function readNpcCombatDefs(root) {
  const file = npcCombatDefsPath(root);
  if (!fs.existsSync(file)) return { npcs: {} };
  const raw = fs.readFileSync(file, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw httpError(`Invalid JSON in server/data/definitions/${NPC_COMBAT_DEFS_FILE}: ${error.message}`, 500);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw httpError(`Invalid root object in server/data/definitions/${NPC_COMBAT_DEFS_FILE}`, 500);
  }
  return { ...parsed, npcs: parsed.npcs && typeof parsed.npcs === "object" && !Array.isArray(parsed.npcs) ? { ...parsed.npcs } : {} };
}

/** Compact writer preserving `npc-combat-defs.json`'s one-line-per-entry layout. */
function writeNpcCombatDefsAtomic(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const parts = [];
  for (const [key, value] of Object.entries(doc)) {
    if (key === "npcs" && value && typeof value === "object" && !Array.isArray(value)) {
      const entries = Object.entries(value);
      const body = entries.length
        ? `{\n${entries.map(([npcId, entry]) => `    ${JSON.stringify(npcId)}: ${JSON.stringify(entry)}`).join(",\n")}\n  }`
        : "{}";
      parts.push(`  "npcs": ${body}`);
    } else if (key === "refs" && value && typeof value === "object" && Array.isArray(value.npcs)) {
      const refParts = [];
      for (const [rk, rv] of Object.entries(value)) {
        if (rk === "npcs" && Array.isArray(rv)) {
          const rows = rv.length
            ? `[\n${rv.map((row) => `      ${JSON.stringify(row)}`).join(",\n")}\n    ]`
            : "[]";
          refParts.push(`    "npcs": ${rows}`);
        } else {
          refParts.push(`    ${JSON.stringify(rk)}: ${JSON.stringify(rv)}`);
        }
      }
      parts.push(`  "refs": {\n${refParts.join(",\n")}\n  }`);
    } else {
      parts.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
    }
  }
  const text = `{\n${parts.join(",\n")}\n}\n`;
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, text, { flag: "wx" });
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

const REGULAR_NPC_INT_LIMITS = {
  combatLevel: [0, 2000],
  hitpoints: [1, 100000],
  maxHit: [0, 10000],
  attackSpeed: [1, 100],
  attackLevel: [0, 2000],
  strengthLevel: [0, 2000],
  defenceLevel: [0, 2000],
  rangedLevel: [0, 2000],
  magicLevel: [0, 2000],
  attackBonusMelee: [-1000, 5000],
  attackBonusMagic: [-1000, 5000],
  attackBonusRanged: [-1000, 5000],
  defenceStab: [-1000, 5000],
  defenceSlash: [-1000, 5000],
  defenceCrush: [-1000, 5000],
  defenceMagic: [-1000, 5000],
  defenceRanged: [-1000, 5000],
  slayerLevel: [0, 120],
  respawn: [0, 10000],
  walkRadius: [0, 50],
  huntRange: [0, 50],
  attackRange: [0, 30],
};

const REGULAR_NPC_BOOL_FIELDS = new Set([
  "aggressive", "attackable", "poisonous", "venomous", "immunePoison", "immuneVenom",
]);

function attackTypeLabel(core, value) {
  if (typeof value === "string") {
    const upper = value.trim().toUpperCase();
    if (upper === "RANGED" || upper === "MAGIC" || upper === "MELEE") return upper;
  }
  const CombatType = core?.CombatType;
  if (CombatType) {
    if (value === CombatType.RANGED) return "RANGED";
    if (value === CombatType.MAGIC) return "MAGIC";
  }
  return "MELEE";
}

function liveNpcGameplayOf(core, id) {
  const cached = core.CacheDefinitions.getNpc(id);
  const def = core.NpcDefinition?.forId?.(id);
  const stats = typeof def?.getStats === "function" ? def.getStats() : [];
  return {
    id,
    name: cached?.name ?? def?.getName?.() ?? `NPC ${id}`,
    examine: typeof def?.getExamine === "function" ? def.getExamine() : (cached?.desc ?? ""),
    combatLevel: typeof def?.getCombatLevel === "function" ? def.getCombatLevel() : (cached?.combatLevel ?? 0),
    hitpoints: typeof def?.getHitpoints === "function" ? def.getHitpoints() : (cached?.hitpoints ?? 10),
    maxHit: typeof def?.getMaxHit === "function" ? def.getMaxHit() : 1,
    attackSpeed: typeof def?.getAttackSpeed === "function" ? def.getAttackSpeed() : 4,
    attackType: attackTypeLabel(core, typeof def?.getAttackType === "function" ? def.getAttackType() : "MELEE"),
    attackLevel: Number.isFinite(stats[0]) ? stats[0] : (cached?.attackLevel ?? 1),
    strengthLevel: Number.isFinite(stats[1]) ? stats[1] : (cached?.strengthLevel ?? 1),
    defenceLevel: Number.isFinite(stats[2]) ? stats[2] : (cached?.defenceLevel ?? 1),
    rangedLevel: Number.isFinite(stats[3]) ? stats[3] : (cached?.rangedLevel ?? 1),
    magicLevel: Number.isFinite(stats[4]) ? stats[4] : (cached?.magicLevel ?? 1),
    attackBonusMelee: Number.isFinite(stats[5]) ? stats[5] : 0,
    attackBonusMagic: Number.isFinite(stats[7]) ? stats[7] : 0,
    attackBonusRanged: Number.isFinite(stats[9]) ? stats[9] : 0,
    defenceStab: Number.isFinite(stats[10]) ? stats[10] : 0,
    defenceSlash: Number.isFinite(stats[11]) ? stats[11] : 0,
    defenceCrush: Number.isFinite(stats[12]) ? stats[12] : 0,
    defenceMagic: Number.isFinite(stats[13]) ? stats[13] : 0,
    defenceRanged: Number.isFinite(stats[14]) ? stats[14] : 0,
    aggressive: typeof def?.isAggressive === "function" ? def.isAggressive() : false,
    attackable: typeof def?.isAttackable === "function" ? def.isAttackable() : false,
    poisonous: typeof def?.isPoisonous === "function" ? def.isPoisonous() : false,
    venomous: typeof def?.isVenomous === "function" ? def.isVenomous() : false,
    immunePoison: typeof def?.isPoisonImmune === "function" ? def.isPoisonImmune() : false,
    immuneVenom: typeof def?.isVenomImmune === "function" ? def.isVenomImmune() : false,
    slayerLevel: typeof def?.getSlayerLevel === "function" ? def.getSlayerLevel() : 0,
    respawn: typeof def?.getRespawn === "function" ? def.getRespawn() : 25,
    walkRadius: typeof def?.getWalkRadius === "function" ? def.getWalkRadius() : 0,
    huntRange: typeof def?.getHuntRange === "function" ? def.getHuntRange() : 3,
    attackRange: typeof def?.getAttackRange === "function" ? def.getAttackRange(0) : 0,
    anims: {
      attack: typeof def?.getAttackAnim === "function" ? def.getAttackAnim() : 422,
      block: typeof def?.getDefenceAnim === "function" ? def.getDefenceAnim() : -1,
      death: typeof def?.getDeathAnim === "function" ? def.getDeathAnim() : 836,
    },
  };
}

function editedNpcSummary(npcs) {
  return Object.entries(npcs ?? {})
    .filter(([, entry]) => entry && entry.edited === true)
    .map(([rawId, entry]) => ({
      id: Number(rawId),
      name: entry.name ?? `NPC ${rawId}`,
      combatLevel: Number.isInteger(entry.combatLevel) ? entry.combatLevel : undefined,
      hitpoints: Number.isInteger(entry.hitpoints) ? entry.hitpoints : undefined,
      maxHit: Number.isInteger(entry.maxHit) ? entry.maxHit : undefined,
      attackType: typeof entry.attackType === "string" ? entry.attackType.toUpperCase() : undefined,
      hasChathead: Boolean(entry.chathead),
      edited: true,
    }))
    .filter((entry) => Number.isInteger(entry.id) && entry.id >= 0)
    .sort((left, right) => left.id - right.id);
}

const CHATHEAD_INT_LIMITS = {
  cropBottom: [0, 95],
  cropTop: [0, 60],
  cropBack: [0, 80],
  zoom: [25, 400],
  yaw: [-180, 180],
  pitch: [-60, 60],
  offsetX: [-128, 128],
  offsetY: [-128, 128],
  animationId: [-1, 65534],
};

const NPC_APPEARANCE_SLOTS = new Set([
  "head", "cape", "amulet", "weapon", "body", "shield", "legs", "gloves", "boots",
]);

function normalizeNpcAppearance(raw, npcId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw httpError(`NPC ${npcId}: playerAppearance must be an object or null`);
  }
  const gender = raw.gender === "female" ? "female" : raw.gender === "male" ? "male" : null;
  if (!gender) throw httpError(`NPC ${npcId}: playerAppearance.gender must be "male" or "female"`);

  const rawKits = raw.kits === undefined ? [] : raw.kits;
  if (!Array.isArray(rawKits) || rawKits.length > 7) {
    throw httpError(`NPC ${npcId}: playerAppearance.kits must be an array of up to 7 integers`);
  }
  const kits = Array.from({ length: 7 }, (_, i) => {
    const val = rawKits[i] === undefined ? -1 : Number(rawKits[i]);
    if (!Number.isInteger(val) || val < -1 || val > 65534) {
      throw httpError(`NPC ${npcId}: playerAppearance.kits[${i}] must be an integer -1..65534`);
    }
    return val;
  });

  const rawColors = raw.colors === undefined ? [] : raw.colors;
  if (!Array.isArray(rawColors) || rawColors.length > 5) {
    throw httpError(`NPC ${npcId}: playerAppearance.colors must be an array of up to 5 integers`);
  }
  const colors = Array.from({ length: 5 }, (_, i) => {
    const val = rawColors[i] === undefined ? 0 : Number(rawColors[i]);
    if (!Number.isInteger(val) || val < 0 || val > 255) {
      throw httpError(`NPC ${npcId}: playerAppearance.colors[${i}] must be an integer 0..255`);
    }
    return val;
  });

  const equipment = {};
  if (raw.equipment !== undefined && raw.equipment !== null) {
    if (typeof raw.equipment !== "object" || Array.isArray(raw.equipment)) {
      throw httpError(`NPC ${npcId}: playerAppearance.equipment must be an object`);
    }
    for (const [slot, rawItemId] of Object.entries(raw.equipment)) {
      if (!NPC_APPEARANCE_SLOTS.has(slot)) {
        throw httpError(`NPC ${npcId}: unknown equipment slot "${slot}"`);
      }
      if (rawItemId === null || rawItemId === undefined || rawItemId === -1) continue;
      const itemId = Number(rawItemId);
      if (!Number.isInteger(itemId) || itemId < 0 || itemId >= 65535) {
        throw httpError(`NPC ${npcId}: playerAppearance.equipment.${slot} must be a valid item ID`);
      }
      equipment[slot] = itemId;
    }
  }

  const pronouns = raw.pronouns === undefined || raw.pronouns === null
    ? undefined
    : Number(raw.pronouns);
  if (pronouns !== undefined && (!Number.isInteger(pronouns) || pronouns < 0 || pronouns > 2)) {
    throw httpError(`NPC ${npcId}: playerAppearance.pronouns must be 0, 1, or 2`);
  }

  return {
    gender,
    ...(pronouns !== undefined ? { pronouns } : {}),
    kits,
    colors,
    equipment,
  };
}

function normalizeNpcChathead(raw, npcId, resolvedModelIds = null) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw httpError(`NPC ${npcId}: chathead must be an object or null`);
  }
  const source = raw.source === "custom" ? "custom" : raw.source === "body" ? "body" : null;
  if (!source) throw httpError(`NPC ${npcId}: chathead.source must be "body" or "custom"`);

  const out = { source };
  for (const [key, [min, max]] of Object.entries(CHATHEAD_INT_LIMITS)) {
    const val = raw[key] === undefined ? (key === "zoom" ? 100 : key === "animationId" ? -1 : 0) : Number(raw[key]);
    if (!Number.isInteger(val) || val < min || val > max) {
      throw httpError(`NPC ${npcId}: chathead.${key} must be an integer ${min}..${max}`);
    }
    out[key] = val;
  }
  if (out.cropBottom + out.cropTop > 95) {
    throw httpError(`NPC ${npcId}: chathead cropBottom + cropTop cannot exceed 95%`);
  }
  if (source === "custom") {
    const ids = Array.isArray(resolvedModelIds)
      ? resolvedModelIds
      : (Array.isArray(raw.modelIds) ? raw.modelIds.map(Number) : []);
    if (!ids.length || !ids.every((modelId) => Number.isInteger(modelId) && modelId >= 0)) {
      throw httpError(`NPC ${npcId}: custom chathead needs at least one valid model ID`);
    }
    out.modelIds = ids;
  }
  return out;
}

function snapshotNpcGameplay(core, root, id = null) {
  const doc = readNpcCombatDefs(root);
  if (id !== null) {
    const counts = core.CacheDefinitions.getBaseCounts?.() ?? core.CacheDefinitions.getCounts();
    const baseCount = counts.npcs;
    if (!Number.isInteger(id) || id < 0 || id >= baseCount) {
      throw httpError(`Regular NPC ID must be an integer below ${baseCount}`);
    }
    const cached = core.CacheDefinitions.getNpc(id);
    if (!cached || cached.name === "null") {
      throw httpError(`Regular NPC ${id} does not exist in the OSRS cache`, 404);
    }
    const stored = doc.npcs[String(id)] ?? null;
    return {
      id,
      edited: Boolean(stored?.edited),
      row: stored,
      live: liveNpcGameplayOf(core, id),
    };
  }
  return { edited: editedNpcSummary(doc.npcs) };
}

function applyEditedRegularNpcLive(core, id, entry) {
  const def = core.NpcDefinition?.forId?.(id);
  if (!def) return false;
  if (typeof core.NpcDefinitionLoader?.applyEditedCombat === "function") {
    core.NpcDefinitionLoader.applyEditedCombat(def, entry);
    return true;
  }
  // Fallback when running under lightweight unit-test mocks without NpcDefinitionLoader.
  if (typeof entry.examine === "string") def.examine = entry.examine;
  for (const key of ["combatLevel", "hitpoints", "maxHit", "attackSpeed", "slayerLevel", "walkRadius", "respawn", "huntRange", "attackRange"]) {
    if (Number.isInteger(entry[key])) def[key] = entry[key];
  }
  for (const key of REGULAR_NPC_BOOL_FIELDS) {
    if (typeof entry[key] === "boolean") def[key] = entry[key];
  }
  if (entry.anims) {
    if (Number.isInteger(entry.anims.attack)) def.attackAnim = entry.anims.attack;
    if (Number.isInteger(entry.anims.block)) def.defenceAnim = entry.anims.block;
    if (Number.isInteger(entry.anims.death)) def.deathAnim = entry.anims.death;
  }
  return true;
}

/**
 * Overwrites (or inserts) a regular OSRS NPC's gameplay entry in `server/data/definitions/npc-combat-defs.json`.
 * Preserves untouched fields (`sounds`, `projectile`, `projectileArc`, `deathTicks`, `blockWalk`, `anims.spawn`)
 * and applies changes live in memory. Never modifies `monsters-complete.json` or the OSRS cache.
 */
function saveRegularNpcGameplay(core, root, payload) {
  const input = payload?.npc;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw httpError("Missing npc payload");
  const id = Number(input.id);
  const counts = core.CacheDefinitions.getBaseCounts?.() ?? core.CacheDefinitions.getCounts();
  const baseCount = counts.npcs;
  if (!Number.isInteger(id) || id < 0 || id >= baseCount) {
    throw httpError(`Regular NPC ID must be an integer below ${baseCount}`);
  }
  const cached = core.CacheDefinitions.getNpc(id);
  if (!cached || cached.name === "null") {
    throw httpError(`Regular NPC ${id} does not exist in the OSRS cache`, 404);
  }

  for (const [key, [min, max]] of Object.entries(REGULAR_NPC_INT_LIMITS)) {
    if (input[key] !== undefined) {
      const value = Number(input[key]);
      if (!Number.isInteger(value) || value < min || value > max) {
        throw httpError(`NPC ${id}: ${key} must be an integer ${min}..${max}`);
      }
    }
  }
  for (const key of REGULAR_NPC_BOOL_FIELDS) {
    if (input[key] !== undefined && typeof input[key] !== "boolean") {
      throw httpError(`NPC ${id}: ${key} must be boolean`);
    }
  }
  if (input.attackType !== undefined) {
    if (typeof input.attackType !== "string" || !["MELEE", "RANGED", "MAGIC"].includes(input.attackType.trim().toUpperCase())) {
      throw httpError(`NPC ${id}: attackType must be MELEE, RANGED or MAGIC`);
    }
  }
  if (input.examine !== undefined && typeof input.examine !== "string") {
    throw httpError(`NPC ${id}: examine must be a string`);
  }
  if (input.anims !== undefined) {
    if (!input.anims || typeof input.anims !== "object" || Array.isArray(input.anims)) {
      throw httpError(`NPC ${id}: anims must be an object`);
    }
    for (const role of ["attack", "block", "death"]) {
      if (input.anims[role] !== undefined) {
        const value = Number(input.anims[role]);
        if (!Number.isInteger(value) || value < -1 || value > 65534) {
          throw httpError(`NPC ${id}: anims.${role} must be an integer -1..65534`);
        }
      }
    }
  }

  const doc = readNpcCombatDefs(root);
  const previous = doc.npcs[String(id)] ?? null;
  const nextAnims = input.anims
    ? {
      ...(previous?.anims ?? {}),
      ...(input.anims.attack !== undefined ? { attack: Number(input.anims.attack) } : {}),
      ...(input.anims.block !== undefined ? { block: Number(input.anims.block) } : {}),
      ...(input.anims.death !== undefined ? { death: Number(input.anims.death) } : {}),
    }
    : previous?.anims;

  let nextChathead = previous?.chathead;
  if (input.chathead === null) {
    nextChathead = undefined;
  } else if (input.chathead !== undefined) {
    let resolvedIds = null;
    if (input.chathead?.source === "custom") {
      const rawIds = Array.isArray(input.chathead.modelIds) ? input.chathead.modelIds : [];
      const libPaths = Array.isArray(input.chatheadLibraryPaths) ? input.chatheadLibraryPaths : [];
      const count = Math.max(rawIds.length, libPaths.length);
      resolvedIds = [];
      for (let i = 0; i < count; i++) {
        if (typeof libPaths[i] === "string" && libPaths[i].trim()) {
          const imported = Assets.addAsset(root, { kind: "model", libraryPath: libPaths[i].trim() }, core);
          resolvedIds.push(imported.asset.id);
        } else {
          const modelId = Number(rawIds[i]);
          if (Number.isInteger(modelId) && modelId >= 0) resolvedIds.push(modelId);
        }
      }
    }
    nextChathead = normalizeNpcChathead(input.chathead, id, resolvedIds);
  }

  const nextEntry = {
    ...(previous ?? {}),
    name: cached.name,
    edited: true,
    ...(typeof input.examine === "string" ? { examine: input.examine.trim() } : {}),
    ...(input.combatLevel !== undefined ? { combatLevel: Number(input.combatLevel) } : {}),
    ...(input.hitpoints !== undefined ? { hitpoints: Number(input.hitpoints) } : {}),
    ...(input.maxHit !== undefined ? { maxHit: Number(input.maxHit) } : {}),
    ...(input.attackSpeed !== undefined ? { attackSpeed: Number(input.attackSpeed) } : {}),
    ...(input.attackType !== undefined ? { attackType: input.attackType.trim().toLowerCase() } : {}),
    ...(input.attackLevel !== undefined ? { attackLevel: Number(input.attackLevel) } : {}),
    ...(input.strengthLevel !== undefined ? { strengthLevel: Number(input.strengthLevel) } : {}),
    ...(input.defenceLevel !== undefined ? { defenceLevel: Number(input.defenceLevel) } : {}),
    ...(input.rangedLevel !== undefined ? { rangedLevel: Number(input.rangedLevel) } : {}),
    ...(input.magicLevel !== undefined ? { magicLevel: Number(input.magicLevel) } : {}),
    ...(input.attackBonusMelee !== undefined ? { attackBonusMelee: Number(input.attackBonusMelee) } : {}),
    ...(input.attackBonusMagic !== undefined ? { attackBonusMagic: Number(input.attackBonusMagic) } : {}),
    ...(input.attackBonusRanged !== undefined ? { attackBonusRanged: Number(input.attackBonusRanged) } : {}),
    ...(input.defenceStab !== undefined ? { defenceStab: Number(input.defenceStab) } : {}),
    ...(input.defenceSlash !== undefined ? { defenceSlash: Number(input.defenceSlash) } : {}),
    ...(input.defenceCrush !== undefined ? { defenceCrush: Number(input.defenceCrush) } : {}),
    ...(input.defenceMagic !== undefined ? { defenceMagic: Number(input.defenceMagic) } : {}),
    ...(input.defenceRanged !== undefined ? { defenceRanged: Number(input.defenceRanged) } : {}),
    ...(input.aggressive !== undefined ? { aggressive: input.aggressive } : {}),
    ...(input.attackable !== undefined ? { attackable: input.attackable } : {}),
    ...(input.poisonous !== undefined ? { poisonous: input.poisonous } : {}),
    ...(input.venomous !== undefined ? { venomous: input.venomous } : {}),
    ...(input.immunePoison !== undefined ? { immunePoison: input.immunePoison } : {}),
    ...(input.immuneVenom !== undefined ? { immuneVenom: input.immuneVenom } : {}),
    ...(input.slayerLevel !== undefined ? { slayerLevel: Number(input.slayerLevel) } : {}),
    ...(input.respawn !== undefined ? { respawn: Number(input.respawn) } : {}),
    ...(input.walkRadius !== undefined ? { walkRadius: Number(input.walkRadius) } : {}),
    ...(input.huntRange !== undefined && Number(input.huntRange) >= 1 ? { huntRange: Number(input.huntRange) } : {}),
    ...(input.attackRange !== undefined && Number(input.attackRange) >= 1 ? { attackRange: Number(input.attackRange) } : {}),
    ...(nextAnims && Object.keys(nextAnims).length > 0 ? { anims: nextAnims } : {}),
  };
  if (nextChathead) nextEntry.chathead = nextChathead;
  else delete nextEntry.chathead;

  doc.npcs[String(id)] = nextEntry;
  writeNpcCombatDefsAtomic(npcCombatDefsPath(root), doc);
  const appliedLive = applyEditedRegularNpcLive(core, id, nextEntry);
  return {
    saved: { id, ...nextEntry },
    live: liveNpcGameplayOf(core, id),
    edited: editedNpcSummary(doc.npcs),
    appliedLive,
  };
}

function normalizeItemTextureEffects(raw, itemId) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw httpError(`Item ${itemId}: textureEffects must be an array`);
  if (raw.length > MAX_ITEM_TEXTURE_EFFECTS) {
    throw httpError(`Item ${itemId}: keep at most ${MAX_ITEM_TEXTURE_EFFECTS} texture effects`);
  }
  const round = (n, d = 4) => Math.round(n * (10 ** d)) / (10 ** d);
  const clamp = (val, min, max, label) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < min || n > max) {
      throw httpError(`Item ${itemId}: textureEffect ${label} must be between ${min} and ${max}`);
    }
    return n;
  };
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw httpError(`Item ${itemId}: invalid textureEffect entry`);
    }
    const target = entry.target === "texture" ? "texture" : entry.target === "color" ? "color" : null;
    if (!target) throw httpError(`Item ${itemId}: textureEffect target must be "color" or "texture"`);
    const slot = Number(entry.slot);
    if (!Number.isInteger(slot) || slot < 0 || slot > (target === "color" ? 65535 : 29999)) {
      throw httpError(`Item ${itemId}: invalid textureEffect slot ${String(entry.slot)}`);
    }
    const slotKey = `${target}:${slot}`;
    if (seen.has(slotKey)) throw httpError(`Item ${itemId}: duplicate textureEffect for ${slotKey}`);
    seen.add(slotKey);

    const source = entry.source === "pattern" ? "pattern" : entry.source === "cache" ? "cache" : null;
    if (!source) throw httpError(`Item ${itemId}: textureEffect source must be "cache" or "pattern"`);
    const projection = entry.projection === undefined ? "box" : entry.projection;
    if (typeof projection !== "string" || !TEXTURE_EFFECT_PROJECTIONS.has(projection)) {
      throw httpError(`Item ${itemId}: invalid textureEffect projection "${String(projection)}"`);
    }
    const clean = { target, slot, source, projection };
    if (source === "cache") {
      const textureId = Number(entry.textureId);
      if (!Number.isInteger(textureId) || textureId < 0 || textureId > 29999) {
        throw httpError(`Item ${itemId}: textureEffect textureId must be 0..29999`);
      }
      clean.textureId = textureId;
    } else {
      const pattern = entry.pattern ?? "flame";
      if (typeof pattern !== "string" || !TEXTURE_EFFECT_PATTERNS.has(pattern)) {
        throw httpError(`Item ${itemId}: invalid textureEffect pattern "${String(pattern)}"`);
      }
      clean.pattern = pattern;
      if (!Array.isArray(entry.colours) || entry.colours.length < 2 || entry.colours.length > 8
        || !entry.colours.every((c) => typeof c === "string" && HEX_COLOR_RE.test(c))) {
        throw httpError(`Item ${itemId}: textureEffect colours must have 2..8 #rrggbb hex values`);
      }
      clean.colours = entry.colours.map((c) => c.toLowerCase());
    }
    if (entry.scroll !== undefined) {
      if (!Array.isArray(entry.scroll) || entry.scroll.length !== 2) {
        throw httpError(`Item ${itemId}: textureEffect scroll must be [u, v]`);
      }
      clean.scroll = [round(clamp(entry.scroll[0], -8, 8, "scroll U")), round(clamp(entry.scroll[1], -8, 8, "scroll V"))];
    } else if (source === "pattern") {
      clean.scroll = [0, -0.3];
    }
    if (entry.scale !== undefined) {
      if (!Array.isArray(entry.scale) || entry.scale.length !== 2) {
        throw httpError(`Item ${itemId}: textureEffect scale must be [u, v]`);
      }
      const scale = [round(clamp(entry.scale[0], 0.05, 16, "scale U")), round(clamp(entry.scale[1], 0.05, 16, "scale V"))];
      if (scale[0] !== 1 || scale[1] !== 1) clean.scale = scale;
    }
    if (entry.offset !== undefined) {
      if (!Array.isArray(entry.offset) || entry.offset.length !== 2) {
        throw httpError(`Item ${itemId}: textureEffect offset must be [u, v]`);
      }
      const offset = [round(clamp(entry.offset[0], -16, 16, "offset U")), round(clamp(entry.offset[1], -16, 16, "offset V"))];
      if (offset[0] !== 0 || offset[1] !== 0) clean.offset = offset;
    }
    if (entry.rotation !== undefined) {
      const rotation = round(clamp(entry.rotation, -360, 360, "rotation"), 2);
      if (rotation !== 0) clean.rotation = rotation;
    }
    if (entry.spin !== undefined) {
      const spin = round(clamp(entry.spin, -720, 720, "spin"), 2);
      if (spin !== 0) clean.spin = spin;
    }
    if (entry.wrap !== undefined) {
      if (typeof entry.wrap !== "string" || !TEXTURE_EFFECT_WRAPS.has(entry.wrap)) {
        throw httpError(`Item ${itemId}: invalid textureEffect wrap "${String(entry.wrap)}"`);
      }
      if (entry.wrap !== "repeat") clean.wrap = entry.wrap;
    }
    if (entry.colorize !== undefined && entry.colorize !== null && entry.colorize !== "") {
      if (typeof entry.colorize !== "string" || !HEX_COLOR_RE.test(entry.colorize)) {
        throw httpError(`Item ${itemId}: textureEffect colorize must be a #rrggbb hex color`);
      }
      clean.colorize = entry.colorize.toLowerCase();
    }
    if (entry.tint !== undefined) {
      if (typeof entry.tint !== "string" || !HEX_COLOR_RE.test(entry.tint)) {
        throw httpError(`Item ${itemId}: textureEffect tint must be a #rrggbb hex color`);
      }
      if (entry.tint.toLowerCase() !== "#ffffff") clean.tint = entry.tint.toLowerCase();
    }
    if (entry.hue !== undefined) {
      const hue = round(clamp(entry.hue, -180, 180, "hue"), 2);
      if (hue !== 0) clean.hue = hue;
    }
    if (entry.saturation !== undefined) {
      const saturation = round(clamp(entry.saturation, 0, 4, "saturation"), 3);
      if (saturation !== 1) clean.saturation = saturation;
    }
    if (entry.brightness !== undefined) {
      const brightness = round(clamp(entry.brightness, 0, 4, "brightness"), 3);
      if (brightness !== 1) clean.brightness = brightness;
    }
    if (entry.contrast !== undefined) {
      const contrast = round(clamp(entry.contrast, 0, 4, "contrast"), 3);
      if (contrast !== 1) clean.contrast = contrast;
    }
    if (entry.opacity !== undefined) {
      const opacity = round(clamp(entry.opacity, 0, 1, "opacity"), 3);
      if (opacity !== 1) clean.opacity = opacity;
    }
    if (entry.seed !== undefined && source === "pattern") {
      const seed = Math.round(clamp(entry.seed, 0, 2147483647, "seed"));
      if (seed !== 1) clean.seed = seed;
    }
    if (typeof entry.preset === "string" && entry.preset.trim() && entry.preset.length <= 64) {
      clean.preset = entry.preset.trim();
    }
    out.push(clean);
  }
  return out;
}

function editedGameplaySummary(rows) {
  return rows
    .filter((row) => row && (row.edited === true || (Array.isArray(row.effects) && row.effects.length > 0) || (Array.isArray(row.textureEffects) && row.textureEffects.length > 0)))
    .map((row) => ({
      id: row.id,
      name: row.name ?? `Item ${row.id}`,
      edited: Boolean(row.edited),
      effectsCount: Array.isArray(row.effects) ? row.effects.filter((e) => e?.enabled !== false).length : 0,
      textureEffectsCount: Array.isArray(row.textureEffects) ? row.textureEffects.length : 0,
      hasSpecial: Boolean(row.specialAttack?.from || row.specialAttack?.energy || row.specialAttack?.custom),
    }));
}

function snapshotItemGameplay(root, id = null) {
  const rows = readItemGameplay(root);
  if (id !== null) {
    if (!Number.isInteger(id) || id < 0) throw httpError("Invalid item ID");
    const row = rows.find((entry) => entry && entry.id === id) ?? null;
    return { id, row, edited: Boolean(row?.edited) };
  }
  return { edited: editedGameplaySummary(rows) };
}

function applyEditedRegularItemLive(core, row) {
  const def = core.ItemDefinition?.forId?.(row.id);
  if (!def || def === core.ItemDefinition?.DEFAULT) return false;
  if (typeof row.examine === "string") def.examine = row.examine;
  if (typeof row.equipmentType === "string" && core.EquipmentType?.[row.equipmentType]) {
    def.equipmentType = core.EquipmentType[row.equipmentType];
  }
  if (row.weaponInterface !== undefined) {
    def.weaponInterface = row.weaponInterface && core.WeaponInterfaces?.[row.weaponInterface]
      ? core.WeaponInterfaces[row.weaponInterface]
      : null;
  }
  for (const key of ["doubleHanded", "stackable", "dropable", "sellable"]) {
    if (typeof row[key] === "boolean") def[key] = row[key];
  }
  if (typeof row.tradeable === "boolean") {
    def.tradeable = row.tradeable;
    def.untradeable = !row.tradeable;
    def.playerTradeable = row.tradeable;
  }
  for (const key of ["value", "highAlch", "lowAlch", "weight", "attackSpeed", "attackRange"]) {
    if (Number.isFinite(row[key])) def[key] = row[key];
  }
  if (Array.isArray(row.bonuses) && row.bonuses.length === 14) def.bonuses = [...row.bonuses];
  if (Array.isArray(row.requirements) && row.requirements.length >= 23) def.requirements = [...row.requirements];
  if (row.specialAttack && core.CombatSpecial?.setItemSpecial) {
    core.CombatSpecial.setItemSpecial(row.id, { from: row.specialAttack.from, drainAmount: row.specialAttack.energy });
  }
  return true;
}

/**
 * Overwrites (or inserts) a regular OSRS item's gameplay entry in `server/data/definitions/item-gameplay.json`.
 * Preserves untouched fields (animations, note links, equipSound, etc.) and applies changes live in memory.
 */
function saveRegularItemGameplay(core, root, payload) {
  const input = payload?.item;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw httpError("Missing item payload");
  const id = Number(input.id);
  const counts = core.CacheDefinitions.getBaseCounts?.() ?? core.CacheDefinitions.getCounts();
  const baseCount = counts.items;
  if (!Number.isInteger(id) || id < 0 || id >= baseCount) {
    throw httpError(`Regular item ID must be an integer below ${baseCount}`);
  }
  const cached = core.CacheDefinitions.getItem(id);
  if (!cached || cached.name === "null") {
    throw httpError(`Regular item ${id} does not exist in the OSRS cache`, 404);
  }

  const rows = readItemGameplay(root);
  const existingIndex = rows.findIndex((entry) => entry && entry.id === id);
  const previous = existingIndex >= 0 ? rows[existingIndex] : null;

  if (input.equipmentType !== undefined && (typeof input.equipmentType !== "string" || (core.EquipmentType && !core.EquipmentType[input.equipmentType]))) {
    throw httpError(`Item ${id}: invalid equipmentType "${String(input.equipmentType)}"`);
  }
  if (input.weaponInterface !== undefined && input.weaponInterface !== "" && input.weaponInterface !== null) {
    if (typeof input.weaponInterface !== "string" || (core.WeaponInterfaces && !core.WeaponInterfaces[input.weaponInterface])) {
      throw httpError(`Item ${id}: invalid weaponInterface "${String(input.weaponInterface)}"`);
    }
  }
  for (const key of ITEM_BOOL_FIELDS) {
    if (input[key] !== undefined && typeof input[key] !== "boolean") {
      throw httpError(`Item ${id}: ${key} must be boolean`);
    }
  }
  for (const key of ["value", "highAlch", "lowAlch", "weight", "attackSpeed", "attackRange"]) {
    if (input[key] !== undefined && !Number.isFinite(Number(input[key]))) {
      throw httpError(`Item ${id}: invalid ${key}`);
    }
  }
  if (input.attackSpeed !== undefined && (!Number.isInteger(Number(input.attackSpeed)) || Number(input.attackSpeed) < 1 || Number(input.attackSpeed) > 20)) {
    throw httpError(`Item ${id}: attackSpeed must be an integer 1..20`);
  }
  if (input.attackRange !== undefined && (!Number.isInteger(Number(input.attackRange)) || Number(input.attackRange) < 1 || Number(input.attackRange) > 20)) {
    throw httpError(`Item ${id}: attackRange must be an integer 1..20`);
  }
  if (input.bonuses !== undefined) {
    if (!Array.isArray(input.bonuses) || input.bonuses.length !== 14 || !input.bonuses.every(Number.isFinite)) {
      throw httpError(`Item ${id}: bonuses must be an array of 14 numbers`);
    }
  }
  if (input.requirements !== undefined) {
    if (!Array.isArray(input.requirements) || input.requirements.length < 23 || input.requirements.length > 24 || !input.requirements.every(Number.isFinite)) {
      throw httpError(`Item ${id}: requirements must be an array of 23-24 numbers`);
    }
  }
  let normalizedSpecialAttack = undefined;
  if (input.specialAttack !== undefined) {
    normalizedSpecialAttack = input.specialAttack ? validateSpecialAttack(id, input.specialAttack) : null;
  }
  let normalizedEffects = [];
  if (input.effects !== undefined) {
    try {
      normalizedEffects = normalizeWeaponEffects(input.effects, id);
    } catch (error) {
      throw httpError(error.message, 400);
    }
  }
  const hasTextureEffects = input.textureEffects !== undefined;
  const normalizedTextureEffects = hasTextureEffects
    ? normalizeItemTextureEffects(input.textureEffects, id)
    : undefined;

  const nextRow = {
    ...(previous ?? {
      id,
      name: cached.name,
      examine: cached.examine ?? "",
      equipmentType: "NONE",
      doubleHanded: false,
      stackable: false,
      tradeable: false,
      dropable: true,
      sellable: false,
      noted: cached.noteTemplate !== -1,
      value: cached.price ?? 0,
      highAlch: 0,
      lowAlch: 0,
      dropValue: cached.price ?? 0,
      noteId: cached.note ?? -1,
      blockAnim: 424,
      standAnim: 808,
      walkAnim: 819,
      runAnim: 824,
      standTurnAnim: 823,
      turn180Anim: 820,
      turn90CWAnim: 821,
      turn90CCWAnim: 821,
      weight: cached.weight ?? 0,
    }),
    id,
    // Always preserve the cache item's canonical name so ItemDefinitionLoader's name check matches.
    name: cached.name,
    edited: true,
  };

  if (typeof input.examine === "string") nextRow.examine = input.examine.slice(0, 200);
  if (typeof input.equipmentType === "string") nextRow.equipmentType = input.equipmentType;
  if (input.weaponInterface !== undefined) {
    if (input.weaponInterface) nextRow.weaponInterface = input.weaponInterface;
    else delete nextRow.weaponInterface;
  }
  for (const key of ITEM_BOOL_FIELDS) {
    if (input[key] !== undefined) nextRow[key] = input[key];
  }
  for (const key of ["value", "highAlch", "lowAlch", "attackSpeed", "attackRange"]) {
    if (input[key] !== undefined) nextRow[key] = Math.round(Number(input[key]));
  }
  if (input.weight !== undefined) nextRow.weight = Number(input.weight);
  if (input.bonuses !== undefined) {
    nextRow.bonuses = input.bonuses.map((value, idx) => (idx === 12 ? Number(value) : Math.round(Number(value))));
  }
  if (input.requirements !== undefined) {
    nextRow.requirements = input.requirements.map((value) => Math.max(0, Math.min(126, Math.round(Number(value)))));
  }
  if (normalizedSpecialAttack !== undefined) {
    if (normalizedSpecialAttack) nextRow.specialAttack = normalizedSpecialAttack;
    else delete nextRow.specialAttack;
  }
  if (normalizedEffects.length > 0) nextRow.effects = normalizedEffects;
  else delete nextRow.effects;
  if (hasTextureEffects) {
    if (normalizedTextureEffects.length > 0) nextRow.textureEffects = normalizedTextureEffects;
    else delete nextRow.textureEffects;
  }

  const nextRows = existingIndex >= 0
    ? rows.map((entry, idx) => (idx === existingIndex ? nextRow : entry))
    : [...rows, nextRow].sort((left, right) => (left?.id ?? 0) - (right?.id ?? 0));

  writeCompactJsonArrayAtomic(itemGameplayPath(root), nextRows);
  const appliedLive = applyEditedRegularItemLive(core, nextRow);
  return {
    saved: nextRow,
    edited: editedGameplaySummary(nextRows),
    appliedLive,
    restartRequired: false,
  };
}

function snapshotItems(root) {
  const items = readItems(root);
  return { items, revision: revisionOf(items), restartRequired: true };
}

function snapshotNpcs(root) {
  const npcs = readNpcs(root);
  return { npcs, revision: revisionOf(npcs), restartRequired: true };
}

function checkModelFile(root, relPath) {
  if (typeof relPath !== "string" || !MODEL_PATH_RE.test(relPath) || relPath.split("/").includes("..")) {
    throw httpError(`Invalid model path "${String(relPath)}" (must be a .dat file under data/models)`);
  }
  const base = fs.realpathSync(modelsRoot(root));
  const resolved = path.resolve(base, ...relPath.split("/"));
  if (!fs.existsSync(resolved)) throw httpError(`Model file data/models/${relPath} does not exist`, 404);
  const real = fs.realpathSync(resolved);
  if (!real.startsWith(`${base}${path.sep}`)) throw httpError(`Model path escapes data/models: ${relPath}`);
  const bytes = fs.readFileSync(real);
  if (bytes.length < 18 || bytes.length > 1024 * 1024) throw httpError(`Model data/models/${relPath} must be 18 bytes..1 MiB`);
  if (!Assets.isCacheModel(bytes)) throw httpError(`Model data/models/${relPath} is not a valid cache model`);
  return bytes;
}

function checkModelPacketSize(id, bytes) {
  const payload = { gamemodeId: "server", datasets: [{ key: "customModels", rows: [{ id, data: bytes.toString("base64") }] }] };
  if (deflateSync(Buffer.from(JSON.stringify(payload))).length + 8 > PACKET_LIMIT) {
    throw httpError(`Model ${id} exceeds the 65535-byte client packet budget`, 413);
  }
}

/**
 * Ensures an uploaded asset (data/assets/model/<hash>.dat) has a `.dat` copy under
 * `server/data/models/custom-assets/model-<id>.dat` so `custom-items.json` and `custom-npcs.json`
 * can reference it cleanly through `models`.
 */
function ensureAssetModelInLibrary(root, assetId) {
  const asset = Assets.assetsOf(root).find((entry) => entry.kind === "model" && entry.id === assetId);
  if (!asset) return null;
  const bytes = Assets.readAsset(root, asset);
  if (!bytes || !Buffer.isBuffer(bytes)) return null;
  const rel = `custom-assets/model-${assetId}.dat`;
  const dest = path.join(modelsRoot(root), "custom-assets", `model-${assetId}.dat`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (!fs.existsSync(dest) || !fs.readFileSync(dest).equals(bytes)) {
    fs.writeFileSync(dest, bytes);
  }
  return rel;
}

/** Collects every model ID already allocated across custom-items.json, custom-npcs.json and assets. */
function collectAllModelIds(root, items, npcs) {
  const used = new Set();
  for (const row of items) {
    for (const key of Object.keys(row?.models ?? {})) {
      const id = Number(key);
      if (Number.isInteger(id)) used.add(id);
    }
  }
  for (const row of npcs) {
    for (const key of Object.keys(row?.models ?? {})) {
      const id = Number(key);
      if (Number.isInteger(id)) used.add(id);
    }
  }
  for (const asset of Assets.assetsOf(root)) {
    if (asset.kind === "model" && Number.isInteger(asset.id)) used.add(asset.id);
  }
  return used;
}

function allocateModelId(used) {
  let id = 1000000;
  while (used.has(id)) id += 1;
  used.add(id);
  return id;
}

/** Maps relative `.dat` path -> existing model ID already declared in an array of custom rows. */
function existingModelPathMap(rows) {
  const byPath = new Map();
  const byId = new Map();
  for (const row of rows) {
    for (const [rawId, relPath] of Object.entries(row?.models ?? {})) {
      const id = Number(rawId);
      if (Number.isInteger(id) && typeof relPath === "string") {
        if (!byPath.has(relPath)) byPath.set(relPath, id);
        byId.set(id, relPath);
      }
    }
  }
  return { byPath, byId };
}

function validateSpecialAttack(id, special) {
  try {
    return normalizeSpecialAttack(special, id);
  } catch (error) {
    throw httpError(String(error?.message ?? `Invalid specialAttack for item ${id}`), 400);
  }
}

function resolveItemModels(root, row, otherItems, allNpcs) {
  const otherMap = existingModelPathMap(otherItems);
  const usedIds = collectAllModelIds(root, otherItems, allNpcs);
  const ownModels = {};
  const objType = { ...(row.objType ?? {}) };
  const incomingModels = row.models && typeof row.models === "object" && !Array.isArray(row.models) ? row.models : {};
  const slotLibraryPaths = row.slotLibraryPaths && typeof row.slotLibraryPaths === "object" ? row.slotLibraryPaths : {};

  // Keep any explicit incoming model entries not already declared by another item.
  const incomingById = new Map();
  for (const [rawId, relPath] of Object.entries(incomingModels)) {
    const id = Number(rawId);
    if (Number.isInteger(id) && id >= 1000000 && typeof relPath === "string") {
      incomingById.set(id, relPath);
    }
  }

  const assignPath = (relPath, preferredId = null) => {
    const bytes = checkModelFile(root, relPath);
    if (otherMap.byPath.has(relPath)) {
      const sharedId = otherMap.byPath.get(relPath);
      checkModelPacketSize(sharedId, bytes);
      return sharedId;
    }
    for (const [existingId, existingPath] of Object.entries(ownModels)) {
      if (existingPath === relPath) return Number(existingId);
    }
    let id = preferredId !== null && Number.isInteger(preferredId) && preferredId >= 1000000 && !usedIds.has(preferredId)
      ? preferredId
      : allocateModelId(usedIds);
    usedIds.add(id);
    checkModelPacketSize(id, bytes);
    ownModels[String(id)] = relPath;
    return id;
  };

  for (const field of ITEM_MODEL_FIELDS) {
    if (typeof slotLibraryPaths[field] === "string" && slotLibraryPaths[field].trim()) {
      objType[field] = assignPath(slotLibraryPaths[field].trim());
      continue;
    }
    const value = objType[field];
    if (Number.isInteger(value) && value >= 1000000) {
      if (otherMap.byId.has(value)) continue; // Already declared by another item in custom-items.json.
      if (ownModels[String(value)]) continue;
      if (incomingById.has(value)) {
        const rel = incomingById.get(value);
        const bytes = checkModelFile(root, rel);
        checkModelPacketSize(value, bytes);
        ownModels[String(value)] = rel;
        usedIds.add(value);
        continue;
      }
      // If it came from data/assets/model/<hash>.dat, copy into data/models/custom-assets/ so ItemDefinitionLoader loads it.
      const exportedRel = ensureAssetModelInLibrary(root, value);
      if (exportedRel) {
        const bytes = checkModelFile(root, exportedRel);
        checkModelPacketSize(value, bytes);
        ownModels[String(value)] = exportedRel;
        usedIds.add(value);
        continue;
      }
      throw httpError(`Item ${row.id} references model ${value} which has no .dat file under data/models/`);
    }
  }

  return { objType, models: ownModels };
}

function validateItemRow(core, row, allModelIds) {
  const counts = core.CacheDefinitions.getBaseCounts?.() ?? core.CacheDefinitions.getCounts();
  const baseCount = counts.items;
  const id = row.id;
  if (!Number.isInteger(id) || id < Math.max(50000, baseCount) || id > 65022) {
    throw httpError(`Custom item ID must be an integer between ${Math.max(50000, baseCount)} and 65022`);
  }
  if (core.CacheDefinitions.hasCustomDefinition?.("item", id)) {
    throw httpError(`Item ID ${id} already belongs to a cache-editor definition`);
  }
  if (row.baseItemId !== undefined) {
    if (!Number.isInteger(row.baseItemId) || row.baseItemId < 0 || row.baseItemId >= baseCount) {
      throw httpError(`Item ${id}: baseItemId must be omitted or a cache item ID below ${baseCount}`);
    }
    const base = core.CacheDefinitions.getItem(row.baseItemId);
    if (!base || base.name === "null") {
      throw httpError(`Item ${id}: baseItemId ${row.baseItemId} does not exist in the OSRS cache`);
    }
  }
  const objType = row.objType;
  if (!objType || typeof objType !== "object" || Array.isArray(objType)) {
    throw httpError(`Item ${id} is missing objType`);
  }
  if (typeof objType.name !== "string" || !objType.name.trim()) {
    throw httpError(`Item ${id} must have a non-empty name`);
  }
  for (const key of ["inventoryActions", "groundActions"]) {
    if (objType[key] !== undefined) {
      if (!Array.isArray(objType[key]) || objType[key].length !== 5 || !objType[key].every((entry) => entry === null || typeof entry === "string")) {
        throw httpError(`Item ${id}: ${key} must have exactly 5 string-or-null entries`);
      }
    }
  }
  for (const [fromKey, toKey] of [["recolorFrom", "recolorTo"], ["retextureFrom", "retextureTo"]]) {
    const from = objType[fromKey];
    const to = objType[toKey];
    if (from !== undefined && (!Array.isArray(from) || !from.every(Number.isInteger))) throw httpError(`Item ${id}: invalid ${fromKey}`);
    if (to !== undefined && (!Array.isArray(to) || !to.every(Number.isInteger))) throw httpError(`Item ${id}: invalid ${toKey}`);
    if ((from?.length ?? 0) !== (to?.length ?? 0)) throw httpError(`Item ${id}: ${fromKey} and ${toKey} must have matching lengths`);
  }
  for (const field of ITEM_MODEL_FIELDS) {
    const value = objType[field];
    if (value !== undefined && (!Number.isInteger(value) || value < -1)) throw httpError(`Item ${id}: invalid objType.${field}`);
    if (Number.isInteger(value) && value >= 1000000 && !allModelIds.has(value)) {
      throw httpError(`Item ${id}: references missing custom model ${value}`);
    }
  }
  for (const field of ["manwearXOff", "manwearYOff", "manwearZOff", "womanwearXOff", "womanwearYOff", "womanwearZOff"]) {
    const value = objType[field];
    if (value !== undefined && (!Number.isInteger(value) || value < -512 || value > 512)) {
      throw httpError(`Item ${id}: objType.${field} must be an integer between -512 and 512`);
    }
  }
  if (row.itemDef !== undefined) {
    if (!row.itemDef || typeof row.itemDef !== "object" || Array.isArray(row.itemDef)) {
      throw httpError(`Item ${id}: itemDef must be an object`);
    }
    for (const [key, value] of Object.entries(row.itemDef)) {
      if (key === "equipmentType") {
        if (typeof value !== "string" || (core.EquipmentType && !core.EquipmentType[value])) {
          throw httpError(`Item ${id}: invalid equipmentType "${String(value)}"`);
        }
      } else if (key === "weaponInterface") {
        if (typeof value !== "string" || (core.WeaponInterfaces && !core.WeaponInterfaces[value])) {
          throw httpError(`Item ${id}: invalid weaponInterface "${String(value)}"`);
        }
      } else if (key === "bonuses" || key === "requirements") {
        if (!Array.isArray(value) || !value.every(Number.isFinite)) {
          throw httpError(`Item ${id}: invalid itemDef.${key}`);
        }
      } else if (ITEM_BOOL_FIELDS.has(key)) {
        if (typeof value !== "boolean") throw httpError(`Item ${id}: itemDef.${key} must be boolean`);
      } else if (!Number.isFinite(value)) {
        throw httpError(`Item ${id}: invalid itemDef.${key}`);
      }
    }
  }
  if (row.specialAttack !== undefined) validateSpecialAttack(id, row.specialAttack);
  if (row.effects !== undefined) {
    try {
      normalizeWeaponEffects(row.effects, id);
    } catch (error) {
      throw httpError(error.message, 400);
    }
  }
  if (row.textureEffects !== undefined) {
    normalizeItemTextureEffects(row.textureEffects, id);
  }

  const { effects: _serverOnlyEffects, ...clientRow } = row;
  const encoded = deflateSync(Buffer.from(JSON.stringify({ gamemodeId: "server", datasets: [{ key: "customItems", rows: [clientRow] }] })));
  if (encoded.length + 8 > PACKET_LIMIT) {
    throw httpError(`Item ${id} exceeds the 65535-byte client packet budget`, 413);
  }
}

/**
 * Adds or overwrites an item in `server/data/definitions/custom-items.json` (or removes `removeId`).
 * Preserves any unedited rows and any `visuals`/`retainWornModelForAnimations` fields on an overwritten row.
 */
function saveItem(core, root, payload) {
  const existing = readItems(root);
  if (payload?.revision && payload.revision !== revisionOf(existing)) {
    throw httpError("custom-items.json changed since it was loaded; reload before saving", 409);
  }
  if (payload?.removeId !== undefined) {
    const removeId = Number(payload.removeId);
    if (!Number.isInteger(removeId)) throw httpError("Invalid removeId");
    const removed = existing.find((entry) => entry.id === removeId);
    const remaining = existing.filter((entry) => entry.id !== removeId);
    // Transfer any model definitions owned by the removed item if another item still references them.
    if (removed?.models && remaining.length) {
      for (const [rawModelId, relPath] of Object.entries(removed.models)) {
        const modelId = Number(rawModelId);
        const stillUsed = remaining.find((entry) =>
          ITEM_MODEL_FIELDS.some((field) => entry.objType?.[field] === modelId));
        if (stillUsed) {
          stillUsed.models = { ...(stillUsed.models ?? {}), [rawModelId]: relPath };
        }
      }
    }
    writeJsonAtomic(itemsPath(root), remaining);
    return snapshotItems(root);
  }

  const input = payload?.item;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw httpError("Missing item payload");
  const id = Number(input.id);
  const previous = existing.find((entry) => entry.id === id);
  const others = existing.filter((entry) => entry.id !== id);
  const allNpcs = readNpcs(root);

  const { objType, models } = resolveItemModels(root, input, others, allNpcs);
  let normalizedEffects = [];
  if (input.effects !== undefined) {
    try {
      normalizedEffects = normalizeWeaponEffects(input.effects, id);
    } catch (error) {
      throw httpError(error.message, 400);
    }
  }
  const normalizedTextureEffects = input.textureEffects !== undefined
    ? normalizeItemTextureEffects(input.textureEffects, id)
    : (previous?.textureEffects ? normalizeItemTextureEffects(previous.textureEffects, id) : []);
  const normalizedSpecialAttack = input.specialAttack ? validateSpecialAttack(id, input.specialAttack) : undefined;
  const nextRow = {
    id,
    ...(input.baseItemId !== undefined && input.baseItemId !== null ? { baseItemId: Number(input.baseItemId) } : {}),
    objType,
    ...(input.itemDef && Object.keys(input.itemDef).length > 0 ? { itemDef: input.itemDef } : {}),
    ...(Object.keys(models).length > 0 ? { models } : {}),
    ...(normalizedSpecialAttack ? { specialAttack: normalizedSpecialAttack } : {}),
    ...(normalizedEffects.length > 0 ? { effects: normalizedEffects } : {}),
    ...(normalizedTextureEffects.length > 0 ? { textureEffects: normalizedTextureEffects } : {}),
    ...(previous?.retainWornModelForAnimations ? { retainWornModelForAnimations: previous.retainWornModelForAnimations } : {}),
    ...(previous?.visuals ? { visuals: previous.visuals } : {}),
  };

  // Preserve any models previously owned by this row if another item still references them.
  if (previous?.models) {
    for (const [rawModelId, relPath] of Object.entries(previous.models)) {
      const modelId = Number(rawModelId);
      if (nextRow.models?.[rawModelId]) continue;
      const usedElsewhere = others.some((entry) => ITEM_MODEL_FIELDS.some((field) => entry.objType?.[field] === modelId));
      if (usedElsewhere) {
        nextRow.models = { ...(nextRow.models ?? {}), [rawModelId]: relPath };
      }
    }
  }

  const nextList = [...others, nextRow].sort((left, right) => left.id - right.id);
  const allModelIds = new Set();
  for (const entry of nextList) {
    for (const rawModelId of Object.keys(entry.models ?? {})) allModelIds.add(Number(rawModelId));
  }
  validateItemRow(core, nextRow, allModelIds);
  writeJsonAtomic(itemsPath(root), nextList);
  return { ...snapshotItems(root), saved: nextRow };
}

function resolveNpcModels(root, row, otherNpcs, allItems) {
  const otherMap = existingModelPathMap(otherNpcs);
  const itemMap = existingModelPathMap(allItems);
  const usedIds = collectAllModelIds(root, allItems, otherNpcs);
  const ownModels = {};
  const npcType = { ...(row.npcType ?? {}) };
  const incomingModels = row.models && typeof row.models === "object" && !Array.isArray(row.models) ? row.models : {};
  const incomingById = new Map();
  for (const [rawId, relPath] of Object.entries(incomingModels)) {
    const id = Number(rawId);
    if (Number.isInteger(id) && id >= 1000000 && typeof relPath === "string") incomingById.set(id, relPath);
  }

  const assignPath = (relPath) => {
    const bytes = checkModelFile(root, relPath);
    if (otherMap.byPath.has(relPath)) {
      const sharedId = otherMap.byPath.get(relPath);
      checkModelPacketSize(sharedId, bytes);
      return sharedId;
    }
    if (itemMap.byPath.has(relPath)) {
      const sharedId = itemMap.byPath.get(relPath);
      checkModelPacketSize(sharedId, bytes);
      return sharedId;
    }
    for (const [existingId, existingPath] of Object.entries(ownModels)) {
      if (existingPath === relPath) return Number(existingId);
    }
    const id = allocateModelId(usedIds);
    checkModelPacketSize(id, bytes);
    ownModels[String(id)] = relPath;
    return id;
  };

  const resolveList = (list, pathList) => {
    const raw = Array.isArray(list) ? list : [];
    const paths = Array.isArray(pathList) ? pathList : [];
    const out = [];
    const count = Math.max(raw.length, paths.length);
    for (let i = 0; i < count; i++) {
      if (typeof paths[i] === "string" && paths[i].trim()) {
        out.push(assignPath(paths[i].trim()));
        continue;
      }
      const value = raw[i];
      if (!Number.isInteger(value) || value < 0) continue;
      if (value >= 1000000) {
        if (!otherMap.byId.has(value) && !itemMap.byId.has(value) && !ownModels[String(value)]) {
          if (incomingById.has(value)) {
            const rel = incomingById.get(value);
            const bytes = checkModelFile(root, rel);
            checkModelPacketSize(value, bytes);
            ownModels[String(value)] = rel;
            usedIds.add(value);
          } else {
            const exportedRel = ensureAssetModelInLibrary(root, value);
            if (!exportedRel) throw httpError(`NPC ${row.id} references model ${value} which has no .dat file under data/models/`);
            const bytes = checkModelFile(root, exportedRel);
            checkModelPacketSize(value, bytes);
            ownModels[String(value)] = exportedRel;
            usedIds.add(value);
          }
        }
      }
      out.push(value);
    }
    return out;
  };

  npcType.modelIds = resolveList(npcType.modelIds, row.modelLibraryPaths);
  npcType.chatheadModelIds = resolveList(npcType.chatheadModelIds, row.chatheadLibraryPaths);
  let chathead;
  if (row.chathead && typeof row.chathead === "object" && !Array.isArray(row.chathead)) {
    const resolvedChatheadIds = row.chathead.source === "custom"
      ? resolveList(row.chathead.modelIds, row.chatheadCustomLibraryPaths)
      : null;
    chathead = normalizeNpcChathead(row.chathead, row.id, resolvedChatheadIds);
  }
  return { npcType, models: ownModels, chathead };
}

function validateNpcRow(core, row, allModelIds) {
  const counts = core.CacheDefinitions.getBaseCounts?.() ?? core.CacheDefinitions.getCounts();
  const baseCount = counts.npcs;
  const id = row.id;
  if (!Number.isInteger(id) || id < Math.max(50000, baseCount) || id >= 65535) {
    throw httpError(`Custom NPC ID must be an integer between ${Math.max(50000, baseCount)} and 65534`);
  }
  const owner = core.CacheDefinitions.getCustomDefinitionOwner?.("npc", id);
  if (owner !== undefined && owner !== CUSTOM_NPCS_SOURCE) {
    throw httpError(`NPC ID ${id} already belongs to ${owner}`);
  }
  if (row.baseNpcId !== undefined) {
    if (!Number.isInteger(row.baseNpcId) || row.baseNpcId < 0 || row.baseNpcId >= baseCount) {
      throw httpError(`NPC ${id}: baseNpcId must be omitted or a cache NPC ID below ${baseCount}`);
    }
    if (core.CacheDefinitions.hasDefinition?.("npc", row.baseNpcId) === false) {
      throw httpError(`NPC ${id}: baseNpcId ${row.baseNpcId} does not exist in the OSRS cache`);
    }
  }
  const npcType = row.npcType;
  if (!npcType || typeof npcType !== "object" || Array.isArray(npcType)) throw httpError(`NPC ${id} is missing npcType`);
  if (typeof npcType.name !== "string" || !npcType.name.trim()) throw httpError(`NPC ${id} must have a non-empty name`);
  if (!row.playerAppearance && (!Array.isArray(npcType.modelIds) || npcType.modelIds.length === 0)) {
    throw httpError(`NPC ${id} needs at least one body model`);
  }
  if (npcType.modelIds !== undefined && !Array.isArray(npcType.modelIds)) {
    throw httpError(`NPC ${id}: modelIds must be an array`);
  }
  for (const modelId of [...(npcType.modelIds ?? []), ...(npcType.chatheadModelIds ?? []), ...(row.chathead?.modelIds ?? [])]) {
    if (!Number.isInteger(modelId) || modelId < 0) throw httpError(`NPC ${id}: invalid model id ${String(modelId)}`);
    if (modelId >= 1000000 && !allModelIds.has(modelId)) throw httpError(`NPC ${id}: references missing custom model ${modelId}`);
  }
  if (row.playerAppearance !== undefined) {
    normalizeNpcAppearance(row.playerAppearance, id);
  }
  if (row.chathead !== undefined) {
    normalizeNpcChathead(row.chathead, id);
  }
  if (npcType.actions !== undefined) {
    if (!Array.isArray(npcType.actions) || npcType.actions.length > 5 || !npcType.actions.every((entry) => entry === null || typeof entry === "string")) {
      throw httpError(`NPC ${id}: actions must be an array of up to 5 string-or-null entries`);
    }
  }
  for (const [fromKey, toKey] of [["recolorFrom", "recolorTo"], ["retextureFrom", "retextureTo"]]) {
    const from = npcType[fromKey];
    const to = npcType[toKey];
    if (from !== undefined && (!Array.isArray(from) || !from.every(Number.isInteger))) throw httpError(`NPC ${id}: invalid ${fromKey}`);
    if (to !== undefined && (!Array.isArray(to) || !to.every(Number.isInteger))) throw httpError(`NPC ${id}: invalid ${toKey}`);
    if ((from?.length ?? 0) !== (to?.length ?? 0)) throw httpError(`NPC ${id}: ${fromKey} and ${toKey} must have matching lengths`);
  }
  if (row.npcDef !== undefined) {
    if (!row.npcDef || typeof row.npcDef !== "object" || Array.isArray(row.npcDef)) throw httpError(`NPC ${id}: npcDef must be an object`);
    for (const [key, value] of Object.entries(row.npcDef)) {
      if (key === "attackType") {
        if (typeof value !== "string" || !["MELEE", "RANGED", "MAGIC", "melee", "ranged", "magic"].includes(value)) {
          throw httpError(`NPC ${id}: attackType must be MELEE, RANGED or MAGIC`);
        }
      } else if (NPC_BOOL_FIELDS.has(key)) {
        if (typeof value !== "boolean") throw httpError(`NPC ${id}: npcDef.${key} must be boolean`);
      } else if (NPC_INT_LIMITS[key]) {
        const [min, max] = NPC_INT_LIMITS[key];
        if (!Number.isInteger(value) || value < min || value > max) throw httpError(`NPC ${id}: npcDef.${key} must be an integer ${min}..${max}`);
      } else {
        throw httpError(`NPC ${id}: unknown npcDef field "${key}"`);
      }
    }
  }
}

/** Adds or overwrites an NPC in `server/data/definitions/custom-npcs.json` (or removes `removeId`). */
function saveNpc(core, root, payload) {
  const existing = readNpcs(root);
  if (payload?.revision && payload.revision !== revisionOf(existing)) {
    throw httpError("custom-npcs.json changed since it was loaded; reload before saving", 409);
  }
  if (payload?.removeId !== undefined) {
    const removeId = Number(payload.removeId);
    if (!Number.isInteger(removeId)) throw httpError("Invalid removeId");
    const removed = existing.find((entry) => entry.id === removeId);
    const remaining = existing.filter((entry) => entry.id !== removeId);
    if (removed?.models && remaining.length) {
      for (const [rawModelId, relPath] of Object.entries(removed.models)) {
        const modelId = Number(rawModelId);
        const stillUsed = remaining.find((entry) =>
          (entry.npcType?.modelIds ?? []).includes(modelId)
          || (entry.npcType?.chatheadModelIds ?? []).includes(modelId)
          || (entry.chathead?.modelIds ?? []).includes(modelId));
        if (stillUsed) stillUsed.models = { ...(stillUsed.models ?? {}), [rawModelId]: relPath };
      }
    }
    writeJsonAtomic(npcsPath(root), remaining);
    return snapshotNpcs(root);
  }

  const input = payload?.npc;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw httpError("Missing npc payload");
  const id = Number(input.id);
  const previous = existing.find((entry) => entry.id === id);
  const others = existing.filter((entry) => entry.id !== id);
  const allItems = readItems(root);

  const { npcType, models, chathead } = resolveNpcModels(root, input, others, allItems);
  const playerAppearance = input.playerAppearance !== undefined && input.playerAppearance !== null
    ? normalizeNpcAppearance(input.playerAppearance, id)
    : undefined;
  const nextRow = {
    id,
    ...(input.baseNpcId !== undefined && input.baseNpcId !== null ? { baseNpcId: Number(input.baseNpcId) } : {}),
    npcType,
    ...(input.npcDef && Object.keys(input.npcDef).length > 0 ? { npcDef: input.npcDef } : {}),
    ...(playerAppearance ? { playerAppearance } : {}),
    ...(chathead ? { chathead } : {}),
    ...(Object.keys(models).length > 0 ? { models } : {}),
  };

  if (previous?.models) {
    for (const [rawModelId, relPath] of Object.entries(previous.models)) {
      const modelId = Number(rawModelId);
      if (nextRow.models?.[rawModelId]) continue;
      const usedElsewhere = others.some((entry) =>
        (entry.npcType?.modelIds ?? []).includes(modelId)
        || (entry.npcType?.chatheadModelIds ?? []).includes(modelId)
        || (entry.chathead?.modelIds ?? []).includes(modelId));
      if (usedElsewhere) nextRow.models = { ...(nextRow.models ?? {}), [rawModelId]: relPath };
    }
  }

  const nextList = [...others, nextRow].sort((left, right) => left.id - right.id);
  const allModelIds = new Set();
  for (const entry of [...allItems, ...nextList]) {
    for (const rawModelId of Object.keys(entry.models ?? {})) allModelIds.add(Number(rawModelId));
  }
  validateNpcRow(core, nextRow, allModelIds);

  // Check transport budget for custom NPC definitions packet.
  const defRows = nextList.map((entry) => ({
    kind: "npc",
    id: entry.id,
    baseId: entry.baseNpcId ?? null,
    fields: entry.npcType ?? {},
  }));
  const encoded = deflateSync(Buffer.from(JSON.stringify({ gamemodeId: "server", datasets: [{ key: "customDefinitionsAppend", rows: defRows }] })));
  if (encoded.length + 8 > PACKET_LIMIT) {
    throw httpError("custom-npcs.json exceeds the 65535-byte client transport budget", 413);
  }

  writeJsonAtomic(npcsPath(root), nextList);
  return { ...snapshotNpcs(root), saved: nextRow };
}

/** Registers custom NPCs from `server/data/definitions/custom-npcs.json` under their own source. */
function applyNpcs(core, root) {
  const npcs = readNpcs(root);
  if (!npcs.length) return 0;
  const rows = [];
  for (const entry of npcs) {
    try {
      rows.push({
        kind: "npc",
        id: entry.id,
        baseId: entry.baseNpcId ?? null,
        fields: entry.npcType ?? {},
      });
    } catch (error) {
      console.warn(`[custom-npcs] skipped NPC ${entry?.id}: ${error.message}`);
    }
  }
  return core.CacheDefinitions.registerCustomDefinitions(rows, CUSTOM_NPCS_SOURCE);
}

/** Loads all `.dat` models referenced in `server/data/definitions/custom-npcs.json`. */
function customNpcModels(root) {
  const out = [];
  const seen = new Set();
  for (const entry of readNpcs(root)) {
    for (const [rawId, relPath] of Object.entries(entry.models ?? {})) {
      const id = Number(rawId);
      if (!Number.isInteger(id) || id < 1000000 || seen.has(id)) continue;
      seen.add(id);
      const bytes = checkModelFile(root, relPath);
      checkModelPacketSize(id, bytes);
      out.push({ id, data: bytes.toString("base64") });
    }
  }
  return out;
}

/** Applies server-side `npcDef` combat stats and animations for `custom-npcs.json` entries at startup. */
function applyNpcGameplay(core, root) {
  const npcs = readNpcs(root);
  let applied = 0;
  for (const entry of npcs) {
    if (!entry?.npcDef || !core.CacheDefinitions.hasCustomDefinition?.("npc", entry.id)) continue;
    const def = core.NpcDefinition?.forId?.(entry.id);
    if (!def) continue;
    const extra = entry.npcDef;
    if (core.NpcDefinitionLoader?.applyCustomCombat && (extra.maxHit !== undefined || extra.attackType !== undefined)) {
      core.NpcDefinitionLoader.applyCustomCombat(entry.id, def, {
        maxHit: extra.maxHit,
        attackType: typeof extra.attackType === "string" ? extra.attackType.toLowerCase() : undefined,
      });
    }
    for (const field of ["attackSpeed", "aggressive", "poisonous", "venomous", "immunePoison", "immuneVenom", "attackAnim", "deathAnim", "walkRadius", "huntRange", "respawn"]) {
      if (extra[field] !== undefined) def[field] = extra[field];
    }
    if (extra.blockAnim !== undefined) def.defenceAnim = extra.blockAnim;
    applied++;
  }
  return applied;
}

/** Collects player-geared NPC appearances from `custom-npcs.json` for client login/live sync. */
function allNpcAppearances(root) {
  const byId = new Map();
  try {
    for (const entry of readNpcs(root)) {
      const npcId = Number(entry?.id);
      if (!Number.isInteger(npcId) || npcId < 0 || !entry?.playerAppearance) continue;
      try {
        byId.set(npcId, { npcId, ...normalizeNpcAppearance(entry.playerAppearance, npcId) });
      } catch {
        // Ignore malformed appearance rows rather than failing login sync.
      }
    }
  } catch { /* ignore unreadable custom-npcs */ }
  return [...byId.values()].sort((left, right) => left.npcId - right.npcId);
}

/** Collects custom chathead configs from both `npc-combat-defs.json` (regular NPCs) and `custom-npcs.json` (custom NPCs). */
function allNpcChatheads(root) {
  const byId = new Map();
  try {
    const doc = readNpcCombatDefs(root);
    for (const [rawId, entry] of Object.entries(doc?.npcs ?? {})) {
      const npcId = Number(rawId);
      if (!Number.isInteger(npcId) || npcId < 0 || !entry?.chathead) continue;
      try {
        byId.set(npcId, { npcId, ...normalizeNpcChathead(entry.chathead, npcId) });
      } catch {
        // Ignore malformed chathead rows rather than failing login sync.
      }
    }
  } catch { /* ignore unreadable npc-combat-defs */ }
  try {
    for (const entry of readNpcs(root)) {
      const npcId = Number(entry?.id);
      if (!Number.isInteger(npcId) || npcId < 0 || !entry?.chathead) continue;
      try {
        byId.set(npcId, { npcId, ...normalizeNpcChathead(entry.chathead, npcId) });
      } catch {
        // Ignore malformed chathead rows.
      }
    }
  } catch { /* ignore unreadable custom-npcs */ }
  return [...byId.values()].sort((left, right) => left.npcId - right.npcId);
}

/** Collects custom item texture effects from both `item-gameplay.json` (regular items) and `custom-items.json` (custom items). */
function allItemTextureEffects(root) {
  const byId = new Map();
  try {
    for (const entry of readItemGameplay(root)) {
      const itemId = Number(entry?.id);
      if (!Number.isInteger(itemId) || itemId < 0 || !Array.isArray(entry?.textureEffects) || entry.textureEffects.length === 0) continue;
      try {
        const effects = normalizeItemTextureEffects(entry.textureEffects, itemId);
        if (effects.length > 0) byId.set(itemId, { itemId, effects });
      } catch {
        // Ignore malformed textureEffect rows rather than failing login sync.
      }
    }
  } catch { /* ignore unreadable item-gameplay */ }
  try {
    for (const entry of readItems(root)) {
      const itemId = Number(entry?.id);
      if (!Number.isInteger(itemId) || itemId < 0 || !Array.isArray(entry?.textureEffects) || entry.textureEffects.length === 0) continue;
      try {
        const effects = normalizeItemTextureEffects(entry.textureEffects, itemId);
        if (effects.length > 0) byId.set(itemId, { itemId, effects });
      } catch {
        // Ignore malformed textureEffect rows.
      }
    }
  } catch { /* ignore unreadable custom-items */ }
  return [...byId.values()].sort((left, right) => left.itemId - right.itemId);
}

module.exports = {
  CUSTOM_ITEMS_FILE,
  CUSTOM_NPCS_FILE,
  ITEM_GAMEPLAY_FILE,
  NPC_COMBAT_DEFS_FILE,
  CUSTOM_NPCS_SOURCE,
  itemsPath,
  npcsPath,
  itemGameplayPath,
  npcCombatDefsPath,
  readItems,
  readNpcs,
  readItemGameplay,
  readNpcCombatDefs,
  snapshotItems,
  snapshotNpcs,
  snapshotItemGameplay,
  snapshotNpcGameplay,
  saveItem,
  saveNpc,
  saveRegularItemGameplay,
  saveRegularNpcGameplay,
  applyNpcs,
  customNpcModels,
  applyNpcGameplay,
  allNpcAppearances,
  allNpcChatheads,
  allItemTextureEffects,
  normalizeNpcAppearance,
  normalizeItemTextureEffects,
  revisionOf,
};
