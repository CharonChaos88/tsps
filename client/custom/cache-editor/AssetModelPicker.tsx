import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchContent } from "../../network/serverConnection/contentApi";
import type { OsrsClient } from "../../game/OsrsClient";
import { CustomModelRegistry } from "../items/CustomModelRegistry";
import {
    type AssetListing, type AssetRow, type LibraryEntry,
    assetBytesPath, assetsPath, base64ToInt8Array, inspectPath, libraryModelPath, libraryPath, searchPath,
} from "./CacheEditorModel";
import { createPreviewRenderer, type ExtraModelBytes, type PreviewRenderer } from "./CacheEditorPreview";
import { ItemModelPairUploader } from "./ItemModelPairUploader";
import type { ModelSlotRef } from "./MakerModel";

export type ModelBytesCache = {
    /** Returns a numeric preview ID (positive for cache/asset, negative virtual ID for unloaded library path). */
    registerLibraryBytes: (path: string, bytes: Int8Array) => number;
    registerAssetBytes: (id: number, bytes: Int8Array) => void;
    previewIdFor: (ref: ModelSlotRef) => number | null;
    extraModels: ExtraModelBytes;
};

type PickerSource = "library" | "uploaded" | "cache";

type PickerProps = {
    title: string;
    authoring?: string;
    client?: OsrsClient;
    clientReady: boolean;
    modelCache: ModelBytesCache;
    onPick: (ref: ModelSlotRef) => void;
    onPickPair?: (pair: { drop: ModelSlotRef; equip: ModelSlotRef }) => void;
    onClose: () => void;
    onAssetUploaded?: () => void;
};

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
});

