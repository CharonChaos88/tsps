import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
    DEFAULT_ITEM_CAMERA_2D,
    applyItemCameraDrag,
    applyItemCameraPan,
    applyItemCameraZoom,
    applyWeaponGameplayToNpcDraft,
    buildCustomItemJsonPayload, buildCustomNpcJsonPayload, buildItemPreviewAnimations, buildRegularItemGameplayPayload,
    copyItemGameplayGroup, copyNpcGameplayGroup, createBlankItemDraft, createBlankNpcDraft,
    createDefaultNpcChatheadDraft, duplicateItemDraft, duplicateNpcDraft, enablePlayerAppearanceOnNpcDraft, hydrateItemDraft,
    hydrateItemFromCustomRow, hydrateNpcDraft, hydrateNpcFromCustomRow, hydrateRegularItemDraft, pendingLibraryPaths,
} from "../custom/cache-editor/MakerModel";
import {
    DEFAULT_HUMANOID_ANIMS,
    MAKEOVER_SKIN_COLORS,
    NPC_GEAR_PRESETS,
    equipmentToSlotArray,
    equippedSlotCount,
    npcEquipmentSlotFromItem,
    switchNpcBodyType,
} from "../custom/npcs/CustomNpcAppearance";
import { CustomNpcAppearanceRegistry } from "../custom/npcs/CustomNpcAppearanceRegistry";
import { npcTypeHasModel } from "../rs/config/npctype/NpcType";
import { CustomItemTextureRegistry } from "../custom/items/CustomItemTextureRegistry";
import { GEAR_TEXTURE_START, isGearTextureId } from "../custom/items/GearVisualRegistry";
import {
    classifyItemModelPairFiles,
    suggestPairFolderName,
} from "../custom/cache-editor/ItemModelPairUploader";
import {
    CUSTOM_SPECIAL_PRESETS,
    summarizeSpecialBuff,
    summarizeSpecialCondition,
} from "../custom/cache-editor/CustomSpecialAttackModel";
import {
    FIRE_CAPE_TEXTURE_ID,
    applyItemTextureEffectsToModelData,
    createEffectFromPreset,
    isNativeCacheTextureEffect,
    normalizeItemTextureEffect,
    renderItemTextureEffectPixels,
} from "../custom/items/ItemTextureEffects";
import { Model2DRenderer } from "../ui/model/Model2DRenderer";
import { hiddenKitPartsForEquipmentType, previewFrameCount, scanModelColors } from "../custom/cache-editor/CacheEditorPreview";
import { base64ToInt8Array } from "../custom/cache-editor/CacheEditorModel";
import {
    cropAndCenterModelDataForChathead,
    customChatheadWidgetParams,
} from "../custom/npcs/CustomNpcChathead";
import { ModelData } from "../rs/model/ModelData";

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
                        animations: { stand: 808, walk: 1660, run: 1661, block: 1659, attacks: [{ label: "Flick / Lash / Deflect", sequenceId: 1658 }] },
                        weaponInterfaceAnimations: {
                            WHIP: [{ label: "Flick / Lash / Deflect", sequenceId: 1658 }],
                            SWORD: [{ label: "Stab / Lunge", sequenceId: 412 }, { label: "Slash", sequenceId: 390 }],
                            SCIMITAR: [{ label: "Chop / Slash", sequenceId: 390 }, { label: "Lunge", sequenceId: 386 }],
                        },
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
                            { id: 4151, name: "Abyssal whip", specialId: "abyssal_whip", energy: 50, animationId: 1658, graphicId: null, graphicHeight: 0 },
                            { id: 11802, name: "Armadyl godsword", specialId: "armadyl_godsword", energy: 50, animationId: 7644, graphicId: 1211, graphicHeight: 0 },
                            { id: 5698, name: "Dragon dagger(p++)", specialId: "dragon_dagger", energy: 25, animationId: 1062, graphicId: 252, graphicHeight: 100 },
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
        const wornCard = document.querySelector<HTMLElement>('[aria-label="Worn model"]');
        assert.ok(wornCard, "Worn model viewport is rendered alongside drop viewport");
        assert.ok(wornCard.querySelector('[aria-label="Weapon and gear animation"]'), "Worn viewport shows base-model animation selector by default");
        assert.ok(wornCard.querySelector('[aria-label="Worn preview mode"]'), "Worn viewport offers Base vs Item toggle");
        const wornVariantButtons = [...wornCard.querySelectorAll('[aria-label="Worn view variant"] button')].map((el) => el.textContent?.trim());
        assert.deepEqual(wornVariantButtons, ["Male", "Female"], "removes Male Head / Female Head preview tabs");
        const wornCanvas = wornCard.querySelector<HTMLCanvasElement>("canvas");
        assert.ok(wornCanvas, "Worn preview canvas exists");
        const ctxMenuEvent = new dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
        wornCanvas.dispatchEvent(ctxMenuEvent);
        assert.equal(ctxMenuEvent.defaultPrevented, true, "suppresses browser context menu on right-click over 3D preview");
        const wheelEvent = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 });
        wornCanvas.dispatchEvent(wheelEvent);
        assert.equal(wheelEvent.defaultPrevented, true, "prevents wheel scrolling of surrounding menus while zooming 3D preview");
        assert.equal(document.body.textContent?.includes("Male chathead model"), false, "removes Male chathead model row from Item Editor");
        assert.equal(document.body.textContent?.includes("Female chathead model"), false, "removes Female chathead model row from Item Editor");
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
        // Previewing Armadyl godsword special from the list activates special preview without overwriting specialFrom
        const agsPreviewBtn = document.querySelector<HTMLButtonElement>('[aria-label="Preview Armadyl godsword special animation"]');
        assert.ok(agsPreviewBtn, "each special attack row exposes a Preview button");
        await React.act(async () => { agsPreviewBtn.click(); await tick(); });
        const animSelect = document.querySelector<HTMLSelectElement>('[aria-label="Weapon and gear animation"]');
        assert.equal(animSelect?.value, "special", "clicking Preview switches the base-model preview to the special attack");
        assert.match(wornCard.textContent ?? "", /Armadyl godsword.*seq 7644 \+ gfx 1211/, "displays special sequence and graphic in worn preview");
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(specialFilter, "dagger");
            specialFilter.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            await tick();
        });
        const filteredRows = [...document.querySelectorAll<HTMLButtonElement>(".maker-special-row")];
        assert.equal(filteredRows.length, 1, "filters special attacks automatically by weapon name");
        assert.match(filteredRows[0].textContent ?? "", /Dragon dagger\(p\+\+\)/);
        await React.act(async () => { filteredRows[0].click(); await tick(); });
        assert.match(wornCard.textContent ?? "", /Dragon dagger\(p\+\+\).*seq 1062 \+ gfx 252/, "selecting a special attack previews its animation and graphic");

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

        // Adjust worn position offsets right under the Worn model preview (linked Male & Female)
        await React.act(async () => { findButton("Offsets", wornCard).click(); await tick(); });
        const offsetDrawer = wornCard.querySelector<HTMLElement>('[aria-label="Worn model position offsets"]');
        assert.ok(offsetDrawer, "Offsets drawer opens directly under Worn model viewport");
        const yInput = offsetDrawer.querySelector<HTMLInputElement>('[aria-label="Worn Y offset"]');
        assert.ok(yInput, "Worn Y offset input exists");
        await React.act(async () => {
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(yInput, "-12");
            yInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
            await tick();
        });
        const incXBtn = offsetDrawer.querySelector<HTMLButtonElement>('[aria-label="Increase worn X offset"]');
        assert.ok(incXBtn, "Worn X +1 nudge button exists");
        await React.act(async () => { incXBtn.click(); await tick(); });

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
        assert.equal(savedItemPosts[0].item.objType.manwearXOff, 1, "saves male X worn offset");
        assert.equal(savedItemPosts[0].item.objType.manwearYOff, -12, "saves male Y worn offset");
        assert.equal(savedItemPosts[0].item.objType.womanwearXOff, 1, "links female X worn offset when Link M/F is active");
        assert.equal(savedItemPosts[0].item.objType.womanwearYOff, -12, "links female Y worn offset when Link M/F is active");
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
        // Open the Chathead Creator tab on a Regular NPC, create a chathead from its body model, apply a preset, and save
        const chatheadTab = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
            .find((el) => el.textContent?.trim().startsWith("Chathead"));
        assert.ok(chatheadTab, "Chathead tab renders for Regular NPC");
        await React.act(async () => { chatheadTab.click(); await tick(); });
        assert.ok(document.querySelector('[aria-label="In-game dialogue preview"]'), "renders live OSRS dialogue box preview");
        await React.act(async () => { findButton("Create chathead from NPC body model").click(); await tick(); });
        await React.act(async () => { findButton("Humanoid head").click(); await tick(); });
        await React.act(async () => { findButton("Save to npc-combat-defs.json").click(); await tick(); });
        assert.equal(savedRegularNpcPosts.length, 1, "posted regular NPC edit strictly to POST /npc-gameplay");
        assert.equal(savedRegularNpcPosts[0].npc.id, 655);
        assert.equal(savedRegularNpcPosts[0].npc.combatLevel, 180);
        assert.equal(savedRegularNpcPosts[0].npc.hitpoints, 250);
        assert.equal(savedRegularNpcPosts[0].npc.maxHit, 24);
        assert.deepEqual(savedRegularNpcPosts[0].npc.anims, { attack: 6185, block: 6183, death: 6182 });
        assert.equal(savedRegularNpcPosts[0].npc.chathead?.source, "body", "saves custom chathead on regular NPC");
        assert.equal(savedRegularNpcPosts[0].npc.chathead?.cropBottom, 70, "applies Humanoid head crop preset");
        assert.equal(savedRegularNpcPosts[0].npc.chathead?.animationId, -1, "defaults monster chathead animation to -1");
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

