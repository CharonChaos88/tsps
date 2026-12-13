import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchContent } from "../../network/serverConnection/contentApi";
import { loadFromPayload } from "../../common/gamemode/GamemodeContentStore";
import type { OsrsClient } from "../../game/OsrsClient";
import { CustomItemRegistry } from "../items/CustomItemRegistry";
import { CustomModelRegistry } from "../items/CustomModelRegistry";
import {
    assetBytesPath, base64ToInt8Array, libraryModelPath, npcDropsPath, searchPath, shopLookupPath,
} from "./CacheEditorModel";
import {
    type ExtraModelBytes, type PreviewRenderer, type PreviewSpec,
    createPreviewRenderer, sequenceFrameCount,
} from "./CacheEditorPreview";
import { ItemIcon } from "./ItemIcon";
import { formatCompactPrice, formatOsrsStack } from "./ShopEditorModel";
import {
    DROP_BUCKETS, RARITY_PRESETS,
    type DropBucket, type DropItemMeta, type DropNpcSummary, type DropRowDraft,
    type DropScope, type DropTableDraft, type DropTableJson,
    type SharedTableSummary, type SimulatedLootSummary,
    buildDropTablePayload, classifyOsrsRarity, computeDropChance, computeExpectedLootValue,
    computeMainPoolStats, hydrateDropTableDraft, nextDropUid, simulateNpcKills, validateDropTableDraft,
} from "./DropEditorModel";

type DropsIndexDoc = {
    revision: string;
    customNpcs: DropNpcSummary[];
    editedRegularNpcs: DropNpcSummary[];
    regularSample: DropNpcSummary[];
    sharedTables: SharedTableSummary[];
    totalRegularNpcs: number;
    totalRegularTables: number;
};

type NpcPreviewMeta = {
    modelIds: number[];
    recolorFrom?: number[];
    recolorTo?: number[];
    retextureFrom?: number[];
    retextureTo?: number[];
    ambient?: number;
    contrast?: number;
    widthScale?: number;
    heightScale?: number;
    models?: Record<string, string>;
    animations?: {
        idle?: number;
        walk?: number;
        run?: number;
        attack?: number;
        block?: number;
        death?: number;
    };
};

type LoadedNpcDrops = {
    revision: string;
    npc: { id: number; name: string; combatLevel: number; hitpoints: number; custom: boolean; exists: boolean; boss: boolean };
    preview?: NpcPreviewMeta;
    tableId: string;
    availableTables: Array<{ tableId: string; label: string }>;
    table: DropTableJson | null;
    hasDefaultTable: boolean;
    isCustomized: boolean;
    sharedByNpcs: Array<{ id: number; name: string }>;
    items: Record<number, DropItemMeta>;
};

type NpcShowcaseAnimRole = "idle" | "walk" | "run" | "attack" | "block" | "death" | "none";

const SHOWCASE_ANIM_ROLES: ReadonlyArray<{ key: NpcShowcaseAnimRole; label: string }> = [
    { key: "idle", label: "Idle" },
    { key: "walk", label: "Walk" },
    { key: "run", label: "Run" },
    { key: "attack", label: "Attack" },
    { key: "block", label: "Block" },
    { key: "death", label: "Death" },
    { key: "none", label: "Still" },
];

