import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchContent } from "../../network/serverConnection/contentApi";
import { loadFromPayload } from "../../common/gamemode/GamemodeContentStore";
import type { OsrsClient } from "../../game/OsrsClient";
import { CustomItemRegistry } from "../items/CustomItemRegistry";
import { searchPath, shopLookupPath, shopsPath } from "./CacheEditorModel";
import { ItemIcon } from "./ItemIcon";
import {
    INFINITE_STOCK_AMOUNT, SHOP_PRICING_PRESETS, STOCK_QUICK_PRESETS,
    type ShopCurrencyInfo, type ShopDraft, type ShopItemMeta, type ShopJsonRow,
    type ShopNpcMeta, type ShopQuantityPreviewMode, type ShopScope, type ShopStockDraft,
    buildShopSavePayload, computeNextFreeShopId, computeShopBuyPrice, computeShopSellPrice,
    createBlankShopDraft, currencyInfoFor, duplicateShopDraft, formatCompactPrice,
    formatCurrencyAmount, formatOsrsStack, formatRatePercent, formatShopPreviewMessages,
    formatTicksDuration, hydrateShopDraft, nextStockUid, normalizeCurrencyKey,
    shopDisplayTitle, validateShopDraft,
} from "./ShopEditorModel";

type ShopsSnapshotDoc = {
    custom: { shops: ShopJsonRow[]; revision: string };
    regular: { shops: ShopJsonRow[]; revision: string };
    currencies: ShopCurrencyInfo[];
};

type SearchHit = {
    kind: string;
    id: number;
    name: string | null;
    custom?: boolean;
};

type CustomItemSimple = {
    id: number;
    name: string;
    value: number;
};

type CompanionTab = "slot" | "add" | "settings" | "keepers";

type ContextMenuState = {
    x: number;
    y: number;
    slotUid: string;
    slotIndex: number;
};

export type ShopEditorProps = {
    authoring?: string;
    contentBase?: string;
    client?: OsrsClient;
    clientReady: boolean;
    sidebarHost?: HTMLElement | null;
};

const MIN_VISIBLE_SLOTS = 40; // Classic OSRS 8x5 shop window grid
const QUANTITY_MODES: ReadonlyArray<{ mode: ShopQuantityPreviewMode; label: string }> = [
    { mode: 0, label: "Value" },
    { mode: 1, label: "1" },
    { mode: 5, label: "5" },
    { mode: 10, label: "10" },
    { mode: 50, label: "50" },
];