test("buildItemPreviewAnimations resolves weapon stance, style attacks, and special attack animations with VFX", () => {
    const baseDraft = hydrateItemDraft(
        50050,
        {
            kind: "item",
            id: 11802,
            exists: true,
            name: "Armadyl godsword",
            label: "Item",
            values: { name: "Armadyl godsword", model: 28000, maleModel: 27700, femaleModel: 27700, wearPos: 3, wearPos2: 5 },
        },
        {
            kind: "item",
            id: 11802,
            name: "Armadyl godsword",
            examine: "A very large sword.",
            equipmentType: "WEAPON",
            weaponInterface: "GODSWORD",
            doubleHanded: true,
            stackable: false,
            tradeable: true,
            dropable: true,
            sellable: true,
            value: 1000000,
            highAlch: 600000,
            lowAlch: 400000,
            weight: 10,
            attackSpeed: 6,
            attackRange: 1,
            bonuses: Array(14).fill(0),
            requirements: Array(24).fill(0),
            animations: {
                stand: 7053,
                walk: 7052,
                run: 7043,
                block: 7056,
                attacks: [
                    { label: "Chop", sequenceId: 7046 },
                    { label: "Slash", sequenceId: 7045 },
                ],
            },
            specialAttack: { from: 11802, energy: 50 },
        },
    );

    const ifaceMap = {
        GODSWORD: [{ label: "Chop", sequenceId: 7046 }, { label: "Slash", sequenceId: 7045 }],
        SCIMITAR: [{ label: "Chop / Slash", sequenceId: 390 }, { label: "Lunge", sequenceId: 386 }],
    };
    const agsSpecial = {
        id: 11802, name: "Armadyl godsword", specialId: "armadyl_godsword", energy: 50,
        animationId: 7644, graphicId: 1211, graphicHeight: 0,
    };

    const options = buildItemPreviewAnimations(baseDraft, ifaceMap, agsSpecial);
    assert.equal(options.find((opt) => opt.key === "idle")?.sequenceId, 7053);
    assert.equal(options.find((opt) => opt.key === "walk")?.sequenceId, 7052);
    assert.equal(options.find((opt) => opt.key === "run")?.sequenceId, 7043);
    assert.equal(options.find((opt) => opt.key === "block")?.sequenceId, 7056);
    assert.deepEqual(
        options.filter((opt) => opt.group === "attack").map((opt) => opt.sequenceId),
        [7046, 7045],
    );
    const specialOpt = options.find((opt) => opt.key === "special");
    assert.equal(specialOpt?.sequenceId, 7644);
    assert.equal(specialOpt?.spotAnimId, 1211);

    // Switching weaponInterface switches attack animations immediately while keeping stance & special
    const asScimitar = buildItemPreviewAnimations({ ...baseDraft, weaponInterface: "SCIMITAR" }, ifaceMap, agsSpecial);
    assert.deepEqual(
        asScimitar.filter((opt) => opt.group === "attack").map((opt) => opt.sequenceId),
        [390, 386],
    );

    // Equipment slot + wearPos2/wearPos3 suppression hides covered body kits (hats keep the head unless wearPos2=8)
    assert.equal(hiddenKitPartsForEquipmentType("WEAPON").size, 0);
    assert.equal(hiddenKitPartsForEquipmentType("HAT").size, 0, "hats include the player head model by default");
    assert.equal(hiddenKitPartsForEquipmentType("FULL_HELMET", -1, -1).size, 0, "explicit wearPos2=-1 keeps head on open hats even if gameplay says FULL_HELMET (e.g. Top hat)");
    assert.equal(hiddenKitPartsForEquipmentType("MASK", -1, -1).size, 0, "explicit wearPos2=-1 keeps head on tiaras/masks");
    assert.equal(hiddenKitPartsForEquipmentType("COIF", -1, -1).size, 0, "explicit wearPos2=-1 keeps head on cache-only open hats");
    assert.deepEqual([...hiddenKitPartsForEquipmentType("MED_HELMET")], [0]);
    assert.deepEqual([...hiddenKitPartsForEquipmentType("FULL_HELMET")], [0, 1]);
    assert.deepEqual([...hiddenKitPartsForEquipmentType("HOODED_CAPE")], [0]);
    assert.deepEqual([...hiddenKitPartsForEquipmentType("PLATEBODY")], [2, 3]);
    assert.deepEqual([...hiddenKitPartsForEquipmentType("BODY", 6)], [2, 3], "BODY with wearPos2=6 hides both torso and arms");
    assert.deepEqual([...hiddenKitPartsForEquipmentType("BODY", -1)], [2], "sleeveless BODY keeps arms visible");
    assert.deepEqual([...hiddenKitPartsForEquipmentType("HAT", 8, 11)], [0, 1], "wearPos3=11 hides jaw/beard");

    // Inspect omits default -1 wearPos2/wearPos3 fields; hydrateItemDraft must keep them -1 so open hats show the head
    const topHatDraft = hydrateItemDraft(
        50056,
        {
            kind: "item",
            id: 12432,
            exists: true,
            name: "Top hat",
            label: "Item",
            values: { name: "Top hat", model: 28516, maleModel: 28517, femaleModel: 28517, wearPos: 0 },
        },
        {
            kind: "item",
            id: 12432,
            name: "Top hat",
            examine: "Very dapper.",
            equipmentType: "FULL_HELMET",
            weaponInterface: "",
            doubleHanded: false,
            stackable: false,
            tradeable: true,
            dropable: true,
            sellable: true,
            value: 100,
            highAlch: 60,
            lowAlch: 40,
            weight: 0.5,
            attackSpeed: 4,
            attackRange: 1,
            bonuses: Array(14).fill(0),
            requirements: Array(24).fill(0),
            specialAttack: null,
        },
    );
    assert.equal(topHatDraft.wearPos2, -1, "preserves omitted cache wearPos2=-1 on open hats instead of hiding head");
    assert.equal(topHatDraft.wearPos3, -1, "preserves omitted cache wearPos3=-1 on open hats instead of hiding jaw");
    assert.equal(hiddenKitPartsForEquipmentType(topHatDraft.equipmentType, topHatDraft.wearPos2, topHatDraft.wearPos3).size, 0);
    assert.equal(buildCustomItemJsonPayload(topHatDraft).objType.wearPos2, -1, "saving an open hat preserves wearPos2=-1");

    const topDraft = hydrateItemDraft(
        50055,
        {
            kind: "item",
            id: 10551,
            exists: true,
            name: "Fighter torso",
            label: "Item",
            values: { name: "Fighter torso", model: 20000, maleModel: 20001, femaleModel: 20001, wearPos: 4, wearPos2: 6 },
        },
        null,
    );
    assert.equal(topDraft.equipmentType, "PLATEBODY");
    assert.equal(topDraft.wearPos2, 6);
    assert.equal(buildCustomItemJsonPayload(topDraft).objType.wearPos2, 6, "preserves wearPos2=6 when saving custom tops");

    // Non-weapon wearable gear gets full movement, combat, cast, block, shield-raise and death animations
    const shieldGearOptions = buildItemPreviewAnimations(
        {
            ...baseDraft,
            equipmentType: "SHIELD",
            weaponInterface: "",
            baseWeaponInterface: "",
            inventoryActions: [null, "Wield", null, null, "Drop"],
            standAnim: 808,
            walkAnim: 819,
            runAnim: 824,
            blockAnim: 424,
            attackAnims: [],
        },
        ifaceMap,
        null,
    );
    assert.deepEqual(
        shieldGearOptions.map((opt) => [opt.key, opt.sequenceId]),
        [
            ["idle", 808],
            ["walk", 819],
            ["run", 824],
            ["attack:0", 422],
            ["attack:1", 423],
            ["attack:2", 390],
            ["attack:3", 711],
            ["block", 424],
            ["shield_block", 1156],
            ["death", 836],
            ["none", undefined],
        ],
    );

    // previewFrameCount takes the longer of player sequence and spotanim sequence
    const mockClient = {
        seqTypeLoader: {
            load: (id: number) => (id === 7644 ? { frameIds: new Array(14).fill(1) } : id === 5000 ? { frameIds: new Array(22).fill(1) } : undefined),
        },
        spotAnimTypeLoader: {
            load: (id: number) => (id === 1211 ? { sequenceId: 5000 } : undefined),
        },
    } as any;
    assert.equal(previewFrameCount(mockClient, 7644, 1211), 22);
    assert.equal(previewFrameCount(mockClient, 7644, undefined), 14);
});

