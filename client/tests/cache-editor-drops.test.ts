import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
    type DropItemMeta,
    type DropTableJson,
    type SharedTableSummary,
    buildDropTablePayload,
    classifyOsrsRarity,
    computeDropChance,
    computeExpectedLootValue,
    computeMainPoolStats,
    hydrateDropTableDraft,
    simulateNpcKills,
    validateDropTableDraft,
} from "../custom/cache-editor/DropEditorModel";

const SHARED_TABLES: SharedTableSummary[] = [
    {
        key: "rareDrop",
        label: "rare drop table",
        entryCount: 1,
        items: [{ itemId: 1149, name: "Dragon med helm", quantity: [1, 1], noted: false, weight: 1, outOf: 1 }],
    },
];

const ITEMS: Record<number, DropItemMeta> = {
    536: { id: 536, name: "Dragon bones", exists: true, value: 2500 },
    4151: { id: 4151, name: "Abyssal whip", exists: true, value: 120000 },
    995: { id: 995, name: "Coins", exists: true, value: 1 },
    1149: { id: 1149, name: "Dragon med helm", exists: true, value: 60000 },
    13262: { id: 13262, name: "Abyssal orphan", exists: true, value: 0 },
};

test("DropEditorModel hydrates all 5 drop buckets, computes OSRS rarities, expected GP, and simulates kills", () => {
    const raw: DropTableJson = {
        table_id: "custom_npc_50000",
        label: "Drops",
        table_name: "Shadow Warlord Drops",
        main_max_roll: 128,
        rolls: 2,
        entries: [
            { item_id: 536, name: "Dragon bones", quantity: [1, 1], always: true },
            { item_id: 4151, name: "Abyssal whip", quantity: [1, 1], weight: 1, out_of: 256, pre_roll: true, once_per_kill: true },
            { item_id: 995, name: "Coins", quantity: [1000, 1000], weight: 64, out_of: 128 },
            { shared_table: "rareDrop", name: "rare drop table", weight: 32, out_of: 128 },
            { item_id: 1149, name: "Dragon med helm", quantity: [1, 1], noted: true, weight: 1, out_of: 64, separate_roll: true },
        ],
        tertiary: [
            { item_id: 13262, name: "Abyssal orphan", quantity: [1, 1], weight: 1, out_of: 2560 },
        ],
    };

    const draft = hydrateDropTableDraft({ id: 50000, name: "Shadow Warlord", custom: true, boss: true }, "custom_npc_50000", raw);
    assert.deepEqual(draft.rows.map((r) => r.bucket), ["always", "pre_roll", "main", "main", "separate", "tertiary"]);
    assert.equal(validateDropTableDraft(draft).length, 0);

    const pool = computeMainPoolStats(draft);
    assert.equal(pool.totalWeight, 96);
    assert.equal(pool.emptyWeight, 32);
    assert.equal(pool.overflow, false);

    assert.equal(classifyOsrsRarity(computeDropChance(draft.rows[0], draft), true).tier, "always");
    assert.equal(classifyOsrsRarity(computeDropChance(draft.rows[2], draft)).tier, "common");
    assert.equal(classifyOsrsRarity(computeDropChance(draft.rows[1], draft)).tier, "rare");
    assert.equal(classifyOsrsRarity(computeDropChance(draft.rows[5], draft)).tier, "very-rare");

    const avgGp = computeExpectedLootValue(draft, ITEMS);
    assert.ok(avgGp > 2500, "expected GP includes bones + probabilistic drops");

    // Deterministic RNG returning 0 guarantees every pre-roll/separate/tertiary hits on every kill!
    const sim = simulateNpcKills(draft, 5, SHARED_TABLES, ITEMS, () => 0);
    assert.equal(sim.kills, 5);
    assert.equal(sim.items.find((i) => i.itemId === 536)?.totalAmount, 5, "Always drop fires every kill");
    assert.equal(sim.items.find((i) => i.itemId === 4151)?.totalAmount, 5, "Pre-roll once_per_kill fires once per kill");
    assert.equal(sim.items.find((i) => i.itemId === 13262)?.totalAmount, 5, "Tertiary fires on RNG 0");

    // Round-trip save payload preserves buckets and flags.
    const saved = buildDropTablePayload(draft);
    assert.equal(saved.rolls, 2);
    assert.equal(saved.entries.length, 5);
    assert.equal(saved.tertiary.length, 1);
    assert.equal(saved.entries[1].pre_roll, true);
    assert.equal(saved.entries[1].once_per_kill, true);
    assert.equal(saved.entries[4].noted, true);
});