/** Interactive 3D NPC model & animation showcase pinned inside the Drop Editor. */
function DropNpcShowcase({
    npc,
    preview,
    extraModels,
    client,
    clientReady,
}: {
    npc: LoadedNpcDrops["npc"];
    preview?: NpcPreviewMeta;
    extraModels: ExtraModelBytes;
    client?: OsrsClient;
    clientReady: boolean;
}) {
    const [collapsed, setCollapsed] = useState(false);
    const [animRole, setAnimRole] = useState<NpcShowcaseAnimRole>("idle");
    const [playing, setPlaying] = useState(true);
    const [frame, setFrame] = useState(0);
    const [view, setView] = useState({ yaw: 0, pitch: 0, zoom: 1 });
    const [error, setError] = useState<string | null>(null);
    const [retryTick, setRetryTick] = useState(0);

    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rendererRef = useRef<PreviewRenderer | null>(null);
    const dragRef = useRef<{
        pointerId: number;
        button: number;
        x: number;
        y: number;
        yaw: number;
        pitch: number;
        zoom: number;
        moved: boolean;
    } | null>(null);

    const suppressNextWindowContextMenu = useCallback(() => {
        const block = (event: MouseEvent) => { event.preventDefault(); };
        window.addEventListener("contextmenu", block, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("contextmenu", block, true), 400);
    }, []);

    // Resolve animation IDs from server preview metadata, falling back to cache NpcType when available.
    const resolvedAnims = useMemo(() => {
        let cachedNpc: any = null;
        if (client && clientReady) {
            try { cachedNpc = client.npcTypeLoader?.load?.(npc.id) ?? null; } catch { /* ignore */ }
        }
        const pick = (a: unknown, b: unknown) => {
            const na = Number(a);
            if (Number.isInteger(na) && na >= 0) return na;
            const nb = Number(b);
            if (Number.isInteger(nb) && nb >= 0) return nb;
            return -1;
        };
        return {
            idle: pick(preview?.animations?.idle, cachedNpc?.idleSeqId),
            walk: pick(preview?.animations?.walk, cachedNpc?.walkSeqId),
            run: pick(preview?.animations?.run, cachedNpc?.runSeqId),
            attack: pick(preview?.animations?.attack, -1),
            block: pick(preview?.animations?.block, -1),
            death: pick(preview?.animations?.death, -1),
        };
    }, [client, clientReady, npc.id, preview]);

    const availableRoles = useMemo(() => {
        const list: Array<{ key: NpcShowcaseAnimRole; label: string; seqId?: number }> = [];
        for (const role of SHOWCASE_ANIM_ROLES) {
            if (role.key === "none") {
                list.push({ key: "none", label: role.label });
                continue;
            }
            const seqId = resolvedAnims[role.key];
            if (seqId >= 0) list.push({ key: role.key, label: role.label, seqId });
        }
        return list;
    }, [resolvedAnims]);

    // Reset camera & pick the best default animation whenever the selected NPC changes.
    useEffect(() => {
        setView({ yaw: 0, pitch: 0, zoom: 1 });
        setFrame(0);
        setPlaying(true);
        const preferred = availableRoles.find((r) => r.key === "idle")
            ?? availableRoles.find((r) => r.key !== "none")
            ?? { key: "none" as NpcShowcaseAnimRole };
        setAnimRole(preferred.key);
    }, [npc.id]); // eslint-disable-line react-hooks/exhaustive-deps

    const activeSeqId = useMemo<number | undefined>(() => {
        if (animRole === "none") return undefined;
        const seqId = resolvedAnims[animRole];
        return seqId >= 0 ? seqId : undefined;
    }, [animRole, resolvedAnims]);

    const frameCount = useMemo(
        () => sequenceFrameCount(client, activeSeqId),
        [activeSeqId, client],
    );

    useEffect(() => {
        if (collapsed || !playing || frameCount <= 1) return;
        const timer = window.setInterval(() => setFrame((prev) => (prev + 1) % frameCount), 120);
        return () => window.clearInterval(timer);
    }, [collapsed, frameCount, playing]);

    // Non-passive wheel listener so zooming the NPC never scrolls the companion panel.
    useEffect(() => {
        if (collapsed) return;
        const stage = stageRef.current;
        if (!stage) return;
        const handleWheel = (event: WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const factor = event.deltaY > 0 ? 0.9 : 1.1;
            setView((current) => ({ ...current, zoom: Math.max(0.25, Math.min(6, current.zoom * factor)) }));
        };
        stage.addEventListener("wheel", handleWheel, { passive: false });
        return () => stage.removeEventListener("wheel", handleWheel);
    }, [collapsed]);

    const spec = useMemo<PreviewSpec | null>(() => {
        const directIds = Array.isArray(preview?.modelIds) ? preview!.modelIds : [];
        if (directIds.length > 0) {
            return {
                modelIds: directIds,
                direct: true,
                ...(activeSeqId !== undefined ? { sequenceId: activeSeqId, sequenceFrame: frame } : {}),
                ambient: preview?.ambient,
                contrast: preview?.contrast,
                widthScale: preview?.widthScale,
                heightScale: preview?.heightScale,
                recolorFrom: preview?.recolorFrom,
                recolorTo: preview?.recolorTo,
                retextureFrom: preview?.retextureFrom,
                retextureTo: preview?.retextureTo,
            };
        }
        // Fallback for regular NPCs when server preview metadata isn't attached (uses cache NpcModelLoader).
        return {
            modelIds: [],
            ...(activeSeqId !== undefined ? { sequenceId: activeSeqId, sequenceFrame: frame } : {}),
        };
    }, [activeSeqId, frame, preview]);

    useEffect(() => {
        if (collapsed) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (!spec) {
            canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
            setError("No model available for this NPC.");
            return;
        }
        if (!client) { setError("No client attached for 3D preview"); return; }
        if (!clientReady) { setError("Waiting for cache to load…"); return; }
        rendererRef.current ??= createPreviewRenderer(client);
        const result = rendererRef.current.draw(canvas, {
            kind: "npc",
            id: npc.id,
            spec,
            extraModels,
            yaw: view.yaw,
            pitch: view.pitch,
            zoom: view.zoom,
        }, 216);
        setError(result);
        if (result && result.startsWith("Loading ")) {
            const timer = window.setTimeout(() => setRetryTick((tick) => tick + 1), 250);
            return () => window.clearTimeout(timer);
        }
    }, [client, clientReady, collapsed, extraModels, npc.id, retryTick, spec, view]);

    return (
        <section className="drop-npc-showcase" aria-label="NPC 3D showcase">
            <div className="drop-npc-showcase-header">
                <div className="drop-npc-showcase-title">
                    <strong>{npc.name}</strong>
                    <span className="cache-editor-mono">
                        #{npc.id}{npc.combatLevel > 0 ? ` · Lv ${npc.combatLevel}` : ""}{npc.hitpoints > 0 ? ` · ${npc.hitpoints} HP` : ""}
                    </span>
                </div>
                <div className="drop-npc-showcase-actions">
                    {!collapsed ? (
                        <button
                            type="button"
                            className="cache-editor-secondary-button maker-mini-btn"
                            onClick={() => setView({ yaw: 0, pitch: 0, zoom: 1 })}
                        >
                            Reset
                        </button>
                    ) : null}
                    <button
                        type="button"
                        className="cache-editor-secondary-button maker-mini-btn"
                        aria-expanded={!collapsed}
                        onClick={() => setCollapsed((c) => !c)}
                    >
                        {collapsed ? "Show 3D" : "Hide"}
                    </button>
                </div>
            </div>

            {!collapsed ? (
                <>
                    <div
                        ref={stageRef}
                        className="drop-npc-showcase-stage"
                        style={{ overscrollBehavior: "contain" }}
                        onContextMenu={(event) => event.preventDefault()}
                    >
                        <canvas
                            ref={canvasRef}
                            className="cache-editor-preview-canvas"
                            aria-label={`${npc.name} 3D model`}
                            width={216}
                            height={216}
                            style={{
                                width: 216,
                                height: 216,
                                background: "radial-gradient(circle at 50% 42%, #232734 0%, #141720 68%, #0d0f15 100%)",
                                border: "1px solid #262a33",
                                cursor: "grab",
                                touchAction: "none",
                                overscrollBehavior: "contain",
                            }}
                            onContextMenu={(event) => event.preventDefault()}
                            onPointerDown={(event) => {
                                if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
                                event.preventDefault();
                                dragRef.current = {
                                    pointerId: event.pointerId,
                                    button: event.button,
                                    x: event.clientX,
                                    y: event.clientY,
                                    yaw: view.yaw,
                                    pitch: view.pitch,
                                    zoom: view.zoom,
                                    moved: false,
                                };
                                event.currentTarget.setPointerCapture?.(event.pointerId);
                            }}
                            onPointerMove={(event) => {
                                const drag = dragRef.current;
                                if (!drag || drag.pointerId !== event.pointerId) return;
                                const dx = event.clientX - drag.x;
                                const dy = event.clientY - drag.y;
                                if (!drag.moved && Math.hypot(dx, dy) >= 4) drag.moved = true;
                                if (drag.button === 2) {
                                    const nextZoom = Math.max(0.25, Math.min(6, drag.zoom * Math.exp(-dy * 0.012)));
                                    setView((current) => ({ ...current, zoom: nextZoom }));
                                    return;
                                }
                                setView((current) => ({
                                    ...current,
                                    yaw: drag.yaw + dx * 0.6,
                                    pitch: Math.max(-80, Math.min(80, drag.pitch + dy * 0.6)),
                                }));
                            }}
                            onPointerUp={(event) => {
                                const drag = dragRef.current;
                                if (!drag || drag.pointerId !== event.pointerId) return;
                                if (drag.button === 2) {
                                    suppressNextWindowContextMenu();
                                    if (!drag.moved) {
                                        setView((current) => ({ ...current, zoom: Math.max(0.25, Math.min(6, current.zoom * 1.2)) }));
                                    }
                                }
                                dragRef.current = null;
                                event.currentTarget.releasePointerCapture?.(event.pointerId);
                            }}
                            onPointerCancel={() => { dragRef.current = null; }}
                            onDoubleClick={() => setView({ yaw: 0, pitch: 0, zoom: 1 })}
                        />
                        {error ? <p className="cache-editor-preview-warning drop-npc-showcase-warning">{error}</p> : null}
                    </div>

                    <div className="drop-npc-showcase-anims">
                        <div className="drop-npc-showcase-anim-head">
                            <span className="cache-editor-help">
                                {activeSeqId !== undefined
                                    ? `Seq ${activeSeqId}${frameCount > 1 ? ` · ${(frame % frameCount) + 1}/${frameCount}` : ""}`
                                    : "Still pose"}
                            </span>
                            {frameCount > 1 ? (
                                <button
                                    type="button"
                                    className="cache-editor-secondary-button maker-mini-btn"
                                    onClick={() => setPlaying((p) => !p)}
                                >
                                    {playing ? "Pause" : "Play"}
                                </button>
                            ) : null}
                        </div>
                        <div className="maker-anim-quick-row" role="group" aria-label="NPC showcase animations">
                            {availableRoles.map((role) => (
                                <button
                                    type="button"
                                    key={role.key}
                                    className={`maker-anim-pill ${animRole === role.key ? "is-selected" : ""}`}
                                    title={role.seqId !== undefined ? `${role.label} (seq ${role.seqId})` : role.label}
                                    onClick={() => {
                                        setAnimRole(role.key);
                                        setFrame(0);
                                        if (role.key !== "none") setPlaying(true);
                                    }}
                                >
                                    {role.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </>
            ) : null}
        </section>
    );
}

type SearchHit = { kind: string; id: number; name: string | null; custom?: boolean };
type CustomItemSimple = { id: number; name: string; value: number };
type DropCompanionTab = "add" | "simulate" | "copy";

export type DropEditorProps = {
    authoring?: string;
    contentBase?: string;
    client?: OsrsClient;
    clientReady: boolean;
    sidebarHost?: HTMLElement | null;
};

export function DropEditor({
    authoring,
    contentBase,
    client,
    clientReady,
    sidebarHost,
}: DropEditorProps) {
    const [scope, setScope] = useState<DropScope>("custom");
    const [regularFilterMode, setRegularFilterMode] = useState<"all" | "edited">("all");
    const [indexDoc, setIndexDoc] = useState<DropsIndexDoc>({
        revision: "",
        customNpcs: [],
        editedRegularNpcs: [],
        regularSample: [],
        sharedTables: [],
        totalRegularNpcs: 0,
        totalRegularTables: 0,
    });
    const [loadingIndex, setLoadingIndex] = useState(true);
    const [loadingNpc, setLoadingNpc] = useState(false);

    // Sidebar search
    const [npcQuery, setNpcQuery] = useState("");
    const [npcSearchHits, setNpcSearchHits] = useState<DropNpcSummary[]>([]);
    const [npcSearchBusy, setNpcSearchBusy] = useState(false);
    const npcSearchGen = useRef(0);

    // Active NPC & drop table draft
    const [loaded, setLoaded] = useState<LoadedNpcDrops | null>(null);
    const [draft, setDraft] = useState<DropTableDraft | null>(null);
    const [savedSignature, setSavedSignature] = useState("");
    const [detachOnSave, setDetachOnSave] = useState(false);
    const [bucketFilter, setBucketFilter] = useState<"all" | DropBucket>("all");
    const [rowSearch, setRowSearch] = useState("");

    // Item metadata cache + custom-items catalog + unloaded custom NPC model bytes
    const [itemMeta, setItemMeta] = useState<Record<number, DropItemMeta>>({});
    const requestedItemsRef = useRef<Set<number>>(new Set());
    const [customItems, setCustomItems] = useState<CustomItemSimple[]>([]);
    const [customIconRevision, setCustomIconRevision] = useState(0);
    const [extraNpcModels, setExtraNpcModels] = useState<Map<number, Int8Array>>(() => new Map());

    // Companion panel state
    const [companionTab, setCompanionTab] = useState<DropCompanionTab>("add");
    const [addBucket, setAddBucket] = useState<DropBucket>("main");
    const [addMinQty, setAddMinQty] = useState(1);
    const [addMaxQty, setAddMaxQty] = useState(1);
    const [addNoted, setAddNoted] = useState(false);
    const [addWeight, setAddWeight] = useState(1);
    const [addOutOf, setAddOutOf] = useState(128);
    const [catalogFilter, setCatalogFilter] = useState<"all" | "custom">("all");
    const [itemQuery, setItemQuery] = useState("");
    const [itemHits, setItemHits] = useState<SearchHit[]>([]);
    const [itemSearchBusy, setItemSearchBusy] = useState(false);
    const [manualItemId, setManualItemId] = useState("");
    const itemSearchGen = useRef(0);

    // Simulator & Copy-from-NPC state
    const [simulation, setSimulation] = useState<SimulatedLootSummary | null>(null);
    const [copyQuery, setCopyQuery] = useState("");
    const [copyHits, setCopyHits] = useState<DropNpcSummary[]>([]);
    const copySearchGen = useRef(0);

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

    const fetchDropsApi = useCallback(async (params?: { npcId?: number; tableId?: string; q?: string; scope?: DropScope; limit?: number }) => {
        if (authoring) {
            const qs = new URLSearchParams();
            if (params?.npcId !== undefined) qs.set("npcId", String(params.npcId));
            if (params?.tableId) qs.set("tableId", params.tableId);
            if (params?.q !== undefined) qs.set("q", params.q);
            if (params?.scope) qs.set("scope", params.scope);
            if (params?.limit !== undefined) qs.set("limit", String(params.limit));
            const suffix = qs.toString();
            return callAuthoring(`/npc-drops${suffix ? `?${suffix}` : ""}`);
        }
        if (contentBase) return fetchContent(npcDropsPath(params));
        return null;
    }, [authoring, callAuthoring, contentBase]);

    const lookupItems = useCallback(async (itemIds: number[]) => {
        const missing: number[] = [];
        for (const id of itemIds) {
            if (Number.isInteger(id) && id > 0 && !requestedItemsRef.current.has(id)) {
                requestedItemsRef.current.add(id);
                missing.push(id);
            }
        }
        if (!missing.length) return;
        const path = authoring
            ? `/shop-lookup?${new URLSearchParams({ items: missing.slice(0, 250).join(",") }).toString()}`
            : shopLookupPath(missing.slice(0, 250), []);
        const result = authoring
            ? await callAuthoring(path).catch(() => null)
            : (contentBase ? await fetchContent(path).catch(() => null) : null);
        if (result?.items && typeof result.items === "object" && Object.keys(result.items).length > 0) {
            setItemMeta((prev) => ({ ...prev, ...result.items }));
        }
    }, [authoring, callAuthoring, contentBase]);

    const openNpc = useCallback(async (npcId: number, tableId?: string) => {
        setLoadingNpc(true);
        setError(null);
        setSimulation(null);
        setDetachOnSave(false);
        try {
            const body: LoadedNpcDrops | null = await fetchDropsApi({ npcId, tableId });
            if (!body?.npc) return;
            setLoaded(body);
            if (body.items && typeof body.items === "object") {
                for (const idStr of Object.keys(body.items)) {
                    const id = Number(idStr);
                    if (Number.isInteger(id)) requestedItemsRef.current.add(id);
                }
                setItemMeta((prev) => ({ ...prev, ...body.items }));
            }
            const hydrated = hydrateDropTableDraft(body.npc, body.tableId, body.table);
            setDraft(hydrated);
            setSavedSignature(JSON.stringify({ boss: hydrated.boss, table: buildDropTablePayload(hydrated) }));
            setAddOutOf(hydrated.mainMaxRoll || 128);
            setIndexDoc((prev) => ({ ...prev, revision: body.revision || prev.revision }));
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setLoadingNpc(false);
        }
    }, [fetchDropsApi]);

    // Initial index load
    useEffect(() => {
        if (!authoring && !contentBase) return;
        let cancelled = false;
        setLoadingIndex(true);
        void (async () => {
            try {
                const body = await fetchDropsApi();
                if (cancelled || !body) return;
                const nextIndex: DropsIndexDoc = {
                    revision: String(body.revision ?? ""),
                    customNpcs: Array.isArray(body.customNpcs) ? body.customNpcs : [],
                    editedRegularNpcs: Array.isArray(body.editedRegularNpcs) ? body.editedRegularNpcs : [],
                    regularSample: Array.isArray(body.regularSample) ? body.regularSample : [],
                    sharedTables: Array.isArray(body.sharedTables) ? body.sharedTables : [],
                    totalRegularNpcs: Number(body.totalRegularNpcs ?? 0),
                    totalRegularTables: Number(body.totalRegularTables ?? 0),
                };
                setIndexDoc(nextIndex);
                if (nextIndex.customNpcs.length > 0) {
                    setScope("custom");
                    void openNpc(nextIndex.customNpcs[0].id);
                } else if (nextIndex.regularSample.length > 0) {
                    setScope("regular");
                    void openNpc(nextIndex.regularSample[0].id);
                }
            } catch (failure) {
                if (!cancelled) setError(String((failure as Error).message ?? failure));
            } finally {
                if (!cancelled) setLoadingIndex(false);
            }
        })();
        return () => { cancelled = true; };
    }, [authoring, contentBase, fetchDropsApi, openNpc]);

    // Preload custom-items.json so custom items show up in Add Drops and render drop-model icons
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

    // Preload any custom NPC `.dat` models not yet in the cache so the 3D showcase draws custom NPCs immediately.
    useEffect(() => {
        if (!authoring || !loaded?.preview) return;
        const preview = loaded.preview;
        const missingIds = (preview.modelIds ?? []).filter(
            (id) => id >= 1000000 && !CustomModelRegistry.get(id) && !extraNpcModels.has(id),
        );
        if (!missingIds.length) return;
        let cancelled = false;
        void (async () => {
            for (const modelId of missingIds) {
                if (cancelled) return;
                const relPath = preview.models?.[String(modelId)];
                try {
                    const body = relPath
                        ? await callAuthoring(libraryModelPath(relPath))
                        : await callAuthoring(assetBytesPath("model", modelId));
                    if (cancelled || !body?.data) continue;
                    const bytes = base64ToInt8Array(body.data);
                    setExtraNpcModels((prev) => {
                        if (prev.has(modelId)) return prev;
                        const next = new Map(prev);
                        next.set(modelId, bytes);
                        return next;
                    });
                    try { CustomModelRegistry.register({ id: modelId, data: body.data }); } catch { /* ignore */ }
                } catch { /* reported in 3D preview */ }
            }
        })();
        return () => { cancelled = true; };
    }, [authoring, callAuthoring, extraNpcModels, loaded?.preview]);

    // Auto-search Regular NPCs in sidebar
    useEffect(() => {
        if (scope !== "regular") return;
        const q = npcQuery.trim();
        if (!q) { setNpcSearchHits([]); setNpcSearchBusy(false); return; }
        const gen = ++npcSearchGen.current;
        setNpcSearchBusy(true);
        const timer = window.setTimeout(() => {
            void fetchDropsApi({ q, scope: "regular", limit: 50 }).then((body) => {
                if (gen !== npcSearchGen.current) return;
                setNpcSearchHits(Array.isArray(body?.hits) ? body.hits : []);
            }).catch(() => {
                if (gen === npcSearchGen.current) setNpcSearchHits([]);
            }).finally(() => {
                if (gen === npcSearchGen.current) setNpcSearchBusy(false);
            });
        }, 160);
        return () => window.clearTimeout(timer);
    }, [fetchDropsApi, npcQuery, scope]);

    // Auto-search items in Add Drops panel
    useEffect(() => {
        if (!contentBase || catalogFilter === "custom") return;
        const q = itemQuery.trim();
        if (!q) { setItemHits([]); setItemSearchBusy(false); return; }
        const gen = ++itemSearchGen.current;
        setItemSearchBusy(true);
        const timer = window.setTimeout(() => {
            void fetchContent(searchPath("item", q, 32)).then((body) => {
                if (gen !== itemSearchGen.current) return;
                const hits: SearchHit[] = Array.isArray(body?.hits) ? body.hits : [];
                setItemHits(hits);
                void lookupItems(hits.map((h) => h.id));
            }).catch(() => {
                if (gen === itemSearchGen.current) setItemHits([]);
            }).finally(() => {
                if (gen === itemSearchGen.current) setItemSearchBusy(false);
            });
        }, 160);
        return () => window.clearTimeout(timer);
    }, [catalogFilter, contentBase, itemQuery, lookupItems]);

    // Auto-search NPCs to copy drop tables from
    useEffect(() => {
        const q = copyQuery.trim();
        if (!q) { setCopyHits([]); return; }
        const gen = ++copySearchGen.current;
        const timer = window.setTimeout(() => {
            void fetchDropsApi({ q, scope: "regular", limit: 20 }).then((body) => {
                if (gen !== copySearchGen.current) return;
                setCopyHits(Array.isArray(body?.hits) ? body.hits.filter((h: DropNpcSummary) => h.hasDrops) : []);
            }).catch(() => {
                if (gen === copySearchGen.current) setCopyHits([]);
            });
        }, 160);
        return () => window.clearTimeout(timer);
    }, [copyQuery, fetchDropsApi]);

    const sidebarNpcs = useMemo(() => {
        if (scope === "custom") {
            const q = npcQuery.trim().toLowerCase();
            if (!q) return indexDoc.customNpcs;
            return indexDoc.customNpcs.filter((npc) => npc.name.toLowerCase().includes(q) || String(npc.id).includes(q));
        }
        if (npcQuery.trim()) return npcSearchHits;
        return regularFilterMode === "edited" ? indexDoc.editedRegularNpcs : indexDoc.regularSample;
    }, [indexDoc.customNpcs, indexDoc.editedRegularNpcs, indexDoc.regularSample, npcQuery, npcSearchHits, regularFilterMode, scope]);

    const poolStats = useMemo(() => (draft ? computeMainPoolStats(draft) : null), [draft]);
    const expectedGp = useMemo(() => (draft ? computeExpectedLootValue(draft, itemMeta) : 0), [draft, itemMeta]);
    const problems = useMemo(() => (draft ? validateDropTableDraft(draft) : []), [draft]);

    const currentSignature = useMemo(
        () => (draft ? JSON.stringify({ boss: draft.boss, table: buildDropTablePayload(draft) }) : ""),
        [draft],
    );
    const isDirty = Boolean(draft && savedSignature && currentSignature !== savedSignature);

    const bucketCounts = useMemo(() => {
        const counts: Record<DropBucket, number> = { always: 0, pre_roll: 0, main: 0, separate: 0, tertiary: 0 };
        for (const row of draft?.rows ?? []) counts[row.bucket]++;
        return counts;
    }, [draft?.rows]);

    const visibleRows = useMemo(() => {
        if (!draft) return [];
        const needle = rowSearch.trim().toLowerCase();
        return draft.rows.filter((row) => {
            if (bucketFilter !== "all" && row.bucket !== bucketFilter) return false;
            if (!needle) return true;
            const resolvedName = (row.itemId ? itemMeta[row.itemId]?.name : null) || row.name;
            return resolvedName.toLowerCase().includes(needle)
                || String(row.itemId ?? "").includes(needle)
                || String(row.sharedTable ?? "").toLowerCase().includes(needle);
        });
    }, [bucketFilter, draft, itemMeta, rowSearch]);

    const updateRow = useCallback((uid: string, patch: Partial<DropRowDraft>) => {
        setDraft((prev) => (prev ? {
            ...prev,
            rows: prev.rows.map((row) => (row.uid === uid ? { ...row, ...patch } : row)),
        } : prev));
    }, []);

    const removeRow = useCallback((uid: string) => {
        setDraft((prev) => (prev ? { ...prev, rows: prev.rows.filter((row) => row.uid !== uid) } : prev));
    }, []);

    const duplicateRow = useCallback((uid: string) => {
        setDraft((prev) => {
            if (!prev) return prev;
            const idx = prev.rows.findIndex((r) => r.uid === uid);
            if (idx < 0) return prev;
            const copy = { ...prev.rows[idx], uid: nextDropUid(prev.rows[idx].bucket) };
            const nextRows = [...prev.rows];
            nextRows.splice(idx + 1, 0, copy);
            return { ...prev, rows: nextRows };
        });
    }, []);

    const addItemDrop = useCallback((itemId: number, fallbackName?: string) => {
        if (!draft || !Number.isInteger(itemId) || itemId <= 0) return;
        const name = itemMeta[itemId]?.name ?? fallbackName ?? `Item #${itemId}`;
        const min = Math.max(1, Math.floor(addMinQty || 1));
        const max = Math.max(min, Math.floor(addMaxQty || min));
        const row: DropRowDraft = {
            uid: nextDropUid(addBucket),
            bucket: addBucket,
            kind: "item",
            itemId,
            sharedTable: null,
            name,
            minQty: min,
            maxQty: max,
            noted: addNoted,
            weight: Math.max(0.0001, Number(addWeight) || 1),
            outOf: addBucket === "main" ? draft.mainMaxRoll : Math.max(1, Number(addOutOf) || 128),
            oncePerKill: false,
            section: addBucket === "always" ? "100%" : addBucket === "tertiary" ? "Tertiary" : "",
            notes: [],
        };
        setDraft((prev) => (prev ? { ...prev, rows: [...prev.rows, row] } : prev));
        void lookupItems([itemId]);
        setStatus(`Added ${name} to ${DROP_BUCKETS.find((b) => b.id === addBucket)?.shortLabel ?? addBucket}.`);
    }, [addBucket, addMaxQty, addMinQty, addNoted, addOutOf, addWeight, draft, itemMeta, lookupItems]);

    const addSharedTableDrop = useCallback((shared: SharedTableSummary) => {
        if (!draft) return;
        const targetBucket: DropBucket = addBucket === "always" ? "main" : addBucket;
        const row: DropRowDraft = {
            uid: nextDropUid("shared"),
            bucket: targetBucket,
            kind: "shared",
            itemId: null,
            sharedTable: shared.key,
            name: shared.label,
            minQty: 1,
            maxQty: 1,
            noted: false,
            weight: Math.max(0.0001, Number(addWeight) || 1),
            outOf: targetBucket === "main" ? draft.mainMaxRoll : Math.max(1, Number(addOutOf) || 128),
            oncePerKill: false,
            section: "Subtable",
            notes: [],
        };
        setDraft((prev) => (prev ? { ...prev, rows: [...prev.rows, row] } : prev));
        setStatus(`Added shared table "${shared.label}" to ${targetBucket}.`);
    }, [addBucket, addOutOf, addWeight, draft]);

    const addNothingSlot = useCallback(() => {
        if (!draft) return;
        const row: DropRowDraft = {
            uid: nextDropUid("nothing"),
            bucket: "main",
            kind: "nothing",
            itemId: null,
            sharedTable: null,
            name: "Nothing",
            minQty: 1,
            maxQty: 1,
            noted: false,
            weight: Math.max(1, Number(addWeight) || 1),
            outOf: draft.mainMaxRoll,
            oncePerKill: false,
            section: "",
            notes: [],
        };
        setDraft((prev) => (prev ? { ...prev, rows: [...prev.rows, row] } : prev));
    }, [addWeight, draft]);

    const handleCopyFromNpc = useCallback(async (sourceNpcId: number) => {
        if (!draft) return;
        setError(null);
        try {
            const source: LoadedNpcDrops | null = await fetchDropsApi({ npcId: sourceNpcId });
            if (!source?.table) {
                setError(`NPC #${sourceNpcId} has no drop table to copy.`);
                return;
            }
            if (source.items && typeof source.items === "object") {
                for (const idStr of Object.keys(source.items)) requestedItemsRef.current.add(Number(idStr));
                setItemMeta((prev) => ({ ...prev, ...source.items }));
            }
            const copied = hydrateDropTableDraft(
                { id: draft.npcId, name: draft.npcName, custom: draft.isCustomNpc, boss: draft.boss },
                draft.tableId,
                source.table,
            );
            setDraft({
                ...copied,
                tableId: draft.tableId,
                tableName: `${draft.npcName} Drops`,
            });
            setStatus(`Copied ${copied.rows.length} drop rows from ${source.npc.name} (#${sourceNpcId}). Click Save Drop Table to persist.`);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        }
    }, [draft, fetchDropsApi]);

    const handleSave = useCallback(async () => {
        if (!draft || problems.length > 0) {
            if (problems[0]) setError(problems[0]);
            return;
        }
        setSaving(true);
        setError(null);
        setStatus(null);
        try {
            const tablePayload = buildDropTablePayload(draft);
            const answer = await callAuthoring("/npc-drops", {
                revision: indexDoc.revision || undefined,
                npcId: draft.npcId,
                npcName: draft.npcName,
                tableId: draft.tableId,
                boss: draft.boss,
                detach: detachOnSave,
                table: tablePayload,
            });
            if (answer.index) setIndexDoc(answer.index);
            setLoaded(answer);
            const refreshed = hydrateDropTableDraft(answer.npc, answer.tableId, answer.table);
            setDraft(refreshed);
            setSavedSignature(JSON.stringify({ boss: refreshed.boss, table: buildDropTablePayload(refreshed) }));
            setDetachOnSave(false);
            setStatus(`Saved ${refreshed.rows.length} drops for ${answer.npc.name} (#${answer.npc.id}) to npc-drops-custom.json (reloaded live).`);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setSaving(false);
        }
    }, [callAuthoring, detachOnSave, draft, indexDoc.revision, problems]);

    const handleReset = useCallback(async () => {
        if (!draft || !loaded) return;
        const msg = loaded.hasDefaultTable
            ? `Reset ${draft.npcName} (#${draft.npcId}) back to its stock OSRS Wiki drop table?`
            : `Remove the custom drop table for ${draft.npcName} (#${draft.npcId})?`;
        if (!window.confirm(msg)) return;
        setSaving(true);
        setError(null);
        try {
            const answer = await callAuthoring("/npc-drops", {
                revision: indexDoc.revision || undefined,
                npcId: draft.npcId,
                tableId: draft.tableId,
                reset: true,
            });
            if (answer.index) setIndexDoc(answer.index);
            setLoaded(answer);
            const refreshed = hydrateDropTableDraft(answer.npc, answer.tableId, answer.table);
            setDraft(refreshed);
            setSavedSignature(JSON.stringify({ boss: refreshed.boss, table: buildDropTablePayload(refreshed) }));
            setDetachOnSave(false);
            setStatus(answer.hasDefaultTable ? `Restored OSRS default drops for ${answer.npc.name}.` : `Cleared custom drops for ${answer.npc.name}.`);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setSaving(false);
        }
    }, [callAuthoring, draft, indexDoc.revision, loaded]);

    const handleRevert = useCallback(() => {
        if (!loaded) return;
        const refreshed = hydrateDropTableDraft(loaded.npc, loaded.tableId, loaded.table);
        setDraft(refreshed);
        setSavedSignature(JSON.stringify({ boss: refreshed.boss, table: buildDropTablePayload(refreshed) }));
        setDetachOnSave(false);
        setStatus("Reverted unsaved changes.");
    }, [loaded]);

    const handleRunSimulation = useCallback((kills: number) => {
        if (!draft) return;
        const sim = simulateNpcKills(draft, kills, indexDoc.sharedTables, itemMeta);
        setSimulation(sim);
        setCompanionTab("simulate");
        // Hydrate any shared-table item values we hadn't fetched yet
        void lookupItems(sim.items.map((item) => item.itemId));
    }, [draft, indexDoc.sharedTables, itemMeta, lookupItems]);

    const filteredCustomItems = useMemo(() => {
        const q = itemQuery.trim().toLowerCase();
        if (!q) return customItems;
        return customItems.filter((item) => item.name.toLowerCase().includes(q) || String(item.id).includes(q));
    }, [customItems, itemQuery]);

    const catalogItems = useMemo(() => {
        if (catalogFilter === "custom") {
            return filteredCustomItems.map((item) => ({ id: item.id, name: item.name, custom: true, value: item.value }));
        }
        return itemHits.map((hit) => ({
            id: hit.id,
            name: itemMeta[hit.id]?.name ?? hit.name ?? `Item #${hit.id}`,
            custom: Boolean(hit.custom || hit.id >= 50000),
            value: itemMeta[hit.id]?.value ?? 0,
        }));
    }, [catalogFilter, filteredCustomItems, itemHits, itemMeta]);

    const sidebarContent = (
        <div className="drop-editor-sidebar" aria-label="NPC drop directory">
            <div className="cache-editor-section-heading">
                <span className="cache-editor-eyebrow">LOOT TABLES</span>
                <strong>NPC Drop Editor</strong>
                <span>Edit drop tables for custom NPCs and regular OSRS monsters.</span>
            </div>

            <div className="maker-scope-toggle" role="tablist" aria-label="NPC type">
                <button
                    type="button"
                    role="tab"
                    aria-selected={scope === "custom"}
                    className={`maker-scope-btn ${scope === "custom" ? "is-active" : ""}`}
                    onClick={() => {
                        setScope("custom");
                        setNpcQuery("");
                        if (indexDoc.customNpcs[0]) void openNpc(indexDoc.customNpcs[0].id);
                    }}
                >
                    Custom NPCs ({indexDoc.customNpcs.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={scope === "regular"}
                    className={`maker-scope-btn ${scope === "regular" ? "is-active" : ""}`}
                    onClick={() => {
                        setScope("regular");
                        setNpcQuery("");
                        const first = indexDoc.editedRegularNpcs[0] ?? indexDoc.regularSample[0];
                        if (first) void openNpc(first.id);
                    }}
                >
                    Regular ({indexDoc.totalRegularNpcs})
                </button>
            </div>

            <div className="cache-editor-control-group">
                <input
                    type="search"
                    aria-label="Search NPCs for drop editing"
                    className="shop-editor-input"
                    placeholder={scope === "custom" ? "Filter custom NPCs…" : "Search monster name or #ID (e.g. Abyssal demon)…"}
                    value={npcQuery}
                    onChange={(e) => setNpcQuery(e.target.value)}
                />
                {scope === "regular" && !npcQuery.trim() ? (
                    <div className="drop-sidebar-subfilter">
                        <button
                            type="button"
                            className={`shop-chip-btn ${regularFilterMode === "all" ? "is-active" : ""}`}
                            onClick={() => setRegularFilterMode("all")}
                        >
                            Browse Monsters
                        </button>
                        <button
                            type="button"
                            className={`shop-chip-btn ${regularFilterMode === "edited" ? "is-active" : ""}`}
                            onClick={() => setRegularFilterMode("edited")}
                        >
                            Edited ({indexDoc.editedRegularNpcs.length})
                        </button>
                    </div>
                ) : null}
            </div>

            <div className="cache-editor-list-heading">
                {scope === "custom"
                    ? "custom-npcs.json"
                    : npcQuery.trim()
                        ? "Matching NPCs"
                        : regularFilterMode === "edited"
                            ? "Customized in npc-drops-custom.json"
                            : "OSRS Monsters"}
                <span>{sidebarNpcs.length}</span>
            </div>

            <div className="shop-directory-list" role="listbox" aria-label="NPC list">
                {loadingIndex || npcSearchBusy ? (
                    <div className="cache-editor-empty-list">{loadingIndex ? "Loading NPC drops…" : "Searching NPCs…"}</div>
                ) : null}
                {!loadingIndex && !npcSearchBusy && sidebarNpcs.map((npc) => {
                    const isSelected = draft?.npcId === npc.id;
                    return (
                        <div key={npc.id} className={`shop-directory-row ${isSelected ? "is-selected" : ""}`}>
                            <button
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className="shop-directory-row-btn"
                                onClick={() => void openNpc(npc.id)}
                            >
                                <span className={`drop-npc-lvl ${npc.boss ? "is-boss" : ""}`}>
                                    {npc.combatLevel > 0 ? `Lv${npc.combatLevel}` : "NPC"}
                                </span>
                                <span className="shop-directory-row-info">
                                    <span className="shop-directory-row-name">{npc.name}</span>
                                    <span className="shop-directory-row-meta">
                                        #{npc.id} · {npc.hasDrops ? `${npc.dropCount} drops` : "No drops yet"}
                                        {npc.isCustomized ? " · Customised" : ""}
                                    </span>
                                </span>
                            </button>
                        </div>
                    );
                })}
                {!loadingIndex && !npcSearchBusy && sidebarNpcs.length === 0 ? (
                    <div className="cache-editor-empty-list">
                        {scope === "custom"
                            ? "No custom NPCs found. Create one in NPC Maker first, or switch to Regular NPCs."
                            : "No matching NPCs found."}
                    </div>
                ) : null}
            </div>
        </div>
    );

    return (
        <div className="drop-editor-workspace">
            {sidebarHost ? createPortal(sidebarContent, sidebarHost) : null}

            {/* Top bar */}
            <div className="shop-editor-topbar">
                <div className="shop-editor-topbar-title">
                    <span className="cache-editor-eyebrow">
                        NPC DROP EDITOR · saves to npc-drops-custom.json (never modifies generated npc-drops.json)
                    </span>
                    <div className="shop-editor-topbar-name-row">
                        <strong>{draft?.npcName ?? "Select an NPC"}</strong>
                        {draft ? <span className="cache-editor-mono shop-id-chip">#{draft.npcId}</span> : null}
                        {loaded?.npc.combatLevel ? <span className="shop-badge">Combat {loaded.npc.combatLevel}</span> : null}
                        {draft?.isCustomNpc ? <span className="shop-badge is-new">Custom NPC</span> : draft ? <span className="shop-badge is-general">Regular NPC</span> : null}
                        {loaded?.isCustomized ? <span className="shop-badge is-dirty">Overridden</span> : null}
                        {isDirty ? <span className="shop-badge is-dirty">Unsaved</span> : null}
                    </div>
                </div>

                <div className="shop-editor-topbar-actions">
                    {loaded && loaded.availableTables.length > 1 ? (
                        <select
                            aria-label="Select NPC drop table variant"
                            className="shop-editor-input drop-table-variant-select"
                            value={draft?.tableId ?? ""}
                            onChange={(e) => void openNpc(loaded.npc.id, e.target.value)}
                        >
                            {loaded.availableTables.map((t) => (
                                <option key={t.tableId} value={t.tableId}>{t.label}</option>
                            ))}
                        </select>
                    ) : null}
                    {isDirty ? (
                        <button type="button" className="cache-editor-secondary-button" onClick={handleRevert}>
                            Revert
                        </button>
                    ) : null}
                    {loaded?.isCustomized ? (
                        <button
                            type="button"
                            className="cache-editor-secondary-button shop-delete-btn"
                            disabled={!authoring || saving}
                            onClick={() => void handleReset()}
                        >
                            {loaded.hasDefaultTable ? "Reset to Default" : "Clear Drops"}
                        </button>
                    ) : null}
                    <button
                        type="button"
                        className="cache-editor-save-button"
                        disabled={!draft || !authoring || saving || problems.length > 0}
                        onClick={() => void handleSave()}
                    >
                        {saving ? "Saving…" : "Save Drop Table"}
                    </button>
                </div>
            </div>

            {error || status || problems.length > 0 ? (
                <div className={`shop-editor-banner ${error || problems.length > 0 ? "is-error" : "is-ok"}`} role="status">
                    {error ?? (problems.length > 0 ? problems[0] : status)}
                </div>
            ) : null}

            {!draft ? (
                <div className="drop-editor-empty-state">
                    {loadingNpc ? "Loading NPC drop table…" : "Pick a Custom NPC or Regular NPC from the left sidebar to inspect and edit its drops."}
                </div>
            ) : (
                <div className="drop-editor-stage">
                    {/* Left/Center Main Drop Table Panel */}
                    <div className="drop-table-column">
                        {/* Table settings + OSRS Main Pool Meter */}
                        <div className="drop-table-summary-bar">
                            <div className="drop-table-controls-row">
                                <label className="drop-inline-field">
                                    <span>Table ID</span>
                                    <span className="cache-editor-mono drop-table-id-label">
                                        {detachOnSave ? (draft.isCustomNpc ? `custom_npc_${draft.npcId}` : `npc_${draft.npcId}`) : draft.tableId}
                                    </span>
                                </label>
                                <label className="drop-inline-field" htmlFor="drop-rolls-input">
                                    <span>Rolls / Kill</span>
                                    <input
                                        id="drop-rolls-input"
                                        type="number"
                                        min={1}
                                        max={20}
                                        className="shop-editor-input drop-compact-num"
                                        value={draft.rolls}
                                        onChange={(e) => setDraft((prev) => (prev ? { ...prev, rolls: Math.max(1, Math.min(20, Math.floor(Number(e.target.value) || 1))) } : prev))}
                                    />
                                </label>
                                <label className="drop-inline-field" htmlFor="drop-maxroll-input">
                                    <span>Main Pool</span>
                                    <input
                                        id="drop-maxroll-input"
                                        type="number"
                                        min={1}
                                        max={100000000}
                                        className="shop-editor-input drop-compact-num"
                                        value={draft.mainMaxRoll}
                                        onChange={(e) => setDraft((prev) => (prev ? { ...prev, mainMaxRoll: Math.max(1, Math.floor(Number(e.target.value) || 128)) } : prev))}
                                    />
                                </label>
                                {poolStats && poolStats.totalWeight > 0 && poolStats.totalWeight !== poolStats.mainMaxRoll ? (
                                    <button
                                        type="button"
                                        className="shop-chip-btn"
                                        title="Set Main Pool equal to the sum of all Main Table weights (no empty slots)"
                                        onClick={() => setDraft((prev) => (prev ? { ...prev, mainMaxRoll: Math.max(1, Math.ceil(poolStats.totalWeight)) } : prev))}
                                    >
                                        Fit Pool ({Math.ceil(poolStats.totalWeight)})
                                    </button>
                                ) : null}
                                <label className="osrs-mini-toggle drop-boss-toggle">
                                    <input
                                        type="checkbox"
                                        checked={draft.boss}
                                        onChange={(e) => setDraft((prev) => (prev ? { ...prev, boss: e.target.checked } : prev))}
                                    />
                                    <span>Boss Table</span>
                                </label>
                                <div className="drop-avg-gp" title="Expected average GP value per kill across all drop rows">
                                    <span>Avg / Kill</span>
                                    <strong>{formatCompactPrice(expectedGp)} gp</strong>
                                </div>
                            </div>

                            {/* Weight pool meter */}
                            {poolStats ? (
                                <div className="drop-pool-meter">
                                    <div className="drop-pool-meter-bar">
                                        <div
                                            className={`drop-pool-meter-fill ${poolStats.overflow ? "is-overflow" : poolStats.emptyWeight === 0 ? "is-full" : ""}`}
                                            style={{ width: `${poolStats.fillPercent}%` }}
                                        />
                                    </div>
                                    <span className="drop-pool-meter-text">
                                        Main weight: <strong>{poolStats.totalWeight}</strong> / {poolStats.mainMaxRoll}
                                        {poolStats.overflow
                                            ? ` (exceeds pool — rolls scale out of ${poolStats.effectivePool})`
                                            : poolStats.emptyWeight > 0
                                                ? ` (${((poolStats.emptyWeight / poolStats.mainMaxRoll) * 100).toFixed(1)}% empty)`
                                                : " (100% filled)"}
                                    </span>
                                </div>
                            ) : null}

                            {/* Shared table notice with one-click detach */}
                            {loaded && loaded.sharedByNpcs.length > 0 ? (
                                <div className="drop-shared-warning">
                                    <span>
                                        Shared table <code>{draft.tableId}</code> is also used by{" "}
                                        <strong>{loaded.sharedByNpcs.length}</strong> other NPC
                                        {loaded.sharedByNpcs.length === 1 ? "" : "s"} (
                                        {loaded.sharedByNpcs.slice(0, 3).map((n) => `${n.name} #${n.id}`).join(", ")}
                                        {loaded.sharedByNpcs.length > 3 ? "…" : ""}).
                                    </span>
                                    <label className="osrs-mini-toggle">
                                        <input
                                            type="checkbox"
                                            checked={detachOnSave}
                                            onChange={(e) => setDetachOnSave(e.target.checked)}
                                        />
                                        <span>Save for #{draft.npcId} only (detach)</span>
                                    </label>
                                </div>
                            ) : null}
                        </div>

                        {/* Bucket filter bar + row filter */}
                        <div className="drop-bucket-toolbar">
                            <div className="drop-bucket-tabs" role="tablist" aria-label="Filter drop buckets">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={bucketFilter === "all"}
                                    className={`shop-chip-btn ${bucketFilter === "all" ? "is-active" : ""}`}
                                    onClick={() => setBucketFilter("all")}
                                >
                                    All ({draft.rows.length})
                                </button>
                                {DROP_BUCKETS.map((bucket) => (
                                    <button
                                        key={bucket.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={bucketFilter === bucket.id}
                                        className={`shop-chip-btn ${bucketFilter === bucket.id ? "is-active" : ""}`}
                                        title={bucket.description}
                                        onClick={() => setBucketFilter(bucket.id)}
                                    >
                                        {bucket.shortLabel} ({bucketCounts[bucket.id]})
                                    </button>
                                ))}
                            </div>
                            <input
                                type="search"
                                className="shop-editor-input drop-row-search"
                                placeholder="Filter rows…"
                                value={rowSearch}
                                onChange={(e) => setRowSearch(e.target.value)}
                            />
                        </div>

                        {/* Authentic OSRS Drop Table List */}
                        <div className="drop-rows-viewport">
                            {visibleRows.length === 0 ? (
                                <div className="drop-empty-table">
                                    <p>
                                        {draft.rows.length === 0
                                            ? `${draft.npcName} has no drops configured yet.`
                                            : "No drop rows match this filter."}
                                    </p>
                                    <button
                                        type="button"
                                        className="cache-editor-create-button"
                                        onClick={() => setCompanionTab("add")}
                                    >
                                        + Add Items or Shared Tables
                                    </button>
                                </div>
                            ) : (
                                <div className="drop-rows-list" role="table" aria-label="NPC drop table rows">
                                    <div className="drop-row-header" role="row">
                                        <span>Item / Subtable</span>
                                        <span>Bucket</span>
                                        <span>Quantity</span>
                                        <span>Rate (Weight / Out of)</span>
                                        <span>Rarity</span>
                                        <span />
                                    </div>
                                    {visibleRows.map((row) => {
                                        const meta = row.itemId ? itemMeta[row.itemId] : undefined;
                                        const displayName = row.kind === "item" ? (meta?.name ?? row.name) : row.name;
                                        const chance = computeDropChance(row, draft);
                                        const rarity = classifyOsrsRarity(chance, row.bucket === "always");
                                        return (
                                            <div key={row.uid} className={`drop-row-item is-tier-${rarity.tier}`} role="row">
                                                {/* Item / Subtable info */}
                                                <div className="drop-row-item-col">
                                                    <div className="drop-row-icon-box">
                                                        {row.kind === "item" && row.itemId ? (
                                                            <ItemIcon
                                                                client={client}
                                                                clientReady={clientReady}
                                                                itemId={row.itemId}
                                                                refreshKey={customIconRevision}
                                                                size={30}
                                                            />
                                                        ) : row.kind === "shared" ? (
                                                            <span className="drop-special-icon" title="Shared Subtable">◈</span>
                                                        ) : (
                                                            <span className="drop-special-icon is-nothing" title="Nothing">⊘</span>
                                                        )}
                                                        {row.noted ? <span className="drop-noted-pip" title="Drops as bank note">N</span> : null}
                                                    </div>
                                                    <div className="drop-row-title-block">
                                                        <strong>{displayName}</strong>
                                                        <span className="cache-editor-mono drop-row-sub">
                                                            {row.kind === "item"
                                                                ? `#${row.itemId}${meta?.value ? ` · ${formatCompactPrice(meta.value)} gp` : ""}${meta?.custom ? " · Custom" : ""}`
                                                                : row.kind === "shared"
                                                                    ? `Subtable: ${row.sharedTable}`
                                                                    : "Empty roll (Nothing)"}
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Bucket selector */}
                                                <div className="drop-row-bucket-col">
                                                    <select
                                                        aria-label={`Drop bucket for ${displayName}`}
                                                        className="shop-editor-input drop-inline-select"
                                                        value={row.bucket}
                                                        onChange={(e) => {
                                                            const nextBucket = e.target.value as DropBucket;
                                                            updateRow(row.uid, {
                                                                bucket: nextBucket,
                                                                outOf: nextBucket === "main" ? draft.mainMaxRoll : row.outOf,
                                                            });
                                                        }}
                                                    >
                                                        {DROP_BUCKETS.map((b) => (
                                                            <option key={b.id} value={b.id}>{b.shortLabel}</option>
                                                        ))}
                                                    </select>
                                                    {(row.bucket === "pre_roll" || row.bucket === "separate") && draft.rolls > 1 ? (
                                                        <label className="drop-tiny-check" title="Roll only once per kill even when Rolls > 1">
                                                            <input
                                                                type="checkbox"
                                                                checked={row.oncePerKill}
                                                                onChange={(e) => updateRow(row.uid, { oncePerKill: e.target.checked })}
                                                            />
                                                            <span>1×/kill</span>
                                                        </label>
                                                    ) : null}
                                                </div>

                                                {/* Quantity */}
                                                <div className="drop-row-qty-col">
                                                    {row.kind === "item" ? (
                                                        <>
                                                            <div className="drop-qty-inputs">
                                                                <input
                                                                    type="number"
                                                                    aria-label={`Min quantity for ${displayName}`}
                                                                    min={1}
                                                                    max={2147483647}
                                                                    className="shop-editor-input drop-tiny-num"
                                                                    value={row.minQty}
                                                                    onChange={(e) => {
                                                                        const min = Math.max(1, Math.floor(Number(e.target.value) || 1));
                                                                        updateRow(row.uid, { minQty: min, maxQty: Math.max(min, row.maxQty) });
                                                                    }}
                                                                />
                                                                <span>–</span>
                                                                <input
                                                                    type="number"
                                                                    aria-label={`Max quantity for ${displayName}`}
                                                                    min={row.minQty}
                                                                    max={2147483647}
                                                                    className="shop-editor-input drop-tiny-num"
                                                                    value={row.maxQty}
                                                                    onChange={(e) => {
                                                                        const max = Math.max(row.minQty, Math.floor(Number(e.target.value) || row.minQty));
                                                                        updateRow(row.uid, { maxQty: max });
                                                                    }}
                                                                />
                                                            </div>
                                                            <label className="drop-tiny-check">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={row.noted}
                                                                    onChange={(e) => updateRow(row.uid, { noted: e.target.checked })}
                                                                />
                                                                <span>Noted</span>
                                                            </label>
                                                        </>
                                                    ) : (
                                                        <span className="drop-muted-dash">—</span>
                                                    )}
                                                </div>

                                                {/* Weight / Out of */}
                                                <div className="drop-row-rate-col">
                                                    {row.bucket === "always" ? (
                                                        <span className="drop-always-text">Guaranteed (100%)</span>
                                                    ) : (
                                                        <div className="drop-rate-inputs">
                                                            <input
                                                                type="number"
                                                                aria-label={`Weight for ${displayName}`}
                                                                min={0.0001}
                                                                step="any"
                                                                className="shop-editor-input drop-tiny-num"
                                                                value={row.weight}
                                                                onChange={(e) => updateRow(row.uid, { weight: Math.max(0.0001, Number(e.target.value) || 0) })}
                                                            />
                                                            <span>/</span>
                                                            {row.bucket === "main" ? (
                                                                <span className="drop-pool-denom" title="Main table denominator (Main Pool)">
                                                                    {poolStats?.effectivePool ?? draft.mainMaxRoll}
                                                                </span>
                                                            ) : (
                                                                <input
                                                                    type="number"
                                                                    aria-label={`Denominator for ${displayName}`}
                                                                    min={1}
                                                                    step="any"
                                                                    className="shop-editor-input drop-tiny-num"
                                                                    value={row.outOf}
                                                                    onChange={(e) => updateRow(row.uid, { outOf: Math.max(1, Number(e.target.value) || 1) })}
                                                                />
                                                            )}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* OSRS Wiki Color-Coded Rarity Badge */}
                                                <div className="drop-row-rarity-col">
                                                    <span className={`osrs-rarity-pill is-${rarity.tier}`} title={`${rarity.label} · ${rarity.percent}`}>
                                                        <strong>{rarity.fraction}</strong>
                                                        <span>{rarity.percent}</span>
                                                    </span>
                                                </div>

                                                {/* Row actions */}
                                                <div className="drop-row-actions-col">
                                                    <button
                                                        type="button"
                                                        className="drop-icon-btn"
                                                        title="Duplicate row"
                                                        aria-label={`Duplicate ${displayName}`}
                                                        onClick={() => duplicateRow(row.uid)}
                                                    >
                                                        ⧉
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="drop-icon-btn is-danger"
                                                        title="Remove drop"
                                                        aria-label={`Remove ${displayName}`}
                                                        onClick={() => removeRow(row.uid)}
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Right Companion Panel: 3D NPC Showcase + Add Drops | Simulate Kills | Copy Table */}
                    <aside className="osrs-shop-companion" aria-label="Drop tools and loot simulator">
                        {loaded?.npc ? (
                            <DropNpcShowcase
                                npc={loaded.npc}
                                preview={loaded.preview}
                                extraModels={extraNpcModels}
                                client={client}
                                clientReady={clientReady}
                            />
                        ) : null}

                        <div className="drop-companion-tabs" role="tablist" aria-label="Drop editor tools">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={companionTab === "add"}
                                className={`osrs-companion-tab ${companionTab === "add" ? "is-active" : ""}`}
                                onClick={() => setCompanionTab("add")}
                            >
                                + Add Drops
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={companionTab === "simulate"}
                                className={`osrs-companion-tab ${companionTab === "simulate" ? "is-active" : ""}`}
                                onClick={() => setCompanionTab("simulate")}
                            >
                                Simulate Kills
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={companionTab === "copy"}
                                className={`osrs-companion-tab ${companionTab === "copy" ? "is-active" : ""}`}
                                onClick={() => setCompanionTab("copy")}
                            >
                                Copy Table
                            </button>
                        </div>

                        <div className="osrs-companion-body">
                            {/* TAB 1: Add Drops & Shared Subtables */}
                            {companionTab === "add" ? (
                                <div className="shop-add-panel">
                                    <div className="shop-field-group">
                                        <label htmlFor="drop-add-bucket">Target Drop Section</label>
                                        <select
                                            id="drop-add-bucket"
                                            className="shop-editor-input"
                                            value={addBucket}
                                            onChange={(e) => setAddBucket(e.target.value as DropBucket)}
                                        >
                                            {DROP_BUCKETS.map((b) => (
                                                <option key={b.id} value={b.id}>{b.label}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="shop-field-row-3">
                                        <div className="shop-field-group">
                                            <label htmlFor="drop-add-min">Min Qty</label>
                                            <input
                                                id="drop-add-min"
                                                type="number"
                                                min={1}
                                                className="shop-editor-input"
                                                value={addMinQty}
                                                onChange={(e) => {
                                                    const n = Math.max(1, Math.floor(Number(e.target.value) || 1));
                                                    setAddMinQty(n);
                                                    if (addMaxQty < n) setAddMaxQty(n);
                                                }}
                                            />
                                        </div>
                                        <div className="shop-field-group">
                                            <label htmlFor="drop-add-max">Max Qty</label>
                                            <input
                                                id="drop-add-max"
                                                type="number"
                                                min={addMinQty}
                                                className="shop-editor-input"
                                                value={addMaxQty}
                                                onChange={(e) => setAddMaxQty(Math.max(addMinQty, Math.floor(Number(e.target.value) || addMinQty)))}
                                            />
                                        </div>
                                        <div className="shop-field-group drop-add-noted-box">
                                            <label>Noted</label>
                                            <label className="osrs-mini-toggle">
                                                <input type="checkbox" checked={addNoted} onChange={(e) => setAddNoted(e.target.checked)} />
                                                <span>{addNoted ? "Yes" : "No"}</span>
                                            </label>
                                        </div>
                                    </div>

                                    {addBucket !== "always" ? (
                                        <div className="shop-field-group">
                                            <label>Default Drop Rate</label>
                                            <div className="shop-add-defaults">
                                                <input
                                                    type="number"
                                                    aria-label="Default drop weight"
                                                    min={0.0001}
                                                    step="any"
                                                    className="shop-editor-input"
                                                    placeholder="Weight"
                                                    value={addWeight}
                                                    onChange={(e) => setAddWeight(Math.max(0.0001, Number(e.target.value) || 1))}
                                                />
                                                <input
                                                    type="number"
                                                    aria-label="Default drop denominator"
                                                    min={1}
                                                    disabled={addBucket === "main"}
                                                    className="shop-editor-input"
                                                    value={addBucket === "main" ? draft.mainMaxRoll : addOutOf}
                                                    onChange={(e) => setAddOutOf(Math.max(1, Number(e.target.value) || 128))}
                                                />
                                            </div>
                                            <div className="shop-chip-row">
                                                {RARITY_PRESETS.map((preset) => (
                                                    <button
                                                        key={preset.label}
                                                        type="button"
                                                        className="shop-chip-btn"
                                                        onClick={() => {
                                                            if (addBucket === "main") {
                                                                setAddWeight(Math.max(0.01, Math.round((draft.mainMaxRoll / preset.outOf) * 100) / 100));
                                                            } else {
                                                                setAddWeight(preset.weight);
                                                                setAddOutOf(preset.outOf);
                                                            }
                                                        }}
                                                    >
                                                        {preset.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    ) : null}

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

                                    <input
                                        type="search"
                                        aria-label="Search items to add as drops"
                                        className="shop-editor-input"
                                        placeholder={catalogFilter === "custom" ? "Filter custom items…" : "Search item name or ID (e.g. Abyssal whip)…"}
                                        value={itemQuery}
                                        onChange={(e) => setItemQuery(e.target.value)}
                                    />

                                    <div className="osrs-inventory-shelf" aria-label="Drop item picker">
                                        {itemSearchBusy ? <div className="cache-editor-empty-list">Searching items…</div> : null}
                                        {!itemSearchBusy && catalogItems.length > 0 ? (
                                            <div className="osrs-inventory-grid">
                                                {catalogItems.map((item) => (
                                                    <button
                                                        key={item.id}
                                                        type="button"
                                                        className="osrs-inv-tile"
                                                        title={`${item.name} (#${item.id}) · Click to add to ${addBucket}`}
                                                        onClick={() => addItemDrop(item.id, item.name)}
                                                    >
                                                        <ItemIcon
                                                            client={client}
                                                            clientReady={clientReady}
                                                            itemId={item.id}
                                                            refreshKey={customIconRevision}
                                                            size={32}
                                                        />
                                                        <span className="osrs-inv-tile-name">{item.name}</span>
                                                        {item.custom ? <span className="osrs-inv-tile-custom">C</span> : null}
                                                    </button>
                                                ))}
                                            </div>
                                        ) : null}
                                        {!itemSearchBusy && catalogItems.length === 0 ? (
                                            <div className="cache-editor-empty-list">
                                                {catalogFilter === "custom"
                                                    ? "No custom items match."
                                                    : itemQuery.trim()
                                                        ? "No items matched."
                                                        : "Search any OSRS or custom item above, then click to add it to this drop table."}
                                            </div>
                                        ) : null}
                                    </div>

                                    <div className="shop-manual-add">
                                        <div className="cache-editor-inline-control">
                                            <input
                                                type="number"
                                                min={1}
                                                aria-label="Add drop by item ID"
                                                className="shop-editor-input"
                                                placeholder="Add by Item ID…"
                                                value={manualItemId}
                                                onChange={(e) => setManualItemId(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === "Enter") {
                                                        const id = Number(manualItemId);
                                                        if (Number.isInteger(id) && id > 0) {
                                                            addItemDrop(id);
                                                            setManualItemId("");
                                                        }
                                                    }
                                                }}
                                            />
                                            <button
                                                type="button"
                                                className="cache-editor-create-button"
                                                onClick={() => {
                                                    const id = Number(manualItemId);
                                                    if (Number.isInteger(id) && id > 0) {
                                                        addItemDrop(id);
                                                        setManualItemId("");
                                                    }
                                                }}
                                            >
                                                Add #
                                            </button>
                                            <button
                                                type="button"
                                                className="cache-editor-secondary-button"
                                                title="Add an explicit Nothing / empty roll slot to Main Table"
                                                onClick={addNothingSlot}
                                            >
                                                + Nothing
                                            </button>
                                        </div>
                                    </div>

                                    {/* Shared OSRS Subtables (RDT, Gem, Herb, Seed, etc.) */}
                                    {indexDoc.sharedTables.length > 0 ? (
                                        <div className="drop-subtables-section">
                                            <label>Shared OSRS Drop Subtables</label>
                                            <div className="shop-chip-row">
                                                {indexDoc.sharedTables.map((sub) => (
                                                    <button
                                                        key={sub.key}
                                                        type="button"
                                                        className="shop-chip-btn"
                                                        title={`Add ${sub.label} (${sub.entryCount} entries)`}
                                                        onClick={() => addSharedTableDrop(sub)}
                                                    >
                                                        + {sub.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    ) : null}
                                </div>
                            ) : null}

                            {/* TAB 2: OSRS Loot Tracker Kill Simulator */}
                            {companionTab === "simulate" ? (
                                <div className="drop-sim-panel">
                                    <div className="drop-sim-actions">
                                        {[1, 10, 100, 1000].map((count) => (
                                            <button
                                                key={count}
                                                type="button"
                                                className="osrs-stone-btn"
                                                onClick={() => handleRunSimulation(count)}
                                            >
                                                {count === 1 ? "1 Kill" : `${count.toLocaleString()} Kills`}
                                            </button>
                                        ))}
                                        {simulation ? (
                                            <button
                                                type="button"
                                                className="cache-editor-secondary-button"
                                                onClick={() => setSimulation(null)}
                                            >
                                                Clear
                                            </button>
                                        ) : null}
                                    </div>

                                    {simulation ? (
                                        <div className="osrs-loot-tracker" aria-label="Simulated loot tracker">
                                            <header className="osrs-loot-tracker-header">
                                                <div>
                                                    <strong>{draft.npcName} × {simulation.kills.toLocaleString()}</strong>
                                                    <span>Total: {simulation.totalValue.toLocaleString()} gp ({formatCompactPrice(simulation.averagePerKill)} / kill)</span>
                                                </div>
                                            </header>
                                            {simulation.items.length === 0 ? (
                                                <div className="cache-editor-empty-list">No items dropped in {simulation.kills} simulated kills.</div>
                                            ) : (
                                                <div className="osrs-loot-grid">
                                                    {simulation.items.map((item) => {
                                                        const stack = formatOsrsStack(item.totalAmount);
                                                        return (
                                                            <div
                                                                key={`${item.itemId}:${item.noted ? 1 : 0}`}
                                                                className="osrs-shop-slot"
                                                                title={`${item.name}${item.noted ? " (noted)" : ""}\nTotal: ${item.totalAmount.toLocaleString()} (${item.dropCount} drops)\nValue: ${item.totalValue.toLocaleString()} gp`}
                                                            >
                                                                <span className={`osrs-slot-qty is-${stack.tone}`}>{stack.text}</span>
                                                                <ItemIcon
                                                                    client={client}
                                                                    clientReady={clientReady}
                                                                    itemId={item.itemId}
                                                                    refreshKey={customIconRevision}
                                                                    size={34}
                                                                />
                                                                {item.noted ? <span className="drop-noted-pip">N</span> : null}
                                                                <span className="osrs-slot-price">{formatCompactPrice(item.totalValue)}</span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        <div className="shop-empty-inspector">
                                            <p>Test your drop rates live! Simulate 1 to 1,000 kills using the exact Always, Pre-Roll, Main Pool, Separate, Tertiary, and Shared Subtable rules.</p>
                                            <button
                                                type="button"
                                                className="cache-editor-create-button"
                                                onClick={() => handleRunSimulation(100)}
                                            >
                                                Roll 100 Kills
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ) : null}

                            {/* TAB 3: Copy Drops from Another NPC */}
                            {companionTab === "copy" ? (
                                <div className="shop-keepers-panel">
                                    <div className="shop-field-group">
                                        <label htmlFor="drop-copy-search">Copy drop table from an existing monster</label>
                                        <input
                                            id="drop-copy-search"
                                            type="search"
                                            className="shop-editor-input"
                                            placeholder="Search monster (e.g. General Graardor, Vorkath)…"
                                            value={copyQuery}
                                            onChange={(e) => setCopyQuery(e.target.value)}
                                        />
                                        <span className="cache-editor-help">
                                            Replaces the current draft rows with the chosen monster&apos;s drop table so you can tweak it for {draft.npcName}.
                                        </span>
                                    </div>
                                    <div className="shop-keeper-list">
                                        {copyHits.map((npc) => (
                                            <div key={npc.id} className="shop-keeper-row">
                                                <div>
                                                    <strong>{npc.name}</strong>
                                                    <span className="cache-editor-mono">
                                                        #{npc.id} · Lv{npc.combatLevel} · {npc.dropCount} drops
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    className="cache-editor-create-button"
                                                    onClick={() => void handleCopyFromNpc(npc.id)}
                                                >
                                                    Copy
                                                </button>
                                            </div>
                                        ))}
                                        {copyQuery.trim() && copyHits.length === 0 ? (
                                            <div className="cache-editor-empty-list">No monsters with drop tables matched &ldquo;{copyQuery}&rdquo;.</div>
                                        ) : null}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    </aside>
                </div>
            )}
        </div>
    );
}