test("custom NPC chathead cropping, centering, widget params, and draft serialization", () => {
    // Build a synthetic 2-triangle model: face 0 is the head (y = -200..-160), face 1 is the feet (y = -20..0)
    const md = new ModelData();
    md.verticesCount = 6;
    md.usedVertexCount = 6;
    md.verticesX = new Int32Array([-20, 20, 0, -20, 20, 0]);
    md.verticesY = new Int32Array([-200, -200, -160, -20, -20, 0]);
    md.verticesZ = new Int32Array([-10, -10, 10, -10, -10, 10]);
    md.faceCount = 2;
    md.indices1 = new Int32Array([0, 3]);
    md.indices2 = new Int32Array([1, 4]);
    md.indices3 = new Int32Array([2, 5]);
    md.faceColors = new Uint16Array([100, 200]);

    const bounds = cropAndCenterModelDataForChathead(md, { cropBottom: 60, cropTop: 0, cropBack: 0 });
    assert.equal(md.faceCount, 1, "crops out lower body triangles below the head cut");
    assert.equal(md.faceColors[0], 100, "preserves head face attributes");
    assert.equal(bounds.keptFaces, 1);
    assert.equal(bounds.height, 40, "measures tight height of only the kept head");
    // Head was centered from y=-200..-160 (center -180) to y=-20..20
    assert.equal(md.verticesY[0], -20, "centers cropped head vertically at origin");
    assert.equal(md.verticesY[2], 20);

    // Widget params suppress incompatible human dialogue sequence 588 when animationId is -1
    const staticParams = customChatheadWidgetParams(bounds, {
        source: "body", cropBottom: 60, cropTop: 0, cropBack: 0, zoom: 120, yaw: 15, pitch: 5, offsetX: 4, offsetY: -6, animationId: -1,
    }, { widget: { width: 64, height: 64 }, zoom3d: 512, sequenceId: 588, sequenceFrame: 3 });
    assert.equal(staticParams.sequenceId, undefined, "clears human chathead animation when animationId is -1");
    assert.equal(staticParams.depthTest, true);
    assert.equal(staticParams.offsetX2d, 4);
    assert.equal(staticParams.offsetY2d, -6);

    const animParams = customChatheadWidgetParams(bounds, {
        source: "body", cropBottom: 60, cropTop: 0, cropBack: 0, zoom: 100, yaw: 0, pitch: 0, offsetX: 0, offsetY: 0, animationId: 7053,
    }, { widget: { width: 64, height: 64 }, zoom3d: 512, sequenceId: 588, sequenceFrame: 3 });
    assert.equal(animParams.sequenceId, 7053, "uses authored chathead animation when set");
    assert.equal(animParams.sequenceFrame, 3);

    // Custom NPC draft round-trip preserves customChathead
    const customNpc = createBlankNpcDraft(50100);
    customNpc.name = "Void beast";
    customNpc.modelIds = [{ source: "cache", id: 28000 }];
    customNpc.customChathead = {
        ...createDefaultNpcChatheadDraft("body"),
        cropBottom: 48,
        cropBack: 35,
        zoom: 125,
        yaw: 20,
    };
    const customPayload = buildCustomNpcJsonPayload(customNpc);
    assert.equal(customPayload.chathead?.source, "body");
    assert.equal(customPayload.chathead?.cropBottom, 48);
    assert.equal(customPayload.chathead?.cropBack, 35);
    const rehydratedCustom = hydrateNpcFromCustomRow(
        { id: 50100, npcType: customPayload.npcType, npcDef: customPayload.npcDef, chathead: customPayload.chathead ?? undefined },
        null,
        null,
        new Map(),
    );
    assert.equal(rehydratedCustom.customChathead?.cropBack, 35);
    assert.equal(rehydratedCustom.customChathead?.zoom, 125);
});

