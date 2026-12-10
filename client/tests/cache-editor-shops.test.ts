import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
    INFINITE_STOCK_AMOUNT,
    type ShopCurrencyInfo,
    type ShopJsonRow,
    buildShopSavePayload,
    computeNextFreeShopId,
    computeShopBuyPrice,
    computeShopSellPrice,
    duplicateShopDraft,
    formatOsrsStack,
    formatShopPreviewMessages,
    hydrateShopDraft,
    validateShopDraft,
} from "../custom/cache-editor/ShopEditorModel";

const CURRENCIES: ShopCurrencyInfo[] = [
    { key: "COINS", name: "Coins", itemId: 995, unit: "coins", kind: "item" },
    { key: "BLOOD_MONEY", name: "Blood money", itemId: 13307, unit: null, kind: "item" },
    { key: "TRADING STICKS", name: "Trading sticks", itemId: 6306, unit: "trade sticks", kind: "item" },
    { key: "MARK OF GRACE", name: "Mark of grace", itemId: 11849, unit: null, kind: "item" },
];

test("ShopEditorModel formats OSRS stacks, hydrates price precedence, and calculates OSRS buy/sell prices", () => {
    assert.deepEqual(formatOsrsStack(0), { text: "0", title: "Out of stock (0)", tone: "zero" });
    assert.deepEqual(formatOsrsStack(500), { text: "500", title: "500", tone: "yellow" });
    assert.deepEqual(formatOsrsStack(250_000), { text: "250K", title: "250,000", tone: "white" });
    assert.deepEqual(formatOsrsStack(15_000_000), { text: "15M", title: "15,000,000", tone: "green" });
    assert.equal(formatOsrsStack(INFINITE_STOCK_AMOUNT).tone, "infinite");
    assert.equal(formatOsrsStack(INFINITE_STOCK_AMOUNT).text, "∞");

    // Custom shop with both prices map and stale entry.price: prices map wins (matches ShopDefinitionLoader).
    const customRow: ShopJsonRow = {
        id: 27,
        name: "Pk Supplies Shop",
        icon: 23685,
        requiresPresets: true,
        currency: "BLOOD_MONEY",
        originalStock: [
            { id: 10476, amount: INFINITE_STOCK_AMOUNT, price: 1000 },
            { id: 23685, amount: INFINITE_STOCK_AMOUNT },
        ],
        prices: { "10476": 100, "23685": 150 },
    };
    const customDraft = hydrateShopDraft("custom", customRow);
    assert.equal(customDraft.stock[0].price, 100, "prices map overrides stale entry.price");
    assert.equal(customDraft.stock[1].price, 150);
    const savedCustom = buildShopSavePayload(customDraft);
    assert.deepEqual(savedCustom.prices, { "10476": 100, "23685": 150 });
    assert.equal(savedCustom.originalStock[0].price, undefined);

    // Regular OSRS shop with per-mille rates (130% sell, 40% buy, 3% change/item).
    const regularRow: ShopJsonRow = {
        id: 1005,
        name: "Al Kharid General Store",
        currency: "COINS",
        generalStore: true,
        sellsAt: 1300,
        buysAt: 400,
        changePer: 30,
        originalStock: [{ id: 1931, amount: 5, restockTicks: 10 }],
        npcInteractions: [{ npcIds: [2817, 2818], optionSlot: 3 }],
    };
    const regularDraft = hydrateShopDraft("regular", regularRow);
    const potMeta = { id: 1931, name: "Pot", exists: true, value: 100, bloodMoneyValue: 0, stackable: false, tradeable: true, sellable: true, custom: false };
    assert.equal(computeShopBuyPrice(regularDraft, regularDraft.stock[0], potMeta, 0), 130);
    assert.equal(computeShopBuyPrice(regularDraft, regularDraft.stock[0], potMeta, 1), 133, "price rises by changePer for each item bought");
    assert.equal(computeShopSellPrice(regularDraft, regularDraft.stock[0], potMeta), 40);

    const msgs = formatShopPreviewMessages(regularDraft, regularDraft.stock[0], potMeta, CURRENCIES, 0);
    assert.equal(msgs.buyLine, "Pot: currently costs 130 coins.");
    assert.equal(msgs.sellLine, "Pot: shop will buy for 40 coins.");

    const buy5Msgs = formatShopPreviewMessages(regularDraft, regularDraft.stock[0], potMeta, CURRENCIES, 5);
    // 130 + 133 + 136 + 139 + 142 = 680
    assert.equal(buy5Msgs.buyLine, "Buy 5 × Pot: 680 coins.");

    // Buys-nothing shop message
    const innDraft = { ...regularDraft, buysNothing: true };
    assert.equal(
        formatShopPreviewMessages(innDraft, innDraft.stock[0], potMeta, CURRENCIES, 0).sellLine,
        "You cannot sell to this shop.",
    );

    // Cloning & ID collision validation
    const nextCustomId = computeNextFreeShopId("custom", [customRow], [regularRow]);
    assert.equal(nextCustomId, 28);
    const cloned = duplicateShopDraft(regularDraft, "custom", nextCustomId);
    assert.equal(cloned.scope, "custom");
    assert.equal(cloned.id, 28);
    assert.equal(validateShopDraft(cloned, [customRow], [regularRow]).length, 0);
    assert.ok(
        validateShopDraft({ ...cloned, id: 1005 }, [customRow], [regularRow])[0].includes("shops.json"),
        "catches cross-file ID collision",
    );
});