test("CacheEditor opens NPC Drop Editor via ?mode=drop-editor, switches Custom & Regular NPCs, simulates kills, and saves", async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
        url: "http://localhost:3000/?cache=1&mode=drop-editor",
    });
    const originals = new Map<string, PropertyDescriptor | undefined>();
    const setGlobal = (key: string, value: unknown) => {
        originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("Node", dom.window.Node);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("localStorage", dom.window.localStorage);
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => dom.window.setTimeout(() => cb(Date.now()), 0));
    setGlobal("cancelAnimationFrame", (id: number) => dom.window.clearTimeout(id));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    const savedPosts: any[] = [];
    const customNpcData = {
        revision: "rev-1",
        npc: { id: 50000, name: "Shadow Warlord", combatLevel: 350, hitpoints: 800, custom: true, exists: true, boss: true },
        preview: {
            modelIds: [28000],
            animations: { idle: 808, walk: 819, run: 824, attack: 7045, block: 424, death: 836 },
        },
        tableId: "custom_npc_50000",
        availableTables: [{ tableId: "custom_npc_50000", label: "Shadow Warlord Drops" }],
        table: {
            table_id: "custom_npc_50000",
            label: "Drops",
            table_name: "Shadow Warlord Drops",
            main_max_roll: 128,
            entries: [
                { item_id: 536, name: "Dragon bones", quantity: [1, 1], always: true },
                { item_id: 4151, name: "Abyssal whip", quantity: [1, 1], weight: 1, out_of: 128 },
            ],
            tertiary: [],
        },
        hasDefaultTable: false,
        isCustomized: true,
        sharedByNpcs: [],
        items: ITEMS,
    };
    const regularNpcData = {
        revision: "rev-1",
        npc: { id: 415, name: "Abyssal demon", combatLevel: 124, hitpoints: 150, custom: false, exists: true, boss: false },
        preview: {
            modelIds: [5062],
            animations: { idle: 1536, walk: 1534, run: -1, attack: 1537, block: 1538, death: 1539 },
        },
        tableId: "abyssal_demon",
        availableTables: [{ tableId: "abyssal_demon", label: "Abyssal demon Drops" }],
        table: {
            table_id: "abyssal_demon",
            label: "Drops",
            table_name: "Abyssal demon Drops",
            main_max_roll: 128,
            entries: [
                { item_id: 4151, name: "Abyssal whip", quantity: [1, 1], weight: 1, out_of: 512, separate_roll: true },
            ],
            tertiary: [],
        },
        hasDefaultTable: true,
        isCustomized: false,
        sharedByNpcs: [{ id: 416, name: "Abyssal demon" }],
        items: ITEMS,
    };
    const indexPayload = {
        revision: "rev-1",
        customNpcs: [{ id: 50000, name: "Shadow Warlord", combatLevel: 350, hitpoints: 800, custom: true, hasDrops: true, tableId: "custom_npc_50000", dropCount: 2, isCustomized: true, boss: true }],
        editedRegularNpcs: [],
        regularSample: [{ id: 415, name: "Abyssal demon", combatLevel: 124, hitpoints: 150, custom: false, hasDrops: true, tableId: "abyssal_demon", dropCount: 1, isCustomized: false, boss: false }],
        sharedTables: SHARED_TABLES,
        totalRegularNpcs: 3237,
        totalRegularTables: 1150,
    };

    const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost:3000");
        const respond = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), {
            status,
            headers: { "Content-Type": "application/json" },
        });
        if (url.pathname === "/api/cache-kinds") return respond({ kinds: [{ kind: "npc", label: "NPCs", archive: "npc", decoded: true, usable: true }] });
        if (url.pathname === "/api/cache-editor-tools") return respond({ tools: [] });
        if (url.pathname === "/api/custom-animations-data" || url.pathname === "/api/cache-custom-models") return respond({ rows: [] });
        if (url.pathname === "/custom-items" || url.pathname === "/api/custom-items") return respond({ items: [] });
        if (url.pathname === "/npc-drops") {
            if (init?.method === "POST") {
                const payload = JSON.parse(String(init.body));
                savedPosts.push(payload);
                const base = payload.npcId === 50000 ? customNpcData : regularNpcData;
                return respond({ ...base, revision: "rev-2", table: payload.table, index: { ...indexPayload, revision: "rev-2" } });
            }
            const npcId = url.searchParams.get("npcId");
            if (npcId === "50000") return respond(customNpcData);
            if (npcId === "415") return respond(regularNpcData);
            return respond(indexPayload);
        }
        return respond({});
    };
    setGlobal("fetch", fakeFetch);

    let state: (typeof import("../network/serverConnection/state"))["state"] | undefined;
    let savedUrl: string | undefined;
    let savedRtc: (typeof import("../network/serverConnection/state"))["state"]["webRtcConfig"];

    try {
        state = (await import("../network/serverConnection/state")).state;
        savedUrl = state.lastUrl;
        savedRtc = state.webRtcConfig;
        state.lastUrl = "ws://localhost:43594";
        state.webRtcConfig = undefined;

        const React = await import("react");
        const { act } = React;
        const { createRoot } = await import("react-dom/client");
        const { CacheEditor } = await import("../custom/cache-editor/CacheEditor");

        const client = {
            modelLoader: { getModel: () => undefined, missCount: 0 },
            objTypeLoader: {},
            npcTypeLoader: {},
            locTypeLoader: {},
            textureLoader: {},
        } as any;

        const container = dom.window.document.getElementById("root")!;
        const root = createRoot(container);

        await act(async () => { root.render(React.createElement(CacheEditor, { client })); });
        await act(async () => { await new Promise((r) => setTimeout(r, 80)); });

        // NPC Drops tab is active and Shadow Warlord (Custom NPC) drops render with OSRS rarity pills + 3D NPC showcase.
        const activeTab = container.querySelector('button[role="tab"][aria-selected="true"]');
        assert.equal(activeTab?.textContent, "NPC Drops");
        assert.match(container.textContent ?? "", /Shadow Warlord/);
        assert.match(container.textContent ?? "", /Dragon bones/);
        assert.match(container.textContent ?? "", /Abyssal whip/);
        assert.ok(container.querySelector(".osrs-rarity-pill.is-always"), "shows Always rarity pill");

        const showcase = container.querySelector<HTMLElement>('[aria-label="NPC 3D showcase"]');
        assert.ok(showcase, "renders 3D NPC showcase card in Drop Editor");
        const showcaseCanvas = showcase.querySelector<HTMLCanvasElement>("canvas");
        assert.ok(showcaseCanvas, "renders 3D preview canvas for the active NPC");
        const animPills = [...showcase.querySelectorAll<HTMLButtonElement>('[aria-label="NPC showcase animations"] button')];
        assert.deepEqual(
            animPills.map((b) => b.textContent?.trim()),
            ["Idle", "Walk", "Run", "Attack", "Block", "Death", "Still"],
            "lists all available animations for the active NPC",
        );
        const attackPill = animPills.find((b) => b.textContent?.trim() === "Attack")!;
        await act(async () => { attackPill.click(); });
        assert.match(showcase.textContent ?? "", /Seq 7045/, "switches active NPC animation to Attack");
        const wheelEvt = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 });
        showcaseCanvas.dispatchEvent(wheelEvt);
        assert.equal(wheelEvt.defaultPrevented, true, "prevents menu scroll when zooming NPC showcase");
        const ctxEvt = new dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
        showcaseCanvas.dispatchEvent(ctxEvt);
        assert.equal(ctxEvt.defaultPrevented, true, "suppresses browser context menu on right-click over NPC showcase");

        // Run the built-in Kill Simulator!
        const simTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) => b.textContent === "Simulate Kills")!;
        await act(async () => { simTab.click(); });
        const rollBtn = Array.from(container.querySelectorAll("button")).find((b) => /Roll 100 Kills/i.test(b.textContent ?? ""))!;
        await act(async () => { rollBtn.click(); });
        assert.ok(container.querySelector(".osrs-loot-tracker"), "renders OSRS loot tracker simulator");
        assert.match(container.querySelector(".osrs-loot-tracker")?.textContent ?? "", /Shadow Warlord × 100/);

        // Save Custom NPC drops
        const saveBtn = Array.from(container.querySelectorAll("button")).find((b) => /Save Drop Table/i.test(b.textContent ?? ""))!;
        await act(async () => { saveBtn.click(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
        assert.equal(savedPosts.length, 1);
        assert.equal(savedPosts[0].npcId, 50000);

        // Switch to Regular NPCs tab, verify Abyssal demon loads with shared table notice, and saves!
        const regularTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) => /^Regular \(3237\)/.test(b.textContent ?? ""))!;
        await act(async () => { regularTab.click(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
        assert.match(container.textContent ?? "", /Abyssal demon/);
        assert.ok(container.querySelector(".drop-shared-warning"), "warns when table is shared by other NPCs");
        const regShowcase = container.querySelector<HTMLElement>('[aria-label="NPC 3D showcase"]');
        assert.match(regShowcase?.textContent ?? "", /Seq 1536/, "updates showcase animation to regular NPC Idle sequence");

        const saveRegularBtn = Array.from(container.querySelectorAll("button")).find((b) => /Save Drop Table/i.test(b.textContent ?? ""))!;
        await act(async () => { saveRegularBtn.click(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
        assert.equal(savedPosts.length, 2);
        assert.equal(savedPosts[1].npcId, 415);

        await act(async () => { root.unmount(); });
    } finally {
        if (state) {
            state.lastUrl = savedUrl;
            state.webRtcConfig = savedRtc;
        }
        for (const [key, desc] of originals) {
            if (desc) Object.defineProperty(globalThis, key, desc);
            else delete (globalThis as Record<string, unknown>)[key];
        }
        dom.window.close();
    }
});