test("per-color-slot texture effects apply cleanly to models, deduplicate atlas slots, animate in Model2DRenderer, and round-trip for regular & custom items", () => {
    // 1. Build a 3-face model with 3 distinct color slots (100, 200, 300)
    const md = new ModelData();
    md.verticesCount = 9;
    md.usedVertexCount = 9;
    md.verticesX = new Int32Array([-32, 32, 0, -32, 32, 0, -32, 32, 0]);
    md.verticesY = new Int32Array([-64, -64, 0, -64, -64, 0, -64, -64, 0]);
    md.verticesZ = new Int32Array([0, 0, 0, 10, 10, 10, 20, 20, 20]);
    md.faceCount = 3;
    md.indices1 = new Int32Array([0, 3, 6]);
    md.indices2 = new Int32Array([1, 4, 7]);
    md.indices3 = new Int32Array([2, 5, 8]);
    md.faceColors = new Uint16Array([100, 200, 300]);

    const fireCapeFx = createEffectFromPreset("fire-cape", "color", 100);
    const blueFireFx = createEffectFromPreset("blue-fire-cape", "color", 200);
    const blueFireFxDup = createEffectFromPreset("blue-fire-cape", "color", 400);
    assert.equal(isNativeCacheTextureEffect(fireCapeFx), true, "unmodified Fire cape cache texture uses 0 custom atlas slots");
    assert.equal(isNativeCacheTextureEffect(blueFireFx), false, "hue-shifted Fire cape uses a dynamic atlas slot");

    CustomItemTextureRegistry.clear();
    try {
        CustomItemTextureRegistry.replace([
            { itemId: 4151, effects: [fireCapeFx, blueFireFx] },
            { itemId: 50007, effects: [blueFireFxDup] },
        ]);
        assert.equal(CustomItemTextureRegistry.dynamicSlotCount(), 1, "identical dynamic effects across regular and custom items share 1 atlas slot");
        assert.equal(CustomItemTextureRegistry.resolveTextureId(fireCapeFx), FIRE_CAPE_TEXTURE_ID);
        const blueSlotId = CustomItemTextureRegistry.resolveTextureId(blueFireFx);
        assert.ok(blueSlotId !== undefined && isGearTextureId(blueSlotId) && blueSlotId >= GEAR_TEXTURE_START);
        assert.equal(CustomItemTextureRegistry.resolveTextureId(blueFireFxDup), blueSlotId);
        assert.ok(CustomItemTextureRegistry.appearanceKey([4151]).includes("~itemfx"));
        assert.equal(CustomItemTextureRegistry.appearanceKey([995]), "");

        const origColors = new Uint16Array(md.faceColors);
        const applied = CustomItemTextureRegistry.applyToModelData(4151, md, origColors, null);
        assert.equal(applied, true);
        assert.equal(md.faceTextures?.[0], FIRE_CAPE_TEXTURE_ID, "color slot 100 receives Fire cape texture #40");
        assert.equal(md.faceTextures?.[1], blueSlotId, "color slot 200 receives dynamic Blue Fire cape texture");
        assert.equal(md.faceTextures?.[2], -1, "unassigned color slot 300 remains flat-colored");
        assert.ok(md.textureCoords && md.textureCoords[0] >= 0 && md.textureCoords[1] >= 0 && md.textureCoords[2] === -1);

        // Build a lightweight TextureLoader with a vertical gradient texture #40 scrolling at animV = -2 (Fire cape)
        const makeStripePixels = (size: number) => {
            const arr = new Int32Array(size * size);
            for (let y = 0; y < size; y++) {
                const c = y < size / 2 ? 0xffff4400 : 0xff2200ff;
                arr.fill(c | 0, y * size, (y + 1) * size);
            }
            return arr;
        };
        const mockTextureLoader: any = {
            isSd: () => true,
            getFrameCount: () => 1,
            getMaterial: (id: number) => id === FIRE_CAPE_TEXTURE_ID
                ? { animU: 0, animV: -2, alphaCutOff: 0.1, frameCount: 1, animSpeed: 2 }
                : { animU: 0, animV: 0, alphaCutOff: 0.1, frameCount: 1, animSpeed: 0 },
            getPixelsArgb: (_id: number, size = 128) => makeStripePixels(size),
            getPixelsRgb: (_id: number, size = 128) => makeStripePixels(size),
        };
        const lit = md.light(mockTextureLoader, 64, 768, -50, -10, -50);
        assert.ok(lit.uvs && lit.uvs.length === 18, "generates UV coordinates for color-slot textured faces");

        // Verify procedural & hue-shifted cache textures render non-empty animated frames
        const frame0 = renderItemTextureEffectPixels(blueFireFx, mockTextureLoader, 0, 32, 1);
        const frame1 = renderItemTextureEffectPixels(blueFireFx, mockTextureLoader, 0.5, 32, 1);
        assert.equal(frame0.length, 32 * 32);
        assert.ok(frame0.some((px, idx) => px !== frame1[idx]), "hue-shifted Fire cape inherits scroll and animates over time");

        // Verify Model2DRenderer animates Fire cape UV scrolling with textureTimeMs
        const prevDocument = (globalThis as any).document;
        const dom = new JSDOM("<!doctype html><html><body></body></html>");
        (globalThis as any).document = dom.window.document;
        try {
            const renderer = new Model2DRenderer({} as any, {} as any, mockTextureLoader);
            const singleFace = new ModelData();
            singleFace.verticesCount = 3;
            singleFace.usedVertexCount = 3;
            singleFace.verticesX = new Int32Array([-40, 40, 0]);
            singleFace.verticesY = new Int32Array([-40, -40, 40]);
            singleFace.verticesZ = new Int32Array([0, 0, 0]);
            singleFace.faceCount = 1;
            singleFace.indices1 = new Int32Array([0]);
            singleFace.indices2 = new Int32Array([2]);
            singleFace.indices3 = new Int32Array([1]);
            singleFace.faceColors = new Uint16Array([100]);
            applyItemTextureEffectsToModelData(singleFace, [fireCapeFx], () => FIRE_CAPE_TEXTURE_ID);
            const litCape = singleFace.light(mockTextureLoader, 64, 768, -50, -10, -50);
            const px0: Uint8ClampedArray = (renderer as any).renderModelSoftwareToPixels(
                litCape,
                { id: 6570, xan2d: 0, yan2d: 0, zan2d: 0, zoom2d: 400, zoom3d: 512, offsetX2d: 0, offsetY2d: 0 },
                64, 64, false, { centerX: 32, centerY: 32 }, false, 0,
            );
            const px1: Uint8ClampedArray = (renderer as any).renderModelSoftwareToPixels(
                litCape,
                { id: 6570, xan2d: 0, yan2d: 0, zan2d: 0, zoom2d: 400, zoom3d: 512, offsetX2d: 0, offsetY2d: 0 },
                64, 64, false, { centerX: 32, centerY: 32 }, false, 640,
            );
            let nonZero = 0;
            let changed = 0;
            for (let i = 0; i < px0.length; i += 4) {
                if (px0[i + 3] > 0) nonZero++;
                if (px0[i] !== px1[i] || px0[i + 1] !== px1[i + 1] || px0[i + 2] !== px1[i + 2]) changed++;
            }
            assert.ok(nonZero > 20, "Fire cape triangle rasterizes visible pixels");
            assert.ok(changed > 10, "Fire cape texture scrolls visibly between t=0ms and t=640ms in Model2DRenderer");
        } finally {
            (globalThis as any).document = prevDocument;
        }
    } finally {
        CustomItemTextureRegistry.clear();
    }

    // 2. Round-trip textureEffects in MakerModel for BOTH Regular Items and Custom Items
    const regDraft = hydrateRegularItemDraft(
        6570,
        { kind: "item", id: 6570, exists: true, name: "Fire cape", label: "Item", values: { name: "Fire cape", model: 9631, maleModel: 9638, wearPos: 1 } },
        null,
        { id: 6570, edited: true, textureEffects: [blueFireFx] },
    );
    assert.equal(regDraft.textureEffects.length, 1);
    assert.equal(regDraft.textureEffects[0].hue, -165);
    const regPayload = buildRegularItemGameplayPayload(regDraft);
    assert.equal(regPayload.textureEffects.length, 1);

    const customDraft = createBlankItemDraft(50099);
    customDraft.name = "Infernal Sickle";
    customDraft.model = { source: "cache", id: 9631 };
    customDraft.textureEffects = [fireCapeFx, blueFireFx];
    const duplicated = duplicateItemDraft(customDraft, 50100);
    assert.equal(duplicated.textureEffects.length, 2);
    const customPayload = buildCustomItemJsonPayload(customDraft);
    assert.equal(customPayload.textureEffects.length, 2);
    const rehydratedCustomItem = hydrateItemFromCustomRow(
        { id: 50099, objType: customPayload.objType, itemDef: customPayload.itemDef, textureEffects: customPayload.textureEffects },
        null,
        null,
        new Map(),
    );
    assert.equal(rehydratedCustomItem.textureEffects.length, 2);
    assert.equal(rehydratedCustomItem.textureEffects[0].textureId, FIRE_CAPE_TEXTURE_ID);
});

