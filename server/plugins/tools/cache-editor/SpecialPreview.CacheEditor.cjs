// Read-only weapon and special-attack animation metadata for the Item Editor's 3D preview.
// Derives weapon stance/attack animations from ItemDefinition + item-combat-styles.json and
// special-attack animations/caster graphics from plugins/combat/specials/*.SpecialAttack.js.
const fs = require("node:fs");
const path = require("node:path");

const ATTACK_TYPE_BY_KEY = {
  STAB: "stab",
  SLASH: "slash",
  CRUSH: "crush",
  MAGIC: "magic",
  RANGE: "range",
};

const ATTACK_TYPE_BY_BONUS = ["stab", "slash", "crush", "magic", "range"];

const GRAPHIC_HEIGHTS = {
  LOW: 0,
  MIDDLE: 50,
  HIGH: 100,
};

const combatStylesCache = new Map();
const specialSourceCache = new Map();

function loadCombatStyles(root) {
  if (combatStylesCache.has(root)) return combatStylesCache.get(root);
  let parsed = null;
  try {
    const file = path.join(root, "data/definitions/item-combat-styles.json");
    if (fs.existsSync(file)) parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    parsed = null;
  }
  combatStylesCache.set(root, parsed);
  return parsed;
}

function asPositiveSeq(value) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

function asNonNegativeInt(value, fallback) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : fallback;
}

function deduplicateAttacks(entries) {
  const bySeq = new Map();
  for (const entry of entries) {
    if (!entry || !Number.isInteger(entry.sequenceId) || entry.sequenceId <= 0) continue;
    const label = String(entry.label || "Attack").trim() || "Attack";
    const existing = bySeq.get(entry.sequenceId);
    if (!existing) {
      bySeq.set(entry.sequenceId, { labels: [label], sequenceId: entry.sequenceId });
    } else if (!existing.labels.includes(label) && existing.labels.length < 3) {
      existing.labels.push(label);
    }
  }
  return [...bySeq.values()].map(({ labels, sequenceId }) => ({
    label: labels.join(" / "),
    sequenceId,
  }));
}

function weaponInterfaceName(core, iface) {
  if (!iface) return "";
  if (typeof iface === "string") return iface;
  if (typeof iface.getName === "function" && iface.getName()) return iface.getName();
  if (!core?.WeaponInterfaces) return "";
  for (const [key, value] of Object.entries(core.WeaponInterfaces)) {
    if (value === iface) return key;
  }
  return "";
}

/** Attack animations keyed by weaponInterface name (e.g. WHIP, GODSWORD, SCIMITAR). */
function describeWeaponInterfaceAnimations(core, root) {
  const out = {};
  const styles = loadCombatStyles(root);
  if (styles?.weaponInterfaces && styles?.fightTypes) {
    for (const [ifaceName, ifaceDef] of Object.entries(styles.weaponInterfaces)) {
      const fightNames = Array.isArray(ifaceDef?.fightTypes) ? ifaceDef.fightTypes : [];
      const raw = [];
      for (const fightKey of fightNames) {
        const fight = styles.fightTypes[fightKey];
        const seqId = asPositiveSeq(fight?.animation);
        if (seqId !== null) raw.push({ label: fight.name || fightKey, sequenceId: seqId });
      }
      if (raw.length) out[ifaceName] = deduplicateAttacks(raw);
    }
  }
  if (core?.WeaponInterfaces) {
    for (const [ifaceName, iface] of Object.entries(core.WeaponInterfaces)) {
      if (out[ifaceName] || !iface || typeof iface.getFightType !== "function") continue;
      const raw = [];
      for (const fight of iface.getFightType() ?? []) {
        const seqId = asPositiveSeq(fight?.getAnimation?.());
        if (seqId !== null) raw.push({ label: "Attack", sequenceId: seqId });
      }
      if (raw.length) out[ifaceName] = deduplicateAttacks(raw);
    }
  }
  return out;
}

