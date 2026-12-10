import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
    buildCustomItemJsonPayload, buildCustomNpcJsonPayload, copyItemGameplayGroup, copyNpcGameplayGroup,
    duplicateItemDraft, duplicateNpcDraft, hydrateItemDraft, hydrateItemFromCustomRow, hydrateNpcDraft, pendingLibraryPaths,
} from "../custom/cache-editor/MakerModel";
import { scanModelColors } from "../custom/cache-editor/CacheEditorPreview";
import { base64ToInt8Array } from "../custom/cache-editor/CacheEditorModel";

const sampleDatPath = path.resolve(__dirname, "../../server/data/models/dragonic-katana/drop.dat");

test("ItemMaker hydrates base items, copies gameplay groups while preserving models, and builds save payloads with auto-imported models", () => {
    const baseDef = {
        kind: "item",
        id: 4151,
        exists: true,
        name: "Abyssal whip",
        label: "Item",
        values: {
            name: "Abyssal whip",
            examine: "A weapon from the abyss.",
            model: 5412,
            maleModel: 5409,
            femaleModel: 5409,
            wearPos: 3,
            zoom2d: 1450,
            xan2d: 280,
            yan2d: 64,
            zan2d: 0,
            offsetX2d: 0,
            offsetY2d: 0,
            isMembers: true,
            isTradable: true,
            price: 120001,
            weight: 0.453,
            inventoryActions: [null, "Wield", null, null, "Drop"],
            recolorFrom: [123],
            recolorTo: [456],
        },
    };
    const baseGameplay = {
        kind: "item" as const,
        id: 4151,
        name: "Abyssal whip",
        examine: "A weapon from the abyss.",
        equipmentType: "WEAPON",
        weaponInterface: "WHIP",
        doubleHanded: false,
        stackable: false,
        tradeable: true,
        dropable: true,
        sellable: true,
        value: 120001,
        highAlch: 72000,
        lowAlch: 48000,
        weight: 0.453,
        attackSpeed: 4,
        attackRange: 1,
        bonuses: [0, 82, 0, 0, 0, 0, 0, 0, 0, 0, 82, 0, 0, 0],
        requirements: [70, ...Array(23).fill(0)],
        specialAttack: { from: 4151, energy: 50 },
    };

    let draft = hydrateItemDraft(50020, baseDef, baseGameplay);
    assert.equal(draft.baseId, 4151);
    assert.equal(draft.name, "Custom Abyssal whip");
    assert.equal(draft.equipmentType, "WEAPON");
    assert.equal(draft.weaponInterface, "WHIP");
    assert.equal(draft.bonuses[1], 82);
    assert.equal(draft.requirements[0], 70);
    assert.equal(draft.zoom2d, 1450);

    // Assign an unloaded library model from server/data/models/
    draft = {
        ...draft,
        model: { source: "library", path: "dragonic-katana/drop.dat", storedId: null },
        maleModel: { source: "library", path: "dragonic-katana/equip.dat", storedId: null },
        femaleModel: { source: "library", path: "dragonic-katana/equip.dat", storedId: null },
    };
    assert.deepEqual(
        pendingLibraryPaths([draft.model, draft.maleModel, draft.femaleModel]),
        ["dragonic-katana/drop.dat", "dragonic-katana/equip.dat"],
        "deduplicates unloaded library models awaiting auto-import",
    );

    // Copying bonuses from another base item keeps our custom library models untouched.
    const donorGameplay = {
        ...baseGameplay,
        id: 11802,
        name: "Armadyl godsword",
        bonuses: [0, 132, 80, 0, 0, 0, 0, 0, 0, 0, 132, 0, 0, 8],
    };
    draft = copyItemGameplayGroup(draft, null, donorGameplay, "bonuses");
    assert.equal(draft.bonuses[1], 132);
    assert.equal(draft.bonuses[13], 8);
    assert.deepEqual(draft.model, { source: "library", path: "dragonic-katana/drop.dat", storedId: null });

    const payload = buildCustomItemJsonPayload(draft);
    assert.equal(payload.id, 50020);
    assert.equal(payload.baseItemId, 4151);
    assert.deepEqual(payload.slotLibraryPaths, {
        model: "dragonic-katana/drop.dat",
        maleModel: "dragonic-katana/equip.dat",
        femaleModel: "dragonic-katana/equip.dat",
    });
    assert.equal((payload.itemDef.bonuses as number[])[1], 132);
    assert.equal((payload.itemDef.bonuses as number[])[13], 8);
    assert.equal(payload.itemDef.weaponInterface, "WHIP");
    assert.deepEqual(payload.specialAttack, { from: 4151, energy: 50 });

    // Custom baseIds >= 50000 are never emitted as baseItemId.
    const sanitized = buildCustomItemJsonPayload({ ...draft, baseId: 50000 });
    assert.equal(sanitized.baseItemId, undefined, "rejects custom ID >= 50000 as baseItemId");

    // Existing custom-items.json row hydrates its library models cleanly for editing/overwriting.
    const hydrated = hydrateItemFromCustomRow(
        {
            id: 50000,
            baseItemId: 4587,
            objType: { name: "Dragonic katana", model: 1000000, maleModel: 1000001 },
            itemDef: { tradeable: false },
            models: { "1000000": "dragonic-katana/drop.dat", "1000001": "dragonic-katana/equip.dat" },
        },
        null,
        null,
        new Map([[1000000, "dragonic-katana/drop.dat"], [1000001, "dragonic-katana/equip.dat"]]),
    );
    assert.deepEqual(hydrated.model, { source: "library", path: "dragonic-katana/drop.dat", name: "dragonic-katana/drop.dat", storedId: 1000000 });

    const duplicatedItem = duplicateItemDraft(hydrated, 50008);
    assert.equal(duplicatedItem.id, 50008);
    assert.equal(duplicatedItem.name, "Dragonic katana (copy)");
    assert.equal(duplicatedItem.baseId, 4587);
    assert.deepEqual(duplicatedItem.model, hydrated.model);
});