test("texture colorize recolors orange Fire cape pixels vividly to any picked color and uses a dynamic atlas slot", () => {
    const baseEffect = createEffectFromPreset("fire-cape", "color", 528);
    assert.equal(isNativeCacheTextureEffect(baseEffect), true);

    const blueColored = normalizeItemTextureEffect({
        ...baseEffect,
        colorize: "#1E7BFF",
    })!;
    assert.ok(blueColored, "normalizes colorize hex");
    assert.equal(blueColored.colorize, "#1e7bff");
    assert.equal(isNativeCacheTextureEffect(blueColored), false, "colorized cache texture requires dynamic atlas slot");

    // Mock orange-red Fire cape texture where blue channel is 0 (multiplicative tint would fail here!)
    const mockFireLoader: any = {
        isSd: () => true,
        getFrameCount: () => 1,
        getMaterial: () => ({ animU: 0, animV: -2, alphaCutOff: 0.1, frameCount: 1, animSpeed: 2 }),
        getPixelsArgb: (_id: number, size = 128) => {
            const arr = new Int32Array(size * size);
            for (let y = 0; y < size; y++) {
                // Dark crimson at top, vivid orange in middle, bright yellow-white core at bottom
                const c = y < size / 3 ? 0xff661400 : y < (size * 2) / 3 ? 0xfff06e00 : 0xffffe860;
                arr.fill(c | 0, y * size, (y + 1) * size);
            }
            return arr;
        },
    };

    const pixels = renderItemTextureEffectPixels(blueColored, mockFireLoader, 0, 16, 1);
    const midPx = pixels[8 * 16 + 8] >>> 0;
    const midR = (midPx >>> 16) & 255;
    const midG = (midPx >>> 8) & 255;
    const midB = midPx & 255;
    assert.ok(midB > 180 && midB > midR * 2, `expected vivid blue midtone (got rgb ${midR},${midG},${midB})`);

    const darkPx = pixels[2 * 16 + 2] >>> 0;
    const hotPx = pixels[14 * 16 + 8] >>> 0;
    const darkB = darkPx & 255;
    const hotR = (hotPx >>> 16) & 255;
    const hotB = hotPx & 255;
    assert.ok(darkB < midB, "preserves dark shadow contrast");
    assert.ok(hotR > midR && hotB >= midB, "preserves luminous flame core highlights");
});

