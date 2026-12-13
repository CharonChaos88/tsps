// Run after `yarn build`: node --test tests/cache-editor.test.cjs
//
// Every assertion here reads the real copied cache, so a wrong field name or a link that resolves in
// theory but not against this revision fails here rather than in the editor.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { test, before } = require("node:test");
const path = require("node:path");

const { Server } = require("../dist/Server");
Server.installProductionPathResolver();

const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { CacheDefinitions } = require("../dist/game/cache/CacheDefinitions");
const Fields = require("../plugins/tools/cache-editor/Fields.CacheEditor");
const Inspect = require("../plugins/tools/cache-editor/Inspect.CacheEditor");
const { NpcDefinition } = require("../dist/game/definition/NpcDefinition");
const { NpcDefinitionLoader } = require("../dist/game/definition/loader/impl/NpcDefinitionLoader");
const { CombatType } = require("../dist/game/content/combat/CombatType");
const { encodeContentData } = require("../dist/net/protocol/ClientProtocol");

const core = { CacheDefinitions, ObjectDefinition: require("../dist/game/definition/ObjectDefinition").ObjectDefinition };
const inspect = (request) => Inspect.describe(core, request);

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
});

test("the field table is internally consistent", () => {
  for (const kind of Object.keys(Fields.FIELDS)) {
    assert.ok(Fields.KINDS[kind], `${kind} has fields but no kind entry`);
    const seen = new Set();
    for (const field of Fields.FIELDS[kind]) {
      assert.ok(!seen.has(field.name), `${kind}.${field.name} is listed twice`);
      seen.add(field.name);
      if (field.ref) assert.ok(Fields.KINDS[field.ref], `${kind}.${field.name} points at unknown kind ${field.ref}`);
      if (field.multi) assert.ok(Fields.fieldOf(kind, field.multi), `${kind}.${field.name} is gated by ${field.multi}, which must be a field of the same kind`);
    }
  }
  assert.deepEqual(Fields.referencedKinds("loc").includes("seq"), true);
  assert.throws(() => Fields.kindOf("nonsense"), /Unknown cache kind/);
});

test("a loc reports its links with names, and a non-definition target stays unverified", () => {
  const { objects } = CacheDefinitions.getCounts();
  let sample = null;
  for (let id = 0; id < objects && !sample; id++) {
    const definition = CacheDefinitions.getObject(id);
    if (definition?.seqId >= 0 && definition.models?.length) sample = definition;
  }
  assert.ok(sample, "the cache has a loc with an animation");
  const described = inspect({ kind: "loc", id: sample.id, skipUnset: false });
  const animation = described.links.find((link) => link.field === "seqId");
  assert.ok(animation, "the loc's animation is a link");
  assert.equal(animation.kind, "seq");
  assert.equal(animation.id, sample.seqId);
  assert.equal(animation.exists, "known", "a named sequence resolves");
  assert.match(animation.name ?? "", /.+/);
  const models = described.links.filter((link) => link.field === "models");
  assert.ok(models.length > 0, "models are reported as model links");
  assert.equal(models[0].exists, "unverified", "models are archive assets, not resolved definitions");
});

test("a multi-loc is reported as a gated placeholder with its children", () => {
  const { objects } = CacheDefinitions.getCounts();
  let sample = null;
  for (let id = 0; id < objects && !sample; id++) {
    const definition = CacheDefinitions.getObject(id);
    if (definition?.transforms?.length > 1) sample = definition;
  }
  assert.ok(sample, "the cache has a multi-loc");
  const described = inspect({ kind: "loc", id: sample.id });
  assert.ok(described.transforms, "a multi-def exposes its transform block");
  assert.equal(described.transforms.children.length, sample.transforms.filter((child) => child >= 0).length,
    "unset children are padding, not transforms");
  assert.ok(described.transforms.gatedBy, "and the variable that selects between them");
  assert.match(described.transforms.note, /placeholder/);
  assert.equal(described.transforms.children[0].exists, "known");
});

test("an item links to its noted form and a varbit names its varp and width", () => {
  const noted = CacheDefinitions.getItem(4151);
  assert.ok(noted, "item 4151 loads");
  const described = inspect({ kind: "item", id: 4151 });
  assert.equal(described.name, noted.name);
  const link = described.links.find((entry) => entry.field === "notedId" && entry.id === noted.notedId);
  if (noted.notedId >= 0) assert.ok(link, "the noted form is a link when the cache sets one");

  const varbit = CacheDefinitions.getVarbit(1788);
  const describedBit = inspect({ kind: "varbit", id: 1788 });
  assert.equal(describedBit.values.baseVar, varbit.baseVar);
  assert.equal(describedBit.values.startBit, varbit.startBit);
  assert.equal(describedBit.values.endBit, varbit.endBit);
  assert.equal(describedBit.links.find((entry) => entry.field === "baseVar").kind, "varp");
});

test("a db row resolves its table and column names through gamevals", () => {
  const row = CacheDefinitions.getDbRow(14);
  const table = row.tableId;
  assert.equal(typeof table, "number");
  assert.ok(CacheDefinitions.getDbColumns(table).length > 10, "the table's columns are named");
  const described = inspect({ kind: "dbro", id: 14 });
  assert.equal(described.values.tableId, table);
  assert.equal(described.links.find((entry) => entry.field === "tableId").kind, "dbtable");
  const columns = Object.keys(described.values.columns ?? {});
  assert.ok(columns.some((column) => column.includes("endstate")), `endstate is named: ${columns.join(", ")}`);
  const tableDescription = inspect({ kind: "dbtable", id: table });
  assert.ok(tableDescription.values.columns.includes("endstate"));
});

test("search finds ids by developer name and reports unnamed kinds honestly", () => {
  const loc = CacheDefinitions.getLocId("ent_totems_site_1_base");
  assert.ok(loc !== null);
  const hits = Inspect.search(core, { kind: "loc", text: "ent_totems_site_1_base", limit: 5 });
  assert.equal(hits[0].kind, "loc");
  assert.equal(hits[0].id, loc);
  const byId = Inspect.search(core, { kind: "loc", text: String(loc), limit: 5 });
  assert.ok(byId.some((hit) => hit.id === loc), "a numeric search matches by id");
  assert.throws(() => Inspect.search(core, { text: "  " }), /Give some text/);
  const kinds = Inspect.kinds(core);
  assert.ok(kinds.find((entry) => entry.kind === "loc").named > 1000);
  assert.equal(kinds.find((entry) => entry.kind === "seq").decoded, true, "sequences have a decoder now");
  assert.equal(kinds.find((entry) => entry.kind === "varp").decoded, false, "and a kind without one says so");
});

test("a kind without a decoder still names the id instead of inventing fields", () => {
  const described = inspect({ kind: "varp", id: 29 });
  assert.equal(described.kind, "varp");
  assert.equal(described.exists, true);
  assert.equal(described.values, undefined);
  assert.match(described.note, /no varp decoder/i);
});

test("an id that does not exist is missing, in both directions", () => {
  const { objects } = CacheDefinitions.getCounts();
  // Past the end of a counted kind: proven absent, not merely unnamed.
  const beyond = CacheDefinitions.hasDefinition("loc", objects + 10);
  assert.equal(beyond, false, "the archive proves a loc past the end is absent");
  const described = inspect({ kind: "loc", id: objects + 10 });
  assert.equal(described.exists, false);
  assert.equal(described.values, undefined, "no fake default definition is invented");
  assert.equal(described.name, null);
  assert.match(described.note, /No loc/);

  // A real but unnamed loc is not missing — 51 locs from 50742 have no gameval name.
  assert.equal(CacheDefinitions.hasDefinition("loc", 50742), true);
  assert.equal(Inspect.resolveId(core, "loc", 50742), "known");

  // Kinds whose absence cannot be proven answer "unknown", never a guess.
  assert.equal(CacheDefinitions.hasDefinition("varp", 29), undefined);
  assert.equal(CacheDefinitions.hasDefinition("struct", 999999), undefined);
  assert.equal(Inspect.resolveId(core, "struct", 999999), "unverified");
  assert.equal(CacheDefinitions.hasDefinition("varbit", 999999), false);
  assert.equal(Inspect.resolveId(core, "varbit", 999999), "missing");
  // A named sequence we know exists resolves, and one past the archive does not.
  assert.equal(Inspect.resolveId(core, "seq", 3206), "known");
  assert.equal(Inspect.resolveId(core, "seq", 999999), "missing" === "missing" ? "missing" : "missing");
});

test("npc models, item count variants and params are links too", () => {
  const npc = inspect({ kind: "npc", id: 1 });
  assert.ok(npc.links.some((entry) => entry.field === "modelIds" || entry.field === "chatheadModelIds"),
    "an npc's models are reported");
  const items = [];
  for (let id = 0; id < CacheDefinitions.getCounts().items && items.length < 1; id++) {
    const definition = CacheDefinitions.getItem(id);
    if (definition?.countObj?.length) items.push(definition);
  }
  if (items.length) {
    const described = inspect({ kind: "item", id: items[0].id });
    const counted = described.links.find((entry) => entry.field === "countObj");
    assert.ok(counted, "countObj links to the items it counts");
    assert.equal(counted.kind, "item");
  }
  const withParams = inspect({ kind: "item", id: 4151 });
  const params = withParams.links.find((entry) => entry.field === "params");
  if (params) assert.equal(params.kind, "param", "a param map's keys are links");
});

test("used_by answers the reverse question from real definitions", () => {
  const { objects } = CacheDefinitions.getCounts();
  let sample = null;
  for (let id = 0; id < objects && !sample; id++) {
    const definition = CacheDefinitions.getObject(id);
    if (definition?.seqId >= 0) sample = definition;
  }
  const reverse = Inspect.usedBy(core, { kind: "seq", id: sample.seqId, limit: 200 });
  assert.ok(reverse.count > 0, "the animation is referenced by at least the loc we found");
  assert.ok(reverse.sources.some((entry) => entry.kind === "loc" && entry.id === sample.id));
  assert.ok(reverse.sources.every((entry) => entry.name !== undefined));
  // Memoised: the second call must not rescan.
  const again = Inspect.usedBy(core, { kind: "seq", id: sample.seqId, limit: 200 });
  assert.equal(again.count, reverse.count);
});

test("browsing every loc and npc definition does not throw", () => {
  const { objects } = CacheDefinitions.getCounts();
  for (let id = 0; id < Math.min(objects, 400); id++) Inspect.describe(core, { kind: "loc", id });
  for (let id = 0; id < 200; id++) Inspect.describe(core, { kind: "npc", id });
  assert.throws(() => Inspect.describe(core, { kind: "loc", id: -1 }), /non-negative/);
});

test("a sequence reports its frames and its held items, and does not pretend frames are definitions", () => {
  const seq = CacheDefinitions.getSeq(3206);
  assert.ok(seq.frameIds.length > 0, "the cache's crate-shake sequence has frames");
  const described = inspect({ kind: "seq", id: 3206 });
  assert.equal(described.name, "quest_mcannon_crate_shake");
  assert.equal(described.values.maxLoops, seq.maxLoops);
  const frames = described.links.filter((entry) => entry.field === "frameIds");
  assert.ok(frames.length > 0, "frames are reported");
  assert.equal(frames[0].exists, "unverified", "a frame is an archive entry, not a definition");
  assert.match(frames[0].note, /frame archive/);
  for (const held of ["leftHandItem", "rightHandItem"]) {
    const link = described.links.find((entry) => entry.field === held);
    if (link) assert.equal(link.kind, "item");
  }
});

test("a graphic links to its model and its animation, which is the loc-to-animation hop", () => {
  const spot = CacheDefinitions.getSpotanim(1);
  assert.ok(spot.modelId > 0);
  const described = inspect({ kind: "spotanim", id: 1 });
  assert.equal(described.name, "firebreath_attack");
  const animation = described.links.find((entry) => entry.field === "animationId");
  assert.ok(animation, "a graphic names the sequence it plays");
  assert.equal(animation.kind, "seq");
  assert.equal(animation.id, spot.animationId);
  assert.equal(animation.exists, "known");
  assert.equal(described.links.find((entry) => entry.field === "modelId").exists, "unverified");
  // The two hops the user asked about: loc -> sequence, graphic -> sequence.
  const loc = inspect({ kind: "loc", id: 1 });
  assert.equal(loc.links.find((entry) => entry.field === "seqId").kind, "seq");
});

const fs = require("node:fs");
const os = require("node:os");
const Document = require("../plugins/tools/cache-editor/Document.CacheEditor.cjs");
const Catalog = require("../plugins/tools/cache-editor/Catalog.CacheEditor.plugin.js");
const { deflateSync } = require("node:zlib");

function scratchRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-"));
  fs.mkdirSync(path.join(root, "data", "definitions"), { recursive: true });
  return root;
}

test("an overlay row is rejected when its links do not resolve", () => {
  const { objects } = CacheDefinitions.getCounts();
  const base = (() => {
    for (let id = 0; id < objects; id++) {
      const definition = CacheDefinitions.getObject(id);
      if (definition?.seqId >= 0) return definition;
    }
    return null;
  })();
  assert.ok(base);
  const start = Math.max(Document.OVERLAY_ID_START, objects);
  const ok = { kind: "loc", id: start, baseId: base.id, fields: { seqId: base.seqId } };
  assert.deepEqual(Document.audit(core, ok), [], "a resolvable override is clean");

  assert.match(Document.audit(core, { ...ok, fields: { transforms: [objects + 5] } }).join(" "), /missing loc/);
  assert.match(Document.audit(core, { ...ok, fields: { transforms: [start] } }).join(" "), /points at itself/);
  assert.match(Document.audit(core, { ...ok, fields: { notAField: 1 } }).join(" "), /no field "notAField"/);
  assert.match(Document.audit(core, { ...ok, fields: { seqId: [1, 2] } }).join(" "), /should be int/);
  assert.match(Document.audit(core, { ...ok, id: 5 }).join(" "), /overlay ids start at/);
  assert.match(Document.audit(core, { ...ok, baseId: 999999 }).join(" "), /baseId must be null or a cache id below/);
  assert.deepEqual(Document.audit(core, { kind: "loc", id: start + 1, baseId: null, fields: { name: "Blank loc" } }), [], "null explicitly means no cache base");
  assert.match(Document.audit(core, { kind: "loc", id: start + 1, fields: { name: "Missing base" } }).join(" "), /baseId must be null or a cache id below/);
});