test("CacheEditor opens Shop Editor via ?mode=shop-editor, renders authentic OSRS shop view, and saves custom & regular shops", async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
        url: "http://localhost:3000/?cache=1&mode=shop-editor",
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

    const savedPosts: Array<{ scope: string; shop: ShopJsonRow }> = [];
    let customShopsState: ShopJsonRow[] = [
        {
            id: 13,
            name: "PK Weapon Shop",
            icon: 13652,
            requiresPresets: true,
            currency: "BLOOD_MONEY",
            originalStock: [{ id: 4151, amount: INFINITE_STOCK_AMOUNT }],
            prices: { "4151": 12000 },
        },
    ];
    let regularShopsState: ShopJsonRow[] = [
        {
            id: 1028,
            name: "Aubury's Rune Shop.",
            currency: "COINS",
            generalStore: false,
            sellsAt: 1000,
            buysAt: 600,
            changePer: 1,
            originalStock: [{ id: 556, amount: 5000, restockTicks: 10 }],
            npcInteractions: [{ npcIds: [11434], optionSlot: 3 }],
        },
    ];

    const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), "http://localhost:3000");
        const respond = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), {
            status,
            headers: { "Content-Type": "application/json" },
        });
        if (url.pathname === "/api/cache-kinds") return respond({ kinds: [{ kind: "item", label: "Items", archive: "obj", decoded: true, usable: true }] });
        if (url.pathname === "/api/cache-editor-tools") return respond({ tools: [] });
        if (url.pathname === "/api/custom-animations-data" || url.pathname === "/api/cache-custom-models") return respond({ rows: [] });
        if (url.pathname === "/custom-items" || url.pathname === "/api/custom-items") return respond({ items: [] });
        if (url.pathname === "/shops") {
            if (init?.method === "POST") {
                const payload = JSON.parse(String(init.body));
                savedPosts.push({ scope: payload.scope, shop: payload.shop });
                if (payload.scope === "custom") {
                    customShopsState = customShopsState.map((s) => (s.id === payload.shop.id ? payload.shop : s));
                    return respond({ scope: "custom", shops: customShopsState, revision: "c-rev-2", currencies: CURRENCIES, saved: payload.shop, reloadedCount: 2 });
                }
                regularShopsState = regularShopsState.map((s) => (s.id === payload.shop.id ? payload.shop : s));
                return respond({ scope: "regular", shops: regularShopsState, revision: "r-rev-2", currencies: CURRENCIES, saved: payload.shop, reloadedCount: 2 });
            }
            return respond({
                custom: { shops: customShopsState, revision: "c-rev-1" },
                regular: { shops: regularShopsState, revision: "r-rev-1" },
                currencies: CURRENCIES,
            });
        }
        if (url.pathname === "/shop-lookup" || url.pathname === "/api/cache-shop-lookup") {
            return respond({
                items: {
                    4151: { id: 4151, name: "Abyssal whip", exists: true, value: 120001, bloodMoneyValue: 12000, stackable: false, tradeable: true, sellable: true, custom: false },
                    556: { id: 556, name: "Air rune", exists: true, value: 4, bloodMoneyValue: 0, stackable: true, tradeable: true, sellable: true, custom: false },
                },
                npcs: {
                    11434: { id: 11434, name: "Aubury", exists: true, actions: ["Talk-to", null, "Trade", null, "Teleport"], custom: false },
                },
            });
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

        await act(async () => {
            root.render(React.createElement(CacheEditor, { client }));
        });
        await act(async () => {
            await new Promise((r) => setTimeout(r, 80));
        });

        // Shop Editor tab is active and authentic OSRS shop frame is visible.
        const shopTab = container.querySelector('button[role="tab"][aria-selected="true"]');
        assert.equal(shopTab?.textContent, "Shop Editor");
        const shopWindow = container.querySelector(".osrs-shop-window");
        assert.ok(shopWindow, "renders authentic OSRS shop window");
        assert.match(shopWindow!.textContent ?? "", /PK Weapon Shop/);
        assert.match(shopWindow!.textContent ?? "", /Blood money/);

        // ::shops custom rail preview is visible for custom shops
        const customRail = container.querySelector(".osrs-custom-rail");
        assert.ok(customRail, "renders ::shops custom sidebar rail for custom shops");

        // OSRS chatbox displays the selected item's live buy price
        const chatbox = container.querySelector(".osrs-shop-chatbox");
        assert.match(chatbox?.textContent ?? "", /Abyssal whip currently costs 12,000 x Blood money\./);

        // Save Custom Shop writes to scope="custom"
        const saveBtn = Array.from(container.querySelectorAll("button")).find((b) => /Save Custom Shop/i.test(b.textContent ?? ""))!;
        await act(async () => { saveBtn.click(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
        assert.equal(savedPosts.length, 1);
        assert.equal(savedPosts[0].scope, "custom");
        assert.equal(savedPosts[0].shop.id, 13);

        // Switch to Regular Shops tab and verify Aubury's Rune Shop opens and saves to scope="regular"
        const regularTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) => /^Regular \(1\)/.test(b.textContent ?? ""))!;
        await act(async () => { regularTab.click(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 60)); });

        assert.match(container.querySelector(".osrs-shop-window")?.textContent ?? "", /Aubury's Rune Shop\./);
        assert.match(container.querySelector(".osrs-shop-chatbox")?.textContent ?? "", /Air rune: currently costs 4 coins\./);
        assert.equal(container.querySelector(".osrs-custom-rail"), null, "hides ::shops custom rail when viewing regular shops");

        const saveRegularBtn = Array.from(container.querySelectorAll("button")).find((b) => /Save Regular Shop/i.test(b.textContent ?? ""))!;
        await act(async () => { saveRegularBtn.click(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
        assert.equal(savedPosts.length, 2);
        assert.equal(savedPosts[1].scope, "regular");
        assert.equal(savedPosts[1].shop.id, 1028);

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