/** Stance, movement, block and attack animations for an item ID. */
function describeItemAnimations(core, id, root) {
  const def = core?.ItemDefinition?.forId?.(id);
  const stand = asNonNegativeInt(def?.getStandAnim?.() ?? def?.standAnim, 808);
  const walk = asNonNegativeInt(def?.getWalkAnim?.() ?? def?.walkAnim, 819);
  const run = asNonNegativeInt(def?.getRunAnim?.() ?? def?.runAnim, 824);
  const block = asNonNegativeInt(def?.getBlockAnim?.() ?? def?.blockAnim, 424);

  const rawAttacks = [];
  const scalarAttack = asPositiveSeq(typeof def?.getAttackAnim === "function" ? def.getAttackAnim() : undefined);
  if (scalarAttack !== null) rawAttacks.push({ label: "Attack", sequenceId: scalarAttack });

  const iface = def?.getWeaponInterface?.() ?? def?.weaponInterface;
  const ifaceName = weaponInterfaceName(core, iface);
  const styles = loadCombatStyles(root);
  const styleDef = ifaceName ? styles?.weaponInterfaces?.[ifaceName] : null;

  if (styleDef && Array.isArray(styleDef.fightTypes) && styles?.fightTypes) {
    for (const fightKey of styleDef.fightTypes) {
      const fight = styles.fightTypes[fightKey];
      if (!fight) continue;
      const typeKey = ATTACK_TYPE_BY_KEY[String(fight.attackType || "").toUpperCase()];
      const itemSpecific = typeKey && typeof def?.getAttackAnim === "function"
        ? asPositiveSeq(def.getAttackAnim(typeKey))
        : null;
      const seqId = itemSpecific ?? asPositiveSeq(fight.animation);
      if (seqId !== null) rawAttacks.push({ label: fight.name || "Attack", sequenceId: seqId });
    }
  } else if (iface && typeof iface.getFightType === "function") {
    for (const fight of iface.getFightType() ?? []) {
      const bonusIdx = typeof fight?.getBonusType === "function" ? fight.getBonusType() : -1;
      const typeKey = ATTACK_TYPE_BY_BONUS[bonusIdx];
      const itemSpecific = typeKey && typeof def?.getAttackAnim === "function"
        ? asPositiveSeq(def.getAttackAnim(typeKey))
        : null;
      const seqId = itemSpecific ?? asPositiveSeq(fight?.getAnimation?.());
      if (seqId !== null) rawAttacks.push({ label: "Attack", sequenceId: seqId });
    }
  }

  return {
    stand,
    walk,
    run,
    block,
    attacks: deduplicateAttacks(rawAttacks),
  };
}