test("NpcMaker hydrates base NPCs, copies combat gameplay, and resolves unloaded library models", () => {
    const baseDef = {
        kind: "npc",
        id: 3127,
        exists: true,
        name: "TzTok-Jad",
        label: "NPC",
        values: {
            name: "TzTok-Jad",
            modelIds: [9319],
            size: 5,
            combatLevel: 702,
            idleSeqId: 2650,
            walkSeqId: 2651,
            actions: [null, "Attack", null, null, null],
        },
    };
    const baseGameplay = {
        kind: "npc" as const,
        id: 3127,
        name: "TzTok-Jad",
        examine: "This is going to hurt...",
        combatLevel: 702,
        hitpoints: 250,
        maxHit: 97,
        attackSpeed: 8,
        attackType: "RANGED" as const,
        aggressive: true,
        attackable: true,
        poisonous: false,
        venomous: false,
        immunePoison: true,
        immuneVenom: true,
        size: 5,
        respawn: 0,
        walkRadius: 4,
        huntRange: 8,
        attackAnim: 2652,
        blockAnim: 2653,
        deathAnim: 2654,
    };

    let draft = hydrateNpcDraft(50030, baseDef, baseGameplay);
    draft = {
        ...draft,
        modelIds: [{ source: "library", path: "zamorak-godsword-special/player.dat", storedId: null }],
    };
    draft = copyNpcGameplayGroup(draft, null, { ...baseGameplay, maxHit: 40, attackType: "MAGIC" }, "combat");
    assert.equal(draft.maxHit, 40);
    assert.equal(draft.attackType, "MAGIC");
    assert.equal(draft.modelIds[0].source, "library");

    const payload = buildCustomNpcJsonPayload(draft);
    assert.deepEqual(payload.modelLibraryPaths, ["zamorak-godsword-special/player.dat"]);
    assert.equal(payload.baseNpcId, 3127);
    assert.equal(payload.npcDef.maxHit, 40);
    assert.equal(payload.npcDef.attackType, "MAGIC");

    const duplicatedNpc = duplicateNpcDraft(draft, 50031);
    assert.equal(duplicatedNpc.id, 50031);
    assert.equal(duplicatedNpc.name, "Custom TzTok-Jad (copy)");
    assert.equal(duplicatedNpc.maxHit, 40);
    assert.deepEqual(duplicatedNpc.modelIds, draft.modelIds);
});

test("scanModelColors decodes and scans face colors of custom .dat models not loaded in the cache", () => {
    const rawBytes = fs.readFileSync(sampleDatPath);
    const decodedBytes = base64ToInt8Array(rawBytes.toString("base64"));
    const extraModels = new Map<number, Int8Array>([[-1000, decodedBytes]]);
    const scan = scanModelColors({ getModel: () => undefined, missCount: 0 } as any, [-1000], extraModels);
    assert.equal(scan.waiting, false);
    assert.deepEqual(scan.unavailableModelIds, []);
    assert.ok(scan.colors.length > 0, "discovers original face colors from an unloaded .dat model");
});