export function AssetModelPicker({
    title, authoring, client, clientReady, modelCache, onPick, onPickPair, onClose, onAssetUploaded,
}: PickerProps) {
    const [source, setSource] = useState<PickerSource>("library");
    const [libraryEntries, setLibraryEntries] = useState<LibraryEntry[]>([]);
    const [assets, setAssets] = useState<AssetListing | null>(null);
    const [filter, setFilter] = useState("");
    const [manualId, setManualId] = useState("");
    const [defKind, setDefKind] = useState<"item" | "npc">("item");
    const [defQuery, setDefQuery] = useState("");
    const [defModels, setDefModels] = useState<Array<{ id: number; label: string }>>([]);
    const [loadingList, setLoadingList] = useState(false);
    const [listError, setListError] = useState<string | null>(null);
    const [selected, setSelected] = useState<ModelSlotRef | null>(null);
    const [previewId, setPreviewId] = useState<number | null>(null);
    const [previewStatus, setPreviewStatus] = useState<string | null>(null);
    const [view, setView] = useState({ yaw: 0, pitch: 0, zoom: 1 });
    const [uploading, setUploading] = useState(false);
    const [showPairUpload, setShowPairUpload] = useState(false);

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rendererRef = useRef<PreviewRenderer | null>(null);
    const dragRef = useRef<{ pointerId: number; button: number; x: number; y: number; yaw: number; pitch: number; zoom: number; moved: boolean } | null>(null);
    const fileRef = useRef<HTMLInputElement | null>(null);
    const defSearchGen = useRef(0);

    const suppressNextWindowContextMenu = useCallback(() => {
        const block = (event: MouseEvent) => { event.preventDefault(); };
        window.addEventListener("contextmenu", block, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("contextmenu", block, true), 400);
    }, []);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const handleWheel = (event: WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const factor = event.deltaY > 0 ? 0.9 : 1.1;
            setView((current) => ({ ...current, zoom: Math.max(0.25, Math.min(6, current.zoom * factor)) }));
        };
        canvas.addEventListener("wheel", handleWheel, { passive: false });
        return () => canvas.removeEventListener("wheel", handleWheel);
    }, []);

    const callAuthoring = useCallback(async (path: string, body?: unknown) => {
        if (!authoring) throw new Error("Start the server with CACHE_EDITOR_ENABLED=1 to browse local asset files.");
        const response = await fetch(`${authoring}${path}`, body === undefined ? undefined : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        const answer = await response.json().catch(() => null);
        if (!response.ok) throw new Error(answer?.error ?? `${path} failed (${response.status})`);
        return answer;
    }, [authoring]);

    const loadLibrary = useCallback(async () => {
        if (!authoring) {
            setLibraryEntries([]);
            setListError("Start the server with CACHE_EDITOR_ENABLED=1 to browse server/data/models.");
            return;
        }
        setLoadingList(true);
        setListError(null);
        try {
            const body = await callAuthoring(libraryPath("model"));
            setLibraryEntries(Array.isArray(body?.entries) ? body.entries : []);
        } catch (failure) {
            setListError(String((failure as Error).message ?? failure));
        } finally {
            setLoadingList(false);
        }
    }, [authoring, callAuthoring]);

    const loadAssets = useCallback(async (offset = 0) => {
        setLoadingList(true);
        setListError(null);
        try {
            const body = await fetchContent(assetsPath("model", offset, 100));
            if (body?.error) throw new Error(body.error);
            setAssets(body as AssetListing);
        } catch (failure) {
            setListError(String((failure as Error).message ?? failure));
        } finally {
            setLoadingList(false);
        }
    }, []);

    useEffect(() => {
        if (source === "library") void loadLibrary();
        else void loadAssets(0);
    }, [loadAssets, loadLibrary, source]);

    const previewRef = useCallback(async (ref: ModelSlotRef) => {
        setSelected(ref);
        setView({ yaw: 0, pitch: 0, zoom: 1 });
        setPreviewStatus("Loading model preview…");
        try {
            if (ref.source === "cache") {
                setPreviewId(ref.id);
                setPreviewStatus(null);
                return;
            }
            if (ref.source === "asset") {
                if (CustomModelRegistry.get(ref.id) || modelCache.extraModels.has(ref.id)) {
                    setPreviewId(ref.id);
                    setPreviewStatus(null);
                    return;
                }
                const body = await callAuthoring(assetBytesPath("model", ref.id));
                const bytes = base64ToInt8Array(body.data);
                modelCache.registerAssetBytes(ref.id, bytes);
                setPreviewId(ref.id);
                setPreviewStatus(null);
                return;
            }
            const existing = modelCache.previewIdFor(ref);
            if (existing !== null && (CustomModelRegistry.get(existing) || modelCache.extraModels.has(existing))) {
                setPreviewId(existing);
                setPreviewStatus(null);
                return;
            }
            const body = await callAuthoring(libraryModelPath(ref.path));
            const bytes = base64ToInt8Array(body.data);
            const virtualId = modelCache.registerLibraryBytes(ref.path, bytes);
            if (body.stored) {
                modelCache.registerAssetBytes(body.stored, bytes);
            }
            setPreviewId(virtualId);
            setPreviewStatus(null);
        } catch (failure) {
            setPreviewId(null);
            setPreviewStatus(String((failure as Error).message ?? failure));
        }
    }, [callAuthoring, modelCache]);

    const searchFromDefinition = useCallback(async (needle = defQuery, targetKind = defKind) => {
        const trimmed = needle.trim();
        const generation = ++defSearchGen.current;
        if (!trimmed) {
            setDefModels([]);
            return;
        }
        setListError(null);
        try {
            const body = await fetchContent(searchPath(trimmed, targetKind, 10));
            if (generation !== defSearchGen.current) return;
            const hits = Array.isArray(body?.hits) ? body.hits : [];
            const found: Array<{ id: number; label: string }> = [];
            const seen = new Set<number>();
            for (const hit of hits.slice(0, 6)) {
                const detail = await fetchContent(inspectPath(targetKind, hit.id)).catch(() => null);
                if (generation !== defSearchGen.current) return;
                const values = detail?.values ?? {};
                const candidates: Array<[string, unknown]> = targetKind === "item"
                    ? [["inv", values.model], ["male", values.maleModel], ["female", values.femaleModel], ["maleHead", values.maleHeadModel], ["femaleHead", values.femaleHeadModel]]
                    : [
                        ...((Array.isArray(values.modelIds) ? values.modelIds : []).map((id: unknown, i: number) => [`body #${i + 1}`, id] as [string, unknown])),
                        ...((Array.isArray(values.chatheadModelIds) ? values.chatheadModelIds : []).map((id: unknown, i: number) => [`head #${i + 1}`, id] as [string, unknown])),
                    ];
                for (const [role, value] of candidates) {
                    if (Number.isInteger(value) && (value as number) >= 0 && !seen.has(value as number)) {
                        seen.add(value as number);
                        found.push({ id: value as number, label: `${hit.name ?? `${targetKind} ${hit.id}`} (${role})` });
                    }
                }
            }
            if (generation !== defSearchGen.current) return;
            setDefModels(found);
            if (!found.length) setListError(`No models found for "${trimmed}"`);
        } catch (failure) {
            if (generation === defSearchGen.current) setListError(String((failure as Error).message ?? failure));
        }
    }, [defKind, defQuery]);

    // Auto-search cache item/NPC models as the user types a name or ID.
    useEffect(() => {
        if (source !== "cache") return;
        const trimmed = defQuery.trim();
        if (!trimmed) {
            defSearchGen.current++;
            setDefModels([]);
            return;
        }
        const timer = window.setTimeout(() => void searchFromDefinition(trimmed, defKind), 180);
        return () => window.clearTimeout(timer);
    }, [defKind, defQuery, searchFromDefinition, source]);

    const uploadLocalDat = useCallback(async (file: File) => {
        setUploading(true);
        setListError(null);
        try {
            const data = await readBase64(file);
            const body = await callAuthoring("/assets", { kind: "model", name: file.name, data });
            const bytes = base64ToInt8Array(data);
            modelCache.registerAssetBytes(body.asset.id, bytes);
            await loadAssets(0);
            onAssetUploaded?.();
            await previewRef({ source: "asset", id: body.asset.id, name: body.asset.name });
        } catch (failure) {
            setListError(String((failure as Error).message ?? failure));
        } finally {
            setUploading(false);
        }
    }, [callAuthoring, loadAssets, modelCache, onAssetUploaded, previewRef]);

    useEffect(() => {
        if (!canvasRef.current) return;
        const canvas = canvasRef.current;
        if (previewId === null) {
            canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
            return;
        }
        if (!client) { setPreviewStatus("Game client unavailable for 3D preview"); return; }
        if (!clientReady) { setPreviewStatus("Waiting for cache loaders…"); return; }
        rendererRef.current ??= createPreviewRenderer(client);
        const error = rendererRef.current.draw(canvas, {
            kind: "model",
            id: previewId,
            spec: { modelIds: [previewId], direct: true },
            extraModels: modelCache.extraModels,
            yaw: view.yaw,
            pitch: view.pitch,
            zoom: view.zoom,
        }, 280);
        setPreviewStatus(error);
    }, [client, clientReady, modelCache.extraModels, previewId, view]);

    const filteredLibrary = useMemo(() => {
        const needle = filter.trim().toLowerCase();
        if (!needle) return libraryEntries;
        return libraryEntries.filter((entry) => entry.path.toLowerCase().includes(needle) || entry.name.toLowerCase().includes(needle));
    }, [filter, libraryEntries]);

    const filteredUploads = useMemo(() => {
        const list = assets?.mine ?? [];
        const needle = filter.trim().toLowerCase();
        if (!needle) return list;
        return list.filter((asset) => asset.name.toLowerCase().includes(needle) || String(asset.id).includes(needle));
    }, [assets, filter]);

    const filteredCacheIds = useMemo(() => {
        const list = assets?.cache ?? [];
        const needle = filter.trim();
        if (!needle) return list;
        return list.filter((id) => String(id).includes(needle));
    }, [assets, filter]);

    return (
        <div className="cache-editor-create-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
            <section
                className="cache-editor-create-dialog maker-picker-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="maker-picker-title"
                onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } }}
            >
                <header className="cache-editor-create-dialog-header">
                    <div>
                        <span className="cache-editor-eyebrow">MODEL BROWSER</span>
                        <h2 id="maker-picker-title">{title}</h2>
                        <p>Browse and preview models from the asset library (including custom models not loaded in the cache yet), your uploaded assets, or cache index 7.</p>
                    </div>
                    <button type="button" className="cache-editor-create-close" aria-label="Close model browser" onClick={onClose}>×</button>
                </header>

                <div className="maker-picker-tabs" role="tablist" aria-label="Model sources">
                    <button type="button" role="tab" aria-selected={source === "library"} className={`cache-editor-detail-tab ${source === "library" ? "is-active" : ""}`} onClick={() => setSource("library")}>
                        Asset library (data/models)
                    </button>
                    <button type="button" role="tab" aria-selected={source === "uploaded"} className={`cache-editor-detail-tab ${source === "uploaded" ? "is-active" : ""}`} onClick={() => setSource("uploaded")}>
                        Uploaded assets ({assets?.mine.length ?? 0})
                    </button>
                    <button type="button" role="tab" aria-selected={source === "cache"} className={`cache-editor-detail-tab ${source === "cache" ? "is-active" : ""}`} onClick={() => setSource("cache")}>
                        Cache models (index 7)
                    </button>
                </div>

                <div className="maker-picker-body">
                    <div className="maker-picker-list-pane">
                        <div className="cache-editor-inline-control">
                            <input
                                type="search"
                                placeholder={source === "library" ? "Filter data/models/*.dat…" : source === "uploaded" ? "Filter uploaded models…" : "Filter page by model ID…"}
                                value={filter}
                                onChange={(event) => setFilter(event.target.value)}
                                style={{ flex: 1 }}
                            />
                            {source === "uploaded" ? (
                                <>
                                    <button type="button" className="cache-editor-secondary-button" disabled={uploading || !authoring} onClick={() => setShowPairUpload((open) => !open)}>
                                        {showPairUpload ? "Hide pair upload" : "+ Upload drop + equip"}
                                    </button>
                                    <button type="button" className="cache-editor-secondary-button" disabled={uploading || !authoring} onClick={() => fileRef.current?.click()}>
                                        {uploading ? "Uploading…" : "+ Upload .dat"}
                                    </button>
                                    <input
                                        ref={fileRef}
                                        type="file"
                                        accept=".dat"
                                        style={{ display: "none" }}
                                        onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadLocalDat(file); event.target.value = ""; }}
                                    />
                                </>
                            ) : null}
                        </div>

                        {source === "uploaded" && showPairUpload ? (
                            <ItemModelPairUploader
                                authoring={authoring}
                                modelCache={modelCache}
                                compact
                                actionLabel={onPickPair ? "Upload & apply drop + equip" : "Upload drop.dat + equip.dat"}
                                onCancel={() => setShowPairUpload(false)}
                                onUploaded={(pair) => {
                                    setShowPairUpload(false);
                                    void loadAssets(0);
                                    void loadLibrary();
                                    onAssetUploaded?.();
                                    if (onPickPair) {
                                        onPickPair({ drop: pair.dropRef, equip: pair.equipRef });
                                        onClose();
                                    } else {
                                        void previewRef(pair.dropRef);
                                    }
                                }}
                            />
                        ) : null}

                        {source === "cache" ? (
                            <div className="maker-picker-cache-tools">
                                <div className="cache-editor-inline-control">
                                    <input
                                        type="number"
                                        min="0"
                                        placeholder="Jump to model ID (e.g. 15402)"
                                        value={manualId}
                                        onChange={(event) => setManualId(event.target.value)}
                                        onKeyDown={(event) => {
                                            if (event.key === "Enter" && manualId.trim() !== "") {
                                                const id = Number(manualId);
                                                if (Number.isInteger(id) && id >= 0) void previewRef({ source: id >= 1000000 ? "asset" : "cache", id });
                                            }
                                        }}
                                        style={{ flex: 1 }}
                                    />
                                    <button
                                        type="button"
                                        className="cache-editor-secondary-button"
                                        onClick={() => {
                                            const id = Number(manualId);
                                            if (Number.isInteger(id) && id >= 0) void previewRef({ source: id >= 1000000 ? "asset" : "cache", id });
                                        }}
                                    >
                                        Preview ID
                                    </button>
                                </div>
                                <div className="cache-editor-inline-control">
                                    <select value={defKind} onChange={(event) => setDefKind(event.target.value as "item" | "npc")}>
                                        <option value="item">From Item</option>
                                        <option value="npc">From NPC</option>
                                    </select>
                                    <input
                                        type="search"
                                        placeholder={`Find ${defKind} models by name or ID…`}
                                        value={defQuery}
                                        onChange={(event) => setDefQuery(event.target.value)}
                                        onKeyDown={(event) => { if (event.key === "Enter") void searchFromDefinition(); }}
                                        style={{ flex: 1 }}
                                    />
                                    <button type="button" className="cache-editor-secondary-button" onClick={() => void searchFromDefinition()}>Find</button>
                                </div>
                            </div>
                        ) : null}

                        {listError ? <div className="cache-editor-create-error" role="alert">{listError}</div> : null}

                        <div className="maker-picker-rows" role="listbox" aria-label="Available models">
                            {loadingList ? <div className="cache-editor-empty-list">Loading models…</div> : null}

                            {source === "library" && !loadingList ? (
                                <>
                                    {filteredLibrary.map((entry) => {
                                        const isSelected = selected?.source === "library" && selected.path === entry.path;
                                        return (
                                            <button
                                                type="button"
                                                key={entry.path}
                                                className={`maker-picker-row ${isSelected ? "is-selected" : ""}`}
                                                onClick={() => void previewRef({ source: "library", path: entry.path, name: entry.name, storedId: entry.stored ?? null })}
                                            >
                                                <span className="cache-editor-mono">{entry.path}</span>
                                                <span className="maker-picker-row-meta">
                                                    {entry.size !== undefined ? `${entry.size} B` : ""}
                                                    {entry.stored ? <span className="cache-editor-asset-badge">Asset #{entry.stored}</span> : <span className="cache-editor-source-badge">Not in cache</span>}
                                                </span>
                                            </button>
                                        );
                                    })}
                                    {filteredLibrary.length === 0 ? <div className="cache-editor-empty-list">No .dat models found under server/data/models.</div> : null}
                                </>
                            ) : null}

                            {source === "uploaded" && !loadingList ? (
                                <>
                                    {filteredUploads.map((asset: AssetRow) => {
                                        const isSelected = selected?.source === "asset" && selected.id === asset.id;
                                        return (
                                            <button
                                                type="button"
                                                key={asset.id}
                                                className={`maker-picker-row ${isSelected ? "is-selected" : ""}`}
                                                onClick={() => void previewRef({ source: "asset", id: asset.id, name: asset.name })}
                                            >
                                                <span><span className="cache-editor-mono">#{asset.id}</span> {asset.name}</span>
                                                <span className="maker-picker-row-meta">
                                                    {asset.size} B <span className="cache-editor-asset-badge">Asset</span>
                                                </span>
                                            </button>
                                        );
                                    })}
                                    {filteredUploads.length === 0 ? <div className="cache-editor-empty-list">No uploaded model assets yet. Use Upload .dat or pick from Asset library.</div> : null}
                                </>
                            ) : null}

                            {source === "cache" && !loadingList ? (
                                <>
                                    {defModels.length > 0 ? (
                                        <>
                                            <div className="cache-editor-list-heading">Models from {defKind} search <span>{defModels.length}</span></div>
                                            {defModels.map((entry) => {
                                                const isSelected = selected?.source === "cache" && selected.id === entry.id;
                                                return (
                                                    <button
                                                        type="button"
                                                        key={`def:${entry.id}`}
                                                        className={`maker-picker-row ${isSelected ? "is-selected" : ""}`}
                                                        onClick={() => void previewRef({ source: entry.id >= 1000000 ? "asset" : "cache", id: entry.id })}
                                                    >
                                                        <span><span className="cache-editor-mono">#{entry.id}</span> {entry.label}</span>
                                                        <span className="cache-editor-source-badge">Cache</span>
                                                    </button>
                                                );
                                            })}
                                        </>
                                    ) : null}
                                    <div className="cache-editor-list-heading">Cache archive models <span>{assets?.total ?? 0}</span></div>
                                    {filteredCacheIds.map((id) => {
                                        const isSelected = selected?.source === "cache" && selected.id === id;
                                        return (
                                            <button
                                                type="button"
                                                key={id}
                                                className={`maker-picker-row ${isSelected ? "is-selected" : ""}`}
                                                onClick={() => void previewRef({ source: "cache", id })}
                                            >
                                                <span className="cache-editor-mono">model {id}</span>
                                                <span className="cache-editor-source-badge">Cache</span>
                                            </button>
                                        );
                                    })}
                                    {assets && assets.total > assets.offset + assets.limit ? (
                                        <div className="cache-editor-next-page">
                                            <button type="button" className="cache-editor-secondary-button" onClick={() => void loadAssets(assets.offset + assets.limit)}>
                                                Load next {assets.limit}
                                            </button>
                                        </div>
                                    ) : null}
                                </>
                            ) : null}
                        </div>
                    </div>

                    <div className="maker-picker-preview-pane">
                        <div className="maker-picker-preview-label">
                            <strong>Live 3D Preview</strong>
                            <span>{selected ? (selected.source === "library" ? selected.path : `Model ${selected.id}`) : "Click any model to inspect"}</span>
                        </div>
                        <canvas
                            ref={canvasRef}
                            className="cache-editor-preview-canvas"
                            width={280}
                            height={280}
                            style={{ width: 280, height: 280, background: "radial-gradient(circle at 50% 42%, #232734 0%, #141720 68%, #0d0f15 100%)", border: "1px solid #262a33", cursor: "grab", touchAction: "none", overscrollBehavior: "contain" }}
                            onContextMenu={(event) => event.preventDefault()}
                            onPointerDown={(event) => {
                                if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
                                event.preventDefault();
                                dragRef.current = { pointerId: event.pointerId, button: event.button, x: event.clientX, y: event.clientY, yaw: view.yaw, pitch: view.pitch, zoom: view.zoom, moved: false };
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
                        {previewStatus ? <p className="cache-editor-preview-warning">{previewStatus}</p> : null}
                        <div className="maker-picker-preview-controls">
                            <span className="cache-editor-help">Left-drag rotate · Right-click/drag or scroll zoom</span>
                            <button type="button" className="cache-editor-secondary-button" onClick={() => setView({ yaw: 0, pitch: 0, zoom: 1 })}>Reset view</button>
                        </div>
                        {selected?.source === "library" && !selected.storedId ? (
                            <p className="cache-editor-help">This model is in <code>server/data/models/</code> and is not loaded in the cache yet. It previews live right here and will auto-import as a <code>1000000+</code> asset when you save.</p>
                        ) : null}
                    </div>
                </div>

                <footer className="cache-editor-create-actions">
                    <span className="cache-editor-create-footer-help">
                        {selected ? (selected.source === "library" ? `Selected library model: ${selected.path}` : `Selected model ID ${selected.id}`) : "Choose a model on the left to preview and use it."}
                    </span>
                    <div>
                        <button
                            type="button"
                            className="cache-editor-create-button"
                            disabled={!selected}
                            onClick={() => { if (selected) { onPick(selected); onClose(); } }}
                        >
                            Use selected model
                        </button>
                        <button type="button" className="cache-editor-secondary-button" onClick={onClose}>Cancel</button>
                    </div>
                </footer>
            </section>
        </div>
    );
}