function parseSpecialAttackFile(src) {
  const consts = new Map();
  for (const match of src.matchAll(/\b(?:const|let)\s+([A-Za-z0-9_]+)\s*=\s*([^;\n]+)/g)) {
    consts.set(match[1], match[2].trim());
  }

  const resolveValue = (expr, depth = 0) => {
    if (depth > 5 || !expr) return null;
    const cleaned = expr.trim().replace(/\)+$/, "").trim();
    if (/^\d+$/.test(cleaned)) return Number(cleaned);
    const strMatch = /^['"]([^'"]+)['"]$/.exec(cleaned);
    if (strMatch) return strMatch[1];
    const gamevalMatch = /(?:getSeqId|getSpotanimId|seq|spotanim)\s*\(\s*([A-Za-z0-9_'"]+)/.exec(cleaned);
    if (gamevalMatch) {
      const inner = resolveValue(gamevalMatch[1], depth + 1);
      return typeof inner === "string" ? { gameval: inner } : inner;
    }
    if (consts.has(cleaned)) return resolveValue(consts.get(cleaned), depth + 1);
    const ternaryMatch = /\?\s*([^:]+):(.+)/.exec(cleaned);
    if (ternaryMatch) {
      return resolveValue(ternaryMatch[1], depth + 1) ?? resolveValue(ternaryMatch[2], depth + 1);
    }
    const propMatch = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)$/.exec(cleaned);
    if (propMatch && consts.has(propMatch[1])) {
      const objExpr = consts.get(propMatch[1]);
      const fieldMatch = new RegExp(`\\b${propMatch[2]}\\s*:\\s*([A-Za-z0-9_'"]+)`).exec(objExpr);
      if (fieldMatch) return resolveValue(fieldMatch[1], depth + 1);
    }
    return null;
  };

  const resolveAnim = (expr, depth = 0) => {
    if (depth > 5 || !expr) return null;
    const cleaned = expr.trim();
    const ctorMatch = /new\s+Animation\s*\(\s*([^,)]+)/.exec(cleaned);
    if (ctorMatch) return resolveValue(ctorMatch[1], depth + 1);
    const seqCallMatch = /(?:getSeqId|seq)\s*\(\s*([A-Za-z0-9_'"]+)/.exec(cleaned);
    if (seqCallMatch) return resolveValue(seqCallMatch[0], depth + 1);
    if (consts.has(cleaned)) return resolveAnim(consts.get(cleaned), depth + 1);
    return resolveValue(cleaned, depth + 1);
  };

  const resolveGraphic = (expr, depth = 0) => {
    if (depth > 5 || !expr) return { graphic: null, height: 0 };
    const cleaned = expr.trim();
    const atHeightMatch = /Graphic\.atHeight\s*\(\s*([^,]+),\s*([^)]+)\)/.exec(cleaned);
    if (atHeightMatch) {
      const gid = resolveValue(atHeightMatch[1], depth + 1);
      const height = resolveValue(atHeightMatch[2], depth + 1);
      return { graphic: gid, height: Number.isInteger(height) ? height : 0 };
    }
    const ctorMatch = /new\s+Graphic\s*\(([^)]+)\)/.exec(cleaned);
    if (ctorMatch) {
      const args = ctorMatch[1].split(",").map((part) => part.trim());
      const gid = resolveValue(args[0], depth + 1);
      let height = 0;
      for (let index = 1; index < args.length; index++) {
        const arg = args[index];
        const enumMatch = /GraphicHeight\.([A-Z]+)/.exec(arg);
        if (enumMatch && enumMatch[1] in GRAPHIC_HEIGHTS) {
          height = GRAPHIC_HEIGHTS[enumMatch[1]];
        } else if (index === 2) {
          const numericHeight = resolveValue(arg, depth + 1);
          if (Number.isInteger(numericHeight)) height = numericHeight;
        }
      }
      return { graphic: gid, height };
    }
    if (consts.has(cleaned)) return resolveGraphic(consts.get(cleaned), depth + 1);
    const ternaryMatch = /\?\s*([^:]+):/.exec(cleaned);
    if (ternaryMatch) return resolveGraphic(ternaryMatch[1], depth + 1);
    return { graphic: null, height: 0 };
  };

  const ids = new Set();
  for (const match of src.matchAll(/(?<!\w)id\s*:\s*([^,\n}]+)/g)) {
    const raw = match[1].trim();
    const literals = [...raw.matchAll(/['"]([a-z0-9_]+)['"]/g)].map((entry) => entry[1]);
    if (literals.length) {
      for (const lit of literals) ids.add(lit);
    } else if (consts.has(raw)) {
      const resolved = resolveValue(raw);
      if (typeof resolved === "string") ids.add(resolved);
    }
  }

  let animation = null;
  let graphic = null;
  let graphicHeight = 0;

  const powerOfDeathMatch = /PowerOfDeath\.SpecialAttack[\s\S]*?animation\s*:\s*([A-Za-z0-9_]+)[\s\S]*?graphic\s*:\s*([A-Za-z0-9_]+)/.exec(src);
  if (powerOfDeathMatch) {
    animation = resolveValue(powerOfDeathMatch[1]);
    graphic = resolveValue(powerOfDeathMatch[2]);
  } else {
    for (const match of src.matchAll(/(?:character|player)\.performAnimation\s*\(([^;]+)\)/g)) {
      const candidate = resolveAnim(match[1]);
      if (candidate !== null) {
        animation = candidate;
        break;
      }
    }
    if (animation === null) {
      const seqIdMatch = /getSeqId\s*\(\s*['"]([^'"]+)['"]/.exec(src);
      if (seqIdMatch) animation = { gameval: seqIdMatch[1] };
    }
    if (animation === null) {
      const anyAnimMatch = /new\s+Animation\s*\(\s*([^,)]+)/.exec(src);
      if (anyAnimMatch) animation = resolveValue(anyAnimMatch[1]);
    }
    for (const match of src.matchAll(/(?:character|player)\.performGraphic(?:InSlot)?\s*\(([^;]+)\)/g)) {
      let arg = match[1];
      if (match[0].includes("performGraphicInSlot")) {
        const comma = arg.indexOf(",");
        if (comma >= 0) arg = arg.slice(comma + 1);
      }
      const candidate = resolveGraphic(arg);
      if (candidate.graphic !== null) {
        graphic = candidate.graphic;
        graphicHeight = candidate.height;
        break;
      }
    }
  }

  return { ids: [...ids], animation, graphic, graphicHeight };
}

function loadSpecialPreviewTable(root) {
  if (specialSourceCache.has(root)) return specialSourceCache.get(root);
  const table = new Map();
  const dir = path.join(root, "plugins/combat/specials");
  try {
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith(".SpecialAttack.js")) continue;
        if (file === "Mechanics.SpecialAttack.js" || file === "PowerOfDeath.SpecialAttack.js") continue;
        const parsed = parseSpecialAttackFile(fs.readFileSync(path.join(dir, file), "utf8"));
        for (const id of parsed.ids) {
          if (!table.has(id)) {
            table.set(id, {
              animation: parsed.animation,
              graphic: parsed.graphic,
              graphicHeight: parsed.graphicHeight,
            });
          }
        }
      }
    }
  } catch {
    // Missing plugins folder in stripped test environments degrades cleanly to fallbacks.
  }
  specialSourceCache.set(root, table);
  return table;
}

function resolveNumericRef(core, ref, kind) {
  if (Number.isInteger(ref) && ref >= 0) return ref;
  if (ref && typeof ref === "object" && typeof ref.gameval === "string") {
    try {
      const resolved = kind === "seq"
        ? core?.CacheDefinitions?.getSeqId?.(ref.gameval)
        : core?.CacheDefinitions?.getSpotanimId?.(ref.gameval);
      if (Number.isInteger(resolved) && resolved >= 0) return resolved;
    } catch {
      return null;
    }
  }
  return null;
}

/** Resolves animationId + optional caster graphicId/graphicHeight for a CombatSpecial entry. */
function resolveSpecialPreview(core, special, weaponId, root) {
  const metaPreview = special?.getMetadata?.()?.preview;
  let animationId = asPositiveSeq(metaPreview?.animationId);
  let graphicId = asNonNegativeInt(metaPreview?.graphicId, -1);
  if (graphicId < 0) graphicId = null;
  let graphicHeight = asNonNegativeInt(metaPreview?.graphicHeight, 0);

  const specialId = String(special?.getId?.() ?? "").trim();
  if (specialId && (animationId === null || graphicId === null)) {
    const entry = loadSpecialPreviewTable(root).get(specialId);
    if (entry) {
      if (animationId === null) animationId = resolveNumericRef(core, entry.animation, "seq");
      if (graphicId === null) {
        graphicId = resolveNumericRef(core, entry.graphic, "spotanim");
        if (graphicId !== null) graphicHeight = entry.graphicHeight;
      }
    }
  }

  // Specials that delegate to super.start() / weapon attack animation inherit the weapon's own swing.
  if (animationId === null && Number.isInteger(weaponId) && weaponId >= 0) {
    const itemAnims = describeItemAnimations(core, weaponId, root);
    if (itemAnims.attacks.length > 0) animationId = itemAnims.attacks[0].sequenceId;
  }

  return { animationId, graphicId, graphicHeight };
}

module.exports = {
  describeItemAnimations,
  describeWeaponInterfaceAnimations,
  resolveSpecialPreview,
  _test: { parseSpecialAttackFile },
};