test("CacheEditor opens Item Maker via ?mode=item-maker, previews an unloaded library model, and writes strictly to custom-items.json", async () => {
    const rawBase64 = fs.readFileSync(sampleDatPath).toString("base64");
    const dom = new JSDOM("<!doctype html><div id='root'></div>", {
        url: "http://localhost:3000/?cache=1&mode=item-maker",
        pretendToBeVisual: true,
    });
    const globalNames = ["window", "document", "navigator", "HTMLElement", "fetch", "IS_REACT_ACT_ENVIRONMENT"] as const;
    const descriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const response = (body: unknown) => ({ ok: true, json: async () => body });
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
    const savedItemPosts: any[] = [];
    const savedRegularPosts: any[] = [];
    const savedRegularNpcPosts: any[] = [];
    const forbiddenPosts: string[] = [];
    const searchRequests: Array<{ text: string; kind: string | null; baseOnly: string | null }> = [];
    let libraryModelRequested = "";
    let root: { unmount: () => void } | undefined;
    let state: (typeof import("../network/serverConnection/state"))["state"] | undefined;
    let savedUrl: string | undefined;
    let savedRtc: (typeof import("../network/serverConnection/state"))["state"]["webRtcConfig"];
    let React: typeof import("react") | undefined;

    const client = {
        modelLoader: { getModel: () => undefined, missCount: 0 },
        objTypeLoader: {},
        npcTypeLoader: {},
        locTypeLoader: {},
        textureLoader: {},
    } as any;

    const existingCustomItems = [
        {
            id: 50000,
            baseItemId: 4587,
            objType: { name: "Dragonic katana", model: 1000000, maleModel: 1000001 },
            itemDef: { tradeable: false },
            models: { "1000000": "dragonic-katana/drop.dat", "1000001": "dragonic-katana/equip.dat" },
        },
    ];

    try {
        Object.assign(globalThis, {
            window: dom.window,
            document: dom.window.document,
            HTMLElement: dom.window.HTMLElement,
            IS_REACT_ACT_ENVIRONMENT: true,
        });
        Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });

        globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(String(input));
            if (url.origin === "http://example.test:44695") {
                if (url.pathname === "/custom-items") {
                    if (init?.method === "POST") {
                        const body = JSON.parse(String(init.body));
                        savedItemPosts.push(body);
                        const savedRow = { ...body.item, models: { "1000000": "dragonic-katana/drop.dat" } };
                        return Promise.resolve(response({ items: [...existingCustomItems, savedRow], saved: savedRow, revision: "items-rev-2" })) as Promise<Response>;
                    }
                    return Promise.resolve(response({ items: existingCustomItems, revision: "items-rev-1" })) as Promise<Response>;
                }
                if (url.pathname === "/custom-npcs") {
                    return Promise.resolve(response({ npcs: [], revision: "npcs-rev-1" })) as Promise<Response>;
                }
                if (url.pathname === "/npc-gameplay") {
                    if (init?.method === "POST") {
                        const body = JSON.parse(String(init.body));
                        savedRegularNpcPosts.push(body);
                        return Promise.resolve(response({
                            saved: { ...body.npc, name: "Goblin", edited: true },
                            live: { ...body.npc, name: "Goblin" },
                            edited: [{ id: body.npc.id, name: "Goblin", combatLevel: body.npc.combatLevel, hitpoints: body.npc.hitpoints, maxHit: body.npc.maxHit, edited: true }],
                            appliedLive: true,
                        })) as Promise<Response>;
                    }
                    const idParam = url.searchParams.get("id");
                    if (idParam) {
                        return Promise.resolve(response({
                            id: Number(idParam),
                            edited: false,
                            row: { name: "Goblin", anims: { attack: 6185, block: 6183, death: 6182 } },
                            live: {
                                id: Number(idParam), name: "Goblin", examine: "An ugly green creature.",
                                combatLevel: 2, hitpoints: 5, maxHit: 1, attackSpeed: 4, attackType: "MELEE",
                                attackLevel: 1, strengthLevel: 1, defenceLevel: 1, rangedLevel: 1, magicLevel: 1,
                                attackBonusMelee: 0, attackBonusMagic: 0, attackBonusRanged: 0,
                                defenceStab: 0, defenceSlash: 0, defenceCrush: 0, defenceMagic: 0, defenceRanged: 0,
                                aggressive: false, attackable: true, poisonous: false, venomous: false,
                                immunePoison: false, immuneVenom: false, slayerLevel: 0,
                                respawn: 25, walkRadius: 3, huntRange: 3, attackRange: 0,
                                anims: { attack: 6185, block: 6183, death: 6182 },
                            },
                        })) as Promise<Response>;
                    }
                    return Promise.resolve(response({ edited: [] })) as Promise<Response>;
                }
                if (url.pathname === "/item-gameplay") {
                    if (init?.method === "POST") {
                        const body = JSON.parse(String(init.body));
                        savedRegularPosts.push(body);
                        return Promise.resolve(response({
                            saved: { ...body.item, edited: true },
                            edited: [{ id: body.item.id, name: "Abyssal whip", edited: true, effectsCount: body.item.effects?.length ?? 0, hasSpecial: false }],
                            appliedLive: true,
                        })) as Promise<Response>;
                    }
                    const idParam = url.searchParams.get("id");
                    if (idParam) {
                        return Promise.resolve(response({
                            id: Number(idParam),
                            edited: false,
                            row: { id: Number(idParam), name: "Abyssal whip", examine: "A weapon from the abyss.", equipmentType: "WEAPON", weaponInterface: "WHIP", bonuses: [0, 82, 0, 0, 0, 0, 0, 0, 0, 0, 82, 0, 0, 0] },
                        })) as Promise<Response>;
                    }
                    return Promise.resolve(response({ edited: [] })) as Promise<Response>;
                }
                if (url.pathname === "/definitions" || url.pathname === "/assets") {
                    if (init?.method === "POST") forbiddenPosts.push(url.pathname);
                    return Promise.resolve(response({ rows: [], revision: "def-rev-1" })) as Promise<Response>;
                }
                if (url.pathname === "/library") {
                    return Promise.resolve(response({
                        kind: "model",
                        entries: [{ path: "dragonic-katana/drop.dat", name: "dragonic-katana_drop", size: 2048, stored: null }],
                    })) as Promise<Response>;
                }
                if (url.pathname === "/library-model") {
                    libraryModelRequested = url.searchParams.get("path") ?? "";
                    return Promise.resolve(response({
                        path: libraryModelRequested, name: "dragonic-katana_drop", size: 2048, stored: null, data: rawBase64,
                    })) as Promise<Response>;
                }
            }
            if (url.origin === "http://example.test:43594") {
                if (url.pathname === "/api/cache-kinds") {
                    return Promise.resolve(response({ kinds: [
                        { kind: "loc", label: "Loc", decoded: true, usable: true, count: 100 },
                        { kind: "npc", label: "NPC", decoded: true, usable: true, count: 200 },
                        { kind: "item", label: "Item", decoded: true, usable: true, count: 300 },
                    ] })) as Promise<Response>;
                }
                if (url.pathname === "/api/cache-inspect") {
                    const reqKind = url.searchParams.get("kind");
                    const id = Number(url.searchParams.get("id") ?? 4151);
                    if (reqKind === "npc") {
                        return Promise.resolve(response({
                            kind: "npc", id, exists: true, name: "Goblin",
                            values: { name: "Goblin", modelIds: [24425], combatLevel: 2, size: 1, idleSeqId: 6181, actions: [null, "Attack", null, null, null] },
                        })) as Promise<Response>;
                    }
                    if (id === 385) {
                        return Promise.resolve(response({
                            kind: "item", id: 385, exists: true, name: "Shark",
                            values: { name: "Shark", model: 2345, wearPos: -1, inventoryActions: ["Eat", null, null, null, "Drop"] },
                        })) as Promise<Response>;
                    }
                    return Promise.resolve(response({
                        kind: "item", id, exists: true, name: "Abyssal whip",
                        values: { name: "Abyssal whip", model: 5412, maleModel: 5409, femaleModel: 5409, wearPos: 3 },
                    })) as Promise<Response>;
                }
                if (url.pathname === "/api/cache-gameplay") {
                    const id = Number(url.searchParams.get("id") ?? 4151);
                    if (id === 385) {
                        return Promise.resolve(response({
                            kind: "item", id: 385, name: "Shark", examine: "I'd better be careful eating this.",
                            equipmentType: "NONE", weaponInterface: "", weaponInterfaces: ["WHIP", "SWORD", "SCIMITAR"],
                            doubleHanded: false, stackable: false, tradeable: true, dropable: true, sellable: true,
                            value: 800, highAlch: 480, lowAlch: 320, weight: 0.4, attackSpeed: 4, attackRange: 1,
                            bonuses: new Array(14).fill(0), requirements: new Array(24).fill(0),
                            specialAttack: null,
                        })) as Promise<Response>;
                    }
                    return Promise.resolve(response({
                        kind: "item", id: 4151, name: "Abyssal whip", examine: "A weapon from the abyss.",
                        equipmentType: "WEAPON", weaponInterface: "WHIP", weaponInterfaces: ["WHIP", "SWORD", "SCIMITAR"],
                        doubleHanded: false, stackable: false, tradeable: true, dropable: true, sellable: true,
                        value: 120001, highAlch: 72000, lowAlch: 48000, weight: 0.45, attackSpeed: 4, attackRange: 1,
                        bonuses: [0, 82, 0, 0, 0, 0, 0, 0, 0, 0, 82, 0, 0, 0], requirements: new Array(24).fill(0),
                        specialAttack: null,
                    })) as Promise<Response>;
                }
                if (url.pathname === "/api/cache-search") {
                    const reqKind = url.searchParams.get("kind");
                    const reqText = url.searchParams.get("text") ?? "";
                    searchRequests.push({ text: reqText, kind: reqKind, baseOnly: url.searchParams.get("baseOnly") });
                    if (reqKind === "npc") {
                        return Promise.resolve(response({ hits: [{ kind: "npc", id: 655, name: "Goblin" }] })) as Promise<Response>;
                    }
                    if (reqKind !== "item") return Promise.resolve(response({ hits: [] })) as Promise<Response>;
                    if (reqText.toLowerCase().includes("shark")) {
                        return Promise.resolve(response({ hits: [{ kind: "item", id: 385, name: "Shark", category: "consumable", hasStats: false }] })) as Promise<Response>;
                    }
                    return Promise.resolve(response({ hits: [{ kind: "item", id: 4151, name: "Abyssal whip", category: "weapon", hasStats: true }] })) as Promise<Response>;
                }
                if (url.pathname === "/api/cache-special-weapons") {
                    return Promise.resolve(response({
                        weapons: [
                            { id: 4151, name: "Abyssal whip", specialId: "abyssal_whip", energy: 50 },
                            { id: 11802, name: "Armadyl godsword", specialId: "armadyl_godsword", energy: 50 },
                            { id: 5698, name: "Dragon dagger(p++)", specialId: "dragon_dagger", energy: 25 },
                        ],
                    })) as Promise<Response>;
                }
                if (url.pathname === "/api/cache-gameplay") {
                    return Promise.resolve(response({
                        kind: "item", id: 4151, name: "Abyssal whip", examine: "A whip.", equipmentType: "WEAPON",
                        weaponInterface: "WHIP", weaponInterfaces: ["WHIP", "LONGSWORD"], doubleHanded: false,
                        stackable: false, tradeable: true, dropable: true, sellable: true, value: 120000,
                        highAlch: 72000, lowAlch: 48000, weight: 0.4, attackSpeed: 4, attackRange: 1,
                        bonuses: Array(14).fill(0), requirements: Array(24).fill(0), specialAttack: null,
                    })) as Promise<Response>;
                }
                if (["/api/custom-animations-data", "/api/cache-custom-models"].includes(url.pathname)) {
                    return Promise.resolve(response({ rows: [] })) as Promise<Response>;
                }
                if (url.pathname === "/api/cache-editor-tools") return Promise.resolve(response({ tools: [] })) as Promise<Response>;
            }
            return Promise.resolve(response({})) as Promise<Response>;
        }) as typeof fetch;

        React = await import("react");
        const { createRoot } = await import("react-dom/client");
        state = (await import("../network/serverConnection/state")).state;
        savedUrl = state.lastUrl;
        savedRtc = state.webRtcConfig;
        state.lastUrl = "ws://example.test:43594";
        state.webRtcConfig = undefined;

        const { CacheEditor } = await import("../custom/cache-editor/CacheEditor");
        root = createRoot(document.getElementById("root")!);
        await React.act(async () => { root!.render(React!.createElement(CacheEditor, { client })); await tick(); });

        const findButton = (text: string, scope: ParentNode = document) => {
            const match = [...scope.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === text);
            assert.ok(match, `expected button: ${text}`);
            return match;
        };

        // Item Maker is active from ?mode=item-maker with BOTH Drop/Inventory and Worn viewports simultaneously
        assert.equal(findButton("Item Maker").getAttribute("aria-selected"), "true");
        assert.ok(document.querySelector('[aria-label="Drop / Inventory model"]'), "Drop / Inventory model viewport is rendered");
        assert.ok(document.querySelector('[aria-label="Worn model"]'), "Worn model viewport is rendered alongside drop viewport");
        assert.match(document.body.textContent ?? "", /Dragonic katana/, "lists existing custom-items.json entries in sidebar");
        assert.ok(
            document.querySelector('.maker-saved-row [data-item-icon-id="50000"][data-drop-model-id="1000000"]'),
            "saved custom item uses its drop model (1000000) as its default item icon picture",
        );

        // Typing into the base item search automatically queries /api/cache-search with baseOnly=1
        const baseInput = document.querySelector<HTMLInputElement>('[aria-label="Search base item by name or ID"]');
        assert.ok(baseInput, "base item search input exists");
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(baseInput, "Abyssal whip");
            baseInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 260));
        });
        assert.ok(searchRequests.some((req) => req.text === "Abyssal whip" && req.baseOnly === "1"), "typing triggers automatic baseOnly search without clicking Find");
        assert.ok(document.querySelector('.maker-item-search-row [data-item-icon-id="4151"]'), "item search hit renders item picture slot alongside ID and name");
        assert.ok(document.querySelector(".maker-category-pill.is-weapon"), "item search hit displays scanned category badge");

        // On a blank non-weapon item, Weapon Effects and Special Attack tabs are hidden and 14 bonuses are disabled
        const tabLabels = () => [...document.querySelectorAll('[role="tablist"][aria-label="Item Maker sections"] [role="tab"]')].map((el) => el.textContent?.trim() ?? "");
        assert.equal(tabLabels().some((t) => t.startsWith("Weapon Effects")), false, "hides Weapon Effects tab for non-weapon item");
        assert.equal(tabLabels().some((t) => t.startsWith("Special Attack")), false, "hides Special Attack tab for non-weapon item");

        await React.act(async () => { findButton("Equipment & Stats").click(); await tick(); });
        const bonusInputsBlank = [...document.querySelectorAll<HTMLInputElement>(".maker-bonuses-disabled input[type='number']")];
        assert.equal(bonusInputsBlank.length, 14, "all 14 equipment bonus inputs are disabled when item has no stats");
        assert.ok(bonusInputsBlank.every((input) => input.disabled), "bonus inputs are disabled for 0-stat item");

        // Selecting the Weapon slot reveals Weapon Effects and Special Attack tabs
        await React.act(async () => { findButton("Weapon").click(); await tick(); });
        assert.equal(tabLabels().some((t) => t.startsWith("Weapon Effects")), true, "shows Weapon Effects tab when item is a weapon");
        assert.equal(tabLabels().some((t) => t.startsWith("Special Attack")), true, "shows Special Attack tab when item is a weapon");

        // Open the Special Attack tab: lists specials by weapon name and filters automatically as you type
        await React.act(async () => { findButton("Special Attack").click(); await tick(); });
        const specialFilter = document.querySelector<HTMLInputElement>('[aria-label="Filter special attacks by weapon name or ID"]');
        assert.ok(specialFilter, "special attack weapon filter is visible");
        const initialSpecialRows = [...document.querySelectorAll(".maker-special-row .maker-special-name")].map((el) => el.textContent);
        assert.deepEqual(initialSpecialRows, ["Abyssal whip", "Armadyl godsword", "Dragon dagger(p++)"]);
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(specialFilter, "dagger");
            specialFilter.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            await tick();
        });
        const filteredRows = [...document.querySelectorAll<HTMLButtonElement>(".maker-special-row")];
        assert.equal(filteredRows.length, 1, "filters special attacks automatically by weapon name");
        assert.match(filteredRows[0].textContent ?? "", /Dragon dagger\(p\+\+\)/);
        await React.act(async () => { filteredRows[0].click(); await tick(); });

        // Open Weapon Effects tab and add Poison + Venom + Damage / Bane Boost effects
        await React.act(async () => { findButton("Weapon Effects").click(); await tick(); });
        await React.act(async () => { findButton("+ Poison").click(); await tick(); });
        await React.act(async () => { findButton("+ Venom").click(); await tick(); });
        await React.act(async () => { findButton("+ Damage / Bane Boost").click(); await tick(); });
        assert.equal(document.querySelectorAll(".maker-effect-card").length, 3, "renders all 3 added weapon effect cards");

        // Switch back to Models & Identity tab
        await React.act(async () => { findButton("Models & Identity").click(); await tick(); });

        // Name the item
        const nameInput = document.querySelector<HTMLInputElement>('input[placeholder*="Dragonic katana"]');
        assert.ok(nameInput, "Item Maker name input is visible");
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(nameInput, "Katana of Testing");
            nameInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        });

        // Open the Asset / Unloaded Models picker
        await React.act(async () => { findButton("Browse Assets / Unloaded Models").click(); await tick(); });
        const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
        assert.ok(dialog, "Asset Model Picker dialog opens");

        // Click the unloaded library model to preview it
        const libRow = dialog.querySelector<HTMLButtonElement>(".maker-picker-row");
        assert.ok(libRow, "unloaded library model is listed");
        await React.act(async () => { libRow.click(); await tick(); });
        assert.equal(libraryModelRequested, "dragonic-katana/drop.dat", "fetches raw .dat bytes for unloaded model preview");

        // Select it
        await React.act(async () => { findButton("Use selected model", dialog).click(); await tick(); });

        // Save custom item: writes strictly to POST /custom-items (never /definitions or /assets)
        await React.act(async () => { findButton("Save custom item").click(); await tick(); });
        assert.deepEqual(forbiddenPosts, [], "never writes to /definitions or /assets when saving custom-items.json");
        assert.equal(savedItemPosts.length, 1, "posted custom item strictly to /custom-items");
        assert.equal(savedItemPosts[0].item.id, 50001, "allocated ID past existing custom-items.json id 50000");
        assert.equal(savedItemPosts[0].item.baseItemId, undefined, "omits baseItemId when no base is selected");
        assert.equal(savedItemPosts[0].item.objType.name, "Katana of Testing");
        assert.deepEqual(savedItemPosts[0].item.slotLibraryPaths, { model: "dragonic-katana/drop.dat" });
        assert.deepEqual(savedItemPosts[0].item.specialAttack, { from: 5698, energy: 25 }, "saves chosen special attack weapon and energy");
        assert.equal(savedItemPosts[0].item.effects.length, 3, "saves added weapon effects directly on the custom-items.json row");
        assert.deepEqual(savedItemPosts[0].item.effects.map((e: any) => e.type), ["poison", "venom", "damage_boost"]);
        assert.equal(savedItemPosts[0].revision, "items-rev-1");

        // Duplicate an existing custom item from the sidebar into a brand new ID
        const dupBtn = document.querySelector<HTMLButtonElement>('[aria-label="Duplicate item 50000"]');
        assert.ok(dupBtn, "sidebar Duplicate button exists for saved custom item");
        await React.act(async () => { dupBtn.click(); await tick(); });
        const dupName = document.querySelector<HTMLInputElement>('input[placeholder*="Dragonic katana"]');
        assert.equal(dupName?.value, "Dragonic katana (copy)");

        // Switch to Regular Items mode, search Abyssal whip, add a Venom effect, and overwrite item-gameplay.json
        await React.act(async () => { findButton("Regular Items").click(); await tick(); });
        const regularInput = document.querySelector<HTMLInputElement>('input[aria-label="Search regular OSRS item by name or ID"]');
        assert.ok(regularInput, "Regular Items search input renders");
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(regularInput, "Abyssal whip");
            regularInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            await new Promise<void>((resolve) => setTimeout(resolve, 260));
        });
        const editRegularBtn = Array.from(document.querySelectorAll<HTMLButtonElement>(".cache-editor-base-result"))
            .find((el) => el.textContent?.includes("Abyssal whip"));
        assert.ok(editRegularBtn, "Regular Items auto-search lists Abyssal whip");
        assert.ok(
            searchRequests.some((req) => req.kind === "item" && req.text === "Abyssal whip" && req.baseOnly === "1"),
            "Regular Items search sends text and kind=item in the right query parameters",
        );
        await React.act(async () => { editRegularBtn.click(); await tick(); });
        // Abyssal whip has combat stats, so all 14 bonuses are automatically enabled!
        const whipBonusInputs = [...document.querySelectorAll<HTMLInputElement>(".maker-grid-5 input[type='number']")];
        assert.equal(whipBonusInputs.length, 14, "all 14 bonuses render for Abyssal whip");
        assert.ok(whipBonusInputs.every((input) => !input.disabled), "bonuses are enabled automatically when item has stats");

        await React.act(async () => { findButton("Weapon Effects").click(); await tick(); });
        await React.act(async () => { findButton("+ Venom").click(); await tick(); });
        await React.act(async () => { findButton("Save to item-gameplay.json").click(); await tick(); });
        assert.equal(savedRegularPosts.length, 1, "posted regular item edit strictly to POST /item-gameplay");
        assert.equal(savedRegularPosts[0].item.id, 4151);
        assert.deepEqual(savedRegularPosts[0].item.effects.map((e: any) => e.type), ["venom"]);
        assert.deepEqual(forbiddenPosts, [], "regular item editing never writes /definitions or /assets");

        // Now load a consumable (Shark, 0 stats): Weapon Effects & Special Attack hide and 14 bonuses disable
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(regularInput, "Shark");
            regularInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            await new Promise<void>((resolve) => setTimeout(resolve, 260));
        });
        const editSharkBtn = Array.from(document.querySelectorAll<HTMLButtonElement>(".cache-editor-base-result"))
            .find((el) => el.textContent?.includes("Shark"));
        assert.ok(editSharkBtn, "Regular Items search finds Shark");
        assert.ok(editSharkBtn.querySelector(".maker-category-pill.is-consumable"), "Shark search hit shows Consumable pill");
        await React.act(async () => { editSharkBtn.click(); await tick(); });
        assert.equal(tabLabels().some((t) => t.startsWith("Weapon Effects")), false, "hides Weapon Effects tab on consumable Shark");
        assert.equal(tabLabels().some((t) => t.startsWith("Special Attack")), false, "hides Special Attack tab on consumable Shark");
        const sharkBonusInputs = [...document.querySelectorAll<HTMLInputElement>(".maker-bonuses-disabled input[type='number']")];
        assert.equal(sharkBonusInputs.length, 14, "Shark has 14 bonuses disabled because it has no combat stats");
        assert.ok(sharkBonusInputs.every((input) => input.disabled));

        // Switch to NPC Maker -> Regular NPCs mode, search Goblin, edit combat stats & save to npc-combat-defs.json
        await React.act(async () => { findButton("NPC Maker").click(); await tick(); });
        await React.act(async () => { findButton("Regular NPCs").click(); await tick(); });
        const regularNpcInput = document.querySelector<HTMLInputElement>('input[aria-label="Search regular OSRS NPC by name or ID"]');
        assert.ok(regularNpcInput, "Regular NPCs search input renders");
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(regularNpcInput, "Goblin");
            regularNpcInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            await new Promise<void>((resolve) => setTimeout(resolve, 260));
        });
        assert.ok(
            searchRequests.some((req) => req.kind === "npc" && req.text === "Goblin" && req.baseOnly === "1"),
            "Regular NPCs search sends text and kind=npc in the right query parameters",
        );
        const editGoblinBtn = Array.from(document.querySelectorAll<HTMLButtonElement>(".cache-editor-base-result"))
            .find((el) => el.textContent?.includes("Goblin"));
        assert.ok(editGoblinBtn, "Regular NPCs auto-search lists Goblin");
        await React.act(async () => { editGoblinBtn.click(); await tick(); });
        await React.act(async () => { findButton("Demi-boss (Lv 180)").click(); await tick(); });
        await React.act(async () => { findButton("Save to npc-combat-defs.json").click(); await tick(); });
        assert.equal(savedRegularNpcPosts.length, 1, "posted regular NPC edit strictly to POST /npc-gameplay");
        assert.equal(savedRegularNpcPosts[0].npc.id, 655);
        assert.equal(savedRegularNpcPosts[0].npc.combatLevel, 180);
        assert.equal(savedRegularNpcPosts[0].npc.hitpoints, 250);
        assert.equal(savedRegularNpcPosts[0].npc.maxHit, 24);
        assert.deepEqual(savedRegularNpcPosts[0].npc.anims, { attack: 6185, block: 6183, death: 6182 });
        assert.deepEqual(forbiddenPosts, [], "regular NPC editing never writes /definitions or /assets");
    } finally {
        try { if (root && React) await React.act(async () => root!.unmount()); }
        finally {
            if (state && savedUrl !== undefined) { state.lastUrl = savedUrl; state.webRtcConfig = savedRtc; }
            for (const name of globalNames) {
                const descriptor = descriptors.get(name);
                if (descriptor) Object.defineProperty(globalThis, name, descriptor);
                else Reflect.deleteProperty(globalThis, name);
            }
            dom.window.close();
        }
    }
});