export function ShopEditor({
    authoring,
    contentBase,
    client,
    clientReady,
    sidebarHost,
}: ShopEditorProps) {
    const [scope, setScope] = useState<ShopScope>("custom");
    const [doc, setDoc] = useState<ShopsSnapshotDoc>({
        custom: { shops: [], revision: "" },
        regular: { shops: [], revision: "" },
        currencies: [],
    });
    const [loading, setLoading] = useState(true);
    const [shopFilter, setShopFilter] = useState("");
    const [draft, setDraft] = useState<ShopDraft>(() => createBlankShopDraft("custom", 1));
    const [savedSignature, setSavedSignature] = useState("");
    const [selectedUid, setSelectedUid] = useState<string | null>(null);
    const [companionTab, setCompanionTab] = useState<CompanionTab>("add");
    const [quantityMode, setQuantityMode] = useState<ShopQuantityPreviewMode>(0);
    const [showPriceTags, setShowPriceTags] = useState(true);
    const [showCustomRail, setShowCustomRail] = useState(true);
    const [buyNotedPreview, setBuyNotedPreview] = useState(false);
    const [inlineEditingTitle, setInlineEditingTitle] = useState(false);

    // Item & NPC metadata caches
    const [itemMeta, setItemMeta] = useState<Record<number, ShopItemMeta>>({});
    const [npcMeta, setNpcMeta] = useState<Record<number, ShopNpcMeta>>({});
    const requestedItemsRef = useRef<Set<number>>(new Set());
    const requestedNpcsRef = useRef<Set<number>>(new Set());
    const [customItems, setCustomItems] = useState<CustomItemSimple[]>([]);
    const [customIconRevision, setCustomIconRevision] = useState(0);

    // Add-item catalog search
    const [itemSearch, setItemSearch] = useState("");
    const [itemSearchHits, setItemSearchHits] = useState<SearchHit[]>([]);
    const [itemSearchBusy, setItemSearchBusy] = useState(false);
    const [catalogFilter, setCatalogFilter] = useState<"all" | "custom">("all");
    const [addDefaultAmount, setAddDefaultAmount] = useState<number>(INFINITE_STOCK_AMOUNT);
    const [addDefaultPrice, setAddDefaultPrice] = useState<string>("");
    const [manualAddId, setManualAddId] = useState("");
    const itemSearchGen = useRef(0);

    // Shop icon search (for custom shops)
    const [iconSearch, setIconSearch] = useState("");
    const [iconHits, setIconHits] = useState<SearchHit[]>([]);
    const iconSearchGen = useRef(0);

    // Keeper NPC search
    const [npcSearch, setNpcSearch] = useState("");
    const [npcHits, setNpcHits] = useState<SearchHit[]>([]);
    const [newKeeperSlot, setNewKeeperSlot] = useState(3);
    const npcSearchGen = useRef(0);

    // Drag-and-drop & right-click OSRS context menu
    const [dragIndex, setDragIndex] = useState<number | null>(null);
    const [dropIndex, setDropIndex] = useState<number | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

    // Feedback
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const callAuthoring = useCallback(async (path: string, body?: unknown) => {
        if (!authoring) throw new Error("Local authoring service unavailable. Start the server with CACHE_EDITOR_ENABLED=1.");
        const response = await fetch(`${authoring}${path}`, body === undefined ? undefined : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        const answer = await response.json().catch(() => null);
        if (!response.ok) throw new Error(answer?.error ?? `${path} failed (${response.status})`);
        return answer;
    }, [authoring]);

    const openShopRow = useCallback((nextScope: ShopScope, row: ShopJsonRow) => {
        const hydrated = hydrateShopDraft(nextScope, row);
        setScope(nextScope);
        setDraft(hydrated);
        setSavedSignature(JSON.stringify(buildShopSavePayload(hydrated)));
        setSelectedUid(hydrated.stock[0]?.uid ?? null);
        setAddDefaultAmount(nextScope === "custom" ? INFINITE_STOCK_AMOUNT : 10);
        setInlineEditingTitle(false);
        setContextMenu(null);
        setError(null);
    }, []);

    // Load both custom-shops.json and shops.json snapshots plus custom-items.json for icons & quick catalog.
    const loadAllShops = useCallback(async (preserveSelection = false) => {
        setLoading(true);
        setError(null);
        try {
            const body = authoring
                ? await callAuthoring("/shops")
                : (contentBase ? await fetchContent(shopsPath()) : null);
            if (!body?.custom || !body?.regular) {
                setLoading(false);
                return;
            }
            const nextDoc: ShopsSnapshotDoc = {
                custom: { shops: Array.isArray(body.custom.shops) ? body.custom.shops : [], revision: String(body.custom.revision ?? "") },
                regular: { shops: Array.isArray(body.regular.shops) ? body.regular.shops : [], revision: String(body.regular.revision ?? "") },
                currencies: Array.isArray(body.currencies) ? body.currencies : [],
            };
            setDoc(nextDoc);
            if (!preserveSelection) {
                const initialList = nextDoc.custom.shops.length > 0 ? nextDoc.custom.shops : nextDoc.regular.shops;
                const initialScope: ShopScope = nextDoc.custom.shops.length > 0 ? "custom" : "regular";
                if (initialList[0]) {
                    openShopRow(initialScope, initialList[0]);
                } else {
                    const blank = createBlankShopDraft("custom", computeNextFreeShopId("custom", nextDoc.custom.shops, nextDoc.regular.shops));
                    setScope("custom");
                    setDraft(blank);
                    setSavedSignature("");
                }
            }
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setLoading(false);
        }
    }, [authoring, callAuthoring, contentBase, openShopRow]);

    useEffect(() => {
        if (!authoring && !contentBase) return;
        void loadAllShops(false);
    }, [authoring, contentBase, loadAllShops]);

    // Preload custom-items.json so custom items appear in the quick catalog & render their drop-model icons.
    useEffect(() => {
        if (!authoring && !contentBase) return;
        let cancelled = false;
        void (async () => {
            const rows = authoring
                ? await callAuthoring("/custom-items").then((res) => res?.items ?? []).catch(() => [])
                : await fetchContent("/api/custom-items").then((res) => (Array.isArray(res) ? res : [])).catch(() => []);
            if (cancelled || !Array.isArray(rows) || !rows.length) return;
            setCustomItems(rows.map((row: any) => ({
                id: Number(row.id),
                name: String(row.objType?.name ?? `Item #${row.id}`),
                value: Number(row.itemDef?.value ?? row.objType?.price ?? 0) || 0,
            })).filter((entry) => Number.isInteger(entry.id) && entry.id > 0));
            const needsReg = rows.some((row: any) => Number.isInteger(row?.id) && row.id >= 50000 && !CustomItemRegistry.has(row.id));
            if (needsReg && client && clientReady) {
                try {
                    loadFromPayload({ gamemodeId: "server", datasets: [{ key: "customItems", rows }] });
                    const loaders = client as unknown as Record<string, { clearCache?: () => void } | undefined>;
                    for (const name of ["objTypeLoader", "objModelLoader"]) loaders[name]?.clearCache?.();
                    setCustomIconRevision((rev) => rev + 1);
                } catch { /* ignore */ }
            }
        })();
        return () => { cancelled = true; };
    }, [authoring, callAuthoring, client, clientReady, contentBase]);

    // Batch lookup item & NPC metadata whenever draft stock / icon / keepers / search hits need hydration.
    const lookupIds = useCallback(async (itemIds: number[], npcIds: number[]) => {
        const missingItems: number[] = [];
        for (const id of itemIds) {
            if (Number.isInteger(id) && id > 0 && !requestedItemsRef.current.has(id)) {
                requestedItemsRef.current.add(id);
                missingItems.push(id);
            }
        }
        const missingNpcs: number[] = [];
        for (const id of npcIds) {
            if (Number.isInteger(id) && id >= 0 && !requestedNpcsRef.current.has(id)) {
                requestedNpcsRef.current.add(id);
                missingNpcs.push(id);
            }
        }
        if (!missingItems.length && !missingNpcs.length) return;
        const chunkSize = 250;
        const fetchBatch = async (itemsBatch: number[], npcsBatch: number[]) => {
            const path = authoring
                ? `/shop-lookup?${new URLSearchParams({
                    ...(itemsBatch.length ? { items: itemsBatch.join(",") } : {}),
                    ...(npcsBatch.length ? { npcs: npcsBatch.join(",") } : {}),
                }).toString()}`
                : shopLookupPath(itemsBatch, npcsBatch);
            const result = authoring
                ? await callAuthoring(path).catch(() => null)
                : (contentBase ? await fetchContent(path).catch(() => null) : null);
            if (!result) return;
            if (result.items && typeof result.items === "object" && Object.keys(result.items).length > 0) {
                setItemMeta((prev) => ({ ...prev, ...result.items }));
            }
            if (result.npcs && typeof result.npcs === "object" && Object.keys(result.npcs).length > 0) {
                setNpcMeta((prev) => ({ ...prev, ...result.npcs }));
            }
        };
        const batches = Math.max(1, Math.ceil(missingItems.length / chunkSize), Math.ceil(missingNpcs.length / chunkSize));
        for (let i = 0; i < batches; i++) {
            await fetchBatch(
                missingItems.slice(i * chunkSize, (i + 1) * chunkSize),
                missingNpcs.slice(i * chunkSize, (i + 1) * chunkSize),
            );
        }
    }, [authoring, callAuthoring, contentBase]);

    useEffect(() => {
        const itemIds = [
            ...draft.stock.map((s) => s.id),
            ...(draft.icon ? [draft.icon] : []),
        ];
        const npcIds = draft.npcInteractions.flatMap((entry) => entry.npcIds);
        void lookupIds(itemIds, npcIds);
    }, [draft.icon, draft.npcInteractions, draft.stock, lookupIds]);

    // Close right-click context menu on outside click or Escape
    useEffect(() => {
        if (!contextMenu) return;
        const close = () => setContextMenu(null);
        const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setContextMenu(null); };
        window.addEventListener("click", close);
        window.addEventListener("keydown", onKey);
        return () => {
            window.removeEventListener("click", close);
            window.removeEventListener("keydown", onKey);
        };
    }, [contextMenu]);

    // Auto-search items in the Add Items companion shelf
    useEffect(() => {
        if (!contentBase || catalogFilter === "custom") return;
        const q = itemSearch.trim();
        if (!q) { setItemSearchHits([]); setItemSearchBusy(false); return; }
        const gen = ++itemSearchGen.current;
        setItemSearchBusy(true);
        const timer = window.setTimeout(() => {
            void fetchContent(searchPath("item", q, 32)).then((body) => {
                if (gen !== itemSearchGen.current) return;
                const hits: SearchHit[] = Array.isArray(body?.hits) ? body.hits : [];
                setItemSearchHits(hits);
                void lookupIds(hits.map((h) => h.id), []);
            }).catch(() => {
                if (gen === itemSearchGen.current) setItemSearchHits([]);
            }).finally(() => {
                if (gen === itemSearchGen.current) setItemSearchBusy(false);
            });
        }, 160);
        return () => window.clearTimeout(timer);
    }, [catalogFilter, contentBase, itemSearch, lookupIds]);

    // Auto-search shop icon items
    useEffect(() => {
        if (!contentBase) return;
        const q = iconSearch.trim();
        if (!q) { setIconHits([]); return; }
        const gen = ++iconSearchGen.current;
        const timer = window.setTimeout(() => {
            void fetchContent(searchPath("item", q, 16)).then((body) => {
                if (gen !== iconSearchGen.current) return;
                setIconHits(Array.isArray(body?.hits) ? body.hits : []);
            }).catch(() => { if (gen === iconSearchGen.current) setIconHits([]); });
        }, 160);
        return () => window.clearTimeout(timer);
    }, [contentBase, iconSearch]);

    // Auto-search keeper NPCs
    useEffect(() => {
        if (!contentBase) return;
        const q = npcSearch.trim();
        if (!q) { setNpcHits([]); return; }
        const gen = ++npcSearchGen.current;
        const timer = window.setTimeout(() => {
            void fetchContent(searchPath("npc", q, 20)).then((body) => {
                if (gen !== npcSearchGen.current) return;
                const hits: SearchHit[] = Array.isArray(body?.hits) ? body.hits : [];
                setNpcHits(hits);
                void lookupIds([], hits.map((h) => h.id));
            }).catch(() => { if (gen === npcSearchGen.current) setNpcHits([]); });
        }, 160);
        return () => window.clearTimeout(timer);
    }, [contentBase, lookupIds, npcSearch]);

    const currentScopeShops = scope === "custom" ? doc.custom.shops : doc.regular.shops;
    const currentRevision = scope === "custom" ? doc.custom.revision : doc.regular.revision;

    const filteredShops = useMemo(() => {
        const needle = shopFilter.trim().toLowerCase();
        if (!needle) return currentScopeShops;
        const asNum = /^\d+$/.test(needle) ? Number(needle) : null;
        return currentScopeShops.filter((shop) => {
            if (asNum !== null) {
                if (shop.id === asNum) return true;
                if ((shop.originalStock ?? []).some((st) => st.id === asNum)) return true;
                if ((shop.npcInteractions ?? []).some((ni) => ni.npcIds.includes(asNum))) return true;
            }
            return shop.name.toLowerCase().includes(needle)
                || String(shop.id).includes(needle)
                || String(shop.currency ?? "COINS").toLowerCase().includes(needle);
        });
    }, [currentScopeShops, shopFilter]);

    const selectedIndex = useMemo(
        () => (selectedUid ? draft.stock.findIndex((entry) => entry.uid === selectedUid) : -1),
        [draft.stock, selectedUid],
    );
    const selectedSlot = selectedIndex >= 0 ? draft.stock[selectedIndex] : null;
    const selectedMeta = selectedSlot ? itemMeta[selectedSlot.id] : undefined;

    const currencyInfo = useMemo(
        () => currencyInfoFor(draft.currency, doc.currencies),
        [doc.currencies, draft.currency],
    );

    const previewMessages = useMemo(
        () => formatShopPreviewMessages(draft, selectedSlot, selectedMeta, doc.currencies, quantityMode),
        [doc.currencies, draft, quantityMode, selectedMeta, selectedSlot],
    );

    const problems = useMemo(
        () => validateShopDraft(draft, doc.custom.shops, doc.regular.shops),
        [doc.custom.shops, doc.regular.shops, draft],
    );

    const currentSignature = useMemo(() => JSON.stringify(buildShopSavePayload(draft)), [draft]);
    const isDirty = draft.isNew || (savedSignature !== "" && currentSignature !== savedSignature);

    const stockedItemIds = useMemo(() => new Set(draft.stock.map((s) => s.id)), [draft.stock]);

    const updateSlot = useCallback((uid: string, patch: Partial<ShopStockDraft>) => {
        setDraft((prev) => ({
            ...prev,
            stock: prev.stock.map((entry) => (entry.uid === uid ? { ...entry, ...patch } : entry)),
        }));
    }, []);

    const addItemToShop = useCallback((itemId: number) => {
        if (!Number.isInteger(itemId) || itemId <= 0) return;
        const existing = draft.stock.find((entry) => entry.id === itemId);
        if (existing) {
            setSelectedUid(existing.uid);
            setCompanionTab("slot");
            setStatus(`Selected existing slot for ${itemMeta[itemId]?.name ?? `Item #${itemId}`}.`);
            return;
        }
        const parsedPrice = addDefaultPrice.trim() ? Number(addDefaultPrice.trim()) : null;
        const newSlot: ShopStockDraft = {
            uid: nextStockUid(itemId),
            id: itemId,
            amount: Math.max(0, Math.floor(addDefaultAmount)),
            restockTicks: null,
            price: parsedPrice !== null && Number.isInteger(parsedPrice) && parsedPrice > 0 ? parsedPrice : null,
        };
        setDraft((prev) => ({ ...prev, stock: [...prev.stock, newSlot] }));
        setSelectedUid(newSlot.uid);
        void lookupIds([itemId], []);
        setStatus(`Added ${itemMeta[itemId]?.name ?? `Item #${itemId}`} to shop.`);
    }, [addDefaultAmount, addDefaultPrice, draft.stock, itemMeta, lookupIds]);

    const removeSlot = useCallback((uid: string) => {
        setDraft((prev) => {
            const idx = prev.stock.findIndex((entry) => entry.uid === uid);
            const nextStock = prev.stock.filter((entry) => entry.uid !== uid);
            if (selectedUid === uid) {
                const fallback = nextStock[Math.min(idx, nextStock.length - 1)] ?? null;
                setSelectedUid(fallback?.uid ?? null);
            }
            return { ...prev, stock: nextStock };
        });
    }, [selectedUid]);

    const moveSlot = useCallback((fromIdx: number, toIdx: number) => {
        setDraft((prev) => {
            if (fromIdx < 0 || fromIdx >= prev.stock.length || toIdx < 0 || toIdx >= prev.stock.length || fromIdx === toIdx) {
                return prev;
            }
            const next = [...prev.stock];
            const [moved] = next.splice(fromIdx, 1);
            next.splice(toIdx, 0, moved);
            return { ...prev, stock: next };
        });
    }, []);

    const handleNewShop = useCallback((targetScope: ShopScope) => {
        const nextId = computeNextFreeShopId(targetScope, doc.custom.shops, doc.regular.shops);
        const blank = createBlankShopDraft(targetScope, nextId);
        setScope(targetScope);
        setDraft(blank);
        setSavedSignature("");
        setSelectedUid(null);
        setCompanionTab("add");
        setAddDefaultAmount(targetScope === "custom" ? INFINITE_STOCK_AMOUNT : 10);
        setStatus(`Created draft ${targetScope} shop #${nextId}. Add items and click Save Shop.`);
        setError(null);
    }, [doc.custom.shops, doc.regular.shops]);

    const handleDuplicate = useCallback((targetScope: ShopScope) => {
        const nextId = computeNextFreeShopId(targetScope, doc.custom.shops, doc.regular.shops);
        const copy = duplicateShopDraft(draft, targetScope, nextId);
        setScope(targetScope);
        setDraft(copy);
        setSavedSignature("");
        setSelectedUid(copy.stock[0]?.uid ?? null);
        setStatus(`Cloned into new ${targetScope} shop #${nextId}. Click Save Shop to write to ${targetScope === "custom" ? "custom-shops.json" : "shops.json"}.`);
        setError(null);
    }, [doc.custom.shops, doc.regular.shops, draft]);

    const handleRevert = useCallback(() => {
        if (draft.isNew) {
            const first = currentScopeShops[0];
            if (first) openShopRow(scope, first);
            return;
        }
        const match = currentScopeShops.find((row) => Number(row.id) === (draft.previousId ?? draft.id));
        if (match) {
            openShopRow(scope, match);
            setStatus(`Reverted changes to "${match.name}".`);
        }
    }, [currentScopeShops, draft.id, draft.isNew, draft.previousId, openShopRow, scope]);

    const handleSave = useCallback(async () => {
        if (problems.length > 0) {
            setError(problems[0]);
            return;
        }
        setSaving(true);
        setError(null);
        setStatus(null);
        try {
            const shopPayload = buildShopSavePayload(draft);
            const answer = await callAuthoring("/shops", {
                scope: draft.scope,
                revision: currentRevision || undefined,
                previousId: draft.isNew ? null : draft.previousId,
                shop: shopPayload,
            });
            setDoc((prev) => ({
                ...prev,
                [draft.scope]: { shops: answer.shops, revision: answer.revision },
                currencies: Array.isArray(answer.currencies) ? answer.currencies : prev.currencies,
            }));
            const savedRow: ShopJsonRow = answer.saved ?? shopPayload;
            const refreshed = hydrateShopDraft(draft.scope, savedRow);
            const prevSelectedItemId = selectedSlot?.id ?? null;
            setDraft(refreshed);
            setSavedSignature(JSON.stringify(buildShopSavePayload(refreshed)));
            if (prevSelectedItemId !== null) {
                const match = refreshed.stock.find((s) => s.id === prevSelectedItemId);
                setSelectedUid(match?.uid ?? refreshed.stock[0]?.uid ?? null);
            }
            const fileName = draft.scope === "custom" ? "custom-shops.json" : "shops.json";
            const reloadNote = typeof answer.reloadedCount === "number"
                ? ` Live server reloaded (${answer.reloadedCount} shops).`
                : "";
            setStatus(`Saved "${savedRow.name}" (#${savedRow.id}) to ${fileName}.${reloadNote}`);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setSaving(false);
        }
    }, [callAuthoring, currentRevision, draft, problems, selectedSlot?.id]);

    const handleDelete = useCallback(async () => {
        if (draft.isNew) {
            handleRevert();
            return;
        }
        const targetId = draft.previousId ?? draft.id;
        if (!window.confirm(`Delete "${draft.name}" (#${targetId}) from ${draft.scope === "custom" ? "custom-shops.json" : "shops.json"}?`)) {
            return;
        }
        setSaving(true);
        setError(null);
        try {
            const answer = await callAuthoring("/shops", {
                scope: draft.scope,
                revision: currentRevision || undefined,
                removeId: targetId,
            });
            const nextShops: ShopJsonRow[] = Array.isArray(answer.shops) ? answer.shops : [];
            setDoc((prev) => ({
                ...prev,
                [draft.scope]: { shops: nextShops, revision: answer.revision },
                currencies: Array.isArray(answer.currencies) ? answer.currencies : prev.currencies,
            }));
            if (nextShops[0]) {
                openShopRow(draft.scope, nextShops[0]);
            } else {
                handleNewShop(draft.scope);
            }
            setStatus(`Deleted shop #${targetId}.`);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setSaving(false);
        }
    }, [callAuthoring, currentRevision, draft, handleNewShop, handleRevert, openShopRow]);

    const handleMoveCustomShopOrder = useCallback(async (shopId: number, delta: -1 | 1) => {
        if (scope !== "custom" || !authoring) return;
        const list = doc.custom.shops;
        const idx = list.findIndex((s) => s.id === shopId);
        const nextIdx = idx + delta;
        if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return;
        const ids = list.map((s) => s.id);
        const [moved] = ids.splice(idx, 1);
        ids.splice(nextIdx, 0, moved);
        setSaving(true);
        setError(null);
        try {
            const answer = await callAuthoring("/shops", {
                scope: "custom",
                revision: doc.custom.revision || undefined,
                order: ids,
            });
            setDoc((prev) => ({
                ...prev,
                custom: { shops: answer.shops, revision: answer.revision },
            }));
            setStatus("Updated custom shop order for ::shops.");
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setSaving(false);
        }
    }, [authoring, callAuthoring, doc.custom.revision, doc.custom.shops, scope]);

    const addKeeperNpc = useCallback((npcId: number, optionSlot: number) => {
        if (!Number.isInteger(npcId) || npcId < 0) return;
        setDraft((prev) => {
            const existingGroup = prev.npcInteractions.find((g) => g.optionSlot === optionSlot);
            if (existingGroup) {
                if (existingGroup.npcIds.includes(npcId)) return prev;
                return {
                    ...prev,
                    npcInteractions: prev.npcInteractions.map((g) => (
                        g.optionSlot === optionSlot ? { ...g, npcIds: [...g.npcIds, npcId] } : g
                    )),
                };
            }
            return {
                ...prev,
                npcInteractions: [...prev.npcInteractions, { npcIds: [npcId], optionSlot }],
            };
        });
        void lookupIds([], [npcId]);
    }, [lookupIds]);

    const removeKeeperNpc = useCallback((optionSlot: number, npcId: number) => {
        setDraft((prev) => ({
            ...prev,
            npcInteractions: prev.npcInteractions
                .map((g) => (g.optionSlot === optionSlot ? { ...g, npcIds: g.npcIds.filter((id) => id !== npcId) } : g))
                .filter((g) => g.npcIds.length > 0),
        }));
    }, []);

    const filteredCustomItems = useMemo(() => {
        const q = itemSearch.trim().toLowerCase();
        if (!q) return customItems;
        return customItems.filter((item) => item.name.toLowerCase().includes(q) || String(item.id).includes(q));
    }, [customItems, itemSearch]);

    const catalogDisplayItems = useMemo(() => {
        if (catalogFilter === "custom") {
            return filteredCustomItems.map((item) => ({
                id: item.id,
                name: item.name,
                custom: true,
                value: item.value,
            }));
        }
        return itemSearchHits.map((hit) => ({
            id: hit.id,
            name: itemMeta[hit.id]?.name ?? hit.name ?? `Item #${hit.id}`,
            custom: Boolean(hit.custom || hit.id >= 50000),
            value: itemMeta[hit.id]?.value ?? 0,
        }));
    }, [catalogFilter, filteredCustomItems, itemMeta, itemSearchHits]);

    const emptyFillerCount = Math.max(0, MIN_VISIBLE_SLOTS - draft.stock.length - 1);

    const sidebarContent = (
        <div className="shop-editor-sidebar" aria-label="Shop directory">
            <div className="cache-editor-section-heading">
                <span className="cache-editor-eyebrow">SHOPS</span>
                <strong>Shop Editor</strong>
                <span>Edit custom shops (::shops) and regular OSRS shops visually.</span>
            </div>

            <div className="maker-scope-toggle" role="tablist" aria-label="Shop type">
                <button
                    type="button"
                    role="tab"
                    aria-selected={scope === "custom"}
                    className={`maker-scope-btn ${scope === "custom" ? "is-active" : ""}`}
                    onClick={() => {
                        setScope("custom");
                        if (draft.scope !== "custom" && doc.custom.shops[0]) {
                            openShopRow("custom", doc.custom.shops[0]);
                        }
                    }}
                >
                    Custom ({doc.custom.shops.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={scope === "regular"}
                    className={`maker-scope-btn ${scope === "regular" ? "is-active" : ""}`}
                    onClick={() => {
                        setScope("regular");
                        if (draft.scope !== "regular" && doc.regular.shops[0]) {
                            openShopRow("regular", doc.regular.shops[0]);
                        }
                    }}
                >
                    Regular ({doc.regular.shops.length})
                </button>
            </div>

            <div className="cache-editor-control-group">
                <div className="cache-editor-inline-control">
                    <input
                        type="search"
                        aria-label="Search shops"
                        className="shop-editor-input"
                        placeholder={scope === "custom" ? "Filter custom shops…" : "Search name, #id, item or NPC…"}
                        value={shopFilter}
                        onChange={(event) => setShopFilter(event.target.value)}
                    />
                    <button
                        type="button"
                        className="cache-editor-create-button shop-new-btn"
                        onClick={() => handleNewShop(scope)}
                        title={`Create a new ${scope} shop`}
                    >
                        + New
                    </button>
                </div>
            </div>

            <div className="cache-editor-list-heading">
                {scope === "custom" ? "custom-shops.json" : "shops.json"}
                <span>{filteredShops.length}</span>
            </div>

            <div className="shop-directory-list" role="listbox" aria-label="Shop list">
                {loading ? <div className="cache-editor-empty-list">Loading shops…</div> : null}
                {!loading && filteredShops.map((shop, idx) => {
                    const isActive = !draft.isNew && draft.scope === scope && (draft.previousId ?? draft.id) === shop.id;
                    const iconId = shop.icon ?? shop.originalStock?.[0]?.id ?? 995;
                    const curr = normalizeCurrencyKey(shop.currency);
                    return (
                        <div
                            key={`${scope}:${shop.id}`}
                            className={`shop-directory-row ${isActive ? "is-selected" : ""}`}
                        >
                            <button
                                type="button"
                                role="option"
                                aria-selected={isActive}
                                className="shop-directory-row-btn"
                                onClick={() => openShopRow(scope, shop)}
                            >
                                <ItemIcon
                                    client={client}
                                    clientReady={clientReady}
                                    itemId={iconId}
                                    refreshKey={customIconRevision}
                                    size={24}
                                />
                                <span className="shop-directory-row-info">
                                    <span className="shop-directory-row-name">{shop.name}</span>
                                    <span className="shop-directory-row-meta">
                                        #{shop.id} · {(shop.originalStock ?? []).length} items
                                        {curr !== "COINS" ? ` · ${curr}` : ""}
                                    </span>
                                </span>
                            </button>
                            {scope === "custom" && !shopFilter.trim() && authoring ? (
                                <span className="shop-order-controls">
                                    <button
                                        type="button"
                                        aria-label={`Move ${shop.name} up`}
                                        disabled={idx === 0 || saving}
                                        onClick={() => void handleMoveCustomShopOrder(shop.id, -1)}
                                    >▲</button>
                                    <button
                                        type="button"
                                        aria-label={`Move ${shop.name} down`}
                                        disabled={idx === filteredShops.length - 1 || saving}
                                        onClick={() => void handleMoveCustomShopOrder(shop.id, 1)}
                                    >▼</button>
                                </span>
                            ) : null}
                        </div>
                    );
                })}
                {!loading && filteredShops.length === 0 ? (
                    <div className="cache-editor-empty-list">No matching shops.</div>
                ) : null}
            </div>
        </div>
    );

    const contextSlot = contextMenu ? draft.stock.find((s) => s.uid === contextMenu.slotUid) ?? null : null;

    return (
        <div className="shop-editor-workspace">
            {sidebarHost ? createPortal(sidebarContent, sidebarHost) : null}

            {/* Top editor toolbar */}
            <div className="shop-editor-topbar">
                <div className="shop-editor-topbar-title">
                    <span className="cache-editor-eyebrow">
                        {draft.scope === "custom" ? "CUSTOM SHOP · custom-shops.json" : "REGULAR SHOP · shops.json"}
                    </span>
                    <div className="shop-editor-topbar-name-row">
                        <strong>{draft.name || "Untitled Shop"}</strong>
                        <span className="cache-editor-mono shop-id-chip">#{draft.id}</span>
                        {draft.isNew ? <span className="shop-badge is-new">New</span> : null}
                        {isDirty ? <span className="shop-badge is-dirty">Unsaved</span> : null}
                        {draft.generalStore ? <span className="shop-badge is-general">General Store</span> : null}
                        {draft.buysNothing ? <span className="shop-badge is-sell-only">Sell-Only</span> : null}
                    </div>
                </div>

                <div className="shop-editor-topbar-actions">
                    {draft.scope === "regular" ? (
                        <button
                            type="button"
                            className="cache-editor-secondary-button"
                            onClick={() => handleDuplicate("custom")}
                            title="Copy this regular shop into a new Custom Shop"
                        >
                            Clone to Custom
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="cache-editor-secondary-button"
                            onClick={() => handleDuplicate("custom")}
                        >
                            Duplicate
                        </button>
                    )}
                    {isDirty ? (
                        <button type="button" className="cache-editor-secondary-button" onClick={handleRevert}>
                            Revert
                        </button>
                    ) : null}
                    {!draft.isNew ? (
                        <button
                            type="button"
                            className="cache-editor-secondary-button shop-delete-btn"
                            disabled={!authoring || saving}
                            onClick={() => void handleDelete()}
                        >
                            Delete
                        </button>
                    ) : null}
                    <button
                        type="button"
                        className="cache-editor-save-button"
                        disabled={!authoring || saving || problems.length > 0}
                        onClick={() => void handleSave()}
                    >
                        {saving ? "Saving…" : `Save ${draft.scope === "custom" ? "Custom" : "Regular"} Shop`}
                    </button>
                </div>
            </div>

            {/* Status / validation banner */}
            {error || status || problems.length > 0 ? (
                <div className={`shop-editor-banner ${error || problems.length > 0 ? "is-error" : "is-ok"}`} role="status">
                    {error ?? (problems.length > 0 ? problems[0] : status)}
                </div>
            ) : null}

            {/* Main visual stage: Authentic OSRS Shop Window + Companion Side Panel */}
            <div className="shop-editor-stage">
                <div className="osrs-shop-column">
                    {/* View toggles above the shop frame */}
                    <div className="osrs-stage-toolbar">
                        <span className="osrs-stage-hint">
                            Click any slot to edit · Drag slots to reorder · Right-click for OSRS options
                        </span>
                        <div className="osrs-stage-toggles">
                            {draft.scope === "custom" ? (
                                <label className="osrs-mini-toggle">
                                    <input
                                        type="checkbox"
                                        checked={showCustomRail}
                                        onChange={(e) => setShowCustomRail(e.target.checked)}
                                    />
                                    <span>::shops Sidebar</span>
                                </label>
                            ) : null}
                            <label className="osrs-mini-toggle">
                                <input
                                    type="checkbox"
                                    checked={showPriceTags}
                                    onChange={(e) => setShowPriceTags(e.target.checked)}
                                />
                                <span>Price Tags</span>
                            </label>
                        </div>
                    </div>

                    {/* The Authentic In-Game OSRS Shop Interface */}
                    <div className={`osrs-shop-shell ${draft.scope === "custom" && showCustomRail ? "has-custom-rail" : ""}`}>
                        {/* Authentic ::shops Left Sidebar (matches CustomShops.plugin.js!) */}
                        {draft.scope === "custom" && showCustomRail ? (
                            <aside className="osrs-custom-rail" aria-label="In-game ::shops sidebar preview">
                                <div className="osrs-custom-rail-title">Custom shops</div>
                                <div className="osrs-custom-rail-list">
                                    {doc.custom.shops.map((shop) => {
                                        const active = !draft.isNew && (draft.previousId ?? draft.id) === shop.id;
                                        const displayIcon = active ? (draft.icon ?? shop.icon ?? 995) : (shop.icon ?? shop.originalStock?.[0]?.id ?? 995);
                                        const displayName = active ? (draft.name || shop.name) : shop.name;
                                        return (
                                            <button
                                                key={shop.id}
                                                type="button"
                                                className={`osrs-custom-rail-row ${active ? "is-active" : ""}`}
                                                onClick={() => openShopRow("custom", shop)}
                                                title={`${displayName} (#${shop.id})`}
                                            >
                                                <ItemIcon
                                                    client={client}
                                                    clientReady={clientReady}
                                                    itemId={displayIcon}
                                                    refreshKey={customIconRevision}
                                                    size={20}
                                                />
                                                <span>{displayName}</span>
                                            </button>
                                        );
                                    })}
                                    {draft.isNew ? (
                                        <div className="osrs-custom-rail-row is-active">
                                            <ItemIcon
                                                client={client}
                                                clientReady={clientReady}
                                                itemId={draft.icon ?? draft.stock[0]?.id ?? 995}
                                                refreshKey={customIconRevision}
                                                size={20}
                                            />
                                            <span>{draft.name || "New Custom Shop"}</span>
                                        </div>
                                    ) : null}
                                </div>
                                <button
                                    type="button"
                                    className="osrs-custom-rail-noted"
                                    onClick={() => setBuyNotedPreview((v) => !v)}
                                    title="In-game ::shops Buy Noted toggle preview"
                                >
                                    Buy noted:{" "}
                                    <span className={buyNotedPreview ? "is-on" : "is-off"}>
                                        {buyNotedPreview ? "On" : "Off"}
                                    </span>
                                </button>
                            </aside>
                        ) : null}

                        {/* OSRS Widget 300 Main Shop Window */}
                        <section className="osrs-shop-window" aria-label={`Shop interface: ${shopDisplayTitle(draft.name)}`}>
                            <header className="osrs-shop-titlebar">
                                <div className="osrs-shop-currency-pill" title={`Currency: ${currencyInfo.name} (${currencyInfo.key})`}>
                                    {currencyInfo.itemId ? (
                                        <ItemIcon
                                            client={client}
                                            clientReady={clientReady}
                                            itemId={currencyInfo.itemId}
                                            refreshKey={customIconRevision}
                                            size={20}
                                        />
                                    ) : (
                                        <span className="osrs-currency-star" aria-hidden="true">★</span>
                                    )}
                                    <span>{currencyInfo.name}</span>
                                </div>

                                <div className="osrs-shop-title-center">
                                    {inlineEditingTitle ? (
                                        <input
                                            type="text"
                                            className="osrs-shop-title-input"
                                            aria-label="Inline shop title"
                                            autoFocus
                                            value={draft.name}
                                            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                                            onBlur={() => setInlineEditingTitle(false)}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter" || e.key === "Escape") setInlineEditingTitle(false);
                                            }}
                                        />
                                    ) : (
                                        <button
                                            type="button"
                                            className="osrs-shop-title-btn"
                                            title="Click to rename shop"
                                            onClick={() => setInlineEditingTitle(true)}
                                        >
                                            {shopDisplayTitle(draft.name)}
                                        </button>
                                    )}
                                </div>

                                <div className="osrs-shop-titlebar-right">
                                    <span className="osrs-shop-slot-count">{draft.stock.length} items</span>
                                    <button
                                        type="button"
                                        className="osrs-shop-close-btn"
                                        title="Clear slot selection"
                                        aria-label="Clear slot selection"
                                        onClick={() => setSelectedUid(null)}
                                    >
                                        ✕
                                    </button>
                                </div>
                            </header>

                            <div className="osrs-shop-divider" />

                            {/* 8-Column Authentic OSRS Shop Stock Grid */}
                            <div className="osrs-shop-grid-viewport">
                                <div className="osrs-shop-grid" role="grid" aria-label="Shop stock grid">
                                    {draft.stock.map((slot, index) => {
                                        const meta = itemMeta[slot.id];
                                        const stack = formatOsrsStack(slot.amount);
                                        const buyPrice = computeShopBuyPrice(draft, slot, meta, 0);
                                        const isSelected = slot.uid === selectedUid;
                                        const isDropTarget = dropIndex === index && dragIndex !== null && dragIndex !== index;
                                        const hasCustomPrice = slot.price !== null && slot.price > 0;
                                        const tooltip = [
                                            `${meta?.name ?? `Item #${slot.id}`} (#${slot.id})`,
                                            `Stock: ${stack.title}`,
                                            `Buy: ${formatCurrencyAmount(buyPrice, currencyInfo)}${hasCustomPrice ? " (custom price)" : ""}`,
                                            slot.restockTicks ? `Restock: ${formatTicksDuration(slot.restockTicks)}` : null,
                                        ].filter(Boolean).join("\n");

                                        return (
                                            <button
                                                key={slot.uid}
                                                type="button"
                                                role="gridcell"
                                                draggable
                                                aria-selected={isSelected}
                                                aria-label={`${meta?.name ?? `Item #${slot.id}`}, stock ${stack.title}`}
                                                title={tooltip}
                                                className={[
                                                    "osrs-shop-slot",
                                                    isSelected ? "is-selected" : "",
                                                    slot.amount <= 0 ? "is-empty-stock" : "",
                                                    isDropTarget ? "is-drop-target" : "",
                                                    dragIndex === index ? "is-dragging" : "",
                                                ].filter(Boolean).join(" ")}
                                                onClick={() => {
                                                    setSelectedUid(slot.uid);
                                                    setCompanionTab("slot");
                                                }}
                                                onContextMenu={(event) => {
                                                    event.preventDefault();
                                                    setSelectedUid(slot.uid);
                                                    setContextMenu({
                                                        x: event.clientX,
                                                        y: event.clientY,
                                                        slotUid: slot.uid,
                                                        slotIndex: index,
                                                    });
                                                }}
                                                onDragStart={(event) => {
                                                    setDragIndex(index);
                                                    event.dataTransfer.effectAllowed = "move";
                                                    event.dataTransfer.setData("text/plain", String(index));
                                                }}
                                                onDragOver={(event) => {
                                                    event.preventDefault();
                                                    if (dropIndex !== index) setDropIndex(index);
                                                }}
                                                onDragLeave={() => {
                                                    if (dropIndex === index) setDropIndex(null);
                                                }}
                                                onDrop={(event) => {
                                                    event.preventDefault();
                                                    if (dragIndex !== null && dragIndex !== index) {
                                                        moveSlot(dragIndex, index);
                                                    }
                                                    setDragIndex(null);
                                                    setDropIndex(null);
                                                }}
                                                onDragEnd={() => {
                                                    setDragIndex(null);
                                                    setDropIndex(null);
                                                }}
                                            >
                                                <span className={`osrs-slot-qty is-${stack.tone}`}>{stack.text}</span>
                                                <ItemIcon
                                                    client={client}
                                                    clientReady={clientReady}
                                                    itemId={slot.id}
                                                    refreshKey={customIconRevision}
                                                    size={36}
                                                />
                                                {showPriceTags ? (
                                                    <span className={`osrs-slot-price ${hasCustomPrice ? "is-override" : ""}`}>
                                                        {hasCustomPrice ? "★" : ""}{formatCompactPrice(buyPrice)}
                                                    </span>
                                                ) : null}
                                            </button>
                                        );
                                    })}

                                    {/* Interactive "+ Add Item" slot right inside the shop grid */}
                                    <button
                                        type="button"
                                        className="osrs-shop-slot osrs-shop-slot-add"
                                        title="Add an item to this shop"
                                        aria-label="Add item to shop"
                                        onClick={() => setCompanionTab("add")}
                                    >
                                        <span className="osrs-slot-add-plus">+</span>
                                        <span className="osrs-slot-add-label">Add</span>
                                    </button>

                                    {/* Empty recessed OSRS shop slots to maintain the classic 8x5 shop silhouette */}
                                    {Array.from({ length: emptyFillerCount }, (_, idx) => (
                                        <div key={`empty-${idx}`} className="osrs-shop-slot is-blank" aria-hidden="true" />
                                    ))}
                                </div>
                            </div>

                            <div className="osrs-shop-divider" />

                            {/* Classic OSRS Widget 300 Bottom Quantity Bar */}
                            <footer className="osrs-shop-footer">
                                <div className="osrs-quantity-group" role="group" aria-label="Default buy quantity preview">
                                    <span className="osrs-quantity-label">Default quantity:</span>
                                    {QUANTITY_MODES.map(({ mode, label }) => (
                                        <button
                                            key={mode}
                                            type="button"
                                            className={`osrs-stone-btn ${quantityMode === mode ? "is-active" : ""}`}
                                            aria-pressed={quantityMode === mode}
                                            onClick={() => setQuantityMode(mode)}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                                <div className="osrs-footer-quick-actions">
                                    {draft.scope === "custom" && draft.stock.length > 0 ? (
                                        <button
                                            type="button"
                                            className="osrs-stone-btn"
                                            title="Set every item in this shop to infinite stock (2,000,000,000)"
                                            onClick={() => {
                                                setDraft((prev) => ({
                                                    ...prev,
                                                    stock: prev.stock.map((s) => ({ ...s, amount: INFINITE_STOCK_AMOUNT })),
                                                }));
                                                setStatus("Set all items to infinite stock (2B).");
                                            }}
                                        >
                                            All ∞
                                        </button>
                                    ) : null}
                                </div>
                            </footer>
                        </section>
                    </div>

                    {/* Authentic OSRS Chatbox Value / Price Simulator */}
                    <div className="osrs-shop-chatbox" aria-live="polite">
                        <div className="osrs-chatbox-row is-buy">
                            <span className="osrs-chatbox-tag">Buy</span>
                            <span>{previewMessages.buyLine}</span>
                        </div>
                        <div className="osrs-chatbox-row is-sell">
                            <span className="osrs-chatbox-tag">Sell</span>
                            <span>{previewMessages.sellLine}</span>
                        </div>
                    </div>
                </div>

                {/* Right Companion Panel — Styled like the OSRS Side Inventory Panel (Widget 301) */}
                <aside className="osrs-shop-companion" aria-label="Shop inspector and item picker">
                    <div className="osrs-companion-tabs" role="tablist" aria-label="Shop editor panels">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={companionTab === "slot"}
                            className={`osrs-companion-tab ${companionTab === "slot" ? "is-active" : ""}`}
                            onClick={() => setCompanionTab("slot")}
                        >
                            Slot
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={companionTab === "add"}
                            className={`osrs-companion-tab ${companionTab === "add" ? "is-active" : ""}`}
                            onClick={() => setCompanionTab("add")}
                        >
                            + Add Items
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={companionTab === "settings"}
                            className={`osrs-companion-tab ${companionTab === "settings" ? "is-active" : ""}`}
                            onClick={() => setCompanionTab("settings")}
                        >
                            Shop Info
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={companionTab === "keepers"}
                            className={`osrs-companion-tab ${companionTab === "keepers" ? "is-active" : ""}`}
                            onClick={() => setCompanionTab("keepers")}
                        >
                            Keepers ({draft.npcInteractions.reduce((acc, g) => acc + g.npcIds.length, 0)})
                        </button>
                    </div>

                    <div className="osrs-companion-body">
                        {/* TAB 1: Selected Slot Inspector */}
                        {companionTab === "slot" ? (
                            selectedSlot ? (
                                <div className="shop-inspector-panel">
                                    <div className="shop-selected-card">
                                        <div className="shop-selected-icon-frame">
                                            <ItemIcon
                                                client={client}
                                                clientReady={clientReady}
                                                itemId={selectedSlot.id}
                                                refreshKey={customIconRevision}
                                                size={42}
                                            />
                                        </div>
                                        <div className="shop-selected-meta">
                                            <strong>{selectedMeta?.name ?? `Item #${selectedSlot.id}`}</strong>
                                            <span className="cache-editor-mono">
                                                ID #{selectedSlot.id} · Slot {selectedIndex + 1} of {draft.stock.length}
                                            </span>
                                            <span className="shop-selected-base-val">
                                                Base value: {(selectedMeta?.value ?? 0).toLocaleString()} gp
                                                {selectedMeta?.custom ? " · Custom item" : ""}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="shop-field-group">
                                        <label htmlFor="shop-slot-amount">Stock Quantity</label>
                                        <input
                                            id="shop-slot-amount"
                                            type="number"
                                            min={0}
                                            max={2147483647}
                                            className="shop-editor-input"
                                            value={selectedSlot.amount}
                                            onChange={(e) => {
                                                const n = Math.max(0, Math.min(2147483647, Math.floor(Number(e.target.value) || 0)));
                                                updateSlot(selectedSlot.uid, { amount: n });
                                            }}
                                        />
                                        <div className="shop-chip-row">
                                            {STOCK_QUICK_PRESETS.map((preset) => (
                                                <button
                                                    key={preset.label}
                                                    type="button"
                                                    className={`shop-chip-btn ${selectedSlot.amount === preset.amount ? "is-active" : ""}`}
                                                    onClick={() => updateSlot(selectedSlot.uid, { amount: preset.amount })}
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="shop-field-group">
                                        <label htmlFor="shop-slot-price">
                                            Custom Price Override ({currencyInfo.name})
                                        </label>
                                        <div className="cache-editor-inline-control">
                                            <input
                                                id="shop-slot-price"
                                                type="number"
                                                min={1}
                                                max={2147483647}
                                                className="shop-editor-input"
                                                placeholder="Auto (item value / shop rate)"
                                                value={selectedSlot.price ?? ""}
                                                onChange={(e) => {
                                                    const raw = e.target.value.trim();
                                                    const num = raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 0));
                                                    updateSlot(selectedSlot.uid, { price: num });
                                                }}
                                            />
                                            {selectedSlot.price !== null ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => updateSlot(selectedSlot.uid, { price: null })}
                                                >
                                                    Auto
                                                </button>
                                            ) : null}
                                        </div>
                                        <div className="shop-price-summary-grid">
                                            <div>
                                                <span>Player Buys</span>
                                                <strong>{formatCurrencyAmount(computeShopBuyPrice(draft, selectedSlot, selectedMeta, 0), currencyInfo)}</strong>
                                            </div>
                                            <div>
                                                <span>Shop Pays</span>
                                                <strong>
                                                    {(() => {
                                                        const sell = computeShopSellPrice(draft, selectedSlot, selectedMeta);
                                                        return sell === null ? "N/A" : formatCurrencyAmount(sell, currencyInfo);
                                                    })()}
                                                </strong>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="shop-field-group">
                                        <label htmlFor="shop-slot-restock">Restock Ticks (optional)</label>
                                        <div className="cache-editor-inline-control">
                                            <input
                                                id="shop-slot-restock"
                                                type="number"
                                                min={1}
                                                max={1000000}
                                                className="shop-editor-input"
                                                placeholder="Shop default"
                                                value={selectedSlot.restockTicks ?? ""}
                                                onChange={(e) => {
                                                    const raw = e.target.value.trim();
                                                    const num = raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 0));
                                                    updateSlot(selectedSlot.uid, { restockTicks: num });
                                                }}
                                            />
                                            {selectedSlot.restockTicks !== null ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => updateSlot(selectedSlot.uid, { restockTicks: null })}
                                                >
                                                    Default
                                                </button>
                                            ) : null}
                                        </div>
                                        <span className="cache-editor-help">
                                            {formatTicksDuration(selectedSlot.restockTicks ?? draft.defaultRestockTicks)} per 1 item restocked.
                                        </span>
                                    </div>

                                    <div className="shop-slot-actions">
                                        <div className="shop-slot-move-row">
                                            <button type="button" className="cache-editor-secondary-button" disabled={selectedIndex <= 0} onClick={() => moveSlot(selectedIndex, 0)}>⇤ First</button>
                                            <button type="button" className="cache-editor-secondary-button" disabled={selectedIndex <= 0} onClick={() => moveSlot(selectedIndex, selectedIndex - 1)}>◀ Left</button>
                                            <button type="button" className="cache-editor-secondary-button" disabled={selectedIndex >= draft.stock.length - 1} onClick={() => moveSlot(selectedIndex, selectedIndex + 1)}>Right ▶</button>
                                            <button type="button" className="cache-editor-secondary-button" disabled={selectedIndex >= draft.stock.length - 1} onClick={() => moveSlot(selectedIndex, draft.stock.length - 1)}>Last ⇥</button>
                                        </div>
                                        <button
                                            type="button"
                                            className="cache-editor-secondary-button shop-delete-btn"
                                            onClick={() => removeSlot(selectedSlot.uid)}
                                        >
                                            Remove from Shop
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <div className="shop-empty-inspector">
                                    <p>Select any item inside the OSRS shop window to adjust its stock, custom price, restock timer, or position.</p>
                                    <button
                                        type="button"
                                        className="cache-editor-create-button"
                                        onClick={() => setCompanionTab("add")}
                                    >
                                        + Browse Items to Add
                                    </button>
                                </div>
                            )
                        ) : null}

                        {/* TAB 2: Add Items (OSRS Inventory-style Item Picker) */}
                        {companionTab === "add" ? (
                            <div className="shop-add-panel">
                                <div className="shop-add-defaults">
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-add-amount">Default Stock</label>
                                        <input
                                            id="shop-add-amount"
                                            type="number"
                                            min={0}
                                            max={2147483647}
                                            className="shop-editor-input"
                                            value={addDefaultAmount}
                                            onChange={(e) => setAddDefaultAmount(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                                        />
                                    </div>
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-add-price">Default Price</label>
                                        <input
                                            id="shop-add-price"
                                            type="number"
                                            min={1}
                                            className="shop-editor-input"
                                            placeholder="Auto"
                                            value={addDefaultPrice}
                                            onChange={(e) => setAddDefaultPrice(e.target.value)}
                                        />
                                    </div>
                                </div>

                                <div className="maker-scope-toggle">
                                    <button
                                        type="button"
                                        className={`maker-scope-btn ${catalogFilter === "all" ? "is-active" : ""}`}
                                        onClick={() => setCatalogFilter("all")}
                                    >
                                        All Items
                                    </button>
                                    <button
                                        type="button"
                                        className={`maker-scope-btn ${catalogFilter === "custom" ? "is-active" : ""}`}
                                        onClick={() => setCatalogFilter("custom")}
                                    >
                                        Custom Items ({customItems.length})
                                    </button>
                                </div>

                                <div className="shop-field-group">
                                    <input
                                        type="search"
                                        aria-label="Search items to add to shop"
                                        className="shop-editor-input"
                                        placeholder={catalogFilter === "custom" ? "Filter custom items…" : "Search item name or ID, e.g. Abyssal whip…"}
                                        value={itemSearch}
                                        onChange={(e) => setItemSearch(e.target.value)}
                                    />
                                </div>

                                {/* 4-column OSRS Inventory-style clickable item shelf */}
                                <div className="osrs-inventory-shelf" aria-label="Matching items">
                                    {itemSearchBusy ? <div className="cache-editor-empty-list">Searching items…</div> : null}
                                    {!itemSearchBusy && catalogDisplayItems.length > 0 ? (
                                        <div className="osrs-inventory-grid">
                                            {catalogDisplayItems.map((item) => {
                                                const inShop = stockedItemIds.has(item.id);
                                                return (
                                                    <button
                                                        key={item.id}
                                                        type="button"
                                                        className={`osrs-inv-tile ${inShop ? "is-in-shop" : ""}`}
                                                        title={`${item.name} (#${item.id}) · Base ${item.value.toLocaleString()} gp${inShop ? " (already in shop — click to select)" : " — click to stock in shop"}`}
                                                        onClick={() => addItemToShop(item.id)}
                                                    >
                                                        <ItemIcon
                                                            client={client}
                                                            clientReady={clientReady}
                                                            itemId={item.id}
                                                            refreshKey={customIconRevision}
                                                            size={32}
                                                        />
                                                        <span className="osrs-inv-tile-name">{item.name}</span>
                                                        {inShop ? <span className="osrs-inv-tile-check">In shop</span> : null}
                                                        {item.custom ? <span className="osrs-inv-tile-custom">C</span> : null}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ) : null}
                                    {!itemSearchBusy && catalogDisplayItems.length === 0 ? (
                                        <div className="cache-editor-empty-list">
                                            {catalogFilter === "custom"
                                                ? "No custom items match. Create items in Item Maker first."
                                                : itemSearch.trim()
                                                    ? "No items matched your search."
                                                    : "Type an item name or ID above, then click any item tile to stock it in the shop."}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="shop-manual-add">
                                    <label htmlFor="shop-manual-item-id">Quick Add by Item ID</label>
                                    <div className="cache-editor-inline-control">
                                        <input
                                            id="shop-manual-item-id"
                                            type="number"
                                            min={1}
                                            className="shop-editor-input"
                                            placeholder="e.g. 4151"
                                            value={manualAddId}
                                            onChange={(e) => setManualAddId(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter") {
                                                    const id = Number(manualAddId);
                                                    if (Number.isInteger(id) && id > 0) {
                                                        addItemToShop(id);
                                                        setManualAddId("");
                                                    }
                                                }
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="cache-editor-create-button"
                                            onClick={() => {
                                                const id = Number(manualAddId);
                                                if (Number.isInteger(id) && id > 0) {
                                                    addItemToShop(id);
                                                    setManualAddId("");
                                                }
                                            }}
                                        >
                                            Add #
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ) : null}

                        {/* TAB 3: Shop Info & Pricing Policy */}
                        {companionTab === "settings" ? (
                            <div className="shop-settings-panel">
                                <div className="shop-field-row-2">
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-setting-name">Shop Name</label>
                                        <input
                                            id="shop-setting-name"
                                            type="text"
                                            className="shop-editor-input"
                                            value={draft.name}
                                            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                                        />
                                    </div>
                                    <div className="shop-field-group shop-field-id">
                                        <label htmlFor="shop-setting-id">Shop ID</label>
                                        <input
                                            id="shop-setting-id"
                                            type="number"
                                            min={0}
                                            max={999999}
                                            className="shop-editor-input"
                                            value={draft.id}
                                            onChange={(e) => setDraft((prev) => ({ ...prev, id: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))}
                                        />
                                    </div>
                                </div>

                                {draft.scope === "custom" ? (
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-setting-icon">::shops Sidebar Icon (Item ID)</label>
                                        <div className="shop-icon-picker-row">
                                            <div className="shop-icon-preview-box">
                                                <ItemIcon
                                                    client={client}
                                                    clientReady={clientReady}
                                                    itemId={draft.icon ?? 995}
                                                    refreshKey={customIconRevision}
                                                    size={28}
                                                />
                                            </div>
                                            <input
                                                id="shop-setting-icon"
                                                type="number"
                                                min={1}
                                                className="shop-editor-input"
                                                placeholder="Item ID"
                                                value={draft.icon ?? ""}
                                                onChange={(e) => {
                                                    const raw = e.target.value.trim();
                                                    setDraft((prev) => ({ ...prev, icon: raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 0)) }));
                                                }}
                                            />
                                        </div>
                                        <input
                                            type="search"
                                            className="shop-editor-input"
                                            placeholder="Search item for shop icon…"
                                            value={iconSearch}
                                            onChange={(e) => setIconSearch(e.target.value)}
                                        />
                                        {iconHits.length > 0 ? (
                                            <div className="shop-mini-search-results">
                                                {iconHits.slice(0, 8).map((hit) => (
                                                    <button
                                                        key={hit.id}
                                                        type="button"
                                                        className="shop-mini-hit"
                                                        onClick={() => {
                                                            setDraft((prev) => ({ ...prev, icon: hit.id }));
                                                            setIconSearch("");
                                                            setIconHits([]);
                                                        }}
                                                    >
                                                        <ItemIcon client={client} clientReady={clientReady} itemId={hit.id} refreshKey={customIconRevision} size={20} />
                                                        <span>{hit.name ?? `Item #${hit.id}`}</span>
                                                        <span className="cache-editor-mono">#{hit.id}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        ) : null}
                                    </div>
                                ) : null}

                                <div className="shop-field-group">
                                    <label htmlFor="shop-setting-currency">Currency</label>
                                    <select
                                        id="shop-setting-currency"
                                        className="shop-editor-input"
                                        value={doc.currencies.some((c) => c.key === draft.currency) ? draft.currency : "__CUSTOM__"}
                                        onChange={(e) => {
                                            if (e.target.value !== "__CUSTOM__") {
                                                setDraft((prev) => ({ ...prev, currency: e.target.value }));
                                            }
                                        }}
                                    >
                                        {doc.currencies.map((c) => (
                                            <option key={c.key} value={c.key}>
                                                {c.name} ({c.key})
                                            </option>
                                        ))}
                                        {!doc.currencies.some((c) => c.key === draft.currency) ? (
                                            <option value="__CUSTOM__">Custom: {draft.currency}</option>
                                        ) : null}
                                    </select>
                                    <input
                                        type="text"
                                        aria-label="Custom currency key"
                                        className="shop-editor-input"
                                        placeholder="Or type currency key (e.g. COINS, BLOOD_MONEY)"
                                        value={draft.currency}
                                        onChange={(e) => setDraft((prev) => ({ ...prev, currency: e.target.value.toUpperCase() }))}
                                    />
                                </div>

                                <div className="shop-checkbox-list">
                                    <label className="shop-checkbox-item">
                                        <input
                                            type="checkbox"
                                            checked={draft.generalStore}
                                            onChange={(e) => setDraft((prev) => ({ ...prev, generalStore: e.target.checked }))}
                                        />
                                        <span><strong>General Store</strong> — accepts any tradeable item from players</span>
                                    </label>
                                    <label className="shop-checkbox-item">
                                        <input
                                            type="checkbox"
                                            checked={draft.buysNothing}
                                            onChange={(e) => setDraft((prev) => ({ ...prev, buysNothing: e.target.checked }))}
                                        />
                                        <span><strong>Buys Nothing</strong> — players cannot sell items to this shop</span>
                                    </label>
                                    {draft.scope === "custom" ? (
                                        <label className="shop-checkbox-item">
                                            <input
                                                type="checkbox"
                                                checked={draft.requiresPresets}
                                                onChange={(e) => setDraft((prev) => ({ ...prev, requiresPresets: e.target.checked }))}
                                            />
                                            <span><strong>Requires Presets</strong> — uses preset-mode currency & prices (e.g. PK Blood Money)</span>
                                        </label>
                                    ) : null}
                                </div>

                                <div className="shop-field-group">
                                    <label>Pricing Policy Presets</label>
                                    <div className="shop-chip-row">
                                        {SHOP_PRICING_PRESETS.map((preset) => (
                                            <button
                                                key={preset.id}
                                                type="button"
                                                className="shop-chip-btn"
                                                title={preset.note}
                                                onClick={() => setDraft((prev) => ({ ...prev, ...preset.apply }))}
                                            >
                                                {preset.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="shop-field-row-3">
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-rate-sells">Sells At ({formatRatePercent(draft.sellsAt)})</label>
                                        <input
                                            id="shop-rate-sells"
                                            type="number"
                                            min={0}
                                            max={100000}
                                            className="shop-editor-input"
                                            placeholder="1000"
                                            value={draft.sellsAt ?? ""}
                                            onChange={(e) => {
                                                const raw = e.target.value.trim();
                                                setDraft((prev) => ({ ...prev, sellsAt: raw === "" ? null : Math.max(0, Math.floor(Number(raw) || 0)) }));
                                            }}
                                        />
                                    </div>
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-rate-buys">Buys At ({formatRatePercent(draft.buysAt)})</label>
                                        <input
                                            id="shop-rate-buys"
                                            type="number"
                                            min={0}
                                            max={100000}
                                            className="shop-editor-input"
                                            placeholder="600"
                                            value={draft.buysAt ?? ""}
                                            onChange={(e) => {
                                                const raw = e.target.value.trim();
                                                setDraft((prev) => ({ ...prev, buysAt: raw === "" ? null : Math.max(0, Math.floor(Number(raw) || 0)) }));
                                            }}
                                        />
                                    </div>
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-rate-change">Change ({formatRatePercent(draft.changePer)})</label>
                                        <input
                                            id="shop-rate-change"
                                            type="number"
                                            min={0}
                                            max={100000}
                                            className="shop-editor-input"
                                            placeholder="10"
                                            value={draft.changePer ?? ""}
                                            onChange={(e) => {
                                                const raw = e.target.value.trim();
                                                setDraft((prev) => ({ ...prev, changePer: raw === "" ? null : Math.max(0, Math.floor(Number(raw) || 0)) }));
                                            }}
                                        />
                                    </div>
                                </div>
                                <span className="cache-editor-help">
                                    OSRS rates are per-mille (1000 = 100% of item value, 10 = 1% price shift per item).
                                </span>

                                <div className="shop-field-row-3">
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-restock-default">Restock (t)</label>
                                        <input
                                            id="shop-restock-default"
                                            type="number"
                                            min={1}
                                            className="shop-editor-input"
                                            placeholder="4"
                                            value={draft.defaultRestockTicks ?? ""}
                                            onChange={(e) => {
                                                const raw = e.target.value.trim();
                                                setDraft((prev) => ({ ...prev, defaultRestockTicks: raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 0)) }));
                                            }}
                                        />
                                    </div>
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-destock-default">Destock (t)</label>
                                        <input
                                            id="shop-destock-default"
                                            type="number"
                                            min={1}
                                            className="shop-editor-input"
                                            placeholder="4"
                                            value={draft.defaultDestockTicks ?? ""}
                                            onChange={(e) => {
                                                const raw = e.target.value.trim();
                                                setDraft((prev) => ({ ...prev, defaultDestockTicks: raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 0)) }));
                                            }}
                                        />
                                    </div>
                                    <div className="shop-field-group">
                                        <label htmlFor="shop-sold-destock">Sold Out (t)</label>
                                        <input
                                            id="shop-sold-destock"
                                            type="number"
                                            min={1}
                                            className="shop-editor-input"
                                            placeholder="100"
                                            value={draft.soldItemDestockTicks ?? ""}
                                            onChange={(e) => {
                                                const raw = e.target.value.trim();
                                                setDraft((prev) => ({ ...prev, soldItemDestockTicks: raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 0)) }));
                                            }}
                                        />
                                    </div>
                                </div>
                            </div>
                        ) : null}

                        {/* TAB 4: NPC Shopkeepers */}
                        {companionTab === "keepers" ? (
                            <div className="shop-keepers-panel">
                                <div className="shop-field-group">
                                    <label htmlFor="shop-keeper-search">Bind an NPC to open this shop</label>
                                    <div className="cache-editor-inline-control">
                                        <input
                                            id="shop-keeper-search"
                                            type="search"
                                            className="shop-editor-input"
                                            placeholder="Search NPC name or ID…"
                                            value={npcSearch}
                                            onChange={(e) => setNpcSearch(e.target.value)}
                                        />
                                        <select
                                            aria-label="NPC option slot"
                                            className="shop-editor-input shop-slot-select"
                                            value={newKeeperSlot}
                                            onChange={(e) => setNewKeeperSlot(Number(e.target.value))}
                                        >
                                            <option value={1}>Op 1</option>
                                            <option value={2}>Op 2</option>
                                            <option value={3}>Op 3</option>
                                            <option value={4}>Op 4</option>
                                            <option value={5}>Op 5</option>
                                        </select>
                                    </div>
                                    {npcHits.length > 0 ? (
                                        <div className="shop-mini-search-results">
                                            {npcHits.slice(0, 10).map((hit) => {
                                                const meta = npcMeta[hit.id];
                                                const optLabel = meta?.actions?.[newKeeperSlot - 1];
                                                return (
                                                    <button
                                                        key={hit.id}
                                                        type="button"
                                                        className="shop-mini-hit"
                                                        onClick={() => {
                                                            addKeeperNpc(hit.id, newKeeperSlot);
                                                            setNpcSearch("");
                                                            setNpcHits([]);
                                                        }}
                                                    >
                                                        <span>{meta?.name ?? hit.name ?? `NPC #${hit.id}`}</span>
                                                        <span className="cache-editor-mono">
                                                            #{hit.id}{optLabel ? ` · ${optLabel}` : ""}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="shop-keeper-list">
                                    {draft.npcInteractions.length === 0 ? (
                                        <div className="cache-editor-empty-list">
                                            No NPC shopkeepers bound yet.
                                            {draft.scope === "custom" ? " Custom shops are always reachable via ::shops even without an NPC keeper." : ""}
                                        </div>
                                    ) : draft.npcInteractions.map((group) => (
                                        <div key={group.optionSlot} className="shop-keeper-group">
                                            <div className="shop-keeper-group-header">
                                                Option Slot {group.optionSlot}
                                            </div>
                                            {group.npcIds.map((npcId) => {
                                                const meta = npcMeta[npcId];
                                                const actionName = meta?.actions?.[group.optionSlot - 1];
                                                return (
                                                    <div key={`${group.optionSlot}:${npcId}`} className="shop-keeper-row">
                                                        <div>
                                                            <strong>{meta?.name ?? `NPC #${npcId}`}</strong>
                                                            <span className="cache-editor-mono">
                                                                #{npcId} · {actionName ? `"${actionName}"` : `Slot ${group.optionSlot}`}
                                                            </span>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className="cache-editor-secondary-button"
                                                            onClick={() => removeKeeperNpc(group.optionSlot, npcId)}
                                                        >
                                                            Remove
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                    </div>
                </aside>
            </div>

            {/* Authentic OSRS Right-Click "Choose Option" Menu */}
            {contextMenu && contextSlot ? (
                <div
                    className="osrs-context-menu"
                    role="menu"
                    style={{ left: Math.min(contextMenu.x, window.innerWidth - 220), top: Math.min(contextMenu.y, window.innerHeight - 220) }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="osrs-context-header">Choose Option</div>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            setSelectedUid(contextSlot.uid);
                            setQuantityMode(0);
                            setContextMenu(null);
                        }}
                    >
                        Value <span className="osrs-ctx-item">{itemMeta[contextSlot.id]?.name ?? `Item #${contextSlot.id}`}</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            setSelectedUid(contextSlot.uid);
                            setCompanionTab("slot");
                            setContextMenu(null);
                        }}
                    >
                        Edit <span className="osrs-ctx-item">{itemMeta[contextSlot.id]?.name ?? `Item #${contextSlot.id}`}</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            updateSlot(contextSlot.uid, { amount: INFINITE_STOCK_AMOUNT });
                            setContextMenu(null);
                        }}
                    >
                        Set Infinite Stock <span className="osrs-ctx-item">(2B)</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            updateSlot(contextSlot.uid, { amount: 0 });
                            setContextMenu(null);
                        }}
                    >
                        Set Stock <span className="osrs-ctx-item">0</span>
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        disabled={contextMenu.slotIndex <= 0}
                        onClick={() => {
                            moveSlot(contextMenu.slotIndex, contextMenu.slotIndex - 1);
                            setContextMenu(null);
                        }}
                    >
                        Move Left
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        disabled={contextMenu.slotIndex >= draft.stock.length - 1}
                        onClick={() => {
                            moveSlot(contextMenu.slotIndex, contextMenu.slotIndex + 1);
                            setContextMenu(null);
                        }}
                    >
                        Move Right
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => {
                            removeSlot(contextSlot.uid);
                            setContextMenu(null);
                        }}
                    >
                        Remove <span className="osrs-ctx-item">{itemMeta[contextSlot.id]?.name ?? `Item #${contextSlot.id}`}</span>
                    </button>
                </div>
            ) : null}
        </div>
    );
}