test("classifyItemModelPairFiles matches drop.dat and equip.dat from multi-file picks", () => {
    const classified = classifyItemModelPairFiles([
        { name: "equip.dat", webkitRelativePath: "infernal-blade/equip.dat" },
        { name: "drop.dat", webkitRelativePath: "infernal-blade/drop.dat" },
        { name: "readme.txt", webkitRelativePath: "infernal-blade/readme.txt" },
    ]);
    assert.equal(classified.drop?.name, "drop.dat");
    assert.equal(classified.equip?.name, "equip.dat");
    assert.equal(classified.folderHint, "infernal-blade");
    assert.equal(classified.unmatched.length, 0);

    const alt = classifyItemModelPairFiles([
        { name: "katana_inv.dat" },
        { name: "katana_worn.dat" },
    ]);
    assert.equal(alt.drop?.name, "katana_inv.dat");
    assert.equal(alt.equip?.name, "katana_worn.dat");

    assert.equal(suggestPairFolderName("Infernal Blade!"), "infernal-blade");
    assert.equal(suggestPairFolderName("", "Void_Katana"), "void-katana");
});

test("customizable special attacks round-trip through MakerModel and support animation templates + overrides", () => {
    const preset = CUSTOM_SPECIAL_PRESETS.find((p) => p.id === "executioner")!;
    const draft = createBlankItemDraft(50077);
    draft.name = "Executioner Greataxe";
    draft.equipmentType = "WEAPON";
    draft.model = { source: "cache", id: 9631 };
    draft.specialFrom = 11802; // Armadyl godsword animation template
    draft.specialEnergy = preset.energy;
    draft.specialCustom = { ...preset.config, animationId: 7644, graphicId: 1211, graphicHeight: 100 };

    const payload = buildCustomItemJsonPayload(draft);
    assert.equal(payload.specialAttack?.from, 11802);
    assert.equal(payload.specialAttack?.energy, 50);
    assert.equal(payload.specialAttack?.custom?.name, "Executioner Strike");
    assert.equal(payload.specialAttack?.custom?.conditions.length, 1);
    assert.equal(payload.specialAttack?.custom?.buffs.length, 2);

    const rehydrated = hydrateItemFromCustomRow(
        { id: 50077, objType: payload.objType, itemDef: payload.itemDef, specialAttack: payload.specialAttack },
        null,
        null,
        new Map(),
    );
    assert.equal(rehydrated.specialFrom, 11802);
    assert.equal(rehydrated.specialCustom?.name, "Executioner Strike");
    assert.equal(rehydrated.specialCustom?.conditions[0].type, "target_hp_percent");

    const dup = duplicateItemDraft(rehydrated, 50078);
    assert.equal(dup.specialCustom?.name, "Executioner Strike");
    assert.notEqual(dup.specialCustom, rehydrated.specialCustom);

    // Regular items also round-trip custom specialAttack through item-gameplay payload
    const regDraft = hydrateRegularItemDraft(
        4151,
        { kind: "item", id: 4151, exists: true, name: "Abyssal whip", label: "Item", values: { name: "Abyssal whip", model: 5412, wearPos: 3 } },
        null,
        { id: 4151, edited: true, specialAttack: payload.specialAttack },
    );
    assert.equal(regDraft.specialCustom?.name, "Executioner Strike");
    assert.equal(buildRegularItemGameplayPayload(regDraft).specialAttack?.custom?.name, "Executioner Strike");

    // Preview animations respect custom overrides and fall back cleanly to template weapon
    const previewOpts = buildItemPreviewAnimations(draft, {}, {
        id: 11802, name: "Armadyl godsword", specialId: "armadyl_godsword", energy: 50,
        animationId: 7644, graphicId: 1211, graphicHeight: 100,
    });
    const specOpt = previewOpts.find((o) => o.key === "special");
    assert.equal(specOpt?.sequenceId, 7644);
    assert.equal(specOpt?.spotAnimId, 1211);
    assert.match(summarizeSpecialCondition(preset.config.conditions[0]), /target HP ≤ 35% → \+35% dmg/);
    assert.match(summarizeSpecialBuff(preset.config.buffs[0]), /On kill: Refund 50% special energy/);
});