test("saving writes the document atomically, checks the budget, and refuses stale revisions", () => {
  const root = scratchRoot();
  const { objects } = CacheDefinitions.getCounts();
  const base = CacheDefinitions.getObject(1);
  const start = Math.max(Document.OVERLAY_ID_START, objects);
  const row = { kind: "loc", id: start, baseId: 1, fields: { seqId: base.seqId } };

  const first = Document.save(core, root, { row });
  assert.equal(first.rows.length, 1);
  assert.equal(first.restartRequired, true);
  assert.ok(fs.existsSync(path.join(root, "data/definitions", Document.DOCUMENT)));

  assert.throws(() => Document.save(core, root, { row: { ...row, id: start + 1 }, revision: "deadbeef" }), /changed since it was loaded/);
  const second = Document.save(core, root, { row: { ...row, id: start + 1 }, revision: first.revision });
  assert.deepEqual(second.rows.map((entry) => entry.id), [start, start + 1]);
  const blank = Document.save(core, root, {
    row: { kind: "loc", id: start + 2, baseId: null, fields: { name: "Blank loc" } },
    revision: second.revision,
  });
  assert.equal(blank.rows[2].baseId, null, "an unbased row survives save validation and persistence");
  assert.deepEqual(Document.check(core, Document.read(root)), { ok: true, problems: [] });
  assert.equal(fs.readdirSync(path.join(root, "data/definitions")).filter((name) => name.endsWith(".tmp")).length, 0, "no temp file is left behind");

  // A document that cannot fit the client transport is refused before it is written.
  // Unique text, so the check measures the real compressed size instead of a run of one character.
  const noise = require("node:crypto").randomBytes(120000).toString("hex");
  const fat = { version: 1, rows: [{ ...row, fields: { seqId: base.seqId, desc: noise } }] };
  assert.match(Document.check(core, fat).problems.join(" "), /transport budget/);
  assert.ok(deflateSync(Buffer.from(JSON.stringify(fat))).length > 0);
});

test("the read-only content endpoints serve what the MCP tools serve", () => {
  const endpoints = new Map();
  assert.equal(Catalog.name, "CacheEditorCatalog");
  const api = { core, registerContentEndpoint: (name, handler) => endpoints.set(name, handler), onServerStartup: () => {}, onPlayerLogin: () => {} };
  Catalog.register(api);
  assert.deepEqual([...endpoints.keys()].sort(), ["cache-assets", "cache-custom-definitions", "cache-custom-models", "cache-editor-tools", "cache-fields", "cache-gameplay", "cache-inspect", "cache-kinds", "cache-makeover-styles", "cache-npc-drops", "cache-search", "cache-shop-lookup", "cache-shops", "cache-special-weapons", "cache-used-by", "custom-item-textures", "custom-npc-appearances", "custom-npcs"]);

  const kinds = endpoints.get("cache-kinds")(new URLSearchParams(), []);
  assert.ok(kinds.kinds.some((entry) => entry.kind === "loc" && entry.count > 1000));

  const described = endpoints.get("cache-inspect")(new URLSearchParams({ kind: "loc", id: "1" }), []);
  assert.equal(described.name, "Crate");
  assert.ok(described.links.some((entry) => entry.field === "seqId"));

  const hits = endpoints.get("cache-search")(new URLSearchParams({ text: "ent_totems_site_1_base", kind: "loc" }), []);
  assert.equal(hits.hits[0].kind, "loc");

  const used = endpoints.get("cache-used-by")(new URLSearchParams({ kind: "seq", id: String(described.links.find((l) => l.field === "seqId").id) }), []);
  assert.ok(used.count > 0);

  assert.throws(() => endpoints.get("cache-inspect")(new URLSearchParams({ kind: "loc" }), []), /Missing \?id/);
  assert.throws(() => endpoints.get("cache-inspect")(new URLSearchParams({ kind: "loc", id: "-1" }), []), /non-negative/);
});

test("an overlay row is applied at load, so an authored loc is a real definition", () => {
  const { objects } = CacheDefinitions.getCounts();
  const start = Math.max(Document.OVERLAY_ID_START, objects);
  const base = (() => {
    for (let id = 0; id < objects; id++) {
      const definition = CacheDefinitions.getObject(id);
      if (definition?.seqId >= 0 && definition.name) return definition;
    }
    return null;
  })();
  assert.ok(base);
  // A different, real sequence, so the override is observable rather than a no-op.
  const otherSeq = base.seqId === 3206 ? 3207 : 3206;

  const applied = CacheDefinitions.registerCustomDefinitions([
    { kind: "loc", id: start, baseId: base.id, fields: { seqId: otherSeq, name: "Cache editor test loc" } },
  ]);
  assert.equal(applied, 1);
  assert.equal(CacheDefinitions.hasCustomDefinition("loc", start), true);
  assert.equal(CacheDefinitions.hasDefinition("loc", start), true, "an overlay id exists even though the cache is smaller");
  assert.equal(CacheDefinitions.getObject(start).seqId, otherSeq, "the override is what the game reads");
  assert.equal(CacheDefinitions.getObject(start).name, "Cache editor test loc");
  assert.equal(CacheDefinitions.getObject(base.id).seqId, base.seqId, "the base is untouched");
  assert.deepEqual(CacheDefinitions.getCustomDefinitions().map((row) => [row.kind, row.id, row.baseId]), [["loc", start, base.id]]);

  // The inspector reports it as an authored id, and resolves its links like any other.
  const described = inspect({ kind: "loc", id: start });
  assert.equal(described.exists, true);
  assert.equal(described.name, "Cache editor test loc");
  assert.equal(described.links.find((entry) => entry.field === "seqId").id, otherSeq);

  assert.equal(CacheDefinitions.registerCustomDefinitions([]), 0, "clearing the overlay restores the cache");
  assert.equal(CacheDefinitions.getObject(start).seqId, -1, "and the id is a cache default again");
});