test("drop inventory preview drag, roll, zoom, and pan update OSRS 2D server display camera fields", () => {
    const start = { ...DEFAULT_ITEM_CAMERA_2D };

    // Left-drag rotates yan2d (horizontal) and xan2d (vertical) in 0..2047 units
    const rotated = applyItemCameraDrag(start, 45, -30, false);
    assert.ok(rotated.yan2d > 0 && rotated.yan2d < 2048);
    assert.ok(rotated.xan2d > 1500 && rotated.xan2d < 2048, "negative pitch wraps modulo 2048");
    assert.equal(rotated.zan2d, 0);

    // Shift+drag adjusts zan2d (roll) only
    const rolled = applyItemCameraDrag(rotated, 30, 20, true);
    assert.ok(rolled.zan2d > 0 && rolled.zan2d < 2048);
    assert.equal(rolled.xan2d, rotated.xan2d);
    assert.equal(rolled.yan2d, rotated.yan2d);

    // Zoom in reduces zoom2d; zoom out increases zoom2d (clamped 100..20000)
    const zoomedIn = applyItemCameraZoom(rolled, 0.8);
    assert.equal(zoomedIn.zoom2d, 1600);
    const zoomedOut = applyItemCameraZoom(rolled, 1.5);
    assert.equal(zoomedOut.zoom2d, 3000);
    assert.equal(applyItemCameraZoom(rolled, 0.001).zoom2d, 100);
    assert.equal(applyItemCameraZoom(rolled, 100).zoom2d, 20000);

    // Pan shifts offsetX2d / offsetY2d proportionally
    const panned = applyItemCameraPan(zoomedIn, 40, -25, 240);
    assert.ok(panned.offsetX2d > 0);
    assert.ok(panned.offsetY2d < 0);

    // Verify updated camera dimensions flow directly into the server save payload (custom-items.json)
    const draft = createBlankItemDraft(50091);
    draft.name = "Angled Sword";
    draft.model = { source: "cache", id: 9631 };
    Object.assign(draft, panned);
    const saved = buildCustomItemJsonPayload(draft);
    assert.equal(saved.objType.zoom2d, panned.zoom2d);
    assert.equal(saved.objType.xan2d, panned.xan2d);
    assert.equal(saved.objType.yan2d, panned.yan2d);
    assert.equal(saved.objType.zan2d, panned.zan2d);
    assert.equal(saved.objType.offsetX2d, panned.offsetX2d);
    assert.equal(saved.objType.offsetY2d, panned.offsetY2d);
});