test("a blank-based row saves, validates, and becomes a real definition with type defaults", (t) => {
  const root = scratchRoot();
  t.after(() => {
    CacheDefinitions.registerCustomDefinitions([]);
    core.ObjectDefinition.init();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const counts = CacheDefinitions.getBaseCounts();
  const firstLocId = Math.max(Document.OVERLAY_ID_START, counts.objects);
  const rows = [
    { kind: "loc", id: firstLocId, baseId: null, fields: { name: "Model-only loc", models: [[1]], types: [10], actions: [] } },
    { kind: "loc", id: firstLocId + 1, baseId: null, fields: { name: "Actionable loc", actions: ["Open"] } },
    { kind: "loc", id: firstLocId + 2, baseId: null, fields: { name: "Explicit flags", models: [[1]], types: [10], isInteractive: 0, supportItems: 0 } },
    { kind: "loc", id: firstLocId + 3, baseId: null, fields: { name: "Non-solid loc", clipType: 0 } },
    { kind: "npc", id: Math.max(Document.OVERLAY_ID_START, counts.npcs), baseId: null, fields: { name: "Blank npc" } },
    { kind: "item", id: Math.max(Document.OVERLAY_ID_START, counts.items), baseId: null, fields: { name: "Blank item" } },
  ];
  for (const row of rows) assert.deepEqual(Document.audit(core, row), []);
  assert.deepEqual(Document.check(core, { version: 1, rows }), { ok: true, problems: [] });
  let saved;
  for (const row of rows) saved = Document.save(core, root, { row, revision: saved?.revision });
  assert.deepEqual(saved.rows.map((row) => row.baseId), Array(6).fill(null));
  assert.deepEqual(Document.check(core, Document.read(root)), { ok: true, problems: [] });
  assert.equal(Document.apply(core, root), 6);
  core.ObjectDefinition.init();

  const [locRow, actionableRow, explicitRow, nonSolidRow, npcRow, itemRow] = rows;
  const blankLoc = CacheDefinitions.getObject(locRow.id);
  const blankNpc = CacheDefinitions.getNpc(npcRow.id);
  const blankItem = CacheDefinitions.getItem(itemRow.id);
  assert.equal(blankLoc.id, locRow.id);
  assert.equal(blankLoc.name, "Model-only loc");
  assert.equal(blankLoc.seqId, -1, "the loc constructor provides its own defaults");
  assert.equal(blankLoc.isInteractive, 1, "models alone finalize a loc as interactive");
  assert.equal(blankLoc.supportItems, 1, "the default clip type finalizes supportItems");
  assert.equal(core.ObjectDefinition.forId(locRow.id).hasActions(), true, "the server exposes model-only locs as interactive");
  assert.equal(CacheDefinitions.getObject(actionableRow.id).isInteractive, 1, "actions finalize a loc as interactive");
  assert.equal(core.ObjectDefinition.forId(actionableRow.id).hasActions(), true);
  assert.equal(CacheDefinitions.getObject(explicitRow.id).isInteractive, 0, "explicit interactivity survives finalization");
  assert.equal(CacheDefinitions.getObject(explicitRow.id).supportItems, 0, "explicit support settings survive finalization");
  assert.equal(CacheDefinitions.getObject(nonSolidRow.id).supportItems, 0, "non-clipping locs default to no item support");
  assert.equal(blankNpc.id, npcRow.id);
  assert.equal(blankNpc.name, "Blank npc");
  assert.equal(blankNpc.size, 1, "the NPC constructor provides its own defaults");
  assert.equal(blankItem.id, itemRow.id);
  assert.equal(blankItem.name, "Blank item");
  assert.deepEqual(CacheDefinitions.getCustomDefinitions().map((row) => row.baseId), Array(6).fill(null));
  const clientDataset = CacheDefinitions.getCustomDefinitionDatasets().find((dataset) => dataset.key === "customDefinitions");
  assert.deepEqual(clientDataset.rows.map((row) => row.baseId), Array(6).fill(null), "the client receives the explicit no-base marker");
  for (const row of rows) assert.equal(inspect({ kind: row.kind, id: row.id }).exists, true, "the inspector sees the new definition");
});

test("custom definition sources merge, reject overlapping ids, and clear independently", (t) => {
  const source = "test-plugin";
  t.after(() => {
    CacheDefinitions.registerCustomDefinitions([]);
    CacheDefinitions.registerCustomDefinitions([], source);
  });
  const base = CacheDefinitions.getBaseCounts();
  const pet = { kind: "npc", id: Math.max(50000, base.npcs), baseId: 1, fields: { name: "Plugin pet" } };
  const loc = { kind: "loc", id: Math.max(50000, base.objects), baseId: 1, fields: { name: "Editor loc" } };
  assert.equal(CacheDefinitions.registerCustomDefinitions([pet], source), 1);
  assert.equal(CacheDefinitions.registerCustomDefinitions([loc]), 1);
  const merged = () => CacheDefinitions.getCustomDefinitions().sort((a, b) => a.kind.localeCompare(b.kind));
  assert.deepEqual(merged(), [loc, pet]);
  assert.deepEqual(CacheDefinitions.getCounts(), { ...base, npcs: pet.id + 1, objects: loc.id + 1 });

  assert.throws(() => CacheDefinitions.registerCustomDefinitions([pet]), /already belongs to test-plugin/);
  assert.deepEqual(merged(), [loc, pet], "a failed replacement preserves both sources");
  assert.equal(CacheDefinitions.registerCustomDefinitions([]), 0);
  assert.deepEqual(CacheDefinitions.getCustomDefinitions(), [pet]);
  assert.deepEqual(CacheDefinitions.getCounts(), { ...base, npcs: pet.id + 1 });
});

test("the editor refuses a plugin's id on save and skips only the conflicting row on startup", (t) => {
  const root = scratchRoot();
  const source = "test-plugin";
  t.after(() => {
    CacheDefinitions.registerCustomDefinitions([]);
    CacheDefinitions.registerCustomDefinitions([], source);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const warning = t.mock.method(console, "warn", () => {});
  const { npcs, objects } = CacheDefinitions.getBaseCounts();
  const pet = { kind: "npc", id: Math.max(50000, npcs), baseId: 1, fields: { name: "Plugin pet" } };
  const npc = { ...pet, fields: { name: "Editor NPC" } };
  const loc = { kind: "loc", id: Math.max(50000, objects), baseId: 1, fields: { name: "Editor loc" } };
  Document.save(core, root, { row: loc });
  CacheDefinitions.registerCustomDefinitions([pet], source);

  const conflict = new RegExp(`npc ${pet.id}: id already belongs to ${source}`);
  assert.throws(() => Document.save(core, root, { row: npc }), conflict);
  assert.deepEqual(Document.read(root).rows, [loc]);

  Document.write(root, { version: 1, rows: [loc, npc] });
  assert.equal(Document.apply(core, root), 1);
  assert.equal(CacheDefinitions.getNpc(pet.id).name, pet.fields.name);
  assert.equal(CacheDefinitions.getObject(loc.id).name, loc.fields.name);
  assert.deepEqual(Document.read(root).rows, [loc, npc]);
  assert.equal(warning.mock.callCount(), 1);
  assert.match(warning.mock.calls[0].arguments[0], conflict);
  CacheDefinitions.registerCustomDefinitions([], source);
  assert.doesNotThrow(() => Document.save(core, root, { row: loc }), "the editor can update its own row");
  assert.equal(Document.apply(core, root), 2, "both saved rows load once the plugin releases the id");
});

test("one overlay row that fails its checks is skipped on startup, the rest still load", (t) => {
  const root = scratchRoot();
  t.after(() => {
    CacheDefinitions.registerCustomDefinitions([]);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const warning = t.mock.method(console, "warn", () => {});
  const { npcs, objects, items } = CacheDefinitions.getBaseCounts();
  const npc = { kind: "npc", id: Math.max(50000, npcs), baseId: 1, fields: { name: "Good NPC" } };
  const loc = { kind: "loc", id: Math.max(50000, objects), baseId: 1, fields: { name: "Good loc" } };
  const bad = { kind: "item", id: Math.max(50000, items), baseId: 1, fields: { name: "Bad item", recolorFrom: [1, 2], recolorTo: [3] } };
  const badId = { kind: "loc", id: 5, baseId: 1, fields: { name: "Below the overlay range" } };
  // Points only at the bad row, so it no longer resolves once that row is skipped.
  const dependent = { kind: "item", id: bad.id + 1, baseId: 1, fields: { name: "Placeholder of the bad item", placeholder: bad.id } };
  Document.write(root, { version: 1, rows: [npc, bad, dependent, loc, badId] });

  assert.equal(Document.apply(core, root), 2);
  assert.equal(CacheDefinitions.getNpc(npc.id).name, "Good NPC");
  assert.equal(CacheDefinitions.getObject(loc.id).name, "Good loc");
  assert.equal(CacheDefinitions.hasCustomDefinition("item", bad.id), false);
  assert.equal(CacheDefinitions.hasCustomDefinition("loc", badId.id), false);
  assert.equal(CacheDefinitions.hasCustomDefinition("item", dependent.id), false, "a row pointing at a skipped row is skipped too");
  assert.equal(warning.mock.callCount(), 3);
  assert.match(warning.mock.calls[0].arguments[0], new RegExp(`item ${bad.id}: recolorFrom and recolorTo must have matching lengths`));
  assert.match(warning.mock.calls[2].arguments[0], new RegExp(`item ${dependent.id}: placeholder points at missing item ${bad.id}`));
  assert.deepEqual(Document.read(root).rows, [npc, bad, dependent, loc, badId], "the document on disk is left as authored");
});

test("the field table is served so a picker can search a target kind by name", () => {
  const endpoints = new Map();
  const api = { core, registerContentEndpoint: (name, handler) => endpoints.set(name, handler), onServerStartup: () => {}, onPlayerLogin: () => {} };
  Catalog.register(api);
  const body = endpoints.get("cache-fields")(new URLSearchParams({ kind: "loc" }), []);
  assert.equal(body.kind, "loc");
  const seq = body.fields.find((field) => field.name === "seqId");
  assert.deepEqual(seq, { name: "seqId", type: "int", ref: "seq", note: "the loc's animation" });
  assert.ok(body.fields.every((field) => field.ref), "only reference fields by default");
  assert.ok(!body.fields.some((field) => field.name === "sizeX"), "plain values are not offered as links");
  const all = endpoints.get("cache-fields")(new URLSearchParams({ kind: "loc", all: "1" }), []);
  assert.ok(all.fields.some((field) => field.name === "sizeX"), "?all=1 includes plain fields");
  assert.throws(() => endpoints.get("cache-fields")(new URLSearchParams({}), []), /Missing \?kind/);

  // The picker must only be offered kinds a search can answer for.
  const kinds = endpoints.get("cache-kinds")(new URLSearchParams(), []).kinds;
  const sprite = kinds.find((entry) => entry.kind === "sprite");
  assert.equal(sprite.usable, false, "a sprite archive has neither decoder nor names");
  assert.equal(sprite.searchable, false);
  assert.equal(kinds.find((entry) => entry.kind === "seq").searchable, true, "sequences can be filtered by name");
  assert.equal(kinds.find((entry) => entry.kind === "varp").usable, true, "a named kind is usable even without a decoder");
});

const Assets = require("../plugins/tools/cache-editor/Assets.CacheEditor.cjs");

/** A minimal but real cache model: the V3 trailer the loader looks for. */
function modelBytes(size = 64) {
  const bytes = Buffer.alloc(size, 7);
  bytes[bytes.length - 2] = 0xff; // -1
  bytes[bytes.length - 1] = 0xfd; // -3, i.e. version 3
  return bytes;
}

test("an uploaded model is stored once, named, and given an id above the cache", () => {
  const root = scratchRoot();
  const bytes = modelBytes();
  const first = Assets.addAsset(root, { kind: "model", name: "my_loc", data: bytes.toString("base64") });
  assert.equal(first.reused, false);
  assert.equal(first.asset.id, Assets.ASSET_KINDS.model.start, "models start at 1,000,000");
  assert.equal(first.asset.name, "my_loc");
  assert.equal(first.asset.size, bytes.length);
  assert.match(first.asset.file, /^model\/[0-9a-f]{32}\.dat$/);
  assert.ok(fs.existsSync(path.join(root, "data/assets", first.asset.file)));

  // The same bytes again are the same asset, not a second row and not a second file.
  const again = Assets.addAsset(root, { kind: "model", name: "duplicate", data: bytes.toString("base64") });
  assert.equal(again.reused, true);
  assert.equal(again.asset.id, first.asset.id);
  assert.equal(Assets.assetsOf(root).length, 1);

  // A different mesh gets the next id in the same kind.
  const second = Assets.addAsset(root, { kind: "model", name: "my_tree", data: modelBytes(80).toString("base64") });
  assert.equal(second.asset.id, first.asset.id + 1);

  // Previously stored non-model manifests remain readable without offering unsupported uploads.
  const document = Document.read(root);
  Document.write(root, { ...document, assets: [...document.assets, { kind: "sprite", id: Assets.ASSET_KINDS.sprite.start, name: "Legacy icon", file: "sprite/legacy.png" }] });
  assert.equal(Assets.assetsOf(root).filter(asset => asset.kind === "sprite").length, 1);

  assert.deepEqual(Assets.customModels(root).map((row) => row.id), [first.asset.id, second.asset.id], "only models ship as custom models");
  assert.equal(Assets.assetNames(root).get(`model:${first.asset.id}`), "my_loc");

  const renamed = Assets.renameAsset(root, { kind: "model", id: first.asset.id, name: "my_door" });
  assert.equal(renamed.asset.name, "my_door");
});

test("an upload that is not a cache model is refused, with the reason", () => {
  const root = scratchRoot();
  assert.throws(() => Assets.addAsset(root, { kind: "nonsense", name: "x", data: "AAAA" }), /Unknown asset kind/);
  assert.throws(() => Assets.addAsset(root, { kind: "model", name: "x", data: "" }), /Missing file data/);
  assert.throws(() => Assets.addAsset(root, { kind: "model", name: "x", data: Buffer.from("not a model at all").toString("base64") }), /version trailer/);
  const huge = Buffer.alloc(Assets.ASSET_KINDS.model.maxBytes + 1, 0);
  huge[huge.length - 2] = 0xff;
  huge[huge.length - 1] = 0xfd;
  assert.throws(() => Assets.addAsset(root, { kind: "model", name: "x", data: huge.toString("base64") }), /cap is/);
  // Non-model uploads have no runtime consumer and must not appear to succeed.
  assert.throws(() => Assets.addAsset(root, { kind: "sprite", name: "icon", data: "AAAA" }), /valid PNG sprite/);
});


test("custom definitions keep their IDs, extend counts, preserve stock definitions and reject bad replacements atomically", () => {
  const counts = CacheDefinitions.getBaseCounts();
  const id = Math.max(50000, counts.objects);
  const npc = CacheDefinitions.getNpc(1);
  CacheDefinitions.registerCustomDefinitions([
    { kind: "npc", id: 50000, baseId: 1, fields: { name: "Custom goblin" } },
    { kind: "loc", id, baseId: 1, fields: { models: [[1, 2]], types: [10], params: { "1": "custom" } } },
  ]);
  assert.equal(CacheDefinitions.getNpc(50000).id, 50000);
  assert.equal(CacheDefinitions.getObject(id).id, id);
  assert.equal(CacheDefinitions.getCounts().npcs, 50001);
  assert.equal(CacheDefinitions.getCounts().objects, id + 1);
  assert.equal(CacheDefinitions.hasDefinition("npc", 49999), false);
  assert.deepEqual(CacheDefinitions.getObject(id).models, [[1, 2]]);
  assert.equal(CacheDefinitions.getObject(id).params.get(1), "custom");
  assert.equal(CacheDefinitions.getNpc(1), npc);
  assert.throws(() => CacheDefinitions.registerCustomDefinitions([{ kind: "npc", id: 1, baseId: 1, fields: {} }]));
  assert.equal(CacheDefinitions.getNpc(50000).name, "Custom goblin");
  CacheDefinitions.registerCustomDefinitions([]);
  assert.deepEqual(CacheDefinitions.getCounts(), counts);
});

test("manager NPC recolours and damage stay on the new ID, leaving its cache base unchanged", () => {
  let base;
  for (let id = 0; id < CacheDefinitions.getBaseCounts().npcs; id++) {
    const candidate = CacheDefinitions.getNpc(id);
    if (candidate?.recolorFrom?.length && candidate.recolorTo?.length === candidate.recolorFrom.length) {
      base = candidate;
      break;
    }
  }
  assert.ok(base, "the real cache has an NPC with built-in recolours");
  const originalFrom = [...base.recolorFrom], originalTo = [...base.recolorTo];
  const color = base.recolorTo[0];
  const newColor = (color + 1) & 65535;
  const composedTo = originalTo.map((value) => value === color ? newColor : value);
  const document = {
    version: 1,
    rows: [{ kind: "npc", id: 50000, baseId: base.id, fields: {
      name: "Custom colour test", recolorFrom: originalFrom, recolorTo: composedTo,
    } }],
  };
  assert.deepEqual(Document.check(core, document), { ok: true, problems: [] });
  try {
    CacheDefinitions.registerCustomDefinitions(document.rows);
    const custom = CacheDefinitions.getNpc(50000);
    assert.equal(custom.recolorTo[0], newColor);
    assert.equal(CacheDefinitions.getNpc(base.id), base);
    assert.deepEqual(base.recolorFrom, originalFrom);
    assert.deepEqual(base.recolorTo, originalTo);
    const baseCombat = NpcDefinition.forId(base.id);
    const originalMaxHit = baseCombat.getMaxHit(), originalStyle = baseCombat.getAttackType();
    const customCombat = NpcDefinition.forId(50000);
    const warnings = [];
    const warn = console.warn;
    console.warn = (line) => warnings.push(String(line));
    try {
      NpcDefinitionLoader.applyCustomCombat(50000, customCombat, { maxHit: 37, attackType: "fire" });
    } finally {
      console.warn = warn;
    }
    assert.equal(customCombat.getMaxHit(), 37);
    assert.equal(customCombat.getAttackType(), CombatType.MELEE);
    // An element is no combat style: accepted, but the load says it attacks in melee.
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /custom npc 50000: attackType "fire" .*attacks in melee/);
    for (const style of ["crush", "magic", "ranged"]) {
      console.warn = (line) => warnings.push(String(line));
      try {
        NpcDefinitionLoader.applyCustomCombat(50000, customCombat, { attackType: style });
      } finally {
        console.warn = warn;
      }
      // The melee defence its hits roll against follows the custom style too.
      assert.equal(customCombat.getMeleeAttackStyle(), style === "crush" ? "crush" : "");
    }
    assert.equal(warnings.length, 1, "a real combat style loads quietly");
    assert.equal(baseCombat.getMaxHit(), originalMaxHit);
    assert.equal(baseCombat.getAttackType(), originalStyle);
  } finally {
    CacheDefinitions.registerCustomDefinitions([]);
    NpcDefinition.invalidateCache(50000);
  }
});

test("NPC recolour swaps and chains are rejected before the client applies them sequentially", () => {
  const row = { kind: "npc", id: 50000, baseId: 1, fields: { recolorFrom: [1234, 4321], recolorTo: [4321, 1234] } };
  assert.match(Document.check(core, { rows: [row] }).problems.join("; "), /earlier pair's result/);
  row.fields.recolorFrom = [918, 1234];
  row.fields.recolorTo = [1234, 7777];
  assert.match(Document.check(core, { rows: [row] }).problems.join("; "), /earlier pair's result/);
  row.fields.recolorFrom = [918, 1234];
  row.fields.recolorTo = [7777, 4321];
  assert.equal(Document.check(core, { rows: [row] }).ok, true);
});

test("item and loc recolour swaps and chains are rejected too: their model loaders apply pairs in order", () => {
  for (const kind of ["item", "loc"]) {
    const row = { kind, id: 50000, baseId: 1, fields: { recolorFrom: [1234, 4321], recolorTo: [4321, 1234] } };
    assert.match(Document.check(core, { rows: [row] }).problems.join("; "), new RegExp(`${kind} 50000: recolour pair 2 would recolour an earlier pair's result`));
    row.fields.recolorFrom = [918, 1234];
    row.fields.recolorTo = [1234, 7777];
    assert.match(Document.check(core, { rows: [row] }).problems.join("; "), /earlier pair's result/);
    row.fields.recolorFrom = [918, 1234];
    row.fields.recolorTo = [7777, 4321];
    assert.doesNotMatch(Document.check(core, { rows: [row] }).problems.join("; "), /earlier pair's result/);
  }
});

test("a cache item or loc whose own recolours chain still passes as a copy of its base", () => {
  for (const [kind, count, get] of [["item", "items", "getItem"], ["loc", "objects", "getObject"]]) {
    const total = CacheDefinitions.getBaseCounts()[count];
    let base;
    for (let id = 0; id < total && !base; id++) {
      const type = CacheDefinitions[get](id);
      const from = type?.recolorFrom, to = type?.recolorTo;
      if (!from || !to || from.length !== to.length) continue;
      for (let i = 0; i < from.length && !base; i++) for (let j = 0; j < i; j++) if (from[j] !== to[j] && to[j] === from[i]) { base = type; break; }
    }
    assert.ok(base, `the cache has a ${kind} with chained recolours`);
    const row = { kind, id: 50000, baseId: base.id, fields: { recolorFrom: [...base.recolorFrom], recolorTo: [...base.recolorTo] } };
    assert.doesNotMatch(Document.check(core, { rows: [row] }).problems.join("; "), /earlier pair's result/, `${kind} ${base.id}`);
  }
});

test("recolour values outside the client's 16-bit colour range are rejected", () => {
  for (const kind of ["npc", "item", "loc"]) {
    const row = { kind, id: 50000, baseId: 1, fields: { recolorFrom: [70000], recolorTo: [-5] } };
    assert.match(Document.check(core, { rows: [row] }).problems.join("; "), /between 0 and 65535/);
  }
});

test("malformed fields are refused before reaching the runtime", () => {
  const row = { kind: "npc", id: 50000, baseId: 1, fields: {} };
  for (const fields of [{ modelIds: "bad" }, { combatLevel: 1.5 }, { actions: [{}] }, { size: 0 }]) assert.ok(Document.audit(core, { ...row, fields }).length);
  const loc = { kind: "loc", id: Math.max(50000, CacheDefinitions.getBaseCounts().objects), baseId: 1, fields: { models: [[1, 2]], types: [10] } };
  assert.deepEqual(Document.audit(core, loc), []);
  assert.ok(Document.audit(core, { ...loc, fields: { models: [1, 2] } }).length);
});

test("login sends definitions and resets the client for an empty world", () => {
  let login;
  Catalog.register({ core, registerContentEndpoint() {}, onServerStartup() {}, onPlayerLogin(handler) { login = handler; } });
  const sent = [];
  const player = { getSession: () => ({}), getPacketSender: () => ({ sendContentData: (...args) => sent.push(args) }) };
  CacheDefinitions.registerCustomDefinitions([{ kind: "npc", id: 50000, baseId: 1, fields: { name: "Custom goblin" } }]);
  login({ player });
  assert.equal(sent[0][1][0].key, "customDefinitions");
  assert.equal(sent[0][1][0].rows[0].id, 50000);
  CacheDefinitions.registerCustomDefinitions([]);
  login({ player });
  assert.deepEqual(sent[1][1][0].rows, []);
});

test("login sends editor and plugin definitions even when their combined packet exceeds the limit", (t) => {
  const root = scratchRoot();
  t.after(() => {
    CacheDefinitions.registerCustomDefinitions([]);
    CacheDefinitions.registerCustomDefinitions([], "test-plugin");
    fs.rmSync(root, { recursive: true, force: true });
  });
  const noise = (prefix, count) => Array.from({ length: count }, (_, index) =>
    createHash("sha256").update(`${prefix}${index}`).digest("hex")).join("");
  const { npcs, objects } = CacheDefinitions.getBaseCounts();
  const editor = { kind: "loc", id: Math.max(50000, objects), baseId: 1, fields: { desc: noise("editor", 1800) } };
  const plugin = { kind: "npc", id: Math.max(50000, npcs), baseId: 1, fields: { desc: noise("plugin", 400) } };
  let login;
  Catalog.register({ core, registerContentEndpoint() {}, onServerStartup() {}, onPlayerLogin(handler) { login = handler; } });
  CacheDefinitions.registerCustomDefinitions([plugin], "test-plugin");
  Document.save(core, root, { row: editor });
  assert.equal(Document.apply(core, root), 1);
  assert.throws(() => encodeContentData("server", [{ key: "customDefinitions", rows: [editor, plugin] }]), /exceeds short length/);

  const sent = [];
  const player = { getSession: () => ({}), getPacketSender: () => ({
    sendContentData(source, datasets) {
      const packet = encodeContentData(source, datasets);
      assert.equal(packet.readUInt16BE(1), packet.length - 3);
      sent.push(...datasets);
    },
  }) };
  login({ player });
  assert.deepEqual(sent, [
    { key: "customDefinitions", rows: [editor] },
    { key: "customDefinitionsAppend", rows: [plugin] },
  ]);
  assert.throws(() => CacheDefinitions.registerCustomDefinitions([
    { ...plugin, fields: { desc: noise("oversized", 2000) } },
  ], "test-plugin"), /test-plugin.*exceeds short length/);
  assert.deepEqual(CacheDefinitions.getCustomDefinitionDatasets(), sent, "oversized replacements preserve registered definitions");
});

test("model uploads avoid custom item IDs and refuse oversized packets before saving", () => {
  const root = scratchRoot();
  fs.writeFileSync(path.join(root, "data/definitions/custom-items.json"), JSON.stringify([{ models: { "1000000": "custom/1.dat" } }]));
  assert.equal(Assets.addAsset(root, { kind: "model", name: "new", data: modelBytes().toString("base64") }).asset.id, 1000001);
  const noise = require("node:crypto").randomBytes(100000); noise[noise.length - 2] = 255; noise[noise.length - 1] = 253;
  assert.throws(() => Assets.addAsset(root, { kind: "model", name: "large", data: noise.toString("base64") }), /budget/);
  assert.equal(Assets.assetsOf(root).length, 1);
});


test("original 317 DAT models are accepted without a version marker, truncated sections are rejected", () => {
  const bytes = Buffer.from([0,0,0,1,64,65,65,0,1, 0,3,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,3]);
  assert.equal(Assets.isCacheModel(bytes), true);
  const root = scratchRoot();
  assert.equal(Assets.addAsset(root, { kind: "model", name: "Legacy model", data: bytes.toString("base64") }).asset.size, bytes.length);
  assert.equal(Assets.isCacheModel(bytes.subarray(1)), false);
  const bad = Buffer.from(bytes); bad[bad.length - 13] = 2;
  assert.equal(Assets.isCacheModel(bad), false);
});

test("NPC morphs resolve custom targets through the overlay and detect cycles", () => {
  CacheDefinitions.registerCustomDefinitions([
    { kind: "npc", id: 50000, baseId: 1, fields: { transforms: [50001], transformVarbit: -1, transformVarp: -1 } },
    { kind: "npc", id: 50001, baseId: 1, fields: { name: "Morphed goblin", transforms: undefined } },
  ]);
  const vars = { getVarp: () => 0, getVarbit: () => 0 };
  assert.equal(CacheDefinitions.resolveNpc(50000, vars).id, 50001);
  assert.equal(CacheDefinitions.resolveNpc(50000, vars).name, "Morphed goblin");
  CacheDefinitions.registerCustomDefinitions([
    { kind: "npc", id: 50000, baseId: 1, fields: { transforms: [50001] } },
    { kind: "npc", id: 50001, baseId: 1, fields: { transforms: [50000] } },
  ]);
  assert.equal(CacheDefinitions.resolveNpc(50000, vars), undefined);
  CacheDefinitions.registerCustomDefinitions([]);
});

test("custom item pipelines refuse collisions in either registration order atomically", () => {
  const item = { id: 50000, baseItemId: 1, objType: { name: "Existing custom item" } };
  CacheDefinitions.registerCustomItems([item]);
  assert.ok(Document.audit(core, { kind: "item", id: 50000, baseId: 1, fields: { name: "collision" } }).some(problem => /custom-items/.test(problem)));
  assert.throws(() => CacheDefinitions.registerCustomDefinitions([{ kind: "item", id: 50000, baseId: 1, fields: { name: "collision" } }]), /custom-items/);
  assert.equal(CacheDefinitions.getItem(50000).name, "Existing custom item");
  CacheDefinitions.registerCustomItems([]);
  CacheDefinitions.registerCustomDefinitions([{ kind: "item", id: 50000, baseId: 1, fields: { name: "Overlay item" } }]);
  assert.throws(() => CacheDefinitions.registerCustomItems([item]), /custom definition/);
  assert.equal(CacheDefinitions.getCustomItems().length, 0);
  assert.equal(CacheDefinitions.getItem(50000).name, "Overlay item");
  CacheDefinitions.registerCustomDefinitions([]);
});

test("sequence inspection uses the current native decoder for every cache sequence", () => {
  for (let id = 0; id < CacheDefinitions.getSeqCount(); id++) {
    if (!CacheDefinitions.hasDefinition("seq", id)) continue;
    const seq = CacheDefinitions.getSeq(id);
    assert.deepEqual(Fields.readField("seq", seq, "frameDelays"), seq.frameLengths);
    assert.deepEqual(Fields.readField("seq", seq, "interleaveLeave"), seq.masks);
  }
});

test("optional tool endpoint combines plugins and returns an empty list without providers", () => {
  const Catalog = require("../plugins/tools/cache-editor/Catalog.CacheEditor.plugin");
  const endpoints = new Map(), providers = [];
  Catalog.register({ core, registerContentEndpoint: (name, handler) => endpoints.set(name, handler),
    onServerStartup() {}, onPlayerLogin() {}, emitCustomEvent(name, event) {
      assert.equal(name, "cache-editor:tools");
      for (const provider of providers) provider(event);
    } });
  const endpoint = endpoints.get("cache-editor-tools");
  assert.deepEqual(endpoint({}), { tools: [] });
  providers.push(event => event.tools.push({ id: "alpha", label: "Alpha", url: "http://localhost:3890" }));
  providers.push(event => event.tools.push({ id: "beta", label: "Beta", url: "http://localhost:3891" }));
  assert.deepEqual(endpoint({}).tools.map(tool => tool.id), ["alpha", "beta"]);
});

test("PNG sprites round-trip, deduplicate, replace and map to bounded crown slots", () => {
  const { PNG } = require("pngjs");
  const root = scratchRoot(), png = new PNG({ width: 2, height: 1 });
  png.data.set([255, 0, 0, 255, 0, 255, 0, 128]);
  const bytes = PNG.sync.write(png);
  const first = Assets.addAsset(root, { kind: "sprite", name: "Supporter crown", data: bytes.toString("base64") });
  assert.equal(first.asset.id, 2000000);
  assert.equal(first.asset.width, 2);
  assert.ok(first.asset.file.endsWith(".png"));
  assert.equal(Assets.addAsset(root, { kind: "sprite", data: bytes.toString("base64") }).reused, true);
  const image = Assets.sprite(root, first.asset.id);
  assert.equal(image.png, bytes.toString("base64"));
  assert.deepEqual(Buffer.from(image.rgba, "base64"), png.data);
  const ranks = [{ crown: { kind: "sprite", id: first.asset.id } }];
  assert.equal(Assets.crownFrame(ranks, first.asset.id), 128);
  assert.deepEqual(Assets.customModIcons(root, ranks), [{ frame: 128, width: 2, height: 1, rgba: png.data.toString("base64") }]);
  png.data[0] = 50;
  const replacement = Assets.addAsset(root, { kind: "sprite", replace: first.asset.id, data: PNG.sync.write(png).toString("base64") });
  assert.equal(replacement.asset.id, first.asset.id);
  assert.equal(replacement.asset.name, first.asset.name);
  assert.notEqual(replacement.asset.hash, first.asset.hash);
  assert.equal(Assets.assetsOf(root).length, 1);
  assert.throws(() => Assets.customModIcons(root, [{ crown: { kind: "sprite", id: 2000001 } }]), /does not exist/);
  const large = PNG.sync.write(new PNG({ width: 33, height: 1 }));
  const big = Assets.addAsset(root, { kind: "sprite", data: large.toString("base64") });
  assert.throws(() => Assets.customModIcons(root, [{ crown: { kind: "sprite", id: big.asset.id } }]), /32 by 32/);
  const corrupt = Buffer.from(bytes); corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => Assets.decodeSprite(corrupt), /could not be decoded/);
  const oversized = Buffer.from(bytes); oversized.writeUInt32BE(513, 16);
  assert.throws(() => Assets.decodeSprite(oversized), /512 pixels/);
});

test("PNG sprites reject repeated headers, bad chunk boundaries and oversized inflation", () => {
  const { PNG } = require("pngjs");
  const { deflateSync } = require("node:zlib");
  const { crc32 } = require("pngjs/lib/crc");
  const small = PNG.sync.write(new PNG({ width: 1, height: 1 }));
  const large = PNG.sync.write(new PNG({ width: 513, height: 1 }));
  const repeated = Buffer.concat([small.subarray(0, 33), large.subarray(8)]);
  assert.throws(() => Assets.decodeSprite(repeated), /could not be decoded/);
  const truncated = Buffer.from(small); truncated.writeUInt32BE(0xffffffff, 33);
  assert.throws(() => Assets.decodeSprite(truncated), /could not be decoded/);
  assert.throws(() => Assets.decodeSprite(Buffer.concat([small, Buffer.from([0])])), /could not be decoded/);
  const badHeaderLength = Buffer.from(small); badHeaderLength.writeUInt32BE(14, 8);
  assert.throws(() => Assets.decodeSprite(badHeaderLength), /could not be decoded/);
  const chunk = (type, data) => {
    const output = Buffer.alloc(data.length + 12);
    output.writeUInt32BE(data.length); output.write(type, 4);
    data.copy(output, 8); output.writeInt32BE(crc32(output.subarray(4, output.length - 4)), output.length - 4);
    return output;
  };
  const header = Buffer.from(small.subarray(16, 29)); header[12] = 1; // Adam7 path formerly inflated without a cap.
  const interlaced = Buffer.from(small); interlaced[28] = 1;
  interlaced.writeInt32BE(crc32(interlaced.subarray(12, 29)), 29);
  assert.equal(Assets.decodeSprite(interlaced).width, 1, "bounded decoding still accepts Adam7 PNGs");
  const bomb = Buffer.concat([small.subarray(0, 8), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(1024 * 1024))), chunk("IEND", Buffer.alloc(0))]);
  assert.throws(() => Assets.decodeSprite(bomb), /could not be decoded/);
});

test("WorldAdmin shortcuts expose NPC Maker and Item Maker, and cache-gameplay reads item and NPC metadata", () => {
  const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
  const { EquipmentType } = require("../dist/game/model/EquipmentType");
  const { WeaponInterfaces } = require("../dist/game/content/combat/WeaponInterfaces");
  const { CombatSpecial } = require("../dist/game/content/combat/CombatSpecial");
  const { CombatType } = require("../dist/game/content/combat/CombatType");
  const event = { tools: [] };
  Catalog._test.worldAdminShortcuts(event);
  assert.deepEqual(event.tools.map((t) => ({ id: t.id, mode: t.params.mode })), [
    { id: "npc-maker", mode: "npc-maker" },
    { id: "item-maker", mode: "item-maker" },
    { id: "shop-editor", mode: "shop-editor" },
    { id: "drop-editor", mode: "drop-editor" },
  ]);

  const fullCore = { ...core, ItemDefinition, NpcDefinition, EquipmentType, WeaponInterfaces, CombatSpecial, CombatType };
  const whip = Catalog._test.describeGameplay(fullCore, "item", 4151);
  assert.equal(whip.kind, "item");
  assert.equal(whip.id, 4151);
  assert.equal(whip.name, "Abyssal whip");
  assert.equal(whip.bonuses.length, 14);
  assert.equal(whip.requirements.length, 24);
  assert.ok(whip.weaponInterfaces.length > 5, "returns selectable weapon interfaces");
  assert.equal(whip.animations.stand, 808);
  assert.ok(Array.isArray(whip.weaponInterfaceAnimations.GODSWORD) && whip.weaponInterfaceAnimations.GODSWORD.length > 0, "returns attack animations per weapon interface");
  assert.ok(whip.weaponInterfaceAnimations.WHIP.some((entry) => entry.sequenceId === 1658), "maps WHIP interface to whip attack sequence");

  // With item-gameplay animations loaded on ItemDefinition (as on a live server), describeGameplay returns them directly.
  const whipDef = ItemDefinition.forId(4151);
  const populatedCore = {
    ...fullCore,
    ItemDefinition: {
      forId: (id) => (id === 4151 ? {
        getName: () => whipDef.getName(),
        getExamine: () => whipDef.getExamine(),
        getEquipmentType: () => EquipmentType.WEAPON,
        getWeaponInterface: () => WeaponInterfaces.WHIP,
        getStandAnim: () => 808,
        getWalkAnim: () => 1660,
        getRunAnim: () => 1661,
        getBlockAnim: () => 1659,
        getAttackAnim: () => -1,
        getBonuses: () => whipDef.getBonuses(),
        getRequirements: () => whipDef.getRequirements(),
      } : ItemDefinition.forId(id)),
    },
  };
  const populatedWhip = Catalog._test.describeGameplay(populatedCore, "item", 4151);
  assert.equal(populatedWhip.animations.walk, 1660);
  assert.equal(populatedWhip.animations.run, 1661);
  assert.equal(populatedWhip.animations.block, 1659);
  assert.ok(populatedWhip.animations.attacks.some((entry) => entry.sequenceId === 1658), "includes weapon attack animation");

  const goblin = Catalog._test.describeGameplay(fullCore, "npc", 3028);
  assert.equal(goblin.kind, "npc");
  assert.ok(["MELEE", "RANGED", "MAGIC"].includes(goblin.attackType));
  assert.throws(() => Catalog._test.describeGameplay(fullCore, "loc", 1), /only available for item and npc/);

  // Display-name search with spaces and numeric IDs finds weapons directly and classifies item categories.
  const byDisplay = Inspect.search(core, { kind: "item", text: "Abyssal whip", limit: 10 });
  assert.ok(byDisplay.some((hit) => hit.id === 4151 && hit.name === "Abyssal whip" && hit.category === "weapon"), "matches weapon by display name with spaces and tags weapon category");
  const byNumeric = Inspect.search(core, { kind: "item", text: "4151", limit: 10 });
  assert.equal(byNumeric[0].id, 4151, "matches weapon by exact ID");
  assert.equal(byNumeric[0].category, "weapon");
  assert.equal(Inspect.classifyItem(core, 385).category, "consumable", "Shark is classified as consumable");
  assert.equal(Inspect.classifyItem(core, 1127).category, "gear", "Rune platebody is classified as gear");
  assert.equal(Inspect.classifyItem(core, 892).category, "ammo", "Rune arrow is classified as ammo");
  assert.equal(Inspect.classifyItem(core, 995).category, "item", "Coins are classified as general item");

  // Special weapons list is sorted by weapon name and filters by name or ID.
  const fakeCombatSpecial = {
    all: () => [
      { getId: () => "dragon_dagger", getIdentifiers: () => [1215, 5698], getDrainAmountForWeaponId: () => 25 },
      { getId: () => "abyssal_whip", getIdentifiers: () => [4151], getDrainAmountForWeaponId: () => 50 },
      { getId: () => "armadyl_godsword", getIdentifiers: () => [11802], getDrainAmountForWeaponId: () => 50 },
    ],
  };
  const specialCore = { ...fullCore, CombatSpecial: fakeCombatSpecial };
  const allSpecials = Catalog._test.listSpecialWeapons(specialCore, "");
  assert.deepEqual(allSpecials.weapons.map((w) => w.name), ["Abyssal whip", "Armadyl godsword", "Dragon dagger", "Dragon dagger(p++)"]);
  const ags = allSpecials.weapons.find((w) => w.id === 11802);
  assert.equal(ags.animationId, 7644, "resolves Armadyl godsword special animation");
  assert.equal(ags.graphicId, 1211, "resolves Armadyl godsword caster special graphic");
  const dds = allSpecials.weapons.find((w) => w.id === 5698);
  assert.equal(dds.animationId, 1062, "resolves Dragon dagger special animation");
  assert.equal(dds.graphicId, 252, "resolves Dragon dagger caster special graphic");
  assert.equal(dds.graphicHeight, 100, "resolves Dragon dagger graphic height (HIGH)");
  const whipSpec = allSpecials.weapons.find((w) => w.id === 4151);
  assert.equal(whipSpec.animationId, 1658, "resolves Abyssal whip special animation");
  assert.equal(whipSpec.graphicId, null, "does not misclassify target-only graphic as caster graphic");
  assert.deepEqual(Catalog._test.listSpecialWeapons(specialCore, "dragon").weapons.map((w) => w.id), [1215, 5698]);
  assert.deepEqual(Catalog._test.listSpecialWeapons(specialCore, "5698").weapons.map((w) => w.name), ["Dragon dagger(p++)"]);
});

test("maker gameplay saves, validates, removes, and applies base-item inheritance and NPC combat overrides", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
  const { EquipmentType } = require("../dist/game/model/EquipmentType");
  const { WeaponInterfaces } = require("../dist/game/content/combat/WeaponInterfaces");
  const { CombatType } = require("../dist/game/content/combat/CombatType");
  const fullCore = { ...core, ItemDefinition, NpcDefinition, NpcDefinitionLoader, EquipmentType, WeaponInterfaces, CombatType };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-maker-"));
  const initial = Document.snapshot(root);
  try {
    const itemId = 54321;
    const npcId = 54322;
    const savedItem = Document.save(fullCore, root, {
      revision: initial.revision,
      row: {
        kind: "item",
        id: itemId,
        baseId: 4151,
        fields: {
          name: "Custom abyssal blade",
          examine: "Forged in Item Maker.",
          wearPos: 3,
          zoom2d: 1600,
          inventoryActions: [null, "Wield", null, null, "Drop"],
          groundActions: [null, null, "Take", null, null],
          params: { "1": 95, "10": 88, "14": 4 },
        },
      },
      gameplay: {
        equipmentType: "WEAPON",
        weaponInterface: "WHIP",
        doubleHanded: false,
        stackable: false,
        tradeable: true,
        dropable: true,
        sellable: true,
        value: 250000,
        highAlch: 150000,
        lowAlch: 100000,
        attackSpeed: 4,
        bonuses: [0, 95, 0, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 2],
        requirements: [75, ...Array(23).fill(0)],
      },
    });
    assert.equal(savedItem.rows.length, 1);
    assert.equal(savedItem.gameplay[`item:${itemId}`].weaponInterface, "WHIP");

    const savedNpc = Document.save(fullCore, root, {
      revision: savedItem.revision,
      row: {
        kind: "npc",
        id: npcId,
        baseId: 1,
        fields: { name: "Custom guardian", combatLevel: 120, hitpoints: 200, actions: [null, "Attack", null, null, null] },
      },
      gameplay: { maxHit: 28, attackType: "MAGIC", attackSpeed: 5, aggressive: true },
    });
    assert.equal(savedNpc.rows.length, 2);

    // Invalid gameplay is rejected before writing.
    assert.throws(() => Document.save(fullCore, root, {
      revision: savedNpc.revision,
      row: { kind: "npc", id: npcId, baseId: 1, fields: { name: "Bad" } },
      gameplay: { maxHit: 999999 },
    }), /maxHit must be an integer/);

    Document.apply(fullCore, root);
    const appliedCount = Document.applyGameplay(fullCore, root);
    assert.equal(appliedCount, 2);
    const itemDef = ItemDefinition.forId(itemId);
    assert.equal(itemDef.getName(), "Custom abyssal blade");
    assert.equal(itemDef.getHighAlchValue(), 150000);
    assert.equal(itemDef.getBonuses()[1], 95);
    assert.equal(itemDef.getBonuses()[10], 88);
    assert.equal(itemDef.getRequirements()[0], 75);
    assert.equal(itemDef.getWeaponInterface(), WeaponInterfaces.WHIP);

    // Removing deletes both the row and its gameplay entry.
    const afterRemove = Document.save(fullCore, root, {
      revision: savedNpc.revision,
      remove: { kind: "item", id: itemId },
    });
    assert.equal(afterRemove.rows.length, 1);
    assert.equal(afterRemove.gameplay?.[`item:${itemId}`], undefined);
  } finally {
    CacheDefinitions.registerCustomDefinitions([], "cache-editor");
    ItemDefinition.invalidateCache(54321);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("authoring serves raw bytes for unloaded library models and freshly uploaded model assets", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const http = require("node:http");
  const { createAuthoring } = require("../plugins/tools/cache-editor/Authoring.CacheEditor.plugin.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-bytes-"));
  const sample = path.join(__dirname, "..", "data", "models", "dragonic-katana", "drop.dat");
  fs.mkdirSync(path.join(root, "data", "models", "sample"), { recursive: true });
  fs.copyFileSync(sample, path.join(root, "data", "models", "sample", "drop.dat"));
  const { handle } = createAuthoring(core, root);
  const server = http.createServer(handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = `http://localhost:${process.env.PORT || 3000}`;
  try {
    const libRes = await fetch(`${base}/library-model?path=${encodeURIComponent("sample/drop.dat")}`, { headers: { Origin: origin } });
    assert.equal(libRes.status, 200);
    const libBody = await libRes.json();
    assert.equal(libBody.path, "sample/drop.dat");
    assert.equal(libBody.stored, null, "not imported yet");
    assert.ok(Buffer.from(libBody.data, "base64").equals(fs.readFileSync(sample)));

    // Path traversal is refused.
    const badRes = await fetch(`${base}/library-model?path=${encodeURIComponent("../../package.json")}`, { headers: { Origin: origin } });
    assert.equal(badRes.status, 400);

    // Import it, then read its asset bytes directly (without needing a server restart).
    const imported = await fetch(`${base}/assets`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "model", library: "sample/drop.dat" }),
    }).then((r) => r.json());
    const assetRes = await fetch(`${base}/asset-bytes?kind=model&id=${imported.asset.id}`, { headers: { Origin: origin } });
    assert.equal(assetRes.status, 200);
    const assetBody = await assetRes.json();
    assert.equal(assetBody.id, imported.asset.id);
    assert.ok(Buffer.from(assetBody.data, "base64").equals(fs.readFileSync(sample)));
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("custom-items and custom-npcs routes strictly write custom-items.json and custom-npcs.json without touching cache-editor definitions", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const http = require("node:http");
  const CustomFiles = require("../plugins/tools/cache-editor/CustomFiles.CacheEditor.cjs");
  const { createAuthoring } = require("../plugins/tools/cache-editor/Authoring.CacheEditor.plugin.js");
  const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
  const { EquipmentType } = require("../dist/game/model/EquipmentType");
  const { WeaponInterfaces } = require("../dist/game/content/combat/WeaponInterfaces");
  const { CombatType } = require("../dist/game/content/combat/CombatType");
  const fullCore = { ...core, ItemDefinition, NpcDefinition, NpcDefinitionLoader, EquipmentType, WeaponInterfaces, CombatType };

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-custom-files-"));
  const sampleDrop = path.join(__dirname, "..", "data", "models", "dragonic-katana", "drop.dat");
  const sampleEquip = path.join(__dirname, "..", "data", "models", "dragonic-katana", "equip.dat");
  fs.mkdirSync(path.join(root, "data", "models", "katana"), { recursive: true });
  fs.copyFileSync(sampleDrop, path.join(root, "data", "models", "katana", "drop.dat"));
  fs.copyFileSync(sampleEquip, path.join(root, "data", "models", "katana", "equip.dat"));

  const { handle } = createAuthoring(fullCore, root);
  const server = http.createServer(handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = `http://localhost:${process.env.PORT || 3000}`;
  const call = async (route, body) => {
    const res = await fetch(`${base}${route}`, body === undefined
      ? { headers: { Origin: origin } }
      : { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  try {
    // baseOnly search never returns custom items >= 50000.
    const baseOnlyHits = Inspect.search(core, { kind: "item", text: "50000", baseOnly: true, limit: 10 });
    assert.equal(baseOnlyHits.length, 0, "baseOnly excludes custom item IDs >= 50000");

    // 1. Add a custom item to custom-items.json (referencing unloaded data/models/*.dat directly).
    const initItems = await call("/custom-items");
    assert.equal(initItems.status, 200);
    assert.deepEqual(initItems.body.items, []);

    const badBase = await call("/custom-items", {
      revision: initItems.body.revision,
      item: { id: 50008, baseItemId: 50000, objType: { name: "Bad base" } },
    });
    assert.equal(badBase.status, 400);
    assert.match(badBase.body.error, /baseItemId must be omitted or a cache item ID/);

    const addedItem = await call("/custom-items", {
      revision: initItems.body.revision,
      item: {
        id: 50008,
        baseItemId: 4587,
        objType: {
          name: "Custom katana",
          examine: "Saved directly to custom-items.json.",
          manwearXOff: 4,
          manwearYOff: -12,
          manwearZOff: 2,
          womanwearXOff: 4,
          womanwearYOff: -12,
          womanwearZOff: 2,
          inventoryActions: [null, "Wield", null, null, "Drop"],
          groundActions: [null, null, "Take", null, null],
        },
        itemDef: { equipmentType: "WEAPON", weaponInterface: "SCIMITAR", tradeable: false, attackSpeed: 4 },
        specialAttack: { from: 5698, energy: 25 },
        slotLibraryPaths: { model: "katana/drop.dat", maleModel: "katana/equip.dat", femaleModel: "katana/equip.dat" },
      },
    });
    assert.equal(addedItem.status, 200);
    assert.equal(addedItem.body.items.length, 1);
    assert.equal(addedItem.body.saved.objType.model, 1000000);
    assert.equal(addedItem.body.saved.objType.maleModel, 1000001);
    assert.equal(addedItem.body.saved.objType.femaleModel, 1000001);
    assert.equal(addedItem.body.saved.objType.manwearXOff, 4);
    assert.equal(addedItem.body.saved.objType.manwearYOff, -12);
    assert.equal(addedItem.body.saved.objType.womanwearZOff, 2);
    assert.deepEqual(addedItem.body.saved.models, { "1000000": "katana/drop.dat", "1000001": "katana/equip.dat" });
    assert.equal(fs.existsSync(path.join(root, "data/definitions/custom-definitions.json")), false, "never touches custom-definitions.json");

    // 2. Overwrite the same item in custom-items.json with composable weapon effects.
    const overwritten = await call("/custom-items", {
      revision: addedItem.body.revision,
      item: {
        id: 50008,
        baseItemId: 4587,
        objType: {
          name: "Custom katana v2",
          examine: "Overwritten cleanly.",
          inventoryActions: [null, "Wield", null, null, "Drop"],
          groundActions: [null, null, "Take", null, null],
        },
        itemDef: { equipmentType: "WEAPON", tradeable: true },
        effects: [
          { type: "poison", tier: "p++", chance: 25 },
          { type: "damage_boost", style: "melee", target: "dragon", damagePercent: 20, accuracyPercent: 15 },
        ],
        slotLibraryPaths: { model: "katana/drop.dat", maleModel: "katana/equip.dat" },
      },
    });
    assert.equal(overwritten.status, 200);
    assert.equal(overwritten.body.items.length, 1);
    assert.equal(overwritten.body.items[0].objType.name, "Custom katana v2");
    assert.equal(overwritten.body.items[0].effects.length, 2);
    assert.equal(overwritten.body.items[0].effects[0].type, "poison");
    assert.equal(overwritten.body.items[0].effects[1].target, "dragon");

    // Reject invalid weapon effects cleanly with HTTP 400.
    const badEffect = await call("/custom-items", {
      revision: overwritten.body.revision,
      item: {
        id: 50008,
        baseItemId: 4587,
        objType: { name: "Bad effect weapon" },
        effects: [{ type: "not_a_real_effect" }],
      },
    });
    assert.equal(badEffect.status, 400);
    assert.match(badEffect.body.error, /unknown weapon effect/i);

    // Reject out-of-range worn model offsets cleanly with HTTP 400.
    const badOffset = await call("/custom-items", {
      revision: overwritten.body.revision,
      item: {
        id: 50008,
        baseItemId: 4587,
        objType: { name: "Bad offset weapon", manwearYOff: 9999 },
      },
    });
    assert.equal(badOffset.status, 400);
    assert.match(badOffset.body.error, /manwearYOff/);

    // 3. Add and overwrite a custom NPC strictly in custom-npcs.json.
    const initNpcs = await call("/custom-npcs");
    assert.equal(initNpcs.status, 200);
    const addedNpc = await call("/custom-npcs", {
      revision: initNpcs.body.revision,
      npc: {
        id: 50010,
        baseNpcId: 1,
        npcType: { name: "Custom knight", combatLevel: 95, hitpoints: 120, actions: [null, "Attack", null, null, null] },
        npcDef: { maxHit: 18, attackType: "MELEE", aggressive: true },
        modelLibraryPaths: ["katana/drop.dat"],
        chatheadLibraryPaths: [],
      },
    });
    assert.equal(addedNpc.status, 200);
    assert.equal(addedNpc.body.npcs.length, 1);
    assert.equal(addedNpc.body.saved.npcType.modelIds[0], 1000000, "reuses existing model ID mapped to the same .dat path");
    assert.equal(fs.existsSync(path.join(root, "data/definitions/custom-npcs.json")), true);
    assert.equal(fs.existsSync(path.join(root, "data/definitions/custom-definitions.json")), false);

    // Apply custom-npcs.json onto CacheDefinitions and verify it registers under source "custom-npcs".
    const appliedNpcs = CustomFiles.applyNpcs(fullCore, root);
    assert.equal(appliedNpcs, 1);
    assert.equal(CacheDefinitions.getCustomDefinitionOwner("npc", 50010), "custom-npcs");
    assert.equal(CacheDefinitions.getNpc(50010).name, "Custom knight");

    // 4. Edit a regular OSRS item strictly in item-gameplay.json (preserving untouched fields & applying live).
    fs.writeFileSync(path.join(root, "data/definitions/item-gameplay.json"), `[\n  {"id":4151,"name":"Abyssal whip","examine":"A weapon from the abyss.","equipmentType":"WEAPON","weaponInterface":"WHIP","standAnim":808,"noteId":4152,"bonuses":[0,82,0,0,0,0,0,0,0,0,82,0,0,0]}\n]\n`);
    const beforeRegular = await call("/item-gameplay?id=4151");
    assert.equal(beforeRegular.status, 200);
    assert.equal(beforeRegular.body.row.id, 4151);
    assert.equal(beforeRegular.body.edited, false);

    const savedRegular = await call("/item-gameplay", {
      item: {
        id: 4151,
        examine: "Supercharged whip.",
        equipmentType: "WEAPON",
        weaponInterface: "WHIP",
        attackSpeed: 3,
        bonuses: [0, 99, 0, 0, 0, 0, 0, 0, 0, 0, 99, 0, 0, 0],
        requirements: new Array(24).fill(0),
        effects: [{ type: "venom", chance: 25, startDamage: 6 }],
      },
    });
    assert.equal(savedRegular.status, 200);
    assert.equal(savedRegular.body.saved.edited, true);
    assert.equal(savedRegular.body.saved.standAnim, 808, "preserves untouched item-gameplay.json animation fields");
    assert.equal(savedRegular.body.saved.noteId, 4152, "preserves untouched noteId");
    assert.equal(savedRegular.body.saved.bonuses[1], 99);
    assert.equal(savedRegular.body.saved.effects[0].type, "venom");
    assert.equal(savedRegular.body.edited.length, 1);
    assert.equal(savedRegular.body.edited[0].id, 4151);

    const badRegular = await call("/item-gameplay", { item: { id: 50008, bonuses: new Array(14).fill(0) } });
    assert.equal(badRegular.status, 400);

    // 5. Edit a regular OSRS NPC strictly in npc-combat-defs.json (preserving untouched fields & applying live).
    const initialNpcDefs = {
      $comment: "Test npc-combat-defs",
      npcs: {
        "655": { name: "Goblin", anims: { attack: 6185, block: 6183, death: 6182 }, sounds: { death: 512 }, blockWalk: "none" },
      },
      refs: { npcs: [[100, 1312, 1313, 1314]] },
      defaults: { humanoid: { attack: 422, block: 424, death: 836 } },
    };
    fs.writeFileSync(path.join(root, "data/definitions/npc-combat-defs.json"), JSON.stringify(initialNpcDefs, null, 2));
    const beforeRegularNpc = await call("/npc-gameplay?id=655");
    assert.equal(beforeRegularNpc.status, 200);
    assert.equal(beforeRegularNpc.body.id, 655);
    assert.equal(beforeRegularNpc.body.edited, false);
    assert.ok(beforeRegularNpc.body.live && beforeRegularNpc.body.live.id === 655);

    const savedRegularNpc = await call("/npc-gameplay", {
      npc: {
        id: 655,
        examine: "A battle-hardened goblin boss.",
        combatLevel: 42,
        hitpoints: 75,
        maxHit: 9,
        attackSpeed: 3,
        attackType: "RANGED",
        attackLevel: 30,
        strengthLevel: 35,
        defenceLevel: 25,
        rangedLevel: 40,
        magicLevel: 10,
        attackBonusRanged: 22,
        defenceStab: 15,
        aggressive: true,
        attackable: true,
        poisonous: true,
        immunePoison: true,
        slayerLevel: 5,
        respawn: 12,
        walkRadius: 4,
        huntRange: 6,
        attackRange: 7,
        anims: { attack: 426, block: 425, death: 836 },
      },
    });
    assert.equal(savedRegularNpc.status, 200);
    assert.equal(savedRegularNpc.body.saved.edited, true);
    assert.equal(savedRegularNpc.body.saved.blockWalk, "none", "preserves untouched blockWalk");
    assert.deepEqual(savedRegularNpc.body.saved.sounds, { death: 512 }, "preserves untouched sounds");
    assert.equal(savedRegularNpc.body.saved.hitpoints, 75);
    assert.equal(savedRegularNpc.body.saved.maxHit, 9);
    assert.equal(savedRegularNpc.body.saved.anims.attack, 426);
    assert.equal(savedRegularNpc.body.edited.length, 1);
    assert.equal(savedRegularNpc.body.edited[0].id, 655);
    assert.equal(savedRegularNpc.body.appliedLive, true);

    // Live NpcDefinition updated immediately in memory.
    const liveGoblin = NpcDefinition.forId(655);
    assert.equal(liveGoblin.getCombatLevel(), 42);
    assert.equal(liveGoblin.getHitpoints(), 75);
    assert.equal(liveGoblin.getMaxHit(), 9);
    assert.equal(liveGoblin.getAttackSpeed(), 3);
    assert.equal(liveGoblin.getAttackType(), CombatType.RANGED);
    assert.equal(liveGoblin.isAggressive(), true);
    assert.equal(liveGoblin.isPoisonous(), true);
    assert.equal(liveGoblin.isPoisonImmune(), true);
    assert.equal(liveGoblin.getAttackAnim(), 426);
    assert.equal(liveGoblin.getDefenceAnim(), 425);
    assert.equal(liveGoblin.getDeathAnim(), 836);
    assert.equal(liveGoblin.getStats()[9], 22, "applies ranged attack bonus");
    assert.equal(liveGoblin.getStats()[10], 15, "applies stab defence bonus");

    // Re-reading file preserves refs & defaults intact.
    const persistedNpcDoc = JSON.parse(fs.readFileSync(path.join(root, "data/definitions/npc-combat-defs.json"), "utf8"));
    assert.deepEqual(persistedNpcDoc.refs.npcs, [[100, 1312, 1313, 1314]]);
    assert.equal(persistedNpcDoc.defaults.humanoid.attack, 422);

    // Rejects custom NPC IDs (>= baseCount) cleanly on /npc-gameplay.
    const badRegularNpc = await call("/npc-gameplay", { npc: { id: 50010, hitpoints: 50 } });
    assert.equal(badRegularNpc.status, 400);
  } finally {
    NpcDefinition.invalidateCache(655);
    CacheDefinitions.registerCustomDefinitions([], "custom-npcs");
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("shop editor authoring routes read, validate, save, reorder, and delete both custom-shops.json and shops.json", async () => {
  const http = require("node:http");
  const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
  const { createAuthoring } = require("../plugins/tools/cache-editor/Authoring.CacheEditor.plugin.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-shops-"));
  const defsDir = path.join(root, "data", "definitions");
  fs.mkdirSync(defsDir, { recursive: true });
  fs.writeFileSync(path.join(defsDir, "custom-shops.json"), JSON.stringify([
    { id: 13, name: "PK Weapon Shop", icon: 13652, currency: "BLOOD_MONEY", requiresPresets: true, originalStock: [{ id: 4151, amount: 2000000000 }], prices: { "4151": 5000 } },
    { id: 14, name: "PK Armor Shop", icon: 4716, currency: "BLOOD_MONEY", originalStock: [{ id: 1127, amount: 2000000000 }] },
  ], null, 2));
  fs.writeFileSync(path.join(defsDir, "shops.json"), JSON.stringify([
    { id: 1028, name: "Aubury's Rune Shop.", currency: "COINS", generalStore: false, sellsAt: 1000, buysAt: 600, changePer: 1, originalStock: [{ id: 556, amount: 5000, restockTicks: 10 }], npcInteractions: [{ npcIds: [11434], optionSlot: 3 }] },
  ], null, 2));

  const savedEvents = [];
  const fullCore = { ...core, ItemDefinition, NpcDefinition };
  const authoring = createAuthoring(fullCore, root, {
    emitCustomEvent: (name, payload) => savedEvents.push({ name, payload }),
  });
  const server = http.createServer(authoring.handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const origin = `http://localhost:${process.env.PORT || 3000}`;

  const call = async (route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Origin: origin, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  try {
    // 1. Snapshot returns both scopes and currency catalog.
    const snap = await call("/shops");
    assert.equal(snap.status, 200);
    assert.equal(snap.body.custom.shops.length, 2);
    assert.equal(snap.body.regular.shops.length, 1);
    assert.ok(snap.body.currencies.some((c) => c.key === "COINS" && c.itemId === 995));
    assert.ok(snap.body.currencies.some((c) => c.key === "BLOOD_MONEY" && c.itemId === 13307));

    // 2. Batch lookup hydrates item names/values and NPC names/actions.
    const lookup = await call("/shop-lookup?items=4151,556&npcs=11434");
    assert.equal(lookup.status, 200);
    assert.equal(lookup.body.items[4151].name, "Abyssal whip");
    assert.ok(lookup.body.items[4151].value > 0);
    assert.equal(lookup.body.items[556].name, "Air rune");
    assert.equal(lookup.body.npcs[11434].exists, true);

    // 3. Add a new custom shop with custom prices stored in `prices` map.
    const addCustom = await call("/shops", {
      scope: "custom",
      revision: snap.body.custom.revision,
      shop: {
        id: 29,
        name: "Boss Gear Emporium",
        icon: 4151,
        currency: "BLOOD_MONEY",
        originalStock: [
          { id: 4151, amount: 2000000000, price: 8500 },
          { id: 11802, amount: 2000000000, price: 25000 },
        ],
        npcInteractions: [{ npcIds: [11434], optionSlot: 3 }],
      },
    });
    assert.equal(addCustom.status, 200);
    assert.equal(addCustom.body.shops.length, 3);
    assert.deepEqual(addCustom.body.saved.prices, { "4151": 8500, "11802": 25000 });
    assert.equal(addCustom.body.saved.originalStock[0].price, undefined, "custom shops normalize per-item price into prices map");
    assert.equal(savedEvents.at(-1).name, "cache-editor:shops-saved");

    // 4. Reorder custom shops cleanly.
    const reordered = await call("/shops", {
      scope: "custom",
      revision: addCustom.body.revision,
      order: [29, 13, 14],
    });
    assert.equal(reordered.status, 200);
    assert.deepEqual(reordered.body.shops.map((s) => s.id), [29, 13, 14]);

    // 5. Reject stale revision (409) and cross-file ID collision (409).
    const stale = await call("/shops", {
      scope: "custom",
      revision: snap.body.custom.revision,
      removeId: 29,
    });
    assert.equal(stale.status, 409);

    const collide = await call("/shops", {
      scope: "custom",
      revision: reordered.body.revision,
      shop: { id: 1028, name: "Collision Shop", originalStock: [] },
    });
    assert.equal(collide.status, 409);

    // 6. Edit regular shop in shops.json and preserve compact one-line-per-row formatting.
    const editRegular = await call("/shops", {
      scope: "regular",
      revision: snap.body.regular.revision,
      previousId: 1028,
      shop: {
        id: 1028,
        name: "Aubury's Rune Shop.",
        currency: "COINS",
        generalStore: false,
        sellsAt: 1000,
        buysAt: 650,
        changePer: 2,
        originalStock: [
          { id: 556, amount: 5000, restockTicks: 10 },
          { id: 565, amount: 250, restockTicks: 30, price: 450 },
        ],
        npcInteractions: [{ npcIds: [11434, 11435], optionSlot: 3 }],
      },
    });
    assert.equal(editRegular.status, 200);
    assert.equal(editRegular.body.saved.buysAt, 650);
    assert.equal(editRegular.body.saved.originalStock[1].price, 450);
    const rawShopsText = fs.readFileSync(path.join(defsDir, "shops.json"), "utf8");
    assert.equal(rawShopsText.trim().split("\n").length, 3, "writes compact one-line-per-shop JSON array");

    // 7. Delete custom shop #29.
    const deleted = await call("/shops", {
      scope: "custom",
      revision: reordered.body.revision,
      removeId: 29,
    });
    assert.equal(deleted.status, 200);
    assert.deepEqual(deleted.body.shops.map((s) => s.id), [13, 14]);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("NPC drop editor authoring routes save, detach, and reset custom and regular NPC drops strictly in npc-drops-custom.json", async () => {
  const http = require("node:http");
  const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
  const { createAuthoring } = require("../plugins/tools/cache-editor/Authoring.CacheEditor.plugin.js");
  const NpcDrops = require("../plugins/npcs/NpcDrops.plugin.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-drops-"));
  const defsDir = path.join(root, "data", "definitions");
  fs.mkdirSync(defsDir, { recursive: true });

  const dumpSnapshot = {
    tables: {
      goblin: {
        table_id: "goblin",
        label: "Drops",
        table_name: "Goblin Drops",
        main_max_roll: 128,
        entries: [
          { item_id: 526, name: "Bones", quantity: [1, 1], always: true, rarity_raw: "Always", section: "100%" },
          { item_id: 995, name: "Coins", quantity: [5, 15], weight: 32, out_of: 128, rarity: 0.25 },
        ],
        tertiary: [
          { item_id: 2677, name: "Clue scroll (easy)", quantity: [1, 1], weight: 1, out_of: 128, rarity: 1 / 128 },
        ],
      },
    },
    npcs: {
      "3028": { npc_id: 3028, name: "Goblin", tables: ["goblin"] },
      "3029": { npc_id: 3029, name: "Goblin", tables: ["goblin"] },
    },
  };
  const dumpFile = path.join(defsDir, "npc-drops.json");
  const originalDumpText = JSON.stringify(dumpSnapshot, null, 2);
  fs.writeFileSync(dumpFile, originalDumpText);
  fs.writeFileSync(path.join(defsDir, "npc-drop-subtables.json"), JSON.stringify({
    rareDrop: {
      name: "rareDrop",
      wiki_label: "rare drop table",
      entries: [{ item_id: 1149, name: "Dragon med helm", quantity_raw: "1", rarity_raw: "1/128" }],
    },
  }, null, 2));
  fs.writeFileSync(path.join(defsDir, "custom-npcs.json"), JSON.stringify([
    { id: 50000, baseNpcId: 3028, npcType: { name: "Shadow Warlord", combatLevel: 350, hitpoints: 800 } },
  ], null, 2));

  const savedEvents = [];
  const fullCore = { ...core, ItemDefinition, NpcDefinition };
  const authoring = createAuthoring(fullCore, root, {
    emitCustomEvent: (name, payload) => savedEvents.push({ name, payload }),
  });
  const server = http.createServer(authoring.handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const origin = `http://localhost:${process.env.PORT || 3000}`;

  const call = async (route, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Origin: origin, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  try {
    // 1. Index lists custom NPCs and shared subtables.
    const index = await call("/npc-drops");
    assert.equal(index.status, 200);
    assert.equal(index.body.customNpcs.length, 1);
    assert.equal(index.body.customNpcs[0].id, 50000);
    assert.equal(index.body.customNpcs[0].name, "Shadow Warlord");
    assert.ok(index.body.sharedTables.some((t) => t.key === "rareDrop"));

    // 2. Save a custom drop table for Custom NPC #50000 with boss flag and shared subtable.
    const saveCustom = await call("/npc-drops", {
      revision: index.body.revision,
      npcId: 50000,
      npcName: "Shadow Warlord",
      boss: true,
      table: {
        main_max_roll: 128,
        rolls: 2,
        entries: [
          { item_id: 536, name: "Dragon bones", quantity: [1, 1], always: true },
          { item_id: 4151, name: "Abyssal whip", quantity: [1, 1], weight: 1, out_of: 128, pre_roll: true, once_per_kill: true },
          { item_id: 995, name: "Coins", quantity: [5000, 15000], weight: 100, out_of: 128 },
          { shared_table: "rareDrop", name: "rare drop table", weight: 28, out_of: 128 },
        ],
        tertiary: [
          { item_id: 13262, name: "Abyssal orphan", quantity: [1, 1], weight: 1, out_of: 2560 },
        ],
      },
    });
    assert.equal(saveCustom.status, 200);
    assert.equal(saveCustom.body.tableId, "custom_npc_50000");
    assert.equal(saveCustom.body.npc.boss, true);
    assert.equal(saveCustom.body.isCustomized, true);
    assert.equal(savedEvents.at(-1).name, "cache-editor:npc-drops-saved");

    // Verify NpcDrops.applyCustomDrops maps Custom NPC #50000 onto its table!
    const customDoc = JSON.parse(fs.readFileSync(path.join(defsDir, "npc-drops-custom.json"), "utf8"));
    const runtimeDump = structuredClone(dumpSnapshot);
    NpcDrops.__internals.applyCustomDrops(runtimeDump, customDoc);
    assert.deepEqual(runtimeDump.npcs["50000"].tables, ["custom_npc_50000"]);
    assert.equal(runtimeDump.tables.custom_npc_50000.rolls, 2);
    assert.equal(runtimeDump.tables.custom_npc_50000.entries.length, 4);

    // 3. Regular NPC #3028 reports shared NPC #3029 and can detach into npc_3028 without altering #3029.
    const regularView = await call("/npc-drops?npcId=3028");
    assert.equal(regularView.status, 200);
    assert.equal(regularView.body.tableId, "goblin");
    assert.equal(regularView.body.sharedByNpcs.length, 1);
    assert.equal(regularView.body.sharedByNpcs[0].id, 3029);
    assert.ok(Array.isArray(regularView.body.preview?.modelIds) && regularView.body.preview.modelIds.length > 0, "returns NPC modelIds for 3D showcase");
    assert.ok(Number.isInteger(regularView.body.preview?.animations?.idle), "returns NPC animation metadata for showcase");

    const detachSave = await call("/npc-drops", {
      revision: saveCustom.body.revision,
      npcId: 3028,
      tableId: "goblin",
      detach: true,
      table: {
        main_max_roll: 128,
        rolls: 1,
        entries: [
          { item_id: 526, name: "Bones", quantity: [1, 1], always: true },
          { item_id: 4151, name: "Abyssal whip", quantity: [1, 1], noted: true, weight: 16, out_of: 128 },
        ],
        tertiary: [],
      },
    });
    assert.equal(detachSave.status, 200);
    assert.equal(detachSave.body.tableId, "npc_3028");
    assert.equal(detachSave.body.sharedByNpcs.length, 0);

    // Stale revision rejected with 409.
    const stale = await call("/npc-drops", { revision: index.body.revision, npcId: 3028, reset: true });
    assert.equal(stale.status, 409);

    // 4. Resetting Regular NPC #3028 restores its stock OSRS goblin table.
    const resetRegular = await call("/npc-drops", {
      revision: detachSave.body.revision,
      npcId: 3028,
      tableId: "npc_3028",
      reset: true,
    });
    assert.equal(resetRegular.status, 200);
    assert.equal(resetRegular.body.tableId, "goblin");
    assert.equal(resetRegular.body.isCustomized, false);

    // Generated npc-drops.json was NEVER modified.
    assert.equal(fs.readFileSync(dumpFile, "utf8"), originalDumpText);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("catalog gameplay endpoint classifies cache-only open hats as HAT instead of COIF", () => {
  const Catalog = require("../plugins/tools/cache-editor/Catalog.CacheEditor.plugin.js");
  const { EquipmentType } = require("../dist/game/model/EquipmentType");
  const { ItemDefinition } = require("../dist/game/definition/ItemDefinition");
  const fullCore = { ...core, EquipmentType, ItemDefinition, WeaponInterfaces: {}, CombatSpecial: {} };

  // 1038 = Red partyhat (wearPos=0, wearPos2=-1, wearPos3=-1), 1147 = Rune med helm (wearPos2=8), 1163 = Rune full helm (wearPos2=8, wearPos3=11)
  const partyhat = Catalog._test.describeGameplay(fullCore, "item", 1038);
  const medHelm = Catalog._test.describeGameplay(fullCore, "item", 1147);
  const fullHelm = Catalog._test.describeGameplay(fullCore, "item", 1163);
  assert.equal(partyhat.equipmentType, "HAT", "open hats with wearPos2=-1 classify as HAT, not COIF");
  assert.equal(medHelm.equipmentType, "MED_HELMET", "open-face helms with wearPos2=8 classify as MED_HELMET");
  assert.equal(fullHelm.equipmentType, "FULL_HELMET", "full helms with wearPos3=11 classify as FULL_HELMET");
});

test("custom chathead creator saves, validates, aggregates and removes chatheads for both regular and custom NPCs", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const CustomFiles = require("../plugins/tools/cache-editor/CustomFiles.CacheEditor.cjs");
  const { CombatType } = require("../dist/game/content/combat/CombatType");
  const fullCore = { ...core, NpcDefinition, NpcDefinitionLoader, CombatType };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-chathead-"));
  fs.mkdirSync(path.join(root, "data", "definitions"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "models"), { recursive: true });
  try {
    // 1. Regular NPC #3028 (Goblin) saves a body-cropped chathead into npc-combat-defs.json
    const regSaved = CustomFiles.saveRegularNpcGameplay(fullCore, root, {
      npc: {
        id: 3028,
        combatLevel: 5,
        hitpoints: 10,
        chathead: {
          source: "body",
          cropBottom: 68,
          cropTop: 0,
          cropBack: 15,
          zoom: 115,
          yaw: 12,
          pitch: 5,
          offsetX: 0,
          offsetY: -4,
          animationId: -1,
        },
      },
    });
    assert.equal(regSaved.saved.chathead.source, "body");
    assert.equal(regSaved.saved.chathead.cropBottom, 68);
    assert.equal(regSaved.edited.find((e) => e.id === 3028)?.hasChathead, true);

    // 2. Rejects invalid cropBottom + cropTop > 95
    assert.throws(() => CustomFiles.saveRegularNpcGameplay(fullCore, root, {
      npc: {
        id: 3028,
        chathead: { source: "body", cropBottom: 70, cropTop: 30, cropBack: 0, zoom: 100, yaw: 0, pitch: 0, offsetX: 0, offsetY: 0, animationId: -1 },
      },
    }), /cannot exceed 95%/);

    // 3. Custom NPC #50010 saves a custom-model chathead into custom-npcs.json
    const customSaved = CustomFiles.saveNpc(fullCore, root, {
      npc: {
        id: 50010,
        npcType: { name: "Abyssal monarch", modelIds: [1], chatheadModelIds: [] },
        chathead: {
          source: "custom",
          modelIds: [1],
          cropBottom: 50,
          cropTop: 0,
          cropBack: 40,
          zoom: 120,
          yaw: 18,
          pitch: 6,
          offsetX: 2,
          offsetY: 0,
          animationId: -1,
        },
      },
    });
    assert.equal(customSaved.saved.chathead.source, "custom");
    assert.deepEqual(customSaved.saved.chathead.modelIds, [1]);

    // 4. allNpcChatheads aggregates BOTH regular and custom NPC chatheads for client login/live sync
    const all = CustomFiles.allNpcChatheads(root);
    assert.deepEqual(all.map((row) => row.npcId), [3028, 50010]);
    assert.equal(all[0].cropBottom, 68);
    assert.equal(all[1].cropBack, 40);

    // 5. Passing chathead: null removes the regular NPC's custom chathead cleanly
    const regCleared = CustomFiles.saveRegularNpcGameplay(fullCore, root, {
      npc: { id: 3028, chathead: null },
    });
    assert.equal(regCleared.saved.chathead, undefined);
    assert.deepEqual(CustomFiles.allNpcChatheads(root).map((row) => row.npcId), [50010]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("item texture effects save, validate, aggregate and clear cleanly for both regular and custom items", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const CustomFiles = require("../plugins/tools/cache-editor/CustomFiles.CacheEditor.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-item-texfx-"));
  fs.mkdirSync(path.join(root, "data", "definitions"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "models"), { recursive: true });
  try {
    // 1. Regular item #4151 (Abyssal whip) saves per-color-slot texture effects into item-gameplay.json
    const regSaved = CustomFiles.saveRegularItemGameplay(core, root, {
      item: {
        id: 4151,
        textureEffects: [
          { target: "color", slot: 528, source: "cache", textureId: 40, projection: "box", preset: "fire-cape" },
          {
            target: "color",
            slot: 1024,
            source: "pattern",
            pattern: "flame",
            colours: ["#100820", "#4488ff", "#d8f4ff"],
            scroll: [0, -0.45],
            projection: "box",
          },
        ],
      },
    });
    assert.equal(regSaved.saved.textureEffects.length, 2);
    assert.equal(regSaved.edited.find((e) => e.id === 4151)?.textureEffectsCount, 2);

    // 2. Rejects duplicate color slot entries
    assert.throws(() => CustomFiles.saveRegularItemGameplay(core, root, {
      item: {
        id: 4151,
        textureEffects: [
          { target: "color", slot: 528, source: "cache", textureId: 40 },
          { target: "color", slot: 528, source: "cache", textureId: 59 },
        ],
      },
    }), /duplicate textureEffect/);

    // 3. Custom item #50020 saves texture effects directly on its custom-items.json row
    const customSaved = CustomFiles.saveItem(core, root, {
      item: {
        id: 50020,
        baseItemId: 4151,
        objType: { name: "Infernal whip", model: 5412 },
        textureEffects: [
          { target: "color", slot: 528, source: "cache", textureId: 59, hue: -120, projection: "box" },
        ],
      },
    });
    assert.equal(customSaved.saved.textureEffects.length, 1);
    assert.equal(customSaved.saved.textureEffects[0].textureId, 59);
    assert.equal(customSaved.saved.textureEffects[0].hue, -120);

    // 4. allItemTextureEffects aggregates BOTH regular and custom items for client login/live sync
    const all = CustomFiles.allItemTextureEffects(root);
    assert.deepEqual(all.map((row) => row.itemId), [4151, 50020]);
    assert.equal(all[0].effects.length, 2);
    assert.equal(all[1].effects.length, 1);

    // 5. Passing textureEffects: [] clears saved effects cleanly
    const regCleared = CustomFiles.saveRegularItemGameplay(core, root, {
      item: { id: 4151, textureEffects: [] },
    });
    assert.equal(regCleared.saved.textureEffects, undefined);
    assert.deepEqual(CustomFiles.allItemTextureEffects(root).map((row) => row.itemId), [50020]);

    // 6. colorize field validates #rrggbb and persists cleanly on both regular and custom items
    const colorizedSave = CustomFiles.saveRegularItemGameplay(core, root, {
      item: {
        id: 6570,
        textureEffects: [
          { target: "texture", slot: 40, source: "cache", textureId: 40, projection: "existing", colorize: "#1E7BFF" },
        ],
      },
    });
    assert.equal(colorizedSave.saved.textureEffects[0].colorize, "#1e7bff");
    assert.throws(() => CustomFiles.saveRegularItemGameplay(core, root, {
      item: {
        id: 6570,
        textureEffects: [
          { target: "texture", slot: 40, source: "cache", textureId: 40, colorize: "not-a-color" },
        ],
      },
    }), /colorize must be a #rrggbb/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("paired item model upload requires both drop.dat and equip.dat, stores under data/models/<folder>/ and registers both assets", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const http = require("node:http");
  const Assets = require("../plugins/tools/cache-editor/Assets.CacheEditor.cjs");
  const Authoring = require("../plugins/tools/cache-editor/Authoring.CacheEditor.plugin.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-model-pair-"));
  fs.mkdirSync(path.join(root, "data", "models"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "assets"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "definitions"), { recursive: true });

  // Build two distinct valid cache model byte buffers (ending with 0xff 0xff version trailer, >= 18 bytes)
  const dropBytes = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 0xff, 0xff]);
  const equipBytes = Buffer.from([21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 0xff, 0xfe]);
  const { handle } = Authoring.createAuthoring(core, root);
  const server = http.createServer(handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const origin = `http://localhost:${process.env.PORT || 3000}`;

  const postPair = (body) => new Promise((resolve, reject) => {
    const raw = JSON.stringify(body);
    const req = http.request({
      host: "127.0.0.1",
      port,
      path: "/assets/item-model-pair",
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(raw) },
    }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text || "{}") }));
    });
    req.on("error", reject);
    req.end(raw);
  });

  try {
    // 1. Rejects when equip.dat or drop.dat is missing
    const missingEquip = await postPair({ name: "infernal-blade", dropData: dropBytes.toString("base64") });
    assert.equal(missingEquip.status, 400);
    assert.match(missingEquip.body.error, /Both drop\.dat and equip\.dat are required/);

    const missingDrop = await postPair({ name: "infernal-blade", equipData: equipBytes.toString("base64") });
    assert.equal(missingDrop.status, 400);
    assert.match(missingDrop.body.error, /Both drop\.dat and equip\.dat are required/);

    // 2. Rejects invalid model bytes without leaving partial files behind
    const badEquip = await postPair({
      name: "broken-blade",
      dropData: dropBytes.toString("base64"),
      equipData: Buffer.from("not-a-model").toString("base64"),
    });
    assert.equal(badEquip.status, 400);
    assert.match(badEquip.body.error, /equip\.dat is not a cache model/);
    assert.equal(fs.existsSync(path.join(root, "data", "models", "broken-blade")), false);

    // 3. Succeeds with both drop.dat and equip.dat
    const ok = await postPair({
      name: "Infernal Blade",
      dropData: dropBytes.toString("base64"),
      equipData: equipBytes.toString("base64"),
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.folder, "infernal-blade");
    assert.equal(ok.body.dropPath, "infernal-blade/drop.dat");
    assert.equal(ok.body.equipPath, "infernal-blade/equip.dat");
    assert.ok(ok.body.dropAsset.id >= 1000000);
    assert.ok(ok.body.equipAsset.id >= 1000000);
    assert.notEqual(ok.body.dropAsset.id, ok.body.equipAsset.id);
    assert.equal(fs.existsSync(path.join(root, "data", "models", "infernal-blade", "drop.dat")), true);
    assert.equal(fs.existsSync(path.join(root, "data", "models", "infernal-blade", "equip.dat")), true);

    // 4. Appears in Asset Library and uploaded assets list
    const libEntries = Assets.library(root, "model");
    assert.ok(libEntries.some((e) => e.path === "infernal-blade/drop.dat" && e.stored === ok.body.dropAsset.id));
    assert.ok(libEntries.some((e) => e.path === "infernal-blade/equip.dat" && e.stored === ok.body.equipAsset.id));

    // 5. Rejects overwrite without overwrite:true (409 EXISTS) and allows overwrite:true
    const conflict = await postPair({
      name: "infernal-blade",
      dropData: dropBytes.toString("base64"),
      equipData: equipBytes.toString("base64"),
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, "EXISTS");

    const overwritten = await postPair({
      name: "infernal-blade",
      dropData: dropBytes.toString("base64"),
      equipData: equipBytes.toString("base64"),
      overwrite: true,
    });
    assert.equal(overwritten.status, 200);
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("customizable special attacks validate, persist for custom & regular items, enforce conditions, and execute buffs & timed auras", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const CustomFiles = require("../plugins/tools/cache-editor/CustomFiles.CacheEditor.cjs");
  const CustomSpecials = require("../plugins/combat/CustomSpecialAttacks.plugin.js");
  const { CombatSpecial } = require("../dist/game/content/combat/CombatSpecial");
  const { Skill } = require("../dist/game/model/Skill");
  const { CombatType } = require("../dist/game/content/combat/CombatType");
  const { CombatMethod } = require("../dist/game/content/combat/method/CombatMethod");
  const { MeleeCombatMethod } = require("../dist/game/content/combat/method/impl/MeleeCombatMethod");
  const { Animation } = require("../dist/game/model/Animation");
  const { Graphic } = require("../dist/game/model/Graphic");
  const { HitDamage } = require("../dist/game/content/combat/hit/HitDamage");
  const { HitMask } = require("../dist/game/content/combat/hit/HitMask");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cache-editor-custom-spec-"));
  fs.mkdirSync(path.join(root, "data", "definitions"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "models"), { recursive: true });

  let cycle = 100;
  const mockCore = {
    ...core,
    CombatSpecial,
    Skill,
    CombatType,
    CombatMethod,
    MeleeCombatMethod,
    Animation,
    Graphic,
    HitDamage,
    HitMask,
    Equipment: { WEAPON_SLOT: 3 },
    World: { getProcessCycle: () => cycle, getPlayers: () => [] },
    CombatFactory: {
      poisonEntity() {},
      freeze() {},
      disableProtectionPrayers() {},
    },
  };
  const emitted = [];
  CustomSpecials._test.init({
    core: mockCore,
    emitCustomEvent(name, payload) { emitted.push([name, payload]); },
  });

  const sampleCustomSpecial = {
    from: 11802, // Armadyl godsword animation template
    energy: 35,
    custom: {
      name: "Executioner Fury",
      shout: "Fall!",
      style: "melee",
      hitCount: 2,
      accuracyMultiplier: 1.5,
      damageMultiplier: 1.2,
      guaranteedHit: true,
      conditions: [
        { type: "self_hp_percent", mode: "require", comparator: "below", threshold: 80, failMessage: "Need <80% HP!" },
        { type: "target_hp_percent", mode: "bonus", comparator: "below", threshold: 50, bonusDamagePercent: 25, bonusAccuracyPercent: 20 },
      ],
      buffs: [
        { type: "temp_combat_buff", trigger: "on_cast", chance: 100, durationTicks: 20, damagePercent: 20, accuracyPercent: 10, damageReductionPercent: 25 },
        { type: "stat_boost", trigger: "on_cast", chance: 100, skill: "STRENGTH", flat: 8, percent: 10 },
        { type: "heal", trigger: "on_hit", chance: 100, flat: 4, damagePercent: 50 },
        { type: "special_refund", trigger: "on_kill", chance: 100, percent: 50, onlyWhenConditionsMet: true },
      ],
    },
  };

  try {
    // 1. Saves cleanly on both custom items and regular items
    const savedCustom = CustomFiles.saveItem(core, root, {
      item: {
        id: 50088,
        baseItemId: 4151,
        objType: { name: "Executioner blade", model: 5412 },
        specialAttack: sampleCustomSpecial,
      },
    });
    assert.equal(savedCustom.saved.specialAttack.from, 11802);
    assert.equal(savedCustom.saved.specialAttack.energy, 35);
    assert.equal(savedCustom.saved.specialAttack.custom.conditions.length, 2);
    assert.equal(savedCustom.saved.specialAttack.custom.buffs.length, 4);

    const savedRegular = CustomFiles.saveRegularItemGameplay(core, root, {
      item: { id: 4151, specialAttack: sampleCustomSpecial },
    });
    assert.equal(savedRegular.saved.specialAttack.custom.name, "Executioner Fury");

    // 2. Rejects invalid custom special configs and >5 conditions / >5 buffs
    assert.throws(() => CustomFiles.saveRegularItemGameplay(core, root, {
      item: { id: 4151, specialAttack: { energy: 50, custom: { style: "laser", hitCount: 1, accuracyMultiplier: 1, damageMultiplier: 1, conditions: [], buffs: [] } } },
    }), /invalid specialAttack\.custom\.style/);
    assert.throws(() => CustomFiles.saveRegularItemGameplay(core, root, {
      item: {
        id: 4151,
        specialAttack: {
          energy: 50,
          custom: {
            style: "melee",
            hitCount: 1,
            accuracyMultiplier: 1,
            damageMultiplier: 1,
            conditions: Array.from({ length: 6 }, () => ({ type: "in_multi_combat", mode: "bonus", bonusDamagePercent: 5 })),
            buffs: [],
          },
        },
      },
    }), /conditions must have at most 5/);
    assert.throws(() => CustomFiles.saveRegularItemGameplay(core, root, {
      item: {
        id: 4151,
        specialAttack: {
          energy: 50,
          custom: {
            style: "melee",
            hitCount: 1,
            accuracyMultiplier: 1,
            damageMultiplier: 1,
            conditions: [],
            buffs: Array.from({ length: 6 }, () => ({ type: "special_refund", trigger: "on_kill", chance: 100, percent: 10 })),
          },
        },
      },
    }), /buffs must have at most 5/);

    // 3. Registers live CombatSpecial and evaluates conditions + buffs + timed combat aura
    assert.equal(CustomSpecials._test.registerItemSpecial(50088, sampleCustomSpecial), true);
    const registered = CombatSpecial.getForWeaponId(50088);
    assert.ok(registered, "registered custom special on CombatSpecial");
    assert.equal(registered.getDrainAmountForWeaponId(50088), 35);

    const levels = new Map([[Skill.HITPOINTS, 90], [Skill.STRENGTH, 99], [Skill.PRAYER, 70]]);
    const maxLevels = new Map([[Skill.HITPOINTS, 99], [Skill.STRENGTH, 99], [Skill.PRAYER, 99]]);
    let specPct = 100;
    const messages = [];
    const target = {
      isNpc: () => true,
      isPlayer: () => false,
      getHitpoints: () => 40,
      getAsNpc: () => ({ getCurrentDefinition: () => ({ getHitpoints: () => 100, hasAttribute: () => false }) }),
    };
    const player = {
      isPlayer: () => true,
      getAsPlayer() { return this; },
      getSkillManager: () => ({
        getCurrentLevel: (s) => levels.get(s) ?? 99,
        getMaxLevel: (s) => maxLevels.get(s) ?? 99,
        setCurrentLevels: (s, v) => levels.set(s, v),
        increaseCurrentLevel: (s, d, cap) => levels.set(s, Math.min(cap, (levels.get(s) ?? 0) + d)),
      }),
      getCombat: () => ({ getTarget: () => target }),
      getEquipment: () => ({ get: () => ({ getId: () => 50088 }) }),
      getSpecialPercentage: () => specPct,
      setSpecialPercentage: (v) => { specPct = v; },
      decrementSpecialPercentage: (v) => { specPct = Math.max(0, specPct - v); },
      isRecoveringSpecialAttack: () => true,
      setSpecialActivated() {},
      isSpecialActivated: () => true,
      getCombatSpecial: () => registered,
      performAnimation() {},
      performGraphic() {},
      forceChat() {},
      sendMessage: (m) => messages.push(m),
      getPacketSender: () => ({ updateSpecialAttackOrb() {}, sendSpecialAttackState() {} }),
      getWeapon: () => null,
    };

    // Require condition fails at 90/99 HP (91% > 80%)
    const disabledEvt = { player, specialAttackId: "custom_special_50088", disabled: null };
    CustomSpecials._test.onSpecialAttackDisabled(disabledEvt);
    assert.equal(disabledEvt.disabled, "Need <80% HP!");

    // Drop HP to 60/99 (61% <= 80%): requirement passes!
    levels.set(Skill.HITPOINTS, 60);
    const allowedEvt = { player, specialAttackId: "custom_special_50088", disabled: null };
    CustomSpecials._test.onSpecialAttackDisabled(allowedEvt);
    assert.equal(allowedEvt.disabled, null);

    // Bonus condition (target 40/100 HP <= 50%) boosts traitsFor multipliers (+25% dmg, +20% acc)
    const traits = registered.getTraitsFor(player);
    assert.equal(traits.hitCount, 2);
    assert.equal(traits.guaranteedHit, true);
    assert.equal(traits.damageMultiplier, 1.5); // 1.2 * 1.25
    assert.equal(traits.accuracyMultiplier, 1.8); // 1.5 * 1.20

    // Cast triggers drain (35%), strength boost (+8 + 9 = +17 -> 116), and timed aura (+20% dmg, 25% DR for 20 ticks)
    registered.getCombatMethod().start(player, target);
    assert.equal(specPct, 65);
    assert.equal(levels.get(Skill.STRENGTH), 116);
    assert.equal(CustomSpecials._test.applyTimedOffenseModifier(player, 100, "damagePercent"), 120);
    const incoming = new HitDamage(40, HitMask.RED);
    CustomSpecials._test.applyTimedIncomingDamageReduction(player, incoming);
    assert.equal(incoming.getDamage(), 30, "25% damage reduction aura cuts 40 incoming damage to 30");

    // On-hit heals (4 + 50% of 20 = 14 HP -> 74), and on-kill refunds 50% spec (65 -> 100) when bonus conditions met
    const deadTarget = { ...target, getHitpoints: () => 0 };
    registered.getCombatMethod().handleAfterHitEffects({
      getAttacker: () => player,
      getTarget: () => deadTarget,
      getTotalDamage: () => 20,
    });
    assert.equal(levels.get(Skill.HITPOINTS), 74);
    assert.equal(specPct, 100, "on_kill special_refund restored energy");

    // Timed buff expires after durationTicks (cycle 100 + 20 = 120)
    cycle = 125;
    assert.equal(CustomSpecials._test.applyTimedOffenseModifier(player, 100, "damagePercent"), 100);
  } finally {
    CustomSpecials._test.unregisterItemSpecial(50088);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("CustomFiles saves, validates, and syncs player-geared custom NPCs in custom-npcs.json", () => {
  const CustomFiles = require("../plugins/tools/cache-editor/CustomFiles.CacheEditor.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tsps-npc-gear-"));
  const core = {
    CacheDefinitions: {
      getBaseCounts: () => ({ npcs: 20000, items: 35000, locs: 60000 }),
      getCounts: () => ({ npcs: 20000, items: 35000, locs: 60000 }),
      getCustomDefinitionOwner: () => undefined,
      hasDefinition: () => true,
      registerCustomDefinitions: (rows) => rows.length,
    },
  };
  try {
    // 1. Save a player-geared NPC with empty modelIds and full equipment (cache + custom item IDs)
    const saved = CustomFiles.saveNpc(core, root, {
      npc: {
        id: 50095,
        npcType: {
          name: "Shadow Duelist",
          modelIds: [],
          idleSeqId: 808,
          walkSeqId: 819,
          runSeqId: 824,
          combatLevel: 126,
          hitpoints: 200,
          actions: [null, "Attack", null, null, null],
        },
        npcDef: {
          maxHit: 28,
          attackType: "MELEE",
          attackSpeed: 4,
          attackAnim: 1658,
          blockAnim: 424,
          deathAnim: 836,
        },
        playerAppearance: {
          gender: "male",
          pronouns: 2,
          kits: [0, 10, 18, 26, 33, 36, 42],
          colors: [3, 1, 2, 0, 9],
          equipment: {
            head: 26382,
            cape: 21295,
            amulet: 19553,
            weapon: 50042,
            body: 26384,
            shield: 12954,
            legs: 26386,
            gloves: 22981,
            boots: 13239,
          },
        },
      },
    });
    assert.equal(saved.saved.id, 50095);
    assert.deepEqual(saved.saved.npcType.modelIds, []);
    assert.equal(saved.saved.playerAppearance.gender, "male");
    assert.equal(saved.saved.playerAppearance.pronouns, 2);
    assert.equal(saved.saved.playerAppearance.colors[4], 9, "supports Halloween/special Makeover Mage skin colours");
    assert.equal(saved.saved.playerAppearance.equipment.weapon, 50042);

    // 2. allNpcAppearances exposes the saved loadout for client login & live sync
    const synced = CustomFiles.allNpcAppearances(root);
    assert.equal(synced.length, 1);
    assert.equal(synced[0].npcId, 50095);
    assert.equal(synced[0].pronouns, 2);
    assert.equal(synced[0].equipment.cape, 21295);

    // 3. Rejects invalid gender, pronouns, or unknown equipment slots
    assert.throws(
      () => CustomFiles.saveNpc(core, root, {
        npc: {
          id: 50096,
          npcType: { name: "Bad Pronouns", modelIds: [] },
          playerAppearance: { gender: "male", pronouns: 5, kits: [], colors: [], equipment: {} },
        },
      }),
      /pronouns must be 0, 1, or 2/,
    );
    assert.throws(
      () => CustomFiles.saveNpc(core, root, {
        npc: {
          id: 50096,
          npcType: { name: "Bad Gender", modelIds: [] },
          playerAppearance: { gender: "robot", kits: [], colors: [], equipment: {} },
        },
      }),
      /gender must be "male" or "female"/,
    );
    assert.throws(
      () => CustomFiles.saveNpc(core, root, {
        npc: {
          id: 50096,
          npcType: { name: "Bad Slot", modelIds: [] },
          playerAppearance: { gender: "male", kits: [], colors: [], equipment: { wings: 4151 } },
        },
      }),
      /unknown equipment slot/,
    );

    // 4. Removing the custom NPC clears it from allNpcAppearances
    CustomFiles.saveNpc(core, root, { removeId: 50095 });
    assert.deepEqual(CustomFiles.allNpcAppearances(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("cache-makeover-styles endpoint serves all 7 named OSRS Makeover Mage / Salon / Thessalia categories", () => {
  const endpoints = new Map();
  Catalog.register({
    core: { CacheDefinitions },
    registerContentEndpoint: (name, handler) => endpoints.set(name, handler),
    onServerStartup: () => {},
    onPlayerLogin: () => {},
  });
  const result = endpoints.get("cache-makeover-styles")(new URLSearchParams());
  assert.ok(result?.categories);
  for (const key of ["hair", "facialHair", "torso", "arms", "hands", "legs", "shoes"]) {
    assert.ok(Array.isArray(result.categories[key]) && result.categories[key].length > 0, `${key} has styles`);
  }
  assert.ok(result.categories.hair.length >= 40, "hair includes full Makeover/Hairdresser catalogue");
  assert.ok(result.categories.hair.some((s) => s.name === "Afro" && s.kitA >= 0 && s.kitB >= 0));
});

test("cache-custom-definitions endpoint merges plugin definitions and live custom-npcs.json rows", () => {
  const CustomFiles = require("../plugins/tools/cache-editor/CustomFiles.CacheEditor.cjs");
  const endpoints = new Map();
  const pluginRow = { kind: "npc", id: 59990, baseId: 1, fields: { name: "Plugin Guardian" } };
  Catalog.register({
    core: {
      CacheDefinitions: {
        ...CacheDefinitions,
        getCustomDefinitions: () => [pluginRow],
        getCustomDefinitionOwner: (kind, id) => (kind === "npc" && id === 59990 ? "test-plugin" : undefined),
      },
    },
    registerContentEndpoint: (name, handler) => endpoints.set(name, handler),
    onServerStartup: () => {},
    onPlayerLogin: () => {},
  });
  const result = endpoints.get("cache-custom-definitions")(new URLSearchParams());
  assert.ok(Array.isArray(result?.rows), "returns rows array");
  assert.ok(result.rows.some((row) => row.kind === "npc" && row.id === 59990 && row.fields.name === "Plugin Guardian"));
  const diskNpcs = CustomFiles.readNpcs(path.resolve(__dirname, ".."));
  for (const entry of diskNpcs) {
    const match = result.rows.find((row) => row.kind === "npc" && row.id === entry.id);
    assert.ok(match, `includes live custom-npcs.json entry #${entry.id}`);
    assert.equal(match.fields.name, entry.npcType.name);
  }
});