test("NPC Maker supports player-geared NPCs with weapons, armour, appearance colors, weapon animation sync, and registry recognition", () => {
    // 1. Enabling player gear mode seeds default humanoid animations and allows saving without raw modelIds
    let draft = createBlankNpcDraft(50095);
    draft.name = "Arena Champion";
    draft = enablePlayerAppearanceOnNpcDraft(draft, "male");
    assert.ok(draft.playerAppearance);
    assert.equal(draft.idleSeqId, DEFAULT_HUMANOID_ANIMS.idleSeqId);
    assert.equal(draft.walkSeqId, DEFAULT_HUMANOID_ANIMS.walkSeqId);
    assert.equal(draft.deathAnim, DEFAULT_HUMANOID_ANIMS.deathAnim);

    // 2. Equip a full starter preset plus a custom weapon >= 50000 and Makeover Mage looks (pronouns + Halloween skin)
    const fighter = NPC_GEAR_PRESETS.find((p) => p.id === "melee_fighter")!;
    draft.playerAppearance = {
        gender: "female",
        pronouns: 2,
        kits: [45, -1, 56, 61, 67, 70, 79],
        colors: [4, 2, 1, 0, 10],
        equipment: { ...fighter.equipment, weapon: 50042 },
    };
    assert.equal(equippedSlotCount(draft.playerAppearance), 9);
    assert.equal(MAKEOVER_SKIN_COLORS.length, 13, "covers all 13 Makeover Mage natural + Halloween/special skin tones");

    // 2b. Switching Body Type A <-> B remaps matching Makeover styles and preserves gear & pronouns
    const remapped = switchNpcBodyType(draft.playerAppearance, "male", {
        hair: [{ index: 0, name: "Afro", kitA: 120, kitB: 45 }],
        torso: [{ index: 0, name: "Tunic", kitA: 18, kitB: 56 }],
    });
    assert.equal(remapped.gender, "male");
    assert.equal(remapped.pronouns, 2);
    assert.equal(remapped.kits[0], 120, "preserves matching Hairstyle across Body Type B -> A");
    assert.equal(remapped.kits[2], 18, "preserves matching Top across Body Type B -> A");
    assert.equal(remapped.equipment.weapon, 50042, "keeps equipped gear intact");

    // 3. Equipment slot mapping + 14-slot array for PlayerModelLoader
    const slots = equipmentToSlotArray(draft.playerAppearance.equipment);
    assert.equal(slots.length, 14);
    assert.equal(slots[0], 10828); // Head
    assert.equal(slots[1], 6570);  // Cape
    assert.equal(slots[3], 50042); // Custom weapon
    assert.equal(slots[5], 12954); // Shield
    assert.equal(npcEquipmentSlotFromItem(3, "WEAPON"), "weapon");
    assert.equal(npcEquipmentSlotFromItem(4, "PLATEBODY"), "body");
    assert.equal(npcEquipmentSlotFromItem(12, "RING"), null);

    // 4. Syncing weapon gameplay applies ranged/magic/melee animations, speed, and style
    draft = applyWeaponGameplayToNpcDraft(draft, {
        weaponInterface: "BOW",
        attackSpeed: 5,
        animations: {
            stand: 808,
            walk: 819,
            run: 824,
            block: 424,
            attacks: [{ label: "Shoot", sequenceId: 426 }],
        },
    });
    assert.equal(draft.attackType, "RANGED");
    assert.equal(draft.attackSpeed, 5);
    assert.equal(draft.attackAnim, 426);

    // 5. Save payload + re-hydration + duplication preserve playerAppearance even with empty modelIds
    const payload = buildCustomNpcJsonPayload(draft);
    assert.deepEqual(payload.npcType.modelIds, []);
    assert.equal(payload.playerAppearance?.gender, "female");
    assert.equal(payload.playerAppearance?.equipment.weapon, 50042);

    const hydrated = hydrateNpcFromCustomRow(
        {
            id: payload.id,
            npcType: payload.npcType,
            npcDef: payload.npcDef,
            playerAppearance: payload.playerAppearance ?? undefined,
        },
        null,
        null,
        new Map(),
    );
    assert.deepEqual(hydrated.playerAppearance, payload.playerAppearance);

    const cloned = duplicateNpcDraft(hydrated, 50096);
    assert.deepEqual(cloned.playerAppearance, hydrated.playerAppearance);
    cloned.playerAppearance!.equipment.head = 26382;
    assert.equal(hydrated.playerAppearance!.equipment.head, 10828, "duplicate must deep-clone playerAppearance");

    // 6. CustomNpcAppearanceRegistry integrates with npcTypeHasModel so empty modelIds still render & raycast
    CustomNpcAppearanceRegistry.clear();
    assert.equal(npcTypeHasModel({ id: 50095, modelIds: [] }), false);
    CustomNpcAppearanceRegistry.set(50095, payload.playerAppearance!);
    assert.equal(npcTypeHasModel({ id: 50095, modelIds: [] }), true);
    CustomNpcAppearanceRegistry.clear();
});
