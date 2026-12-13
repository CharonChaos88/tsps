import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchContent } from "../../network/serverConnection/contentApi";
import type { OsrsClient } from "../../game/OsrsClient";
import { CustomItemRegistry } from "../items/CustomItemRegistry";
import { CustomItemTextureRegistry } from "../items/CustomItemTextureRegistry";
import { CustomModelRegistry } from "../items/CustomModelRegistry";
import {
    POPULAR_CACHE_TEXTURES,
    type ItemTextureEffect,
    type ItemTextureEffectTarget,
    isNativeCacheTextureEffect,
    itemTextureEffectDynamicKey,
} from "../items/ItemTextureEffects";
import { SlotTextureEffectControls, TextureEffectSwatch } from "./ItemTextureEffectEditor";
import {
    type CacheDefinition, type CacheKind, type SpecialWeaponRow,
    assetBytesPath, base64ToInt8Array, gameplayPath, hexToPackedHsl, inspectPath,
    libraryModelPath, packedHslToHex, searchPath, specialWeaponsPath,
} from "./CacheEditorModel";
import {
    buildModelRecolorPairs, createPreviewRenderer, previewFrameCount, scanModelColors, scanModelTextures, sequenceFrameCount,
    type ExtraModelBytes, type ModelColorScan, type PreviewRenderer, type PreviewSpec,
} from "./CacheEditorPreview";
import { AssetModelPicker, type ModelBytesCache } from "./AssetModelPicker";
import { ItemModelPairUploader, type UploadedItemModelPair } from "./ItemModelPairUploader";
import { SpecialAttackCustomizer } from "./SpecialAttackCustomizer";
import { createDefaultCustomSpecial } from "./CustomSpecialAttackModel";
import { ItemIcon, type DropModelIconSpec } from "./ItemIcon";
import { NpcGearBuilder } from "./NpcGearBuilder";
import { NpcMakeoverPanel } from "./NpcMakeoverPanel";
import { MAKEOVER_SKIN_COLORS, equippedSlotCount } from "../npcs/CustomNpcAppearance";
import { CustomNpcAppearanceRegistry } from "../npcs/CustomNpcAppearanceRegistry";
import {
    CHATHEAD_PRESETS,
    type CustomNpcChatheadConfig,
    DEFAULT_CUSTOM_NPC_CHATHEAD,
} from "../npcs/CustomNpcChathead";
import { CustomNpcChatheadRegistry } from "../npcs/CustomNpcChatheadRegistry";
import {
    BONUS_GROUPS, BONUS_LABELS, EQUIPMENT_SLOT_BUTTONS, EQUIPMENT_SLOTS,
    ITEM_CATEGORY_LABELS, ITEM_COPY_GROUPS, NPC_COMBAT_PRESETS, NPC_COPY_GROUPS, SKILL_LABELS,
    WEAPON_BOOST_SKILLS, WEAPON_DRAIN_SKILLS, WEAPON_EFFECT_PRESETS, WEAPON_TARGET_CATEGORIES,
    type CustomItemJsonRow, type CustomNpcJsonRow,
    type EquipmentSlotKey, type ItemCamera2D, type ItemCategory, type ItemCopyGroup, type ItemMakerDraft,
    type ItemWeaponAttackAnim, type ModelSlotRef, type NpcCustomChatheadDraft,
    type NpcCopyGroup, type NpcMakerDraft, type RegularItemGameplayRow, type RegularItemSummary,
    type RegularNpcGameplayRow, type RegularNpcSummary,
    type ServerItemGameplay, type ServerNpcGameplay,
    type WeaponBoostSkill, type WeaponBoostStyle, type WeaponBurnSeverity, type WeaponDrainSkill,
    type WeaponEffect, type WeaponEffectType, type WeaponPoisonTier, type WeaponTargetCategory,
    DEFAULT_ITEM_CAMERA_2D,
    applyItemCameraDrag, applyItemCameraPan, applyItemCameraZoom,
    applyWeaponGameplayToNpcDraft,
    buildCustomItemJsonPayload, buildCustomNpcJsonPayload, buildItemPreviewAnimations,
    buildRegularItemGameplayPayload, buildRegularNpcGameplayPayload,
    classifyItemDraft, copyItemGameplayGroup, copyNpcGameplayGroup, createBlankItemDraft,
    createBlankNpcDraft, createDefaultNpcChatheadDraft, createDefaultWeaponEffect,
    defaultInventoryActionsForSlot, defaultWearCoverageForSlot,
    duplicateItemDraft,
    duplicateNpcDraft, enablePlayerAppearanceOnNpcDraft, formatModelSlotRef, hasEquipmentStats, hydrateItemDraft, hydrateItemFromCustomRow,
    hydrateNpcDraft, hydrateNpcFromCustomRow, hydrateRegularItemDraft, hydrateRegularNpcDraft, isWeaponDraft, pendingLibraryPaths,
    summarizeWeaponEffect,
} from "./MakerModel";

type SearchHit = {
    kind: string;
    id: number;
    name: string | null;
    custom?: boolean;
    category?: ItemCategory;
    hasStats?: boolean;
};

type SavedItemsDoc = { items: CustomItemJsonRow[]; revision?: string };
type SavedNpcsDoc = { npcs: CustomNpcJsonRow[]; revision?: string };

export type InitialMakerModel = ModelSlotRef | { drop: ModelSlotRef; equip: ModelSlotRef };

type CustomMakerProps = {
    kind: "npc" | "item";
    authoring?: string;
    contentBase?: string;
    client?: OsrsClient;
    clientReady: boolean;
    kinds: CacheKind[];
    modelCache: ModelBytesCache;
    initialModel?: InitialMakerModel | null;
    onInitialModelConsumed?: () => void;
    onSaved?: () => void;
    sidebarHost?: HTMLElement | null;
};

/** Shared hook storing decoded Int8Array bytes for custom models not yet loaded in the cache. */
export function useModelBytesCache(): ModelBytesCache {
    const libIds = useRef<Map<string, number>>(new Map());
    const nextVirtualId = useRef(-1000);
    const [extraModels, setExtraModels] = useState<Map<number, Int8Array>>(() => new Map());

    const registerLibraryBytes = useCallback((path: string, bytes: Int8Array) => {
        let id = libIds.current.get(path);
        if (id === undefined) {
            id = nextVirtualId.current--;
            libIds.current.set(path, id);
        }
        setExtraModels((current) => {
            const existing = current.get(id!);
            if (existing && existing.length === bytes.length) return current;
            const next = new Map(current);
            next.set(id!, bytes);
            return next;
        });
        return id;
    }, []);

    const registerAssetBytes = useCallback((id: number, bytes: Int8Array) => {
        setExtraModels((current) => {
            const existing = current.get(id);
            if (existing && existing.length === bytes.length) return current;
            const next = new Map(current);
            next.set(id, bytes);
            return next;
        });
    }, []);

    const previewIdFor = useCallback((ref: ModelSlotRef): number | null => {
        if (ref.source === "cache" || ref.source === "asset") return ref.id;
        if (ref.storedId) return ref.storedId;
        return libIds.current.get(ref.path) ?? null;
    }, []);

    return useMemo(() => ({
        registerLibraryBytes,
        registerAssetBytes,
        previewIdFor,
        extraModels,
    }), [extraModels, previewIdFor, registerAssetBytes, registerLibraryBytes]);
}

function slotBadge(ref: ModelSlotRef | null): { text: string; tone: "asset" | "cache" | "library" | "empty" } {
    if (!ref) return { text: "Empty", tone: "empty" };
    if (ref.source === "library") return ref.storedId ? { text: `Asset #${ref.storedId}`, tone: "asset" } : { text: "Library · not in cache", tone: "library" };
    if (ref.source === "asset") return { text: `Asset #${ref.id}`, tone: "asset" };
    return { text: `Cache #${ref.id}`, tone: "cache" };
}

type CameraSyncProps = {
    value: ItemCamera2D;
    onChange: (next: ItemCamera2D) => void;
    onReset?: () => void;
};

type ViewportProps = {
    title: string;
    subtitle?: string;
    emptyText: string;
    size: number;
    kind: string;
    id: number;
    spec: PreviewSpec | null;
    extraModels: ExtraModelBytes;
    client?: OsrsClient;
    clientReady: boolean;
    resetKey?: string | number;
    headerRight?: React.ReactNode;
    footerExtra?: React.ReactNode;
    /** When provided, rotating/zooming/panning this viewport updates the item's saved OSRS 2D camera values directly. */
    cameraSync?: CameraSyncProps;
};

/** Self-contained 3D software-rendered model viewport with independent orbit, zoom and reset. */
function LiveModelViewport({
    title, subtitle, emptyText, size, kind, id, spec, extraModels, client, clientReady, resetKey, headerRight, footerExtra, cameraSync,
}: ViewportProps) {
    const [view, setView] = useState({ yaw: 0, pitch: 0, zoom: 1 });
    const [error, setError] = useState<string | null>(null);
    const [retryTick, setRetryTick] = useState(0);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rendererRef = useRef<PreviewRenderer | null>(null);
    const textureAnimStartRef = useRef<number>(typeof performance !== "undefined" ? performance.now() : 0);
    const cameraSyncRef = useRef<CameraSyncProps | undefined>(cameraSync);
    cameraSyncRef.current = cameraSync;
    const dragRef = useRef<{
        pointerId: number;
        button: number;
        shiftKey: boolean;
        altKey: boolean;
        x: number;
        y: number;
        yaw: number;
        pitch: number;
        zoom: number;
        cameraStart?: ItemCamera2D;
        moved: boolean;
    } | null>(null);

    const suppressNextWindowContextMenu = useCallback(() => {
        const block = (event: MouseEvent) => { event.preventDefault(); };
        window.addEventListener("contextmenu", block, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("contextmenu", block, true), 400);
    }, []);

    // Attach a non-passive wheel listener so zooming the 3D model never scrolls the surrounding menu.
    useEffect(() => {
        const stage = stageRef.current;
        if (!stage) return;
        const handleWheel = (event: WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const sync = cameraSyncRef.current;
            if (sync) {
                // OSRS zoom2d: smaller = closer (zoom in), larger = farther (zoom out).
                const factor = event.deltaY > 0 ? 1.1 : 0.9;
                sync.onChange(applyItemCameraZoom(sync.value, factor));
                return;
            }
            const factor = event.deltaY > 0 ? 0.9 : 1.1;
            setView((current) => ({ ...current, zoom: Math.max(0.25, Math.min(6, current.zoom * factor)) }));
        };
        stage.addEventListener("wheel", handleWheel, { passive: false });
        return () => stage.removeEventListener("wheel", handleWheel);
    }, []);

    useEffect(() => {
        setView({ yaw: 0, pitch: 0, zoom: 1 });
    }, [resetKey]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (!spec) {
            canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
            setError(emptyText);
            return;
        }
        if (!client) { setError("No client attached for 3D preview"); return; }
        if (!clientReady) { setError("Waiting for cache to load…"); return; }
        rendererRef.current ??= createPreviewRenderer(client);
        const drawAt = (timeMs: number) => rendererRef.current!.draw(canvas, {
            kind,
            id,
            spec,
            extraModels,
            yaw: cameraSync ? 0 : view.yaw,
            pitch: cameraSync ? 0 : view.pitch,
            zoom: cameraSync ? 1 : view.zoom,
            textureTimeMs: timeMs,
        }, size);
        const result = drawAt(performance.now() - textureAnimStartRef.current);
        setError(result);
        if (result && result.startsWith("Loading ")) {
            const timer = window.setTimeout(() => setRetryTick((tick) => tick + 1), 250);
            return () => window.clearTimeout(timer);
        }
        if (result || !rendererRef.current.hasAnimatedTextures()) return;
        const timer = window.setInterval(() => {
            if (canvasRef.current && rendererRef.current) {
                drawAt(performance.now() - textureAnimStartRef.current);
            }
        }, 40);
        return () => window.clearInterval(timer);
    }, [cameraSync, client, clientReady, emptyText, extraModels, id, kind, retryTick, size, spec, view]);

    return (
        <div className="maker-viewport-card" aria-label={title}>
            <div className="maker-viewport-header">
                <div>
                    <strong>{title}</strong>
                    {subtitle ? <span className="maker-viewport-subtitle">{subtitle}</span> : null}
                </div>
                {headerRight}
            </div>
            <div
                ref={stageRef}
                className="maker-viewport-stage"
                style={{ overscrollBehavior: "contain" }}
                onContextMenu={(event) => event.preventDefault()}
            >
                <canvas
                    ref={canvasRef}
                    className="cache-editor-preview-canvas"
                    width={size}
                    height={size}
                    style={{
                        width: size,
                        height: size,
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
                            shiftKey: event.shiftKey,
                            altKey: event.altKey,
                            x: event.clientX,
                            y: event.clientY,
                            yaw: view.yaw,
                            pitch: view.pitch,
                            zoom: view.zoom,
                            cameraStart: cameraSync ? { ...cameraSync.value } : undefined,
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
                        const sync = cameraSyncRef.current;
                        if (sync && drag.cameraStart) {
                            if (drag.button === 2) {
                                // Right-drag up = zoom in (smaller zoom2d); drag down = zoom out (larger zoom2d).
                                sync.onChange(applyItemCameraZoom(drag.cameraStart, Math.exp(dy * 0.012)));
                                return;
                            }
                            if (drag.button === 1 || drag.altKey) {
                                sync.onChange(applyItemCameraPan(drag.cameraStart, dx, dy, size));
                                return;
                            }
                            sync.onChange(applyItemCameraDrag(drag.cameraStart, dx, dy, drag.shiftKey));
                            return;
                        }
                        if (drag.button === 2) {
                            // Right-drag zooms smoothly (drag up = zoom in, drag down = zoom out).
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
                                const sync = cameraSyncRef.current;
                                if (sync) {
                                    sync.onChange(applyItemCameraZoom(sync.value, 0.85));
                                } else {
                                    // Single right-click without dragging zooms in one step.
                                    setView((current) => ({ ...current, zoom: Math.max(0.25, Math.min(6, current.zoom * 1.2)) }));
                                }
                            }
                        }
                        dragRef.current = null;
                        event.currentTarget.releasePointerCapture?.(event.pointerId);
                    }}
                    onPointerCancel={() => { dragRef.current = null; }}
                    onDoubleClick={() => {
                        if (cameraSync) {
                            if (cameraSync.onReset) cameraSync.onReset();
                            else cameraSync.onChange({ ...DEFAULT_ITEM_CAMERA_2D });
                        } else {
                            setView({ yaw: 0, pitch: 0, zoom: 1 });
                        }
                    }}
                />
                {error ? <p className="cache-editor-preview-warning maker-viewport-warning">{error}</p> : null}
            </div>
            {footerExtra}
            <div className="maker-preview-footer">
                <span className="cache-editor-help">
                    {cameraSync
                        ? "Drag rotate · Shift+drag roll · Alt/Middle pan · Wheel/Right-drag zoom (updates server display)"
                        : "Left-drag rotate · Right-click/drag or scroll zoom · double-click"}
                </span>
                <button
                    type="button"
                    className="cache-editor-secondary-button maker-mini-btn"
                    onClick={() => {
                        if (cameraSync) {
                            if (cameraSync.onReset) cameraSync.onReset();
                            else cameraSync.onChange({ ...DEFAULT_ITEM_CAMERA_2D });
                        } else {
                            setView({ yaw: 0, pitch: 0, zoom: 1 });
                        }
                    }}
                >
                    Reset
                </button>
            </div>
        </div>
    );
}

type MakerTab = "models" | "gear" | "makeover" | "gameplay" | "effects" | "special" | "secondary" | "chathead" | "recolors";

/** Compact OSRS-styled parchment dialogue box that renders the NPC's chathead live at dialogue scale. */
function DialogueChatheadPreview({
    npcName,
    npcId,
    spec,
    extraModels,
    client,
    clientReady,
}: {
    npcName: string;
    npcId: number;
    spec: PreviewSpec | null;
    extraModels: ExtraModelBytes;
    client?: OsrsClient;
    clientReady: boolean;
}) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rendererRef = useRef<PreviewRenderer | null>(null);
    const textureAnimStartRef = useRef<number>(typeof performance !== "undefined" ? performance.now() : 0);
    const [retryTick, setRetryTick] = useState(0);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (!spec || !client || !clientReady) {
            canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
            return;
        }
        rendererRef.current ??= createPreviewRenderer(client);
        const result = rendererRef.current.draw(canvas, {
            kind: "npc",
            id: npcId,
            spec,
            extraModels,
        }, 88);
        if (result && result.startsWith("Loading ")) {
            const timer = window.setTimeout(() => setRetryTick((t) => t + 1), 250);
            return () => window.clearTimeout(timer);
        }
    }, [client, clientReady, extraModels, npcId, retryTick, spec]);

    return (
        <div className="maker-dialogue-preview" aria-label="In-game dialogue preview">
            <div className="maker-dialogue-head-slot">
                <canvas ref={canvasRef} width={88} height={88} style={{ width: 88, height: 88 }} />
            </div>
            <div className="maker-dialogue-copy">
                <div className="maker-dialogue-name">{npcName.trim() || `NPC #${npcId}`}</div>
                <div className="maker-dialogue-text">Greetings, adventurer! This is how my chathead appears in dialogue.</div>
                <div className="maker-dialogue-continue">Click here to continue</div>
            </div>
        </div>
    );
}

export function CustomMakers({
    kind, authoring, contentBase, client, clientReady, kinds, modelCache,
    initialModel, onInitialModelConsumed, onSaved, sidebarHost,
}: CustomMakerProps) {
    const [savedItemsDoc, setSavedItemsDoc] = useState<SavedItemsDoc>({ items: [] });
    const [savedNpcsDoc, setSavedNpcsDoc] = useState<SavedNpcsDoc>({ npcs: [] });
    const [itemScope, setItemScope] = useState<"custom" | "regular">("custom");
    const [editedRegularItems, setEditedRegularItems] = useState<RegularItemSummary[]>([]);
    const [regularItemLoaded, setRegularItemLoaded] = useState(false);
    const [regularQuery, setRegularQuery] = useState("");
    const [regularHits, setRegularHits] = useState<SearchHit[]>([]);
    const [regularBusy, setRegularBusy] = useState(false);
    const regularSearchGen = useRef(0);

    const [npcScope, setNpcScope] = useState<"custom" | "regular">("custom");
    const [editedRegularNpcs, setEditedRegularNpcs] = useState<RegularNpcSummary[]>([]);
    const [regularNpcLoaded, setRegularNpcLoaded] = useState(false);
    const [regularNpcQuery, setRegularNpcQuery] = useState("");
    const [regularNpcHits, setRegularNpcHits] = useState<SearchHit[]>([]);
    const [regularNpcBusy, setRegularNpcBusy] = useState(false);
    const regularNpcSearchGen = useRef(0);
    const [weaponInterfaces, setWeaponInterfaces] = useState<string[]>([]);
    const [weaponInterfaceAnimations, setWeaponInterfaceAnimations] = useState<Record<string, ItemWeaponAttackAnim[]>>({});
    const [specialWeapons, setSpecialWeapons] = useState<SpecialWeaponRow[]>([]);
    const [specialWeaponsLoaded, setSpecialWeaponsLoaded] = useState(false);

    const [npcDraft, setNpcDraft] = useState<NpcMakerDraft>(() => createBlankNpcDraft(50000));
    const [itemDraft, setItemDraft] = useState<ItemMakerDraft>(() => createBlankItemDraft(50000));
    const [bonusesUnlocked, setBonusesUnlocked] = useState(false);
    const [activeTab, setActiveTab] = useState<MakerTab>("models");

    // Base definition search (auto-search as you type)
    const [baseQuery, setBaseQuery] = useState("");
    const [baseHits, setBaseHits] = useState<SearchHit[]>([]);
    const [baseBusy, setBaseBusy] = useState(false);
    const baseSearchGen = useRef(0);

    // Copy gameplay from another base item / NPC (auto-search as you type)
    const [copyQuery, setCopyQuery] = useState("");
    const [copyHits, setCopyHits] = useState<SearchHit[]>([]);
    const [copyItemGroup, setCopyItemGroup] = useState<ItemCopyGroup>("all");
    const [copyNpcGroup, setCopyNpcGroup] = useState<NpcCopyGroup>("all");
    const copySearchGen = useRef(0);

    // Sequence search (NPC animations, auto-search as you type) & Special attack filter
    const [seqQuery, setSeqQuery] = useState("");
    const [seqHits, setSeqHits] = useState<SearchHit[]>([]);
    const seqSearchGen = useRef(0);
    const [seqTarget, setSeqTarget] = useState<"idleSeqId" | "walkSeqId" | "runSeqId" | "turnLeftSeqId" | "turnRightSeqId" | "attackAnim" | "blockAnim" | "deathAnim">("idleSeqId");
    const [specialQuery, setSpecialQuery] = useState("");
    const [addSkillIndex, setAddSkillIndex] = useState(0);

    // Model picker dialog
    const [pickerTarget, setPickerTarget] = useState<{ label: string; apply: (ref: ModelSlotRef) => void } | null>(null);
    const [showPairUploader, setShowPairUploader] = useState(false);
    const [manualModelInput, setManualModelInput] = useState("");

    // Dual Item preview state: Drop/Inventory is always visible; Worn panel supports animated base-model & special previews.
    const [wornView, setWornView] = useState<"male" | "female">("male");
    const [showBaseModel, setShowBaseModel] = useState(true);
    const [itemAnimKey, setItemAnimKey] = useState("idle");
    const [showSpecialVfx, setShowSpecialVfx] = useState(true);
    const [showWearOffsets, setShowWearOffsets] = useState(false);
    const [linkWearOffsets, setLinkWearOffsets] = useState(true);
    const [previewSpecialWeapon, setPreviewSpecialWeapon] = useState<SpecialWeaponRow | null>(null);
    const [npcView, setNpcView] = useState<"body" | "chathead">("body");
    const [npcAnimRole, setNpcAnimRole] = useState<"idle" | "walk" | "run" | "attack" | "block" | "death" | "none">("idle");
    const [autoSyncNpcWeaponAnims, setAutoSyncNpcWeaponAnims] = useState(true);
    const [hideNpcGearInPreview, setHideNpcGearInPreview] = useState(false);
    const [frame, setFrame] = useState(0);
    const [playing, setPlaying] = useState(true);
    const [previewResetKey, setPreviewResetKey] = useState(0);

    const [modelColorScan, setModelColorScan] = useState<ModelColorScan>({ colors: [], unavailableModelIds: [], waiting: false });
    const [modelTextureScan, setModelTextureScan] = useState<number[]>([]);
    const [customIconRevision, setCustomIconRevision] = useState(0);
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    // Ensure valid tab when switching between NPC Maker and Item Maker.
    useEffect(() => {
        if (kind === "npc" && (activeTab === "special" || activeTab === "effects")) setActiveTab(npcScope === "regular" ? "gameplay" : "models");
        if (kind === "item" && (activeTab === "chathead" || activeTab === "gear" || activeTab === "makeover")) setActiveTab(itemScope === "regular" ? "gameplay" : "models");
        if (kind === "npc" && npcScope === "regular" && (activeTab === "models" || activeTab === "gear" || activeTab === "makeover" || activeTab === "recolors")) setActiveTab("gameplay");
        if (kind === "item" && itemScope === "regular" && activeTab === "models") setActiveTab("gameplay");
        setBaseQuery("");
        setBaseHits([]);
        setCopyQuery("");
        setCopyHits([]);
    }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

    const callAuthoring = useCallback(async (path: string, body?: unknown) => {
        if (!authoring) throw new Error("Local authoring service unavailable. Start the server with CACHE_EDITOR_ENABLED=1.");
        let response: Response;
        try {
            response = await fetch(`${authoring}${path}`, body === undefined ? undefined : {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
        } catch {
            throw new Error(`Could not reach the local authoring service (${authoring}). If the server is restarting, wait a few seconds and try again.`);
        }
        const answer = await response.json().catch(() => null);
        if (!response.ok) throw new Error(answer?.error ?? `${path} failed (${response.status})`);
        return answer;
    }, [authoring]);

    const computeNextFreeItemId = useCallback((items: readonly CustomItemJsonRow[]) => {
        let next = 50000;
        for (const row of items) {
            if (Number.isInteger(row.id)) next = Math.max(next, row.id + 1);
        }
        return next;
    }, []);

    const computeNextFreeNpcId = useCallback((npcs: readonly CustomNpcJsonRow[]) => {
        let next = 50000;
        for (const row of npcs) {
            if (Number.isInteger(row.id)) next = Math.max(next, row.id + 1);
        }
        return next;
    }, []);

    // Map model ID -> relative data/models path across all saved custom items & NPCs so existing entries load previewable paths.
    const itemModelPathsById = useMemo(() => {
        const map = new Map<number, string>();
        for (const row of savedItemsDoc.items) {
            for (const [rawId, relPath] of Object.entries(row.models ?? {})) {
                const id = Number(rawId);
                if (Number.isInteger(id) && typeof relPath === "string") map.set(id, relPath);
            }
        }
        return map;
    }, [savedItemsDoc.items]);

    const npcModelPathsById = useMemo(() => {
        const map = new Map<number, string>();
        for (const row of savedNpcsDoc.npcs) {
            for (const [rawId, relPath] of Object.entries(row.models ?? {})) {
                const id = Number(rawId);
                if (Number.isInteger(id) && typeof relPath === "string") map.set(id, relPath);
            }
        }
        for (const [id, relPath] of itemModelPathsById) if (!map.has(id)) map.set(id, relPath);
        return map;
    }, [itemModelPathsById, savedNpcsDoc.npcs]);

    // Load custom-items.json, custom-npcs.json, weapon interfaces, and special-attack weapons catalog.
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const [itemsBody, npcsBody, regularBody, regularNpcBody] = await Promise.all([
                authoring
                    ? callAuthoring("/custom-items").catch(() => null)
                    : (contentBase ? fetchContent("/api/custom-items").then((items) => ({ items: Array.isArray(items) ? items : [] })).catch(() => null) : Promise.resolve(null)),
                authoring
                    ? callAuthoring("/custom-npcs").catch(() => null)
                    : (contentBase ? fetchContent("/api/custom-npcs").then((npcs) => ({ npcs: Array.isArray(npcs) ? npcs : [] })).catch(() => null) : Promise.resolve(null)),
                authoring
                    ? callAuthoring("/item-gameplay").catch(() => null)
                    : Promise.resolve(null),
                authoring
                    ? callAuthoring("/npc-gameplay").catch(() => null)
                    : Promise.resolve(null),
            ]);
            if (cancelled) return;
            const itemsDoc: SavedItemsDoc = itemsBody && Array.isArray(itemsBody.items) ? itemsBody : { items: [] };
            const npcsDoc: SavedNpcsDoc = npcsBody && Array.isArray(npcsBody.npcs) ? npcsBody : { npcs: [] };
            setSavedItemsDoc(itemsDoc);
            setSavedNpcsDoc(npcsDoc);
            if (Array.isArray(regularBody?.edited)) setEditedRegularItems(regularBody.edited as RegularItemSummary[]);
            if (Array.isArray(regularNpcBody?.edited)) setEditedRegularNpcs(regularNpcBody.edited as RegularNpcSummary[]);
            setItemDraft((current) => current.name || current.model ? current : createBlankItemDraft(computeNextFreeItemId(itemsDoc.items)));
            setNpcDraft((current) => current.name || current.modelIds.length || current.playerAppearance ? current : createBlankNpcDraft(computeNextFreeNpcId(npcsDoc.npcs)));
            if (contentBase && !weaponInterfaces.length) {
                const sample = await fetchContent(gameplayPath("item", 4151)).catch(() => null);
                if (!cancelled && Array.isArray(sample?.weaponInterfaces)) setWeaponInterfaces(sample.weaponInterfaces);
                if (!cancelled && sample?.weaponInterfaceAnimations && typeof sample.weaponInterfaceAnimations === "object") {
                    setWeaponInterfaceAnimations(sample.weaponInterfaceAnimations as Record<string, ItemWeaponAttackAnim[]>);
                }
            }
            if (contentBase && !specialWeaponsLoaded) {
                const body = await fetchContent(specialWeaponsPath()).catch(() => null);
                if (!cancelled && Array.isArray(body?.weapons)) {
                    setSpecialWeapons(body.weapons as SpecialWeaponRow[]);
                    setSpecialWeaponsLoaded(true);
                }
            }
        })();
        return () => { cancelled = true; };
    }, [authoring, callAuthoring, computeNextFreeItemId, computeNextFreeNpcId, contentBase, specialWeaponsLoaded, weaponInterfaces.length]);

    // If opened from Assets with a chosen model (or drop+equip pair), apply it directly into the maker.
    useEffect(() => {
        if (!initialModel) return;
        if ("drop" in initialModel && "equip" in initialModel) {
            if (kind === "npc") {
                setNpcDraft((current) => ({ ...current, modelIds: [...current.modelIds, initialModel.drop] }));
            } else {
                setItemScope("custom");
                setRegularItemLoaded(false);
                setItemDraft((current) => ({
                    ...current,
                    model: initialModel.drop,
                    maleModel: initialModel.equip,
                    femaleModel: initialModel.equip,
                }));
                setStatus(`Applied uploaded model pair (${formatModelSlotRef(initialModel.drop)} + ${formatModelSlotRef(initialModel.equip)}) to Drop and Male/Female worn slots.`);
            }
        } else if (kind === "npc") {
            setNpcDraft((current) => ({ ...current, modelIds: [...current.modelIds, initialModel] }));
        } else {
            setItemDraft((current) => ({ ...current, model: initialModel }));
        }
        onInitialModelConsumed?.();
    }, [initialModel, kind, onInitialModelConsumed]);

    // Sync saved custom-items.json entries into CustomItemRegistry and preload their drop-model .dat bytes
    // so every custom item uses its drop model as its default item icon picture in the sidebar, header & search.
    useEffect(() => {
        if (!savedItemsDoc.items.length) return;
        for (const row of savedItemsDoc.items) {
            try {
                if (Number.isInteger(row.id) && row.id >= 50000 && row.id <= 65022 && typeof row.objType?.name === "string") {
                    CustomItemRegistry.register({
                        id: row.id,
                        baseItemId: row.baseItemId,
                        objType: row.objType as any,
                        specialAttack: row.specialAttack,
                        textureEffects: row.textureEffects,
                    }, "cache-editor");
                }
            } catch { /* ignore invalid entries */ }
        }
        setCustomIconRevision((rev) => rev + 1);

        if (!authoring) return;
        let cancelled = false;
        void (async () => {
            let loadedAny = false;
            const seenModelIds = new Set<number>();
            const preloadFields = kind === "npc"
                ? [
                    "model", "maleModel", "maleModel1", "maleModel2",
                    "femaleModel", "femaleModel1", "femaleModel2",
                    "maleHeadModel", "femaleHeadModel",
                ]
                : ["model"];
            for (const row of savedItemsDoc.items) {
                if (cancelled) return;
                for (const field of preloadFields) {
                    const modelId = Number(row.objType?.[field]);
                    if (!Number.isInteger(modelId) || modelId < 1000000 || seenModelIds.has(modelId)) continue;
                    seenModelIds.add(modelId);
                    if (CustomModelRegistry.get(modelId) && modelCache.extraModels.has(modelId)) continue;
                    const relPath = itemModelPathsById.get(modelId);
                    try {
                        const body = relPath
                            ? await callAuthoring(libraryModelPath(relPath))
                            : await callAuthoring(assetBytesPath("model", modelId));
                        if (cancelled || typeof body?.data !== "string") continue;
                        const bytes = base64ToInt8Array(body.data);
                        if (relPath) modelCache.registerLibraryBytes(relPath, bytes);
                        modelCache.registerAssetBytes(modelId, bytes);
                        try { CustomModelRegistry.register({ id: modelId, data: body.data }); } catch { /* ignore */ }
                        loadedAny = true;
                    } catch { /* ignore missing files */ }
                }
            }
            if (!cancelled && loadedAny) setCustomIconRevision((rev) => rev + 1);
        })();
        return () => { cancelled = true; };
    }, [authoring, callAuthoring, itemModelPathsById, kind, modelCache, savedItemsDoc.items]);

    // Ensure raw bytes for any assigned library or unloaded asset model are loaded so preview & recolor work immediately.
    const allAssignedRefs = useMemo<ModelSlotRef[]>(() => {
        if (kind === "npc") {
            return [
                ...npcDraft.modelIds,
                ...npcDraft.chatheadModelIds,
                ...(npcDraft.customChathead?.source === "custom" ? npcDraft.customChathead.modelIds : []),
            ];
        }
        return [
            itemDraft.model, itemDraft.maleModel, itemDraft.maleModel1, itemDraft.maleModel2,
            itemDraft.femaleModel, itemDraft.femaleModel1, itemDraft.femaleModel2,
            itemDraft.maleHeadModel, itemDraft.femaleHeadModel,
        ].filter((entry): entry is ModelSlotRef => entry !== null);
    }, [itemDraft, kind, npcDraft.chatheadModelIds, npcDraft.customChathead, npcDraft.modelIds]);

    useEffect(() => {
        if (!authoring) return;
        let cancelled = false;
        void (async () => {
            for (const ref of allAssignedRefs) {
                if (cancelled) return;
                if (ref.source === "library") {
                    const existing = modelCache.previewIdFor(ref);
                    if (existing !== null && (CustomModelRegistry.get(existing) || modelCache.extraModels.has(existing))) continue;
                    try {
                        const body = await callAuthoring(libraryModelPath(ref.path));
                        if (cancelled) return;
                        const bytes = base64ToInt8Array(body.data);
                        modelCache.registerLibraryBytes(ref.path, bytes);
                        if (ref.storedId) modelCache.registerAssetBytes(ref.storedId, bytes);
                        if (body.stored) modelCache.registerAssetBytes(body.stored, bytes);
                    } catch { /* reported in preview */ }
                } else if (ref.source === "asset") {
                    if (CustomModelRegistry.get(ref.id) || modelCache.extraModels.has(ref.id)) continue;
                    try {
                        const body = await callAuthoring(assetBytesPath("model", ref.id));
                        if (cancelled) return;
                        const bytes = base64ToInt8Array(body.data);
                        modelCache.registerAssetBytes(ref.id, bytes);
                        try { CustomModelRegistry.register({ id: ref.id, data: body.data }); } catch { /* ignore */ }
                    } catch { /* reported in preview */ }
                }
            }
        })();
        return () => { cancelled = true; };
    }, [allAssignedRefs, authoring, callAuthoring, modelCache]);

    // Automatic search-as-you-type for Base Item / Base NPC (strictly OSRS cache base IDs, baseOnly=1).
    const searchBases = useCallback(async (needle = baseQuery) => {
        const trimmed = needle.trim();
        const generation = ++baseSearchGen.current;
        if (!trimmed || !contentBase) {
            setBaseHits([]);
            setBaseBusy(false);
            return;
        }
        setBaseBusy(true);
        setError(null);
        try {
            const body = await fetchContent(searchPath(trimmed, kind, 20, true));
            if (generation !== baseSearchGen.current) return;
            const hits = Array.isArray(body?.hits) ? body.hits.filter((hit: SearchHit) => hit.id < 50000 && !hit.custom) : [];
            setBaseHits(hits);
        } catch (failure) {
            if (generation === baseSearchGen.current) setError(String((failure as Error).message ?? failure));
        } finally {
            if (generation === baseSearchGen.current) setBaseBusy(false);
        }
    }, [baseQuery, contentBase, kind]);

    useEffect(() => {
        const trimmed = baseQuery.trim();
        if (!trimmed) {
            baseSearchGen.current++;
            setBaseHits([]);
            setBaseBusy(false);
            return;
        }
        const timer = window.setTimeout(() => void searchBases(trimmed), 180);
        return () => window.clearTimeout(timer);
    }, [baseQuery, searchBases]);

    const applyBase = useCallback(async (hit: SearchHit) => {
        setBaseBusy(true);
        setError(null);
        try {
            const [defBody, gpBody] = await Promise.all([
                fetchContent(inspectPath(kind, hit.id)),
                fetchContent(gameplayPath(kind, hit.id)).catch(() => null),
            ]);
            if (!defBody?.exists) throw new Error(`${kind} ${hit.id} does not exist in the cache`);
            if (kind === "item") {
                const gp = gpBody as ServerItemGameplay | null;
                if (Array.isArray(gp?.weaponInterfaces)) setWeaponInterfaces(gp.weaponInterfaces);
                if (gp?.weaponInterfaceAnimations && typeof gp.weaponInterfaceAnimations === "object") {
                    setWeaponInterfaceAnimations(gp.weaponInterfaceAnimations);
                }
                const hydrated = hydrateItemDraft(itemDraft.id, defBody as CacheDefinition, gp);
                setItemDraft(hydrated);
                setPreviewSpecialWeapon(null);
                setItemAnimKey("idle");
                setFrame(0);
                setBonusesUnlocked(hasEquipmentStats(hydrated.bonuses));
                setStatus(`Loaded base item #${hit.id} (${defBody.name ?? "unnamed"}) with its drop & worn models, slot, stats, and camera.`);
            } else {
                const gp = gpBody as ServerNpcGameplay | null;
                setNpcDraft((current) => hydrateNpcDraft(current.id, defBody as CacheDefinition, gp));
                setStatus(`Loaded base NPC #${hit.id} (${defBody.name ?? "unnamed"}) with its models, animations, and combat stats.`);
            }
            setBaseQuery("");
            setBaseHits([]);
            setPreviewResetKey((k) => k + 1);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setBaseBusy(false);
        }
    }, [kind]);

    const loadSavedItem = useCallback(async (row: CustomItemJsonRow, asDuplicate = false) => {
        setError(null);
        try {
            const baseId = Number.isInteger(row.baseItemId) && (row.baseItemId as number) < 50000 ? (row.baseItemId as number) : null;
            const [baseDef, baseGp] = baseId !== null
                ? await Promise.all([
                    fetchContent(inspectPath("item", baseId)).catch(() => null),
                    fetchContent(gameplayPath("item", baseId)).catch(() => null),
                ])
                : [null, null];
            const loaded = hydrateItemFromCustomRow(row, baseDef, baseGp, itemModelPathsById);
            setItemScope("custom");
            setRegularItemLoaded(false);
            setPreviewSpecialWeapon(null);
            setItemAnimKey("idle");
            setFrame(0);
            setBonusesUnlocked(hasEquipmentStats(loaded.bonuses));
            if (asDuplicate) {
                const nextId = computeNextFreeItemId(savedItemsDoc.items);
                const copy = duplicateItemDraft(loaded, nextId);
                setItemDraft(copy);
                setStatus(`Duplicated custom item #${row.id} (${loaded.name || "unnamed"}) as new #${nextId} — click Save custom item to add it to custom-items.json.`);
            } else {
                setItemDraft(loaded);
                setStatus(`Editing custom-items.json entry #${row.id} (${String(row.objType?.name ?? "unnamed")}) — saving overwrites this entry.`);
            }
            setPreviewResetKey((k) => k + 1);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        }
    }, [computeNextFreeItemId, itemModelPathsById, savedItemsDoc.items]);

    const loadSavedNpc = useCallback(async (row: CustomNpcJsonRow, asDuplicate = false) => {
        setError(null);
        try {
            const baseId = Number.isInteger(row.baseNpcId) && (row.baseNpcId as number) < 50000 ? (row.baseNpcId as number) : null;
            const [baseDef, baseGp] = baseId !== null
                ? await Promise.all([
                    fetchContent(inspectPath("npc", baseId)).catch(() => null),
                    fetchContent(gameplayPath("npc", baseId)).catch(() => null),
                ])
                : [null, null];
            const loaded = hydrateNpcFromCustomRow(row, baseDef, baseGp, npcModelPathsById);
            setNpcScope("custom");
            setRegularNpcLoaded(false);
            if (asDuplicate) {
                const nextId = computeNextFreeNpcId(savedNpcsDoc.npcs);
                const copy = duplicateNpcDraft(loaded, nextId);
                setNpcDraft(copy);
                setStatus(`Duplicated custom NPC #${row.id} (${loaded.name || "unnamed"}) as new #${nextId} — click Save custom NPC to add it to custom-npcs.json.`);
            } else {
                setNpcDraft(loaded);
                setStatus(`Editing custom-npcs.json entry #${row.id} (${String(row.npcType?.name ?? "unnamed")}) — saving overwrites this entry.`);
            }
            setPreviewResetKey((k) => k + 1);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        }
    }, [computeNextFreeNpcId, npcModelPathsById, savedNpcsDoc.npcs]);

    const loadRegularItem = useCallback(async (id: number) => {
        setError(null);
        try {
            const [cacheDef, serverGp, gameplayDoc] = await Promise.all([
                fetchContent(inspectPath("item", id)).catch(() => null),
                fetchContent(gameplayPath("item", id)).catch(() => null),
                authoring ? callAuthoring(`/item-gameplay?id=${id}`).catch(() => null) : Promise.resolve(null),
            ]);
            if (!cacheDef?.exists) throw new Error(`Regular item #${id} was not found in the OSRS cache`);
            const row = (gameplayDoc?.row ?? null) as RegularItemGameplayRow | null;
            const loaded = hydrateRegularItemDraft(id, cacheDef as CacheDefinition, serverGp as ServerItemGameplay | null, row);
            if (serverGp?.weaponInterfaceAnimations && typeof serverGp.weaponInterfaceAnimations === "object") {
                setWeaponInterfaceAnimations(serverGp.weaponInterfaceAnimations as Record<string, ItemWeaponAttackAnim[]>);
            }
            setItemScope("regular");
            setRegularItemLoaded(true);
            setItemDraft(loaded);
            setPreviewSpecialWeapon(null);
            setItemAnimKey("idle");
            setFrame(0);
            setBonusesUnlocked(hasEquipmentStats(loaded.bonuses));
            setActiveTab((tab) => {
                if (tab === "models") return "gameplay";
                if (!isWeaponDraft(loaded) && (tab === "effects" || tab === "special")) return "gameplay";
                return tab;
            });
            setPreviewResetKey((k) => k + 1);
            setStatus(`Editing regular item #${id} (${loaded.name}) — saving overwrites its entry in item-gameplay.json and applies live.`);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        }
    }, [authoring, callAuthoring]);

    const searchRegularItems = useCallback(async (needle = regularQuery) => {
        const text = needle.trim();
        const gen = ++regularSearchGen.current;
        if (!text || !contentBase) {
            setRegularHits([]);
            setRegularBusy(false);
            return;
        }
        setRegularBusy(true);
        try {
            const body = await fetchContent(searchPath(text, "item", 25, true));
            if (regularSearchGen.current === gen) setRegularHits(Array.isArray(body?.hits) ? body.hits : []);
        } catch (failure) {
            if (regularSearchGen.current === gen) {
                setRegularHits([]);
                setError(String((failure as Error).message ?? failure));
            }
        } finally {
            if (regularSearchGen.current === gen) setRegularBusy(false);
        }
    }, [contentBase, regularQuery]);

    // Auto-search regular OSRS items as you type when in Regular Items mode.
    useEffect(() => {
        if (kind !== "item" || itemScope !== "regular") return;
        const text = regularQuery.trim();
        if (!text) {
            regularSearchGen.current++;
            setRegularHits([]);
            setRegularBusy(false);
            return;
        }
        const timer = window.setTimeout(() => void searchRegularItems(text), 180);
        return () => window.clearTimeout(timer);
    }, [itemScope, kind, regularQuery, searchRegularItems]);

    const loadRegularNpc = useCallback(async (id: number) => {
        setError(null);
        try {
            const [cacheDef, gameplayDoc] = await Promise.all([
                fetchContent(inspectPath("npc", id)).catch(() => null),
                authoring
                    ? callAuthoring(`/npc-gameplay?id=${id}`).catch(() => null)
                    : fetchContent(gameplayPath("npc", id)).then((gp) => (gp ? { live: gp, row: null } : null)).catch(() => null),
            ]);
            if (!cacheDef?.exists) throw new Error(`Regular NPC #${id} was not found in the OSRS cache`);
            const live = (gameplayDoc?.live ?? null) as RegularNpcGameplayRow | null;
            const stored = (gameplayDoc?.row ?? null) as RegularNpcGameplayRow | null;
            const loaded = hydrateRegularNpcDraft(id, cacheDef as CacheDefinition, live, stored);
            setNpcScope("regular");
            setRegularNpcLoaded(true);
            setNpcDraft(loaded);
            setActiveTab((tab) => (tab === "models" || tab === "recolors" || tab === "effects" || tab === "special" ? "gameplay" : tab));
            setSeqTarget((target) => (target === "attackAnim" || target === "blockAnim" || target === "deathAnim" ? target : "attackAnim"));
            setPreviewResetKey((k) => k + 1);
            setStatus(`Editing regular NPC #${id} (${loaded.name}) — saving overwrites its entry in npc-combat-defs.json and applies live.`);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        }
    }, [authoring, callAuthoring]);

    const searchRegularNpcs = useCallback(async (needle = regularNpcQuery) => {
        const text = needle.trim();
        const gen = ++regularNpcSearchGen.current;
        if (!text || !contentBase) {
            setRegularNpcHits([]);
            setRegularNpcBusy(false);
            return;
        }
        setRegularNpcBusy(true);
        try {
            const body = await fetchContent(searchPath(text, "npc", 25, true));
            if (regularNpcSearchGen.current === gen) setRegularNpcHits(Array.isArray(body?.hits) ? body.hits : []);
        } catch (failure) {
            if (regularNpcSearchGen.current === gen) {
                setRegularNpcHits([]);
                setError(String((failure as Error).message ?? failure));
            }
        } finally {
            if (regularNpcSearchGen.current === gen) setRegularNpcBusy(false);
        }
    }, [contentBase, regularNpcQuery]);

    // Auto-search regular OSRS NPCs as you type when in Regular NPCs mode.
    useEffect(() => {
        if (kind !== "npc" || npcScope !== "regular") return;
        const text = regularNpcQuery.trim();
        if (!text) {
            regularNpcSearchGen.current++;
            setRegularNpcHits([]);
            setRegularNpcBusy(false);
            return;
        }
        const timer = window.setTimeout(() => void searchRegularNpcs(text), 180);
        return () => window.clearTimeout(timer);
    }, [kind, npcScope, regularNpcQuery, searchRegularNpcs]);

    const duplicateCurrentDraft = useCallback(() => {
        setError(null);
        if (kind === "item") {
            const nextId = Math.max(computeNextFreeItemId(savedItemsDoc.items), itemScope === "regular" ? 50000 : itemDraft.id + 1);
            if (itemScope === "regular") {
                setItemScope("custom");
                setRegularItemLoaded(false);
                setItemDraft((current) => ({
                    ...duplicateItemDraft(current, nextId),
                    baseId: current.id,
                    baseName: current.name,
                    name: `${current.name || `Item ${current.id}`} (custom)`,
                }));
                setStatus(`Created custom item #${nextId} from regular item #${itemDraft.id} — click Save custom item to add it to custom-items.json.`);
                return;
            }
            setItemDraft((current) => duplicateItemDraft(current, nextId));
            setStatus(`Duplicated current item as new #${nextId} — click Save custom item to add it to custom-items.json.`);
        } else {
            const nextId = Math.max(computeNextFreeNpcId(savedNpcsDoc.npcs), npcScope === "regular" ? 50000 : npcDraft.id + 1);
            if (npcScope === "regular") {
                setNpcScope("custom");
                setRegularNpcLoaded(false);
                setNpcDraft((current) => ({
                    ...duplicateNpcDraft(current, nextId),
                    baseId: current.id,
                    baseName: current.name,
                    name: `${current.name || `NPC ${current.id}`} (custom)`,
                }));
                setStatus(`Created custom NPC #${nextId} from regular NPC #${npcDraft.id} — click Save custom NPC to add it to custom-npcs.json.`);
                return;
            }
            setNpcDraft((current) => duplicateNpcDraft(current, nextId));
            setStatus(`Duplicated current NPC as new #${nextId} — click Save custom NPC to add it to custom-npcs.json.`);
        }
    }, [computeNextFreeItemId, computeNextFreeNpcId, itemDraft.id, itemScope, kind, npcDraft.id, npcScope, savedItemsDoc.items, savedNpcsDoc.npcs]);

    const deleteSavedEntry = useCallback(async (id: number, labelName: string) => {
        const fileName = kind === "item" ? "custom-items.json" : "custom-npcs.json";
        if (!window.confirm(`Remove custom ${kind} #${id} (${labelName}) from ${fileName}?`)) return;
        try {
            if (kind === "item") {
                const latest = await callAuthoring("/custom-items") as SavedItemsDoc;
                const updated = await callAuthoring("/custom-items", { removeId: id, revision: latest.revision }) as SavedItemsDoc;
                setSavedItemsDoc(updated);
            } else {
                const latest = await callAuthoring("/custom-npcs") as SavedNpcsDoc;
                const updated = await callAuthoring("/custom-npcs", { removeId: id, revision: latest.revision }) as SavedNpcsDoc;
                setSavedNpcsDoc(updated);
                CustomNpcAppearanceRegistry.set(id, null);
                CustomNpcChatheadRegistry.set(id, null);
            }
            setStatus(`Removed custom ${kind} #${id} from ${fileName} — restart the server to apply.`);
            onSaved?.();
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        }
    }, [callAuthoring, kind, onSaved]);

    const startNewBlank = useCallback(() => {
        if (kind === "npc") {
            setNpcScope("custom");
            setRegularNpcLoaded(false);
            const nextId = computeNextFreeNpcId(savedNpcsDoc.npcs);
            setNpcDraft(createBlankNpcDraft(nextId));
            setStatus(`Started new custom NPC #${nextId} (adds to custom-npcs.json)`);
        } else {
            setItemScope("custom");
            setRegularItemLoaded(false);
            setBonusesUnlocked(false);
            setPreviewSpecialWeapon(null);
            setItemAnimKey("idle");
            setFrame(0);
            const nextId = computeNextFreeItemId(savedItemsDoc.items);
            setItemDraft(createBlankItemDraft(nextId));
            setStatus(`Started new custom item #${nextId} (adds to custom-items.json)`);
        }
        setPreviewResetKey((k) => k + 1);
        setError(null);
    }, [computeNextFreeItemId, computeNextFreeNpcId, kind, savedItemsDoc.items, savedNpcsDoc.npcs]);

    const startNewGearedNpc = useCallback(() => {
        setNpcScope("custom");
        setRegularNpcLoaded(false);
        const nextId = computeNextFreeNpcId(savedNpcsDoc.npcs);
        const blank = enablePlayerAppearanceOnNpcDraft(createBlankNpcDraft(nextId), "male");
        setNpcDraft(blank);
        setNpcView("body");
        setNpcAnimRole("idle");
        setActiveTab("gear");
        setPreviewResetKey((k) => k + 1);
        setError(null);
        setStatus(`Started new player-geared NPC #${nextId} — equip any weapons & gear below!`);
    }, [computeNextFreeNpcId, savedNpcsDoc.npcs]);

    // Automatic search-as-you-type for Copy gameplay donor.
    const searchCopyDonor = useCallback(async (needle = copyQuery) => {
        const trimmed = needle.trim();
        const generation = ++copySearchGen.current;
        if (!trimmed || !contentBase) {
            setCopyHits([]);
            return;
        }
        try {
            const body = await fetchContent(searchPath(trimmed, kind, 12));
            if (generation !== copySearchGen.current) return;
            setCopyHits(Array.isArray(body?.hits) ? body.hits : []);
        } catch (failure) {
            if (generation === copySearchGen.current) setError(String((failure as Error).message ?? failure));
        }
    }, [contentBase, copyQuery, kind]);

    useEffect(() => {
        const trimmed = copyQuery.trim();
        if (!trimmed) {
            copySearchGen.current++;
            setCopyHits([]);
            return;
        }
        const timer = window.setTimeout(() => void searchCopyDonor(trimmed), 180);
        return () => window.clearTimeout(timer);
    }, [copyQuery, searchCopyDonor]);

    const applyCopyDonor = useCallback(async (donorId: number) => {
        try {
            const [defBody, gpBody] = await Promise.all([
                fetchContent(inspectPath(kind, donorId)),
                fetchContent(gameplayPath(kind, donorId)).catch(() => null),
            ]);
            if (kind === "item") {
                const next = copyItemGameplayGroup(itemDraft, defBody, gpBody, copyItemGroup);
                setItemDraft(next);
                if (copyItemGroup === "all" || copyItemGroup === "bonuses") {
                    setBonusesUnlocked(hasEquipmentStats(next.bonuses));
                }
                setStatus(`Copied ${copyItemGroup} gameplay from item #${donorId} (${defBody?.name ?? "unnamed"}). Models kept as authored.`);
            } else {
                setNpcDraft((current) => copyNpcGameplayGroup(current, defBody, gpBody, copyNpcGroup));
                setStatus(`Copied ${copyNpcGroup} gameplay from NPC #${donorId} (${defBody?.name ?? "unnamed"}). Models kept as authored.`);
            }
            setCopyQuery("");
            setCopyHits([]);
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        }
    }, [copyItemGroup, copyNpcGroup, kind]);

    // Automatic search-as-you-type for NPC sequences.
    const searchSequences = useCallback(async (needle = seqQuery) => {
        const trimmed = needle.trim();
        const generation = ++seqSearchGen.current;
        if (!trimmed || !contentBase) {
            setSeqHits([]);
            return;
        }
        try {
            const body = await fetchContent(searchPath(trimmed, "seq", 15));
            if (generation !== seqSearchGen.current) return;
            setSeqHits(Array.isArray(body?.hits) ? body.hits : []);
        } catch (failure) {
            if (generation === seqSearchGen.current) setError(String((failure as Error).message ?? failure));
        }
    }, [contentBase, seqQuery]);

    useEffect(() => {
        const trimmed = seqQuery.trim();
        if (!trimmed) {
            seqSearchGen.current++;
            setSeqHits([]);
            return;
        }
        const timer = window.setTimeout(() => void searchSequences(trimmed), 180);
        return () => window.clearTimeout(timer);
    }, [seqQuery, searchSequences]);

    // Automatic live filter of Special Attack weapons (listed by weapon name, searchable by weapon name or ID).
    const filteredSpecialWeapons = useMemo(() => {
        const needle = specialQuery.trim().toLowerCase();
        if (!needle) return specialWeapons;
        const numeric = /^\d+$/.test(needle) ? Number(needle) : null;
        return specialWeapons.filter((weapon) => {
            if (numeric !== null) return weapon.id === numeric || String(weapon.id).includes(needle);
            return weapon.name.toLowerCase().includes(needle)
                || weapon.specialId.toLowerCase().replace(/_/g, " ").includes(needle);
        });
    }, [specialQuery, specialWeapons]);

    const selectedSpecialWeapon = useMemo(
        () => specialWeapons.find((weapon) => weapon.id === itemDraft.specialFrom) ?? null,
        [itemDraft.specialFrom, specialWeapons],
    );

    const effectiveSpecialWeapon = previewSpecialWeapon ?? selectedSpecialWeapon;

    const itemPreviewAnimations = useMemo(
        () => buildItemPreviewAnimations(itemDraft, weaponInterfaceAnimations, effectiveSpecialWeapon),
        [effectiveSpecialWeapon, itemDraft, weaponInterfaceAnimations],
    );

    const activeItemAnim = useMemo(
        () => itemPreviewAnimations.find((entry) => entry.key === itemAnimKey) ?? itemPreviewAnimations[0] ?? null,
        [itemAnimKey, itemPreviewAnimations],
    );

    const isItemBasePreview = kind === "item" && showBaseModel;

    const activeWearOffsetX = wornView === "male" ? itemDraft.manwearXOff : itemDraft.womanwearXOff;
    const activeWearOffsetY = wornView === "male" ? itemDraft.manwearYOff : itemDraft.womanwearYOff;
    const activeWearOffsetZ = wornView === "male" ? itemDraft.manwearZOff : itemDraft.womanwearZOff;
    const hasWearOffset = activeWearOffsetX !== 0 || activeWearOffsetY !== 0 || activeWearOffsetZ !== 0;

    const updateWearOffset = useCallback((axis: "X" | "Y" | "Z", rawValue: number, explicitGender?: "male" | "female") => {
        const clamped = Number.isFinite(rawValue) ? Math.max(-512, Math.min(512, Math.round(rawValue))) : 0;
        const maleKey = axis === "X" ? "manwearXOff" : axis === "Y" ? "manwearYOff" : "manwearZOff";
        const femaleKey = axis === "X" ? "womanwearXOff" : axis === "Y" ? "womanwearYOff" : "womanwearZOff";
        setItemDraft((current) => {
            if (explicitGender === "male") return { ...current, [maleKey]: clamped };
            if (explicitGender === "female") return { ...current, [femaleKey]: clamped };
            if (linkWearOffsets) return { ...current, [maleKey]: clamped, [femaleKey]: clamped };
            return { ...current, [wornView === "male" ? maleKey : femaleKey]: clamped };
        });
    }, [linkWearOffsets, wornView]);

    const resetWearOffsets = useCallback((scope: "active" | "all") => {
        setItemDraft((current) => {
            if (scope === "all" || linkWearOffsets) {
                return {
                    ...current,
                    manwearXOff: 0, manwearYOff: 0, manwearZOff: 0,
                    womanwearXOff: 0, womanwearYOff: 0, womanwearZOff: 0,
                };
            }
            return wornView === "male"
                ? { ...current, manwearXOff: 0, manwearYOff: 0, manwearZOff: 0 }
                : { ...current, womanwearXOff: 0, womanwearYOff: 0, womanwearZOff: 0 };
        });
    }, [linkWearOffsets, wornView]);

    const triggerSpecialPreview = useCallback((weapon: SpecialWeaponRow, previewOnly: boolean) => {
        setPreviewSpecialWeapon(previewOnly ? weapon : null);
        setShowBaseModel(true);
        setItemAnimKey("special");
        setPlaying(true);
        setFrame(0);
    }, []);

    // ===== Preview Specs =====
    const toPreviewId = useCallback((ref: ModelSlotRef | null) => (ref ? modelCache.previewIdFor(ref) : null), [modelCache]);

    // Item Drop / Inventory spec (always displayed in panel 1)
    const itemDropSpec = useMemo<PreviewSpec | null>(() => {
        const id = toPreviewId(itemDraft.model);
        if (id === null) return null;
        return {
            modelIds: [id],
            direct: true,
            exactCamera: itemScope === "custom",
            zoom2d: itemDraft.zoom2d,
            xan2d: itemDraft.xan2d,
            yan2d: itemDraft.yan2d,
            zan2d: itemDraft.zan2d,
            offsetX2d: itemDraft.offsetX2d,
            offsetY2d: itemDraft.offsetY2d,
            resizeX: itemDraft.resizeX,
            resizeY: itemDraft.resizeY,
            resizeZ: itemDraft.resizeZ,
            ambient: itemDraft.ambient,
            contrast: itemDraft.contrast,
            recolorFrom: itemDraft.recolorFrom,
            recolorTo: itemDraft.recolorTo,
            retextureFrom: itemDraft.retextureFrom,
            retextureTo: itemDraft.retextureTo,
            textureEffects: itemDraft.textureEffects,
        };
    }, [itemDraft, itemScope, toPreviewId]);

    // Item Worn spec (always displayed in panel 2 alongside Drop model; composes onto base player model with animations!)
    const itemWornSpec = useMemo<PreviewSpec | null>(() => {
        const refs: Array<ModelSlotRef | null> = wornView === "male"
            ? [itemDraft.maleModel, itemDraft.maleModel1, itemDraft.maleModel2]
            : [itemDraft.femaleModel, itemDraft.femaleModel1, itemDraft.femaleModel2];
        const ids = refs.map(toPreviewId).filter((id): id is number => id !== null);
        if (!ids.length) return null;
        if (showBaseModel) {
            const seqId = activeItemAnim?.sequenceId;
            const spotAnimId = showSpecialVfx ? activeItemAnim?.spotAnimId : undefined;
            const isMale = wornView === "male";
            return {
                modelIds: ids,
                direct: true,
                xan2d: 80,
                yan2d: 140,
                ...(seqId !== undefined && seqId >= 0 ? { sequenceId: seqId, sequenceFrame: frame } : {}),
                playerBase: {
                    gender: wornView,
                    equipmentType: itemDraft.equipmentType,
                    wearPos2: itemDraft.wearPos2,
                    wearPos3: itemDraft.wearPos3,
                    ...(spotAnimId !== undefined && spotAnimId >= 0 ? { spotAnimId, spotAnimHeight: activeItemAnim?.spotAnimHeight ?? 0 } : {}),
                    wearOffsetX: isMale ? itemDraft.manwearXOff : itemDraft.womanwearXOff,
                    wearOffsetY: isMale ? itemDraft.manwearYOff : itemDraft.womanwearYOff,
                    wearOffsetZ: isMale ? itemDraft.manwearZOff : itemDraft.womanwearZOff,
                },
                resizeX: itemDraft.resizeX,
                resizeY: itemDraft.resizeY,
                resizeZ: itemDraft.resizeZ,
                ambient: itemDraft.ambient,
                contrast: itemDraft.contrast,
                recolorFrom: itemDraft.recolorFrom,
                recolorTo: itemDraft.recolorTo,
                retextureFrom: itemDraft.retextureFrom,
                retextureTo: itemDraft.retextureTo,
                textureEffects: itemDraft.textureEffects,
            };
        }
        return {
            modelIds: ids,
            direct: true,
            resizeX: itemDraft.resizeX,
            resizeY: itemDraft.resizeY,
            resizeZ: itemDraft.resizeZ,
            ambient: itemDraft.ambient,
            contrast: itemDraft.contrast,
            recolorFrom: itemDraft.recolorFrom,
            recolorTo: itemDraft.recolorTo,
            retextureFrom: itemDraft.retextureFrom,
            retextureTo: itemDraft.retextureTo,
            textureEffects: itemDraft.textureEffects,
        };
    }, [activeItemAnim, frame, itemDraft, showBaseModel, showSpecialVfx, toPreviewId, wornView]);

    // NPC preview spec
    const activeNpcSeqId = useMemo<number | undefined>(() => {
        if (kind !== "npc") return undefined;
        if (npcView === "chathead") {
            const chAnim = npcDraft.customChathead?.animationId ?? -1;
            return chAnim >= 0 ? chAnim : undefined;
        }
        if (npcAnimRole === "none") return undefined;
        const seq = npcAnimRole === "idle" ? npcDraft.idleSeqId
            : npcAnimRole === "walk" ? npcDraft.walkSeqId
                : npcAnimRole === "run" ? npcDraft.runSeqId
                    : npcAnimRole === "attack" ? npcDraft.attackAnim
                        : npcAnimRole === "block" ? npcDraft.blockAnim
                            : npcDraft.deathAnim;
        return seq >= 0 ? seq : undefined;
    }, [kind, npcAnimRole, npcDraft, npcView]);

    const frames = useMemo(() => {
        if (kind === "npc") return sequenceFrameCount(client, activeNpcSeqId);
        if (!isItemBasePreview || !activeItemAnim) return 1;
        return previewFrameCount(
            client,
            activeItemAnim.sequenceId,
            showSpecialVfx ? activeItemAnim.spotAnimId : undefined,
        );
    }, [activeItemAnim, activeNpcSeqId, client, isItemBasePreview, kind, showSpecialVfx]);

    const previewNpcAppearance = useMemo(() => {
        if (!npcDraft.playerAppearance) return null;
        return hideNpcGearInPreview
            ? { ...npcDraft.playerAppearance, equipment: {} }
            : npcDraft.playerAppearance;
    }, [hideNpcGearInPreview, npcDraft.playerAppearance]);

    const npcChatheadPreviewSpec = useMemo<PreviewSpec | null>(() => {
        if (npcDraft.customChathead) {
            const ch = npcDraft.customChathead;
            const sourceList = ch.source === "custom" ? ch.modelIds : npcDraft.modelIds;
            const ids = sourceList.map(toPreviewId).filter((id): id is number => id !== null);
            if (!ids.length) return null;
            const chatheadConfig: CustomNpcChatheadConfig = {
                source: ch.source,
                ...(ch.source === "custom" ? { modelIds: ids } : {}),
                cropBottom: ch.cropBottom,
                cropTop: ch.cropTop,
                cropBack: ch.cropBack,
                zoom: ch.zoom,
                yaw: ch.yaw,
                pitch: ch.pitch,
                offsetX: ch.offsetX,
                offsetY: ch.offsetY,
                animationId: ch.animationId,
            };
            return {
                modelIds: ids,
                direct: true,
                chathead: chatheadConfig,
                ...(ch.animationId >= 0 ? { sequenceId: ch.animationId, sequenceFrame: frame } : {}),
                ambient: npcDraft.ambient,
                contrast: npcDraft.contrast,
                widthScale: npcDraft.widthScale,
                heightScale: npcDraft.heightScale,
                recolorFrom: npcDraft.recolorFrom,
                recolorTo: npcDraft.recolorTo,
                retextureFrom: npcDraft.retextureFrom,
                retextureTo: npcDraft.retextureTo,
            };
        }
        const ids = npcDraft.chatheadModelIds.map(toPreviewId).filter((id): id is number => id !== null);
        if (ids.length) {
            return {
                modelIds: ids,
                direct: true,
                ambient: npcDraft.ambient,
                contrast: npcDraft.contrast,
                widthScale: npcDraft.widthScale,
                heightScale: npcDraft.heightScale,
                recolorFrom: npcDraft.recolorFrom,
                recolorTo: npcDraft.recolorTo,
                retextureFrom: npcDraft.retextureFrom,
                retextureTo: npcDraft.retextureTo,
            };
        }
        if (previewNpcAppearance) {
            return {
                modelIds: [],
                npcAppearance: previewNpcAppearance,
                npcAppearanceChathead: true,
                ambient: npcDraft.ambient,
                contrast: npcDraft.contrast,
            };
        }
        return null;
    }, [frame, npcDraft, previewNpcAppearance, toPreviewId]);

    const npcPreviewSpec = useMemo<PreviewSpec | null>(() => {
        if (npcView === "chathead") return npcChatheadPreviewSpec;
        if (previewNpcAppearance) {
            return {
                modelIds: [],
                npcAppearance: previewNpcAppearance,
                ...(activeNpcSeqId !== undefined ? { sequenceId: activeNpcSeqId, sequenceFrame: frame } : {}),
                ambient: npcDraft.ambient,
                contrast: npcDraft.contrast,
                widthScale: npcDraft.widthScale,
                heightScale: npcDraft.heightScale,
            };
        }
        const ids = npcDraft.modelIds.map(toPreviewId).filter((id): id is number => id !== null);
        if (!ids.length) return null;
        return {
            modelIds: ids,
            direct: true,
            ...(activeNpcSeqId !== undefined ? { sequenceId: activeNpcSeqId, sequenceFrame: frame } : {}),
            ambient: npcDraft.ambient,
            contrast: npcDraft.contrast,
            widthScale: npcDraft.widthScale,
            heightScale: npcDraft.heightScale,
            recolorFrom: npcDraft.recolorFrom,
            recolorTo: npcDraft.recolorTo,
            retextureFrom: npcDraft.retextureFrom,
            retextureTo: npcDraft.retextureTo,
        };
    }, [activeNpcSeqId, frame, npcChatheadPreviewSpec, npcDraft, npcView, toPreviewId]);

    const updateNpcChathead = useCallback((updater: (current: NpcCustomChatheadDraft) => NpcCustomChatheadDraft) => {
        setNpcDraft((current) => {
            const base = current.customChathead ?? createDefaultNpcChatheadDraft("body");
            return { ...current, customChathead: updater(base) };
        });
    }, []);

    const enableChatheadFromBody = useCallback(() => {
        setNpcDraft((current) => ({
            ...current,
            customChathead: createDefaultNpcChatheadDraft("body"),
        }));
        setNpcView("chathead");
        setActiveTab("chathead");
        setFrame(0);
    }, []);

    useEffect(() => {
        if (!playing || frames <= 1) return;
        const timer = window.setInterval(() => setFrame((current) => (current + 1) % frames), 120);
        return () => window.clearInterval(timer);
    }, [frames, playing]);

    // Scan face colors for Recolors tab (works on unloaded custom models too!)
    const allColorScanIds = useMemo<number[]>(() => {
        const ids = allAssignedRefs
            .map((ref) => modelCache.previewIdFor(ref))
            .filter((id): id is number => id !== null);
        return [...new Set(ids)];
    }, [allAssignedRefs, modelCache]);
    const colorScanKey = allColorScanIds.join(",");

    useEffect(() => {
        if (activeTab !== "recolors" || !clientReady) return;
        let cancelled = false;
        let timer: number | undefined;
        const scan = () => {
            const ids = colorScanKey ? colorScanKey.split(",").map(Number) : [];
            const result = scanModelColors(client?.modelLoader, ids, modelCache.extraModels);
            const scannedTextures = scanModelTextures(client?.modelLoader, ids, modelCache.extraModels);
            if (cancelled) return;
            setModelColorScan(result);
            setModelTextureScan(scannedTextures);
            if (result.waiting) timer = window.setTimeout(scan, 500);
        };
        scan();
        return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
    }, [activeTab, client?.modelLoader, clientReady, colorScanKey, modelCache.extraModels]);

    const currentRecolorFrom = kind === "npc" ? npcDraft.recolorFrom : itemDraft.recolorFrom;
    const currentRecolorTo = kind === "npc" ? npcDraft.recolorTo : itemDraft.recolorTo;
    const recolorPairs = useMemo(
        () => buildModelRecolorPairs(modelColorScan.colors, currentRecolorFrom, currentRecolorTo),
        [currentRecolorFrom, currentRecolorTo, modelColorScan.colors],
    );
    const activeRecolorCount = useMemo(
        () => currentRecolorFrom.filter((from, i) => currentRecolorTo[i] !== undefined && currentRecolorTo[i] !== from).length,
        [currentRecolorFrom, currentRecolorTo],
    );
    const activeTextureEffectCount = kind === "item" ? itemDraft.textureEffects.length : 0;
    const itemDynamicAtlasSlotCount = useMemo(() => {
        if (kind !== "item") return 0;
        const keys = new Set<string>();
        for (const eff of itemDraft.textureEffects) {
            if (!isNativeCacheTextureEffect(eff)) keys.add(itemTextureEffectDynamicKey(eff));
        }
        return keys.size;
    }, [itemDraft.textureEffects, kind]);
    const itemNativeTextureSlots = useMemo(() => {
        if (kind !== "item") return [];
        const ids = new Set<number>(modelTextureScan);
        for (const eff of itemDraft.textureEffects) {
            if (eff.target === "texture") ids.add(eff.slot);
        }
        return [...ids].sort((a, b) => a - b);
    }, [itemDraft.textureEffects, kind, modelTextureScan]);

    const getSlotTextureEffect = useCallback(
        (target: ItemTextureEffectTarget, slot: number): ItemTextureEffect | null =>
            itemDraft.textureEffects.find((entry) => entry.target === target && entry.slot === slot) ?? null,
        [itemDraft.textureEffects],
    );

    const setSlotTextureEffect = useCallback(
        (target: ItemTextureEffectTarget, slot: number, next: ItemTextureEffect | null) => {
            setItemDraft((current) => {
                const filtered = current.textureEffects.filter((entry) => !(entry.target === target && entry.slot === slot));
                return {
                    ...current,
                    textureEffects: next ? [...filtered, { ...next, target, slot }] : filtered,
                };
            });
        },
        [],
    );

    const applyTextureEffectToAllColorSlots = useCallback(
        (sourceEffect: ItemTextureEffect) => {
            const colorSlots = [...new Set(recolorPairs.map((p) => p.from))];
            if (!colorSlots.length) return;
            setItemDraft((current) => {
                const nonColor = current.textureEffects.filter((entry) => entry.target !== "color");
                const applied = colorSlots.map((slot) => ({
                    ...sourceEffect,
                    target: "color" as const,
                    slot,
                    ...(sourceEffect.colours ? { colours: [...sourceEffect.colours] } : {}),
                    ...(sourceEffect.scroll ? { scroll: [sourceEffect.scroll[0], sourceEffect.scroll[1]] as [number, number] } : {}),
                    ...(sourceEffect.scale ? { scale: [sourceEffect.scale[0], sourceEffect.scale[1]] as [number, number] } : {}),
                    ...(sourceEffect.offset ? { offset: [sourceEffect.offset[0], sourceEffect.offset[1]] as [number, number] } : {}),
                }));
                return { ...current, textureEffects: [...nonColor, ...applied] };
            });
        },
        [recolorPairs],
    );

    const setRecolors = (nextFrom: number[], nextTo: number[]) => {
        if (kind === "npc") setNpcDraft((current) => ({ ...current, recolorFrom: nextFrom, recolorTo: nextTo }));
        else setItemDraft((current) => ({ ...current, recolorFrom: nextFrom, recolorTo: nextTo }));
    };

    const updateRecolorPair = (index: number, side: "from" | "to", value: number) => {
        if (!Number.isInteger(value) || value < 0 || value > 65535) { setError("Packed HSL colors must be whole numbers 0–65535"); return; }
        const count = Math.max(recolorPairs.length, index + 1);
        const nextFrom = Array.from({ length: count }, (_, i) => recolorPairs[i]?.from ?? 0);
        const nextTo = Array.from({ length: count }, (_, i) => recolorPairs[i]?.to ?? 0);
        if (side === "from") nextFrom[index] = value;
        else nextTo[index] = value;
        setRecolors(nextFrom, nextTo);
        setError(null);
    };

    /** Strictly writes `custom-items.json`, `item-gameplay.json`, `custom-npcs.json`, or `npc-combat-defs.json`. */
    const saveMaker = useCallback(async () => {
        setSaving(true);
        setError(null);
        try {
            if (kind === "item" && itemScope === "regular") {
                if (!regularItemLoaded) throw new Error("Select a regular OSRS item from the sidebar first");
                const payload = buildRegularItemGameplayPayload(itemDraft);
                const result = await callAuthoring("/item-gameplay", { item: payload }) as {
                    saved?: RegularItemGameplayRow;
                    edited?: RegularItemSummary[];
                    appliedLive?: boolean;
                };
                if (Array.isArray(result.edited)) setEditedRegularItems(result.edited);
                CustomItemTextureRegistry.set(payload.id, result.saved?.textureEffects ?? payload.textureEffects);
                setCustomIconRevision((rev) => rev + 1);
                setStatus(`Overwrote regular item #${payload.id} (${itemDraft.name}) in item-gameplay.json${result.appliedLive ? " — stats, weapon effects, and texture effects applied live!" : "."}`);
            } else if (kind === "item") {
                const latest = await callAuthoring("/custom-items") as SavedItemsDoc;
                const existed = latest.items.some((entry) => entry.id === itemDraft.id);
                const payload = buildCustomItemJsonPayload(itemDraft);
                const result = await callAuthoring("/custom-items", {
                    item: payload,
                    revision: latest.revision,
                }) as SavedItemsDoc & { saved?: CustomItemJsonRow };
                setSavedItemsDoc({ items: result.items, revision: result.revision });
                CustomItemTextureRegistry.set(payload.id, result.saved?.textureEffects ?? payload.textureEffects);
                setCustomIconRevision((rev) => rev + 1);
                const assignedModels = Object.entries(result.saved?.models ?? {}).map(([id, file]) => `${file} → #${id}`);
                const modelNote = assignedModels.length ? ` (models: ${assignedModels.join(", ")})` : "";
                setStatus(`${existed ? "Overwrote" : "Added"} custom item #${payload.id} (${String(payload.objType.name)}) in custom-items.json${modelNote} — restart the server to apply in-game.`);
            } else if (kind === "npc" && npcScope === "regular") {
                if (!regularNpcLoaded) throw new Error("Select a regular OSRS NPC from the sidebar first");
                const payload = buildRegularNpcGameplayPayload(npcDraft);
                const result = await callAuthoring("/npc-gameplay", { npc: payload }) as {
                    saved?: RegularNpcGameplayRow;
                    edited?: RegularNpcSummary[];
                    appliedLive?: boolean;
                };
                if (Array.isArray(result.edited)) setEditedRegularNpcs(result.edited);
                CustomNpcChatheadRegistry.set(payload.id, result.saved?.chathead ?? payload.chathead ?? null);
                setStatus(`Overwrote regular NPC #${payload.id} (${npcDraft.name}) in npc-combat-defs.json${result.appliedLive ? " — stats, animations, and chathead applied live!" : "."}`);
            } else {
                const latest = await callAuthoring("/custom-npcs") as SavedNpcsDoc;
                const existed = latest.npcs.some((entry) => entry.id === npcDraft.id);
                const payload = buildCustomNpcJsonPayload(npcDraft);
                const result = await callAuthoring("/custom-npcs", {
                    npc: payload,
                    revision: latest.revision,
                }) as SavedNpcsDoc & { saved?: CustomNpcJsonRow };
                setSavedNpcsDoc({ npcs: result.npcs, revision: result.revision });
                CustomNpcChatheadRegistry.set(payload.id, result.saved?.chathead ?? payload.chathead ?? null);
                CustomNpcAppearanceRegistry.set(payload.id, result.saved?.playerAppearance ?? payload.playerAppearance ?? null);
                const assignedModels = Object.entries(result.saved?.models ?? {}).map(([id, file]) => `${file} → #${id}`);
                const modelNote = assignedModels.length ? ` (models: ${assignedModels.join(", ")})` : "";
                setStatus(`${existed ? "Overwrote" : "Added"} custom NPC #${payload.id} (${String(payload.npcType.name)}) in custom-npcs.json${modelNote} — restart the server to apply in-game.`);
            }
            onSaved?.();
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setSaving(false);
        }
    }, [callAuthoring, itemDraft, itemScope, kind, npcDraft, npcScope, onSaved, regularItemLoaded, regularNpcLoaded]);

    const savedSidebarEntries = useMemo(() => {
        if (kind === "item") {
            return savedItemsDoc.items.map((row) => {
                const obj = row.objType ?? {};
                const rawModel = Number(obj.model);
                const dropModel: DropModelIconSpec | null = Number.isInteger(rawModel) && rawModel >= 0
                    ? {
                        modelId: rawModel,
                        extraModels: modelCache.extraModels,
                        recolorFrom: Array.isArray(obj.recolorFrom) ? (obj.recolorFrom as number[]) : undefined,
                        recolorTo: Array.isArray(obj.recolorTo) ? (obj.recolorTo as number[]) : undefined,
                        retextureFrom: Array.isArray(obj.retextureFrom) ? (obj.retextureFrom as number[]) : undefined,
                        retextureTo: Array.isArray(obj.retextureTo) ? (obj.retextureTo as number[]) : undefined,
                        textureEffects: Array.isArray(row.textureEffects) ? row.textureEffects : undefined,
                        zoom2d: Number.isFinite(obj.zoom2d) ? Number(obj.zoom2d) : undefined,
                        xan2d: Number.isFinite(obj.xan2d) ? Number(obj.xan2d) : undefined,
                        yan2d: Number.isFinite(obj.yan2d) ? Number(obj.yan2d) : undefined,
                        zan2d: Number.isFinite(obj.zan2d) ? Number(obj.zan2d) : undefined,
                        offsetX2d: Number.isFinite(obj.offsetX2d) ? Number(obj.offsetX2d) : undefined,
                        offsetY2d: Number.isFinite(obj.offsetY2d) ? Number(obj.offsetY2d) : undefined,
                        resizeX: Number.isFinite(obj.resizeX) ? Number(obj.resizeX) : undefined,
                        resizeY: Number.isFinite(obj.resizeY) ? Number(obj.resizeY) : undefined,
                        resizeZ: Number.isFinite(obj.resizeZ) ? Number(obj.resizeZ) : undefined,
                        ambient: Number.isFinite(obj.ambient) ? Number(obj.ambient) : undefined,
                        contrast: Number.isFinite(obj.contrast) ? Number(obj.contrast) : undefined,
                    }
                    : null;
                return {
                    id: row.id,
                    name: String(obj.name ?? "Unnamed"),
                    dropModel,
                    onOpen: () => void loadSavedItem(row, false),
                    onDuplicate: () => void loadSavedItem(row, true),
                };
            });
        }
        return savedNpcsDoc.npcs.map((row) => ({
            id: row.id,
            name: String(row.npcType?.name ?? "Unnamed"),
            dropModel: null as DropModelIconSpec | null,
            isGeared: Boolean(row.playerAppearance),
            onOpen: () => void loadSavedNpc(row, false),
            onDuplicate: () => void loadSavedNpc(row, true),
        }));
    }, [kind, loadSavedItem, loadSavedNpc, modelCache.extraModels, savedItemsDoc.items, savedNpcsDoc.npcs]);

    /** Live drop-model icon spec for the currently edited item (reflects recolors and texture effects live). */
    const activeCustomDropIcon = useMemo<DropModelIconSpec | null>(() => {
        if (kind !== "item" || !itemDraft.model) return null;
        if (itemScope !== "custom" && itemDraft.textureEffects.length === 0) return null;
        const resolvedId = modelCache.previewIdFor(itemDraft.model);
        if (resolvedId === null) return null;
        return {
            modelId: resolvedId,
            extraModels: modelCache.extraModels,
            recolorFrom: itemDraft.recolorFrom,
            recolorTo: itemDraft.recolorTo,
            retextureFrom: itemDraft.retextureFrom,
            retextureTo: itemDraft.retextureTo,
            textureEffects: itemDraft.textureEffects,
            zoom2d: itemDraft.zoom2d,
            xan2d: itemDraft.xan2d,
            yan2d: itemDraft.yan2d,
            zan2d: itemDraft.zan2d,
            offsetX2d: itemDraft.offsetX2d,
            offsetY2d: itemDraft.offsetY2d,
            resizeX: itemDraft.resizeX,
            resizeY: itemDraft.resizeY,
            resizeZ: itemDraft.resizeZ,
            ambient: itemDraft.ambient,
            contrast: itemDraft.contrast,
        };
    }, [itemDraft, itemScope, kind, modelCache]);

    const activeId = kind === "npc" ? npcDraft.id : itemDraft.id;
    const activeName = kind === "npc" ? npcDraft.name : itemDraft.name;
    const activeBaseId = kind === "npc" ? npcDraft.baseId : itemDraft.baseId;
    const activeBaseName = kind === "npc" ? npcDraft.baseName : itemDraft.baseName;
    const pendingImports = pendingLibraryPaths(allAssignedRefs);

    const renderItemModelRow = (
        label: string,
        ref: ModelSlotRef | null,
        setRef: (next: ModelSlotRef | null) => void,
    ) => {
        const badge = slotBadge(ref);
        return (
            <div className="maker-model-slot">
                <div className="maker-model-slot-info">
                    <strong>{label}</strong>
                    <span className="cache-editor-mono">{formatModelSlotRef(ref)}</span>
                </div>
                <div className="maker-model-slot-actions">
                    <span className={`maker-badge is-${badge.tone}`}>{badge.text}</span>
                    <button
                        type="button"
                        className="cache-editor-secondary-button"
                        onClick={() => setPickerTarget({ label: `Pick ${label}`, apply: (picked) => setRef(picked) })}
                    >
                        Browse assets
                    </button>
                    <input
                        type="number"
                        className="maker-small-number"
                        placeholder="ID"
                        aria-label={`${label} numeric ID`}
                        value={ref && ref.source !== "library" ? ref.id : ""}
                        onChange={(event) => {
                            const raw = event.target.value.trim();
                            if (raw === "") { setRef(null); return; }
                            const numeric = Number(raw);
                            if (Number.isInteger(numeric) && numeric >= 0) {
                                setRef(numeric >= 1000000 ? { source: "asset", id: numeric } : { source: "cache", id: numeric });
                            }
                        }}
                    />
                    {ref ? <button type="button" className="cache-editor-secondary-button" onClick={() => setRef(null)}>Clear</button> : null}
                </div>
            </div>
        );
    };

    const renderNpcModelList = (
        title: string,
        list: ModelSlotRef[],
        setList: (next: ModelSlotRef[]) => void,
    ) => (
        <section className="maker-card">
            <div className="maker-card-header">
                <h3>{title} <span>({list.length})</span></h3>
                <button
                    type="button"
                    className="cache-editor-create-button"
                    onClick={() => setPickerTarget({ label: `Add model to ${title}`, apply: (picked) => setList([...list, picked]) })}
                >
                    + Pick from Assets / Library
                </button>
            </div>
            {list.length === 0 ? (
                <p className="cache-editor-help">No models assigned yet. Pick a cache model, an uploaded model asset, or an unloaded <code>server/data/models/*.dat</code> file.</p>
            ) : (
                <div className="maker-model-list">
                    {list.map((ref, index) => {
                        const badge = slotBadge(ref);
                        return (
                            <div className="maker-model-slot" key={`${index}:${formatModelSlotRef(ref)}`}>
                                <div className="maker-model-slot-info">
                                    <span className="cache-editor-mono">{formatModelSlotRef(ref)}</span>
                                </div>
                                <div className="maker-model-slot-actions">
                                    <span className={`maker-badge is-${badge.tone}`}>{badge.text}</span>
                                    <button
                                        type="button"
                                        className="cache-editor-secondary-button"
                                        onClick={() => setPickerTarget({
                                            label: `Replace ${title} #${index + 1}`,
                                            apply: (picked) => setList(list.map((item, i) => (i === index ? picked : item))),
                                        })}
                                    >
                                        Replace
                                    </button>
                                    <button
                                        type="button"
                                        className="cache-editor-secondary-button"
                                        onClick={() => setList(list.filter((_, i) => i !== index))}
                                    >
                                        Remove
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
            <div className="cache-editor-inline-control" style={{ marginTop: 8 }}>
                <input
                    type="number"
                    min="0"
                    placeholder="Or add model ID manually (e.g. 2970 or 1000000)"
                    value={manualModelInput}
                    onChange={(event) => setManualModelInput(event.target.value)}
                    style={{ flex: 1 }}
                />
                <button
                    type="button"
                    className="cache-editor-secondary-button"
                    onClick={() => {
                        const numeric = Number(manualModelInput);
                        if (!Number.isInteger(numeric) || numeric < 0) return;
                        setList([...list, numeric >= 1000000 ? { source: "asset", id: numeric } : { source: "cache", id: numeric }]);
                        setManualModelInput("");
                    }}
                >
                    Add ID
                </button>
            </div>
        </section>
    );

    const isEditingRegularItem = kind === "item" && itemScope === "regular";
    const isEditingRegularNpc = kind === "npc" && npcScope === "regular";
    const itemCategory = useMemo(() => classifyItemDraft(itemDraft), [itemDraft]);
    const isItemWeapon = itemCategory === "weapon";
    const itemHasStats = useMemo(() => hasEquipmentStats(itemDraft.bonuses), [itemDraft.bonuses]);
    const bonusesActive = itemHasStats || bonusesUnlocked;

    // Never leave the user on Weapon Effects or Special Attack if the item is not a weapon.
    useEffect(() => {
        if (kind === "item" && !isItemWeapon && (activeTab === "effects" || activeTab === "special")) {
            setActiveTab("gameplay");
        }
    }, [activeTab, isItemWeapon, kind]);

    const renderCategoryPill = (category?: ItemCategory) => {
        if (!category) return null;
        return <span className={`maker-category-pill is-${category}`}>{ITEM_CATEGORY_LABELS[category]}</span>;
    };

    const sidebarContent = (
        <aside className="maker-sidebar">
            {kind === "item" ? (
                <div className="maker-scope-tabs" role="tablist" aria-label="Item Maker storage target">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={itemScope === "custom"}
                        className={`maker-scope-tab ${itemScope === "custom" ? "is-selected" : ""}`}
                        onClick={() => {
                            if (itemScope !== "custom") {
                                setItemScope("custom");
                                setRegularItemLoaded(false);
                                const nextId = computeNextFreeItemId(savedItemsDoc.items);
                                setItemDraft(createBlankItemDraft(nextId));
                            }
                        }}
                    >
                        Custom Items
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={itemScope === "regular"}
                        className={`maker-scope-tab ${itemScope === "regular" ? "is-selected" : ""}`}
                        onClick={() => {
                            setItemScope("regular");
                            if (activeTab === "models") setActiveTab("gameplay");
                        }}
                    >
                        Regular Items
                    </button>
                </div>
            ) : (
                <div className="maker-scope-tabs" role="tablist" aria-label="NPC Maker storage target">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={npcScope === "custom"}
                        className={`maker-scope-tab ${npcScope === "custom" ? "is-selected" : ""}`}
                        onClick={() => {
                            if (npcScope !== "custom") {
                                setNpcScope("custom");
                                setRegularNpcLoaded(false);
                                const nextId = computeNextFreeNpcId(savedNpcsDoc.npcs);
                                setNpcDraft(createBlankNpcDraft(nextId));
                            }
                        }}
                    >
                        Custom NPCs
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={npcScope === "regular"}
                        className={`maker-scope-tab ${npcScope === "regular" ? "is-selected" : ""}`}
                        onClick={() => {
                            setNpcScope("regular");
                            if (activeTab === "models" || activeTab === "recolors") setActiveTab("gameplay");
                            setSeqTarget((target) => (target === "attackAnim" || target === "blockAnim" || target === "deathAnim" ? target : "attackAnim"));
                        }}
                    >
                        Regular NPCs
                    </button>
                </div>
            )}

            {isEditingRegularItem ? (
                <>
                    <div className="cache-editor-section-heading cache-editor-definitions-heading">
                        <div>
                            <span className="cache-editor-eyebrow">ITEM-GAMEPLAY.JSON</span>
                            <strong>Edit regular OSRS items</strong>
                        </div>
                    </div>

                    <div className="maker-base-box">
                        <span className="cache-editor-eyebrow">FIND REGULAR ITEM</span>
                        <p className="cache-editor-help">
                            Search any OSRS item by name or ID to edit its stats, bonuses, requirements, special attack, or weapon effects. Changes overwrite <code>item-gameplay.json</code> and apply live.
                        </p>
                        <div className="cache-editor-inline-control">
                            <input
                                type="search"
                                aria-label="Search regular OSRS item by name or ID"
                                placeholder="Type item name or ID (e.g. Abyssal whip, 4151)…"
                                value={regularQuery}
                                onChange={(event) => setRegularQuery(event.target.value)}
                                onKeyDown={(event) => { if (event.key === "Enter") void searchRegularItems(); }}
                                style={{ flex: 1 }}
                            />
                            {regularBusy ? <span className="maker-search-spinner" aria-live="polite">Searching…</span> : null}
                        </div>
                        {regularHits.length > 0 ? (
                            <div className="maker-base-hits">
                                {regularHits.map((hit) => (
                                    <button type="button" key={`regular:${hit.id}`} className="cache-editor-base-result maker-item-search-row" onClick={() => void loadRegularItem(hit.id)}>
                                        <ItemIcon client={client} clientReady={clientReady} itemId={hit.id} size={24} />
                                        <span className="cache-editor-result-id">#{hit.id}</span>
                                        <span className="cache-editor-result-name">{hit.name ?? "Unnamed"}</span>
                                        {renderCategoryPill(hit.category)}
                                        <span className="cache-editor-base-result-action">Edit</span>
                                    </button>
                                ))}
                            </div>
                        ) : regularQuery.trim() && !regularBusy ? (
                            <div className="cache-editor-empty-list">No regular items match &ldquo;{regularQuery.trim()}&rdquo;.</div>
                        ) : null}
                    </div>

                    <div className="maker-saved-list">
                        <div className="maker-sidebar-subhead">
                            <span className="cache-editor-eyebrow">EDITED IN ITEM-GAMEPLAY.JSON ({editedRegularItems.length})</span>
                        </div>
                        {editedRegularItems.map((entry) => (
                            <div key={entry.id} className={`maker-saved-row ${regularItemLoaded && activeId === entry.id ? "is-selected" : ""}`}>
                                <button type="button" className="maker-saved-row-main" onClick={() => void loadRegularItem(entry.id)}>
                                    <ItemIcon client={client} clientReady={clientReady} itemId={entry.id} size={22} />
                                    <span className="cache-editor-result-id">#{entry.id}</span>
                                    <span className="cache-editor-result-name">{entry.name}</span>
                                    {"isGeared" in entry && entry.isGeared ? <span className="maker-tab-badge">Gear</span> : null}
                                    {entry.effectsCount > 0 ? <span className="maker-tab-badge">{entry.effectsCount} fx</span> : null}
                                </button>
                            </div>
                        ))}
                        {editedRegularItems.length === 0 ? (
                            <div className="cache-editor-empty-list">No regular items edited in item-gameplay.json yet. Search above to pick one.</div>
                        ) : null}
                    </div>
                </>
            ) : isEditingRegularNpc ? (
                <>
                    <div className="cache-editor-section-heading cache-editor-definitions-heading">
                        <div>
                            <span className="cache-editor-eyebrow">NPC-COMBAT-DEFS.JSON</span>
                            <strong>Edit regular OSRS NPCs</strong>
                        </div>
                    </div>

                    <div className="maker-base-box">
                        <span className="cache-editor-eyebrow">FIND REGULAR NPC</span>
                        <p className="cache-editor-help">
                            Search any OSRS NPC by name or ID to edit its combat level, HP, max hit, attack style, stats, bonuses, examine text, and combat animations. Changes overwrite <code>npc-combat-defs.json</code> and apply live.
                        </p>
                        <div className="cache-editor-inline-control">
                            <input
                                type="search"
                                aria-label="Search regular OSRS NPC by name or ID"
                                placeholder="Type NPC name or ID (e.g. Goblin, Chaos Elemental, 2054)…"
                                value={regularNpcQuery}
                                onChange={(event) => setRegularNpcQuery(event.target.value)}
                                onKeyDown={(event) => { if (event.key === "Enter") void searchRegularNpcs(); }}
                                style={{ flex: 1 }}
                            />
                            {regularNpcBusy ? <span className="maker-search-spinner" aria-live="polite">Searching…</span> : null}
                        </div>
                        {regularNpcHits.length > 0 ? (
                            <div className="maker-base-hits">
                                {regularNpcHits.map((hit) => (
                                    <button type="button" key={`regular-npc:${hit.id}`} className="cache-editor-base-result" onClick={() => void loadRegularNpc(hit.id)}>
                                        <span className="cache-editor-result-id">#{hit.id}</span>
                                        <span className="cache-editor-result-name">{hit.name ?? "Unnamed"}</span>
                                        <span className="cache-editor-base-result-action">Edit</span>
                                    </button>
                                ))}
                            </div>
                        ) : regularNpcQuery.trim() && !regularNpcBusy ? (
                            <div className="cache-editor-empty-list">No regular NPCs match &ldquo;{regularNpcQuery.trim()}&rdquo;.</div>
                        ) : null}
                    </div>

                    <div className="maker-saved-list">
                        <div className="maker-sidebar-subhead">
                            <span className="cache-editor-eyebrow">EDITED IN NPC-COMBAT-DEFS.JSON ({editedRegularNpcs.length})</span>
                        </div>
                        {editedRegularNpcs.map((entry) => (
                            <div key={entry.id} className={`maker-saved-row ${regularNpcLoaded && activeId === entry.id ? "is-selected" : ""}`}>
                                <button type="button" className="maker-saved-row-main" onClick={() => void loadRegularNpc(entry.id)}>
                                    <span className="cache-editor-result-id">#{entry.id}</span>
                                    <span className="cache-editor-result-name">{entry.name}</span>
                                    {"isGeared" in entry && entry.isGeared ? <span className="maker-tab-badge">Gear</span> : null}
                                    {entry.hasChathead ? <span className="maker-tab-badge">Head</span> : null}
                                    {entry.combatLevel !== undefined ? <span className="maker-tab-badge">Lv {entry.combatLevel}</span> : null}
                                </button>
                            </div>
                        ))}
                        {editedRegularNpcs.length === 0 ? (
                            <div className="cache-editor-empty-list">No regular NPCs edited in npc-combat-defs.json yet. Search above to pick one.</div>
                        ) : null}
                    </div>
                </>
            ) : (
                <>
                    <div className="cache-editor-section-heading cache-editor-definitions-heading">
                        <div>
                            <span className="cache-editor-eyebrow">{kind === "npc" ? "CUSTOM NPC MAKER" : "CUSTOM ITEM MAKER"}</span>
                            <strong>{kind === "npc" ? "My custom NPCs" : "My custom items"}</strong>
                        </div>
                        <div className="maker-sidebar-head-actions">
                            {kind === "npc" ? (
                                <button
                                    type="button"
                                    className="cache-editor-secondary-button maker-mini-btn"
                                    title="Create a new humanoid NPC equipped with player gear and weapons"
                                    onClick={startNewGearedNpc}
                                >
                                    + Geared
                                </button>
                            ) : null}
                            <button type="button" className="cache-editor-create-button" onClick={startNewBlank}>+ New</button>
                        </div>
                    </div>

                    <div className="maker-saved-list">
                        {savedSidebarEntries.map((entry) => (
                            <div key={entry.id} className={`maker-saved-row ${activeId === entry.id ? "is-selected" : ""}`}>
                                <button type="button" className="maker-saved-row-main" onClick={entry.onOpen}>
                                    {kind === "item" ? (
                                        <ItemIcon
                                            client={client}
                                            clientReady={clientReady}
                                            itemId={entry.id}
                                            dropModel={entry.dropModel}
                                            refreshKey={customIconRevision}
                                            size={22}
                                        />
                                    ) : null}
                                    <span className="cache-editor-result-id">#{entry.id}</span>
                                    <span className="cache-editor-result-name">{entry.name}</span>
                                    {"isGeared" in entry && entry.isGeared ? <span className="maker-tab-badge">Gear</span> : null}
                                </button>
                                <button type="button" className="maker-saved-duplicate" title={`Duplicate ${kind} #${entry.id} to a new ID`} aria-label={`Duplicate ${kind} ${entry.id}`} onClick={entry.onDuplicate}>Copy</button>
                                <button type="button" className="maker-saved-delete" title={`Delete from ${kind === "item" ? "custom-items.json" : "custom-npcs.json"}`} aria-label={`Delete ${kind} ${entry.id}`} onClick={() => void deleteSavedEntry(entry.id, entry.name)}>×</button>
                            </div>
                        ))}
                        {savedSidebarEntries.length === 0 ? (
                            <div className="cache-editor-empty-list">No custom {kind}s in {kind === "item" ? "custom-items.json" : "custom-npcs.json"} yet.</div>
                        ) : null}
                    </div>

                    <div className="maker-base-box">
                        <span className="cache-editor-eyebrow">BASE {kind === "npc" ? "NPC" : "ITEM"} (OPTIONAL)</span>
                        <p className="cache-editor-help">
                            {kind === "item"
                                ? "Type an item name or ID to inherit its drop & worn models, slot, weapon style, bonuses, requirements, alch values, and camera."
                                : "Type an NPC name or ID to inherit its models, stance & combat animations, stats, and actions."}
                        </p>
                        {activeBaseId !== null ? (
                            <div className="cache-editor-selected-base">
                                <div>
                                    <span className="cache-editor-source-badge">Base #{activeBaseId}</span>
                                    <strong>{activeBaseName ?? `${kind} ${activeBaseId}`}</strong>
                                </div>
                                <button
                                    type="button"
                                    className="cache-editor-secondary-button"
                                    onClick={() => {
                                        if (kind === "npc") setNpcDraft((current) => ({ ...current, baseId: null, baseName: null }));
                                        else setItemDraft((current) => ({ ...current, baseId: null, baseName: null }));
                                    }}
                                >
                                    Clear
                                </button>
                            </div>
                        ) : null}
                        <div className="cache-editor-inline-control">
                            <input
                                type="search"
                                aria-label={`Search base ${kind} by name or ID`}
                                placeholder={kind === "item" ? "Type weapon/item name or ID…" : "Type NPC name or ID…"}
                                value={baseQuery}
                                onChange={(event) => setBaseQuery(event.target.value)}
                                onKeyDown={(event) => { if (event.key === "Enter") void searchBases(); }}
                                style={{ flex: 1 }}
                            />
                            {baseBusy ? <span className="maker-search-spinner" aria-live="polite">Searching…</span> : null}
                        </div>
                        {baseHits.length > 0 ? (
                            <div className="maker-base-hits">
                                {baseHits.map((hit) => (
                                    <button type="button" key={`${hit.kind}:${hit.id}`} className="cache-editor-base-result maker-item-search-row" onClick={() => void applyBase(hit)}>
                                        {hit.kind === "item" ? <ItemIcon client={client} clientReady={clientReady} itemId={hit.id} size={24} /> : null}
                                        <span className="cache-editor-result-id">#{hit.id}</span>
                                        <span className="cache-editor-result-name">{hit.name ?? "Unnamed"}</span>
                                        {hit.kind === "item" ? renderCategoryPill(hit.category) : null}
                                        <span className="cache-editor-base-result-action">Use base</span>
                                    </button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                </>
            )}
        </aside>
    );

    const activeEffectCount = itemDraft.effects.filter((entry) => entry.enabled !== false).length;

    const addWeaponEffect = (type: WeaponEffectType) => {
        setItemDraft((current) => {
            if (current.effects.length >= 16) return current;
            return { ...current, effects: [...current.effects, createDefaultWeaponEffect(type)] };
        });
    };

    const updateWeaponEffect = (index: number, updater: (effect: WeaponEffect) => WeaponEffect) => {
        setItemDraft((current) => ({
            ...current,
            effects: current.effects.map((entry, idx) => (idx === index ? updater(entry) : entry)),
        }));
    };

    const removeWeaponEffect = (index: number) => {
        setItemDraft((current) => ({
            ...current,
            effects: current.effects.filter((_, idx) => idx !== index),
        }));
    };

    const weaponOnlyTabs: ReadonlyArray<{ id: MakerTab; label: string; badge?: string }> = isItemWeapon
        ? [
            { id: "effects", label: "Weapon Effects", ...(activeEffectCount > 0 ? { badge: String(activeEffectCount) } : {}) },
            {
                id: "special",
                label: "Special Attack",
                ...(itemDraft.specialCustom
                    ? { badge: `Custom · ${itemDraft.specialEnergy}%` }
                    : itemDraft.specialFrom > 0
                        ? { badge: `${itemDraft.specialEnergy}%` }
                        : {}),
            },
        ]
        : [];

    const formTabs: ReadonlyArray<{ id: MakerTab; label: string; badge?: string }> = kind === "item"
        ? (isEditingRegularItem
            ? [
                { id: "gameplay", label: "Equipment & Stats" },
                ...weaponOnlyTabs,
                { id: "secondary", label: "Value & Examine" },
                { id: "recolors", label: "Colors & Textures", ...(activeTextureEffectCount > 0 ? { badge: String(activeTextureEffectCount) } : {}) },
            ]
            : [
                { id: "models", label: "Models & Identity" },
                { id: "gameplay", label: "Equipment & Stats" },
                ...weaponOnlyTabs,
                { id: "secondary", label: "Value & Camera" },
                { id: "recolors", label: "Colors & Textures", ...(activeRecolorCount + activeTextureEffectCount > 0 ? { badge: String(activeRecolorCount + activeTextureEffectCount) } : {}) },
            ])
        : (isEditingRegularNpc
            ? [
                { id: "gameplay", label: "Combat & Stats" },
                { id: "secondary", label: "Combat Animations" },
                { id: "chathead", label: "Chathead", ...(npcDraft.customChathead ? { badge: "Custom" } : npcDraft.chatheadModelIds.length > 0 ? { badge: "Native" } : {}) },
            ]
            : [
                { id: "models", label: "Models & Identity" },
                {
                    id: "gear",
                    label: "Gear & Weapons",
                    ...(npcDraft.playerAppearance
                        ? { badge: String(equippedSlotCount(npcDraft.playerAppearance)) }
                        : {}),
                },
                {
                    id: "makeover",
                    label: "Makeover",
                    ...(npcDraft.playerAppearance
                        ? { badge: npcDraft.playerAppearance.gender === "female" ? "B" : "A" }
                        : {}),
                },
                { id: "gameplay", label: "Combat & Stats" },
                { id: "secondary", label: "Animations" },
                {
                    id: "chathead",
                    label: "Chathead",
                    ...(npcDraft.customChathead
                        ? { badge: "Custom" }
                        : npcDraft.chatheadModelIds.length > 0
                            ? { badge: String(npcDraft.chatheadModelIds.length) }
                            : npcDraft.playerAppearance
                                ? { badge: "Player" }
                                : {}),
                },
                { id: "recolors", label: "Recolors", ...(activeRecolorCount > 0 ? { badge: String(activeRecolorCount) } : {}) },
            ]);

    return (
        <div className={`maker-workspace ${sidebarHost ? "is-portaled" : ""}`}>
            {sidebarHost ? createPortal(sidebarContent, sidebarHost) : sidebarContent}

            <div className="maker-main">
                <div className="cache-editor-detail-header">
                    <div className="cache-editor-current-definition">
                        <span className="cache-editor-eyebrow">
                            {isEditingRegularItem
                                ? "REGULAR OSRS ITEM (ITEM-GAMEPLAY.JSON)"
                                : isEditingRegularNpc
                                    ? "REGULAR OSRS NPC (NPC-COMBAT-DEFS.JSON)"
                                    : kind === "npc" ? "CUSTOM NPC" : "CUSTOM ITEM"}
                        </span>
                        <div className="maker-header-title-row">
                            {kind === "item" && (!isEditingRegularItem || regularItemLoaded) ? (
                                <ItemIcon
                                    client={client}
                                    clientReady={clientReady}
                                    itemId={activeId}
                                    dropModel={activeCustomDropIcon}
                                    refreshKey={customIconRevision}
                                    size={28}
                                />
                            ) : null}
                            <strong>
                                {isEditingRegularItem
                                    ? (regularItemLoaded ? activeName : "Select a regular item to edit")
                                    : isEditingRegularNpc
                                        ? (regularNpcLoaded ? activeName : "Select a regular NPC to edit")
                                        : (activeName || `New custom ${kind}`)}
                            </strong>
                            {kind === "item" && (!isEditingRegularItem || regularItemLoaded) ? renderCategoryPill(itemCategory) : null}
                        </div>
                        <span className="cache-editor-definition-meta">
                            {isEditingRegularItem
                                ? (regularItemLoaded ? `Regular item · ID ${activeId} · overwrites item-gameplay.json (cache models stay untouched)` : "Search by name or ID in the sidebar to edit any OSRS item")
                                : isEditingRegularNpc
                                    ? (regularNpcLoaded ? `Regular NPC · ID ${activeId} · overwrites npc-combat-defs.json (cache models stay untouched)` : "Search by name or ID in the sidebar to edit any OSRS NPC")
                                    : `${kind} · ID ${activeId}${activeBaseId !== null ? ` · based on #${activeBaseId} (${activeBaseName ?? "cache"})` : " · blank defaults"}`}
                        </span>
                    </div>
                    <div className="maker-header-actions">
                        {isEditingRegularItem ? (
                            <button type="button" className="cache-editor-secondary-button" disabled={!regularItemLoaded} onClick={duplicateCurrentDraft}>
                                Duplicate as custom item
                            </button>
                        ) : isEditingRegularNpc ? (
                            <button type="button" className="cache-editor-secondary-button" disabled={!regularNpcLoaded} onClick={duplicateCurrentDraft}>
                                Duplicate as custom NPC
                            </button>
                        ) : (
                            <>
                                <button type="button" className="cache-editor-secondary-button" onClick={duplicateCurrentDraft}>
                                    Duplicate {kind === "npc" ? "NPC" : "item"}
                                </button>
                                <button type="button" className="cache-editor-secondary-button" onClick={() => setPickerTarget({
                                    label: kind === "npc" ? "Browse & preview custom models (add to NPC)" : "Browse & preview custom models (set Drop/Inventory model)",
                                    apply: (picked) => {
                                        if (kind === "npc") setNpcDraft((current) => ({ ...current, modelIds: [...current.modelIds, picked] }));
                                        else setItemDraft((current) => ({ ...current, model: picked }));
                                    },
                                })}>
                                    Browse Assets / Unloaded Models
                                </button>
                            </>
                        )}
                    </div>
                </div>

                {error ? <div className="cache-editor-alert" role="alert">{error}</div> : null}
                {status ? <div className="cache-editor-status-message" aria-live="polite">{status}</div> : null}

                <div className={`maker-content-grid ${kind === "item" ? "is-dual-preview" : ""}`}>
                    {/* Pinned Live 3D Preview column: dual Drop + Worn viewports for Items, Body/Head for NPCs */}
                    <section className="maker-preview-column" aria-label="Live 3D previews">
                        {kind === "item" ? (
                            <div className="maker-dual-viewports">
                                <LiveModelViewport
                                    title="Drop / Inventory model"
                                    subtitle={itemDraft.model ? formatModelSlotRef(itemDraft.model) : "No drop model"}
                                    emptyText="Assign an Inventory / Drop model to preview."
                                    size={240}
                                    kind="item"
                                    id={itemDraft.id}
                                    spec={itemDropSpec}
                                    extraModels={modelCache.extraModels}
                                    client={client}
                                    clientReady={clientReady}
                                    resetKey={previewResetKey}
                                    cameraSync={!isEditingRegularItem ? {
                                        value: {
                                            zoom2d: itemDraft.zoom2d,
                                            xan2d: itemDraft.xan2d,
                                            yan2d: itemDraft.yan2d,
                                            zan2d: itemDraft.zan2d,
                                            offsetX2d: itemDraft.offsetX2d,
                                            offsetY2d: itemDraft.offsetY2d,
                                        },
                                        onChange: (nextCam) => setItemDraft((c) => ({
                                            ...c,
                                            zoom2d: nextCam.zoom2d,
                                            xan2d: nextCam.xan2d,
                                            yan2d: nextCam.yan2d,
                                            zan2d: nextCam.zan2d,
                                            offsetX2d: nextCam.offsetX2d,
                                            offsetY2d: nextCam.offsetY2d,
                                        })),
                                    } : undefined}
                                    headerRight={!isEditingRegularItem ? (
                                        <span className="maker-texfx-badge is-native" title="Dragging or zooming this preview updates zoom2d, xan2d, yan2d, zan2d, offsetX2d, and offsetY2d saved to the server">
                                            Syncs to server
                                        </span>
                                    ) : undefined}
                                    footerExtra={!isEditingRegularItem && itemDraft.model ? (
                                        <div className="maker-drop-camera-bar" aria-label="Live inventory display dimensions">
                                            <div className="maker-inv-slot-preview" title="Live 36×32 in-game inventory icon">
                                                <ItemIcon
                                                    client={client}
                                                    clientReady={clientReady}
                                                    itemId={itemDraft.id}
                                                    dropModel={activeCustomDropIcon}
                                                    refreshKey={customIconRevision}
                                                    size={36}
                                                />
                                            </div>
                                            <div className="maker-drop-camera-readout">
                                                <span>Zoom <strong>{itemDraft.zoom2d}</strong></span>
                                                <span>Tilt <strong>{itemDraft.xan2d}</strong></span>
                                                <span>Turn <strong>{itemDraft.yan2d}</strong></span>
                                                <span>Roll <strong>{itemDraft.zan2d}</strong></span>
                                                <span>Off <strong>{itemDraft.offsetX2d},{itemDraft.offsetY2d}</strong></span>
                                            </div>
                                        </div>
                                    ) : undefined}
                                />
                                <LiveModelViewport
                                    title="Worn model"
                                    subtitle={
                                        showBaseModel
                                            ? `${wornView === "male" ? "Male" : "Female"} base · ${activeItemAnim?.label ?? "Idle"}`
                                            : `${wornView === "male" ? "Male" : "Female"} worn (item only)`
                                    }
                                    emptyText={`Assign a ${wornView === "male" ? "Male worn" : "Female worn"} model to preview.`}
                                    size={240}
                                    kind="item"
                                    id={itemDraft.id}
                                    spec={itemWornSpec}
                                    extraModels={modelCache.extraModels}
                                    client={client}
                                    clientReady={clientReady}
                                    resetKey={`${previewResetKey}:${wornView}:${showBaseModel ? "base" : "item"}`}
                                    headerRight={
                                        <div className="maker-worn-header-controls">
                                            <div className="maker-segmented-mini" role="group" aria-label="Worn view variant">
                                                {([
                                                    ["male", "Male"],
                                                    ["female", "Female"],
                                                ] as const).map(([key, label]) => (
                                                    <button
                                                        type="button"
                                                        key={key}
                                                        className={`maker-seg-btn ${wornView === key ? "is-selected" : ""}`}
                                                        onClick={() => setWornView(key)}
                                                    >
                                                        {label}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="maker-segmented-mini" role="group" aria-label="Worn preview mode">
                                                <button
                                                    type="button"
                                                    className={`maker-seg-btn ${showBaseModel ? "is-selected" : ""}`}
                                                    title="Show item held/worn on a default base player model with animations"
                                                    onClick={() => setShowBaseModel(true)}
                                                >
                                                    Base
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`maker-seg-btn ${!showBaseModel ? "is-selected" : ""}`}
                                                    title="Show only the isolated worn item model"
                                                    onClick={() => setShowBaseModel(false)}
                                                >
                                                    Item
                                                </button>
                                            </div>
                                        </div>
                                    }
                                    footerExtra={showBaseModel ? (
                                        <div className="maker-item-anim-controls">
                                            <div className="maker-preview-anim-bar">
                                                <label htmlFor="maker-item-preview-anim">Anim</label>
                                                <select
                                                    id="maker-item-preview-anim"
                                                    aria-label="Weapon and gear animation"
                                                    value={activeItemAnim?.key ?? "idle"}
                                                    onChange={(event) => {
                                                        const nextKey = event.target.value;
                                                        setItemAnimKey(nextKey);
                                                        if (nextKey !== "special") setPreviewSpecialWeapon(null);
                                                        setFrame(0);
                                                    }}
                                                >
                                                    {itemPreviewAnimations.map((opt) => (
                                                        <option key={opt.key} value={opt.key}>{opt.label}</option>
                                                    ))}
                                                </select>
                                                {frames > 1 ? (
                                                    <button type="button" className="cache-editor-secondary-button maker-mini-btn" onClick={() => setPlaying((p) => !p)}>
                                                        {playing ? "Pause" : "Play"}
                                                    </button>
                                                ) : null}
                                            </div>
                                            <div className="maker-anim-quick-row" role="group" aria-label="Quick item animations">
                                                {itemPreviewAnimations
                                                    .filter((opt) => (
                                                        opt.key === "idle"
                                                        || opt.key === "walk"
                                                        || opt.key === "run"
                                                        || opt.key === "attack:0"
                                                        || (!isItemWeapon && (opt.key === "attack:1" || opt.key === "attack:3"))
                                                        || opt.key === "block"
                                                        || opt.key === "special"
                                                    ))
                                                    .map((opt) => (
                                                        <button
                                                            type="button"
                                                            key={opt.key}
                                                            className={`maker-anim-pill ${activeItemAnim?.key === opt.key ? "is-selected" : ""} ${opt.key === "special" ? "is-special" : ""}`}
                                                            title={opt.label}
                                                            onClick={() => {
                                                                setItemAnimKey(opt.key);
                                                                if (opt.key !== "special") setPreviewSpecialWeapon(null);
                                                                setPlaying(true);
                                                                setFrame(0);
                                                            }}
                                                        >
                                                            {opt.shortLabel}
                                                        </button>
                                                    ))}
                                                {activeItemAnim?.spotAnimId !== undefined ? (
                                                    <button
                                                        type="button"
                                                        className={`maker-anim-pill ${showSpecialVfx ? "is-selected" : ""}`}
                                                        title="Toggle special attack graphic (spotanim) overlay"
                                                        onClick={() => setShowSpecialVfx((current) => !current)}
                                                    >
                                                        VFX {showSpecialVfx ? "on" : "off"}
                                                    </button>
                                                ) : null}
                                                <button
                                                    type="button"
                                                    className={`maker-anim-pill ${showWearOffsets || hasWearOffset ? "is-selected" : ""}`}
                                                    aria-expanded={showWearOffsets}
                                                    title="Adjust how this weapon or gear sits on the player model (X / Y / Z)"
                                                    onClick={() => setShowWearOffsets((current) => !current)}
                                                >
                                                    {hasWearOffset ? `Offsets (${activeWearOffsetX},${activeWearOffsetY},${activeWearOffsetZ})` : "Offsets"}
                                                </button>
                                            </div>
                                            {showWearOffsets ? (
                                                <div className="maker-offset-drawer" aria-label="Worn model position offsets">
                                                    <div className="maker-offset-drawer-head">
                                                        <strong>Position ({wornView === "male" ? "Male" : "Female"})</strong>
                                                        <div className="maker-offset-drawer-actions">
                                                            <label className="maker-offset-link-toggle" title="Apply offset changes to both Male and Female worn positions">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={linkWearOffsets}
                                                                    onChange={(event) => setLinkWearOffsets(event.target.checked)}
                                                                />
                                                                <span>Link M/F</span>
                                                            </label>
                                                            <button
                                                                type="button"
                                                                className="cache-editor-secondary-button maker-mini-btn"
                                                                onClick={() => resetWearOffsets("active")}
                                                            >
                                                                Zero
                                                            </button>
                                                        </div>
                                                    </div>
                                                    {([
                                                        ["X", activeWearOffsetX, "Left / Right"],
                                                        ["Y", activeWearOffsetY, "Up (-) / Down (+)"],
                                                        ["Z", activeWearOffsetZ, "Back / Forward"],
                                                    ] as const).map(([axis, val, hint]) => (
                                                        <div className="maker-offset-row" key={axis} title={`${axis} offset · ${hint}`}>
                                                            <span className="maker-offset-axis">{axis}</span>
                                                            <button
                                                                type="button"
                                                                className="maker-offset-step"
                                                                aria-label={`Decrease worn ${axis} offset`}
                                                                onClick={() => updateWearOffset(axis, val - 1)}
                                                            >
                                                                −
                                                            </button>
                                                            <input
                                                                type="range"
                                                                min={-128}
                                                                max={128}
                                                                step={1}
                                                                aria-label={`Worn ${axis} offset slider`}
                                                                value={Math.max(-128, Math.min(128, val))}
                                                                onChange={(event) => updateWearOffset(axis, Number(event.target.value))}
                                                            />
                                                            <button
                                                                type="button"
                                                                className="maker-offset-step"
                                                                aria-label={`Increase worn ${axis} offset`}
                                                                onClick={() => updateWearOffset(axis, val + 1)}
                                                            >
                                                                +
                                                            </button>
                                                            <input
                                                                type="number"
                                                                className="maker-offset-num"
                                                                min={-512}
                                                                max={512}
                                                                aria-label={`Worn ${axis} offset`}
                                                                value={val}
                                                                onChange={(event) => updateWearOffset(axis, Number(event.target.value))}
                                                            />
                                                        </div>
                                                    ))}
                                                    {isEditingRegularItem ? (
                                                        <span className="cache-editor-help">Preview only on regular items — use Duplicate as custom item to save offsets.</span>
                                                    ) : (
                                                        <span className="cache-editor-help">X: left/right · Y: −up / +down · Z: back/forward</span>
                                                    )}
                                                </div>
                                            ) : null}
                                        </div>
                                    ) : null}
                                />
                            </div>
                        ) : (
                            <LiveModelViewport
                                title={npcView === "chathead" ? "NPC Chathead" : "NPC Body"}
                                subtitle={
                                    npcView === "chathead"
                                        ? (npcDraft.customChathead
                                            ? `Custom (${npcDraft.customChathead.source === "body" ? "from body" : `${npcDraft.customChathead.modelIds.length} model(s)`})`
                                            : npcDraft.chatheadModelIds.length > 0
                                                ? `${npcDraft.chatheadModelIds.length} native model(s)`
                                                : npcDraft.playerAppearance
                                                    ? `Player chathead (${npcDraft.playerAppearance.gender})`
                                                    : "0 native models")
                                        : npcDraft.playerAppearance
                                            ? `${hideNpcGearInPreview ? "Base look (gear hidden)" : `Player gear · ${equippedSlotCount(npcDraft.playerAppearance)} equipped`} (${npcDraft.playerAppearance.gender === "female" ? "Type B" : "Type A"} · ${MAKEOVER_SKIN_COLORS[npcDraft.playerAppearance.colors[4] ?? 0]?.label ?? "Skin"})`
                                            : `${npcDraft.modelIds.length} model(s)`
                                }
                                emptyText={npcView === "chathead" ? "No chathead yet — create one from this NPC's body model below." : "Add a body model or switch to Gear & Weapons to preview."}
                                size={290}
                                kind="npc"
                                id={npcDraft.id}
                                spec={npcPreviewSpec}
                                extraModels={modelCache.extraModels}
                                client={client}
                                clientReady={clientReady}
                                resetKey={`${previewResetKey}:${npcView}`}
                                headerRight={
                                    <div className="maker-worn-header-controls">
                                        {npcDraft.playerAppearance && equippedSlotCount(npcDraft.playerAppearance) > 0 ? (
                                            <button
                                                type="button"
                                                className={`maker-seg-btn ${hideNpcGearInPreview ? "is-selected" : ""}`}
                                                title="Toggle hiding equipped gear in the preview so you can inspect Makeover Mage hair, face, skin, and base clothes"
                                                onClick={() => setHideNpcGearInPreview((hidden) => !hidden)}
                                            >
                                                {hideNpcGearInPreview ? "Show gear" : "Hide gear"}
                                            </button>
                                        ) : null}
                                        <div className="maker-segmented-mini" role="group" aria-label="NPC view">
                                            <button type="button" className={`maker-seg-btn ${npcView === "body" ? "is-selected" : ""}`} onClick={() => setNpcView("body")}>Body</button>
                                            <button type="button" className={`maker-seg-btn ${npcView === "chathead" ? "is-selected" : ""}`} onClick={() => setNpcView("chathead")}>Chathead</button>
                                        </div>
                                    </div>
                                }
                                footerExtra={npcView === "body" ? (
                                    <div className="maker-preview-anim-bar">
                                        <label htmlFor="maker-npc-preview-anim">Anim</label>
                                        <select id="maker-npc-preview-anim" value={npcAnimRole} onChange={(event) => { setNpcAnimRole(event.target.value as typeof npcAnimRole); setFrame(0); }}>
                                            <option value="idle">Idle ({npcDraft.idleSeqId})</option>
                                            <option value="walk">Walk ({npcDraft.walkSeqId})</option>
                                            <option value="run">Run ({npcDraft.runSeqId})</option>
                                            <option value="attack">Attack ({npcDraft.attackAnim})</option>
                                            <option value="block">Block ({npcDraft.blockAnim})</option>
                                            <option value="death">Death ({npcDraft.deathAnim})</option>
                                            <option value="none">Still pose</option>
                                        </select>
                                        {frames > 1 ? (
                                            <button type="button" className="cache-editor-secondary-button maker-mini-btn" onClick={() => setPlaying((p) => !p)}>
                                                {playing ? "Pause" : "Play"}
                                            </button>
                                        ) : null}
                                    </div>
                                ) : (
                                    <div className="maker-preview-anim-bar">
                                        {!npcDraft.customChathead ? (
                                            <button
                                                type="button"
                                                className="cache-editor-create-button maker-mini-btn"
                                                disabled={!npcDraft.modelIds.length}
                                                onClick={enableChatheadFromBody}
                                            >
                                                + Create chathead from body
                                            </button>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button maker-mini-btn"
                                                    onClick={() => setActiveTab("chathead")}
                                                >
                                                    Edit chathead
                                                </button>
                                                {frames > 1 ? (
                                                    <button type="button" className="cache-editor-secondary-button maker-mini-btn" onClick={() => setPlaying((p) => !p)}>
                                                        {playing ? "Pause" : "Play"}
                                                    </button>
                                                ) : null}
                                            </>
                                        )}
                                    </div>
                                )}
                            />
                        )}

                        {pendingImports.length > 0 ? (
                            <div className="maker-unloaded-note">
                                <strong>{pendingImports.length} custom model{pendingImports.length === 1 ? "" : "s"} not loaded in cache</strong>
                                <span>Previewing directly from <code>server/data/models/</code>. Saving writes {pendingImports.length === 1 ? "its" : "their"} path directly into <code>{kind === "item" ? "custom-items.json" : "custom-npcs.json"}</code>.</span>
                            </div>
                        ) : null}
                    </section>

                    {/* Polished Form Tabs column */}
                    <section className="maker-form-column">
                        <div className="maker-form-tabs" role="tablist" aria-label={`${kind === "npc" ? "NPC" : "Item"} Maker sections`}>
                            {formTabs.map((entry) => (
                                <button
                                    type="button"
                                    role="tab"
                                    key={entry.id}
                                    aria-selected={activeTab === entry.id}
                                    className={`maker-form-tab ${activeTab === entry.id ? "is-selected" : ""}`}
                                    onClick={() => {
                                        setActiveTab(entry.id);
                                        if (kind === "npc" && entry.id === "chathead") setNpcView("chathead");
                                    }}
                                >
                                    <span>{entry.label}</span>
                                    {entry.badge ? <span className="maker-tab-badge">{entry.badge}</span> : null}
                                </button>
                            ))}
                        </div>

                        <div className="maker-form-body">
                            {/* ============ NPC MAKER TABS ============ */}
                            {kind === "npc" && activeTab === "models" ? (
                                <div className="maker-stack">
                                    <section className="maker-card">
                                        <h3>Identity</h3>
                                        <div className="maker-grid-2">
                                            <label className="maker-field">
                                                <span>Custom NPC ID</span>
                                                <input type="number" min={50000} max={65534} value={npcDraft.id} onChange={(e) => setNpcDraft((c) => ({ ...c, id: Number(e.target.value) }))} />
                                            </label>
                                            <label className="maker-field">
                                                <span>Name</span>
                                                <input value={npcDraft.name} placeholder="e.g. Obsidian guardian" onChange={(e) => setNpcDraft((c) => ({ ...c, name: e.target.value }))} />
                                            </label>
                                        </div>
                                        <label className="maker-field">
                                            <span>Examine text</span>
                                            <input value={npcDraft.desc} placeholder="A fearsome custom creature." onChange={(e) => setNpcDraft((c) => ({ ...c, desc: e.target.value }))} />
                                        </label>
                                        <div className="maker-grid-3">
                                            <label className="maker-field"><span>Tile size</span><input type="number" min={1} max={8} value={npcDraft.size} onChange={(e) => setNpcDraft((c) => ({ ...c, size: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Width scale (128 = 100%)</span><input type="number" min={1} max={1024} value={npcDraft.widthScale} onChange={(e) => setNpcDraft((c) => ({ ...c, widthScale: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Height scale (128 = 100%)</span><input type="number" min={1} max={1024} value={npcDraft.heightScale} onChange={(e) => setNpcDraft((c) => ({ ...c, heightScale: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Ambient</span><input type="number" min={-128} max={127} value={npcDraft.ambient} onChange={(e) => setNpcDraft((c) => ({ ...c, ambient: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Contrast</span><input type="number" min={-128} max={127} value={npcDraft.contrast} onChange={(e) => setNpcDraft((c) => ({ ...c, contrast: Number(e.target.value) }))} /></label>
                                        </div>
                                    </section>

                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <div>
                                                <h3>Appearance Mode</h3>
                                                <p className="cache-editor-help">
                                                    Build a standard monster from raw model IDs, or create a humanoid NPC equipped with any player armour, weapons, hair, and colors.
                                                </p>
                                            </div>
                                            <div className="maker-segmented-mini" role="group" aria-label="NPC appearance mode">
                                                <button
                                                    type="button"
                                                    className={`maker-seg-btn ${!npcDraft.playerAppearance ? "is-selected" : ""}`}
                                                    onClick={() => setNpcDraft((c) => ({ ...c, playerAppearance: null }))}
                                                >
                                                    Model IDs
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`maker-seg-btn ${npcDraft.playerAppearance ? "is-selected" : ""}`}
                                                    onClick={() => {
                                                        setNpcDraft((c) => enablePlayerAppearanceOnNpcDraft(c, "male"));
                                                        setActiveTab("gear");
                                                    }}
                                                >
                                                    Player Gear &amp; Weapons
                                                </button>
                                            </div>
                                        </div>
                                        {npcDraft.playerAppearance ? (
                                            <div className="cache-editor-selected-base">
                                                <div>
                                                    <span className="cache-editor-asset-badge">Player Gear Mode</span>
                                                    <strong>{equippedSlotCount(npcDraft.playerAppearance)} equipped item(s) · {npcDraft.playerAppearance.gender}</strong>
                                                    <span>Renders live with OSRS player models, weapon animations, and player-style chathead.</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    className="cache-editor-create-button"
                                                    onClick={() => setActiveTab("gear")}
                                                >
                                                    Open Gear &amp; Weapons
                                                </button>
                                            </div>
                                        ) : null}
                                    </section>

                                    {!npcDraft.playerAppearance ? (
                                        <>
                                            {renderNpcModelList("Body models (modelIds)", npcDraft.modelIds, (next) => setNpcDraft((c) => ({ ...c, modelIds: next })))}
                                            {renderNpcModelList("Chathead models (chatheadModelIds)", npcDraft.chatheadModelIds, (next) => setNpcDraft((c) => ({ ...c, chatheadModelIds: next })))}
                                        </>
                                    ) : null}

                                    <section className="maker-card">
                                        <h3>Right-click actions & flags</h3>
                                        <div className="maker-grid-5">
                                            {npcDraft.actions.map((action, index) => (
                                                <label className="maker-field" key={index}>
                                                    <span>Op {index + 1}</span>
                                                    <input
                                                        value={action ?? ""}
                                                        placeholder={index === 1 ? "Attack" : "None"}
                                                        onChange={(e) => {
                                                            const next = [...npcDraft.actions];
                                                            next[index] = e.target.value.trim() ? e.target.value : null;
                                                            setNpcDraft((c) => ({ ...c, actions: next }));
                                                        }}
                                                    />
                                                </label>
                                            ))}
                                        </div>
                                        <div className="maker-checks">
                                            {([
                                                ["isVisible", "Visible"],
                                                ["isClickable", "Clickable"],
                                                ["isInteractable", "Interactable"],
                                                ["isClipped", "Clipped"],
                                                ["drawMapDot", "Minimap dot"],
                                                ["isFollower", "Follower / pet"],
                                            ] as const).map(([key, label]) => (
                                                <label key={key} className="maker-check">
                                                    <input type="checkbox" checked={npcDraft[key]} onChange={(e) => setNpcDraft((c) => ({ ...c, [key]: e.target.checked }))} />
                                                    <span>{label}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </section>
                                </div>
                            ) : null}

                            {kind === "npc" && activeTab === "gear" ? (
                                <div className="maker-stack">
                                    {!npcDraft.playerAppearance ? (
                                        <section className="maker-card">
                                            <div className="maker-card-header">
                                                <div>
                                                    <h3>Player Gear &amp; Weapons Builder</h3>
                                                    <p className="cache-editor-help">
                                                        Turn this custom NPC into a humanoid character that wears any OSRS or custom armour, capes, helms, shields, and weapons — just like an actual player.
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="maker-chip-row">
                                                <button
                                                    type="button"
                                                    className="cache-editor-create-button"
                                                    onClick={() => {
                                                        setNpcDraft((c) => enablePlayerAppearanceOnNpcDraft(c, "male"));
                                                        setNpcView("body");
                                                    }}
                                                >
                                                    Enable Player Gear (Male)
                                                </button>
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => {
                                                        setNpcDraft((c) => enablePlayerAppearanceOnNpcDraft(c, "female"));
                                                        setNpcView("body");
                                                    }}
                                                >
                                                    Enable Player Gear (Female)
                                                </button>
                                            </div>
                                        </section>
                                    ) : (
                                        <>
                                            <section className="maker-card">
                                                <div className="maker-card-header">
                                                    <div>
                                                        <h3>Player-Geared NPC Active</h3>
                                                        <p className="cache-editor-help">
                                                            Body models are composed dynamically from the equipped gear and body kits below (supports both OSRS and custom items).
                                                        </p>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        className="cache-editor-secondary-button maker-mini-btn"
                                                        onClick={() => setNpcDraft((c) => ({ ...c, playerAppearance: null }))}
                                                    >
                                                        Switch back to Model IDs
                                                    </button>
                                                </div>
                                            </section>
                                            <NpcGearBuilder
                                                appearance={npcDraft.playerAppearance}
                                                client={client}
                                                clientReady={clientReady}
                                                contentBase={contentBase}
                                                customItems={savedItemsDoc.items}
                                                autoSyncWeaponAnims={autoSyncNpcWeaponAnims}
                                                onToggleAutoSyncWeaponAnims={setAutoSyncNpcWeaponAnims}
                                                onChange={(nextAppearance) => setNpcDraft((c) => ({ ...c, playerAppearance: nextAppearance }))}
                                                onWeaponSynced={(gameplay, weaponName) => {
                                                    setNpcDraft((c) => applyWeaponGameplayToNpcDraft(c, gameplay));
                                                    if (weaponName) {
                                                        setStatus(`Synced animations & attack style from ${weaponName}.`);
                                                    }
                                                }}
                                                onPresetApplied={(preset) => {
                                                    setNpcDraft((c) => ({ ...c, attackType: preset.attackType }));
                                                }}
                                                onOpenMakeover={() => setActiveTab("makeover")}
                                            />
                                        </>
                                    )}
                                </div>
                            ) : null}

                            {kind === "npc" && activeTab === "makeover" ? (
                                <div className="maker-stack">
                                    {!npcDraft.playerAppearance ? (
                                        <section className="maker-card">
                                            <div className="maker-card-header">
                                                <div>
                                                    <h3>Makeover Mage Studio</h3>
                                                    <p className="cache-editor-help">
                                                        Enable Player Gear &amp; Makeover mode to customize this NPC&apos;s body type, pronouns, skin tone (including Halloween &amp; special skins), hairstyles, facial hair, and base clothing.
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="maker-chip-row">
                                                <button
                                                    type="button"
                                                    className="cache-editor-create-button"
                                                    onClick={() => {
                                                        setNpcDraft((c) => enablePlayerAppearanceOnNpcDraft(c, "male"));
                                                        setNpcView("body");
                                                    }}
                                                >
                                                    Start Makeover (Body Type A · Male)
                                                </button>
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => {
                                                        setNpcDraft((c) => enablePlayerAppearanceOnNpcDraft(c, "female"));
                                                        setNpcView("body");
                                                    }}
                                                >
                                                    Start Makeover (Body Type B · Female)
                                                </button>
                                            </div>
                                        </section>
                                    ) : (
                                        <NpcMakeoverPanel
                                            appearance={npcDraft.playerAppearance}
                                            client={client}
                                            clientReady={clientReady}
                                            contentBase={contentBase}
                                            hideGearInPreview={hideNpcGearInPreview}
                                            onToggleHideGear={setHideNpcGearInPreview}
                                            npcView={npcView}
                                            onChangeNpcView={setNpcView}
                                            onChange={(nextAppearance) => setNpcDraft((c) => ({ ...c, playerAppearance: nextAppearance }))}
                                        />
                                    )}
                                </div>
                            ) : null}

                            {kind === "npc" && activeTab === "gameplay" ? (
                                <div className="maker-stack">
                                    {isEditingRegularNpc ? (
                                        <section className="maker-card">
                                            <h3>Examine text</h3>
                                            <label className="maker-field">
                                                <span>Examine</span>
                                                <input value={npcDraft.desc} maxLength={200} placeholder="Examine text for this NPC…" onChange={(e) => setNpcDraft((c) => ({ ...c, desc: e.target.value }))} />
                                            </label>
                                        </section>
                                    ) : null}

                                    <section className="maker-card">
                                        <h3>Combat presets</h3>
                                        <div className="maker-chip-row">
                                            {NPC_COMBAT_PRESETS.map((preset) => (
                                                <button
                                                    type="button"
                                                    key={preset.id}
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => setNpcDraft((c) => ({ ...c, ...preset.values }))}
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                        </div>
                                    </section>

                                    <section className="maker-card">
                                        <h3>Combat stats</h3>
                                        <div className="maker-grid-3">
                                            <label className="maker-field">
                                                <span>Attack style</span>
                                                <select value={npcDraft.attackType} onChange={(e) => setNpcDraft((c) => ({ ...c, attackType: e.target.value as NpcMakerDraft["attackType"] }))}>
                                                    <option value="MELEE">Melee</option>
                                                    <option value="RANGED">Ranged</option>
                                                    <option value="MAGIC">Magic</option>
                                                </select>
                                            </label>
                                            <label className="maker-field"><span>Combat level</span><input type="number" min={0} max={9999} value={npcDraft.combatLevel} onChange={(e) => setNpcDraft((c) => ({ ...c, combatLevel: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Hitpoints</span><input type="number" min={1} max={1000000} value={npcDraft.hitpoints} onChange={(e) => setNpcDraft((c) => ({ ...c, hitpoints: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Max hit</span><input type="number" min={0} max={10000} value={npcDraft.maxHit} onChange={(e) => setNpcDraft((c) => ({ ...c, maxHit: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Attack speed (ticks)</span><input type="number" min={1} max={100} value={npcDraft.attackSpeed} onChange={(e) => setNpcDraft((c) => ({ ...c, attackSpeed: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Attack level</span><input type="number" min={0} max={9999} value={npcDraft.attackLevel} onChange={(e) => setNpcDraft((c) => ({ ...c, attackLevel: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Strength level</span><input type="number" min={0} max={9999} value={npcDraft.strengthLevel} onChange={(e) => setNpcDraft((c) => ({ ...c, strengthLevel: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Defence level</span><input type="number" min={0} max={9999} value={npcDraft.defenceLevel} onChange={(e) => setNpcDraft((c) => ({ ...c, defenceLevel: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Ranged level</span><input type="number" min={0} max={9999} value={npcDraft.rangedLevel} onChange={(e) => setNpcDraft((c) => ({ ...c, rangedLevel: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Magic level</span><input type="number" min={0} max={9999} value={npcDraft.magicLevel} onChange={(e) => setNpcDraft((c) => ({ ...c, magicLevel: Number(e.target.value) }))} /></label>
                                        </div>
                                    </section>

                                    {isEditingRegularNpc ? (
                                        <section className="maker-card">
                                            <h3>Attack & defence bonuses</h3>
                                            <div className="maker-grid-4">
                                                <label className="maker-field"><span>Melee accuracy</span><input type="number" min={-1000} max={5000} value={npcDraft.attackBonusMelee} onChange={(e) => setNpcDraft((c) => ({ ...c, attackBonusMelee: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Magic accuracy</span><input type="number" min={-1000} max={5000} value={npcDraft.attackBonusMagic} onChange={(e) => setNpcDraft((c) => ({ ...c, attackBonusMagic: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Ranged accuracy</span><input type="number" min={-1000} max={5000} value={npcDraft.attackBonusRanged} onChange={(e) => setNpcDraft((c) => ({ ...c, attackBonusRanged: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Slayer requirement</span><input type="number" min={0} max={120} value={npcDraft.slayerLevel} onChange={(e) => setNpcDraft((c) => ({ ...c, slayerLevel: Number(e.target.value) }))} /></label>
                                            </div>
                                            <div className="maker-grid-5" style={{ marginTop: 8 }}>
                                                <label className="maker-field"><span>Stab def</span><input type="number" min={-1000} max={5000} value={npcDraft.defenceStab} onChange={(e) => setNpcDraft((c) => ({ ...c, defenceStab: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Slash def</span><input type="number" min={-1000} max={5000} value={npcDraft.defenceSlash} onChange={(e) => setNpcDraft((c) => ({ ...c, defenceSlash: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Crush def</span><input type="number" min={-1000} max={5000} value={npcDraft.defenceCrush} onChange={(e) => setNpcDraft((c) => ({ ...c, defenceCrush: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Magic def</span><input type="number" min={-1000} max={5000} value={npcDraft.defenceMagic} onChange={(e) => setNpcDraft((c) => ({ ...c, defenceMagic: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Ranged def</span><input type="number" min={-1000} max={5000} value={npcDraft.defenceRanged} onChange={(e) => setNpcDraft((c) => ({ ...c, defenceRanged: Number(e.target.value) }))} /></label>
                                            </div>
                                        </section>
                                    ) : null}

                                    <section className="maker-card">
                                        <h3>Behaviour & timing</h3>
                                        <div className={isEditingRegularNpc ? "maker-grid-4" : "maker-grid-3"}>
                                            <label className="maker-field"><span>Respawn delay (ticks)</span><input type="number" min={0} max={10000} value={npcDraft.respawn} onChange={(e) => setNpcDraft((c) => ({ ...c, respawn: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Wander radius (tiles)</span><input type="number" min={0} max={50} value={npcDraft.walkRadius} onChange={(e) => setNpcDraft((c) => ({ ...c, walkRadius: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Hunt range (tiles)</span><input type="number" min={0} max={50} value={npcDraft.huntRange} onChange={(e) => setNpcDraft((c) => ({ ...c, huntRange: Number(e.target.value) }))} /></label>
                                            {isEditingRegularNpc ? (
                                                <label className="maker-field"><span>Attack range (0 = default)</span><input type="number" min={0} max={30} value={npcDraft.attackRange} onChange={(e) => setNpcDraft((c) => ({ ...c, attackRange: Number(e.target.value) }))} /></label>
                                            ) : null}
                                        </div>
                                        <div className="maker-checks">
                                            {([
                                                ...(isEditingRegularNpc ? [["attackable", "Attackable"] as const] : []),
                                                ["aggressive", "Aggressive"] as const,
                                                ["poisonous", "Inflicts poison"] as const,
                                                ["venomous", "Inflicts venom"] as const,
                                                ["immunePoison", "Immune to poison"] as const,
                                                ["immuneVenom", "Immune to venom"] as const,
                                            ]).map(([key, label]) => (
                                                <label key={key} className="maker-check">
                                                    <input type="checkbox" checked={npcDraft[key]} onChange={(e) => setNpcDraft((c) => ({ ...c, [key]: e.target.checked }))} />
                                                    <span>{label}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </section>

                                    <section className="maker-card">
                                        <h3>Copy gameplay from another NPC</h3>
                                        <div className="cache-editor-inline-control">
                                            <select value={copyNpcGroup} onChange={(e) => setCopyNpcGroup(e.target.value as NpcCopyGroup)}>
                                                {NPC_COPY_GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                                            </select>
                                            <input type="search" placeholder="Type donor NPC name or ID…" value={copyQuery} onChange={(e) => setCopyQuery(e.target.value)} style={{ flex: 1 }} />
                                            {npcDraft.baseId !== null ? (
                                                <button type="button" className="cache-editor-secondary-button" onClick={() => void applyCopyDonor(npcDraft.baseId!)}>Restore from base</button>
                                            ) : null}
                                        </div>
                                        {copyHits.length > 0 ? (
                                            <div className="maker-base-hits">
                                                {copyHits.map((hit) => (
                                                    <button type="button" key={hit.id} className="cache-editor-base-result" onClick={() => void applyCopyDonor(hit.id)}>
                                                        <span className="cache-editor-result-id">#{hit.id}</span>
                                                        <span className="cache-editor-result-name">{hit.name ?? "Unnamed"}</span>
                                                        <span className="cache-editor-base-result-action">Copy group</span>
                                                    </button>
                                                ))}
                                            </div>
                                        ) : null}
                                    </section>
                                </div>
                            ) : null}

                            {kind === "npc" && activeTab === "secondary" ? (
                                <div className="maker-stack">
                                    <section className="maker-card">
                                        <h3>{isEditingRegularNpc ? "Server combat animations" : "Movement & combat sequences"}</h3>
                                        {isEditingRegularNpc ? (
                                            <p className="cache-editor-help">
                                                Edit the server-side attack, block, and death animations written to <code>npc-combat-defs.json</code>. Movement sequences (idle/walk/run) come from the OSRS cache — use <em>Duplicate as custom NPC</em> to customize those.
                                            </p>
                                        ) : null}
                                        <div className="maker-grid-2">
                                            {([
                                                ...(!isEditingRegularNpc ? [
                                                    ["idleSeqId", "Idle sequence", "idle"] as const,
                                                    ["walkSeqId", "Walk sequence", "walk"] as const,
                                                    ["runSeqId", "Run sequence", "run"] as const,
                                                    ["turnLeftSeqId", "Turn left sequence", null] as const,
                                                    ["turnRightSeqId", "Turn right sequence", null] as const,
                                                ] : []),
                                                ["attackAnim", "Attack animation (server)", "attack"] as const,
                                                ["blockAnim", "Block animation (server)", "block"] as const,
                                                ["deathAnim", "Death animation (server)", "death"] as const,
                                            ]).map(([fieldKey, label, role]) => (
                                                <div className="maker-field" key={fieldKey}>
                                                    <span>{label}</span>
                                                    <div className="cache-editor-inline-control">
                                                        <input type="number" min={-1} max={65534} value={npcDraft[fieldKey]} onChange={(e) => setNpcDraft((c) => ({ ...c, [fieldKey]: Number(e.target.value) }))} style={{ flex: 1 }} />
                                                        {role ? (
                                                            <button type="button" className="cache-editor-secondary-button" onClick={() => { setNpcAnimRole(role); setNpcView("body"); setFrame(0); }}>Preview</button>
                                                        ) : null}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </section>

                                    <section className="maker-card">
                                        <h3>Search cache sequences</h3>
                                        <div className="cache-editor-inline-control">
                                            <select value={seqTarget} onChange={(e) => setSeqTarget(e.target.value as typeof seqTarget)}>
                                                {!isEditingRegularNpc ? (
                                                    <>
                                                        <option value="idleSeqId">Assign to Idle</option>
                                                        <option value="walkSeqId">Assign to Walk</option>
                                                        <option value="runSeqId">Assign to Run</option>
                                                    </>
                                                ) : null}
                                                <option value="attackAnim">Assign to Attack</option>
                                                <option value="blockAnim">Assign to Block</option>
                                                <option value="deathAnim">Assign to Death</option>
                                            </select>
                                            <input type="search" placeholder="Type sequence name or ID (e.g. human ready, 808)…" value={seqQuery} onChange={(e) => setSeqQuery(e.target.value)} style={{ flex: 1 }} />
                                        </div>
                                        {seqHits.length > 0 ? (
                                            <div className="maker-base-hits">
                                                {seqHits.map((hit) => (
                                                    <button type="button" key={hit.id} className="cache-editor-base-result" onClick={() => { setNpcDraft((c) => ({ ...c, [seqTarget]: hit.id })); setSeqQuery(""); setSeqHits([]); }}>
                                                        <span className="cache-editor-result-id">{hit.id}</span>
                                                        <span className="cache-editor-result-name">{hit.name ?? "Unnamed"}</span>
                                                        <span className="cache-editor-base-result-action">Use</span>
                                                    </button>
                                                ))}
                                            </div>
                                        ) : null}
                                    </section>
                                </div>
                            ) : null}

                            {kind === "npc" && activeTab === "chathead" ? (
                                <div className="maker-stack">
                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <div>
                                                <h3>Chathead Creator</h3>
                                                <p className="cache-editor-help">
                                                    Create a dialogue chathead for any {isEditingRegularNpc ? "regular OSRS" : "custom"} NPC — even monsters, bosses, and custom models that have no native chathead.
                                                </p>
                                            </div>
                                            {npcDraft.customChathead ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => setNpcDraft((c) => ({ ...c, customChathead: null }))}
                                                >
                                                    Remove custom chathead
                                                </button>
                                            ) : null}
                                        </div>

                                        <DialogueChatheadPreview
                                            npcName={npcDraft.name}
                                            npcId={npcDraft.id}
                                            spec={npcChatheadPreviewSpec}
                                            extraModels={modelCache.extraModels}
                                            client={client}
                                            clientReady={clientReady}
                                        />

                                        {!npcDraft.customChathead ? (
                                            <div className="maker-chathead-empty-actions">
                                                <p className="cache-editor-help">
                                                    {npcDraft.chatheadModelIds.length > 0
                                                        ? `This NPC currently uses its ${npcDraft.chatheadModelIds.length} native OSRS chathead model(s). You can still override it with a custom framed chathead below.`
                                                        : npcDraft.playerAppearance
                                                            ? "This player-geared NPC automatically renders an OSRS player-style dialogue chathead using its equipped helmet/hat, hair, beard, and skin color. You can also override it with a custom model below."
                                                            : "This NPC has no native chathead model (its dialogue head box is blank in-game). Create one from its body model or pick any custom model:"}
                                                </p>
                                                <div className="maker-chip-row">
                                                    <button
                                                        type="button"
                                                        className="cache-editor-create-button"
                                                        disabled={!npcDraft.modelIds.length}
                                                        onClick={enableChatheadFromBody}
                                                    >
                                                        Create chathead from NPC body model
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="cache-editor-secondary-button"
                                                        onClick={() => setPickerTarget({
                                                            label: "Pick a model for this NPC's chathead",
                                                            apply: (picked) => {
                                                                setNpcDraft((c) => ({
                                                                    ...c,
                                                                    customChathead: createDefaultNpcChatheadDraft("custom", [picked]),
                                                                }));
                                                                setNpcView("chathead");
                                                            },
                                                        })}
                                                    >
                                                        Create from custom / cache model…
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <>
                                                <div className="maker-chathead-toolbar">
                                                    <div className="maker-segmented-mini" role="group" aria-label="Chathead model source">
                                                        <button
                                                            type="button"
                                                            className={`maker-seg-btn ${npcDraft.customChathead.source === "body" ? "is-selected" : ""}`}
                                                            onClick={() => updateNpcChathead((ch) => ({ ...ch, source: "body" }))}
                                                        >
                                                            NPC body model
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={`maker-seg-btn ${npcDraft.customChathead.source === "custom" ? "is-selected" : ""}`}
                                                            onClick={() => updateNpcChathead((ch) => ({
                                                                ...ch,
                                                                source: "custom",
                                                                modelIds: ch.modelIds.length ? ch.modelIds : npcDraft.modelIds.map((ref) => ({ ...ref })),
                                                            }))}
                                                        >
                                                            Custom model(s)
                                                        </button>
                                                    </div>
                                                    <div className="maker-chip-row">
                                                        {CHATHEAD_PRESETS.map((preset) => (
                                                            <button
                                                                type="button"
                                                                key={preset.id}
                                                                className="cache-editor-secondary-button maker-mini-btn"
                                                                onClick={() => updateNpcChathead((ch) => ({ ...ch, ...preset.values }))}
                                                            >
                                                                {preset.label}
                                                            </button>
                                                        ))}
                                                        <button
                                                            type="button"
                                                            className="cache-editor-secondary-button maker-mini-btn"
                                                            onClick={() => updateNpcChathead((ch) => ({
                                                                ...ch,
                                                                cropBottom: DEFAULT_CUSTOM_NPC_CHATHEAD.cropBottom,
                                                                cropTop: DEFAULT_CUSTOM_NPC_CHATHEAD.cropTop,
                                                                cropBack: DEFAULT_CUSTOM_NPC_CHATHEAD.cropBack,
                                                                zoom: DEFAULT_CUSTOM_NPC_CHATHEAD.zoom,
                                                                yaw: DEFAULT_CUSTOM_NPC_CHATHEAD.yaw,
                                                                pitch: DEFAULT_CUSTOM_NPC_CHATHEAD.pitch,
                                                                offsetX: 0,
                                                                offsetY: 0,
                                                            }))}
                                                        >
                                                            Reset framing
                                                        </button>
                                                    </div>
                                                </div>

                                                <div className="maker-chathead-sliders">
                                                    {([
                                                        ["cropBottom", "Crop bottom %", 0, 95, 1],
                                                        ["cropTop", "Crop top %", 0, 60, 1],
                                                        ["cropBack", "Crop back %", 0, 80, 1],
                                                        ["zoom", "Zoom %", 25, 400, 5],
                                                        ["yaw", "Turn (Yaw °)", -180, 180, 2],
                                                        ["pitch", "Tilt (Pitch °)", -60, 60, 2],
                                                        ["offsetX", "Offset X", -128, 128, 1],
                                                        ["offsetY", "Offset Y", -128, 128, 1],
                                                    ] as const).map(([field, label, min, max, step]) => (
                                                        <label className="maker-chathead-slider-row" key={field}>
                                                            <span className="maker-chathead-slider-label">{label}</span>
                                                            <input
                                                                type="range"
                                                                min={min}
                                                                max={max}
                                                                step={step}
                                                                aria-label={label}
                                                                value={npcDraft.customChathead![field]}
                                                                onChange={(e) => {
                                                                    const val = Number(e.target.value);
                                                                    updateNpcChathead((ch) => {
                                                                        const next = { ...ch, [field]: val };
                                                                        if (next.cropBottom + next.cropTop > 95) {
                                                                            if (field === "cropBottom") next.cropTop = Math.max(0, 95 - val);
                                                                            else next.cropBottom = Math.max(0, 95 - val);
                                                                        }
                                                                        return next;
                                                                    });
                                                                }}
                                                            />
                                                            <input
                                                                type="number"
                                                                className="maker-offset-num"
                                                                min={min}
                                                                max={max}
                                                                aria-label={`${label} value`}
                                                                value={npcDraft.customChathead![field]}
                                                                onChange={(e) => {
                                                                    const val = Math.max(min, Math.min(max, Math.round(Number(e.target.value) || 0)));
                                                                    updateNpcChathead((ch) => {
                                                                        const next = { ...ch, [field]: val };
                                                                        if (next.cropBottom + next.cropTop > 95) {
                                                                            if (field === "cropBottom") next.cropTop = Math.max(0, 95 - val);
                                                                            else next.cropBottom = Math.max(0, 95 - val);
                                                                        }
                                                                        return next;
                                                                    });
                                                                }}
                                                            />
                                                        </label>
                                                    ))}
                                                </div>

                                                <div className="maker-chathead-anim-section">
                                                    <span className="maker-chathead-slider-label">Dialogue animation</span>
                                                    <div className="maker-anim-quick-row">
                                                        {([
                                                            [-1, "Still pose (-1)"],
                                                            ...(npcDraft.idleSeqId >= 0 ? [[npcDraft.idleSeqId, `NPC Idle (${npcDraft.idleSeqId})`] as const] : []),
                                                            ...(npcDraft.attackAnim >= 0 ? [[npcDraft.attackAnim, `NPC Attack (${npcDraft.attackAnim})`] as const] : []),
                                                            [588, "Human Calm (588)"],
                                                            [567, "Human Happy (567)"],
                                                            [614, "Human Angry (614)"],
                                                        ] as ReadonlyArray<readonly [number, string]>).map(([seqId, label]) => (
                                                            <button
                                                                type="button"
                                                                key={`${seqId}:${label}`}
                                                                className={`maker-anim-pill ${npcDraft.customChathead!.animationId === seqId ? "is-selected" : ""}`}
                                                                onClick={() => {
                                                                    updateNpcChathead((ch) => ({ ...ch, animationId: seqId }));
                                                                    setFrame(0);
                                                                    setPlaying(true);
                                                                }}
                                                            >
                                                                {label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                    <div className="cache-editor-inline-control" style={{ marginTop: 6 }}>
                                                        <input
                                                            type="number"
                                                            min={-1}
                                                            max={65534}
                                                            aria-label="Chathead animation sequence ID"
                                                            value={npcDraft.customChathead.animationId}
                                                            onChange={(e) => {
                                                                const seqId = Math.max(-1, Math.min(65534, Math.round(Number(e.target.value) || -1)));
                                                                updateNpcChathead((ch) => ({ ...ch, animationId: seqId }));
                                                                setFrame(0);
                                                            }}
                                                            style={{ width: 120 }}
                                                        />
                                                        <span className="cache-editor-help">
                                                            Use <code>-1</code> for monsters/bosses (or pick their own Idle animation) so human talk animations never distort them.
                                                        </span>
                                                    </div>
                                                </div>
                                            </>
                                        )}
                                    </section>

                                    {npcDraft.customChathead?.source === "custom" ? (
                                        renderNpcModelList(
                                            "Custom chathead source model(s)",
                                            npcDraft.customChathead.modelIds,
                                            (next) => updateNpcChathead((ch) => ({ ...ch, modelIds: next })),
                                        )
                                    ) : null}
                                </div>
                            ) : null}

                            {/* ============ ITEM MAKER TABS ============ */}
                            {kind === "item" && activeTab === "models" ? (
                                <div className="maker-stack">
                                    <section className="maker-card">
                                        <h3>Identity</h3>
                                        <div className="maker-grid-2">
                                            <label className="maker-field">
                                                <span>Custom Item ID</span>
                                                <input type="number" min={50000} max={65534} value={itemDraft.id} onChange={(e) => setItemDraft((c) => ({ ...c, id: Number(e.target.value) }))} />
                                            </label>
                                            <label className="maker-field">
                                                <span>Name</span>
                                                <input value={itemDraft.name} placeholder="e.g. Dragonic katana" onChange={(e) => setItemDraft((c) => ({ ...c, name: e.target.value }))} />
                                            </label>
                                        </div>
                                        <label className="maker-field">
                                            <span>Examine text</span>
                                            <input value={itemDraft.examine} placeholder="A custom item forged outside the cache." onChange={(e) => setItemDraft((c) => ({ ...c, examine: e.target.value }))} />
                                        </label>
                                    </section>

                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <h3>Item models (cache, assets & unloaded library .dat)</h3>
                                            <div className="maker-effect-card-actions">
                                                <button
                                                    type="button"
                                                    className="cache-editor-create-button maker-mini-btn"
                                                    onClick={() => setShowPairUploader((open) => !open)}
                                                >
                                                    {showPairUploader ? "Hide pair upload" : "+ Upload drop.dat + equip.dat"}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => setItemDraft((c) => ({
                                                        ...c,
                                                        femaleModel: c.maleModel,
                                                        femaleModel1: c.maleModel1,
                                                        femaleModel2: c.maleModel2,
                                                        womanwearXOff: c.manwearXOff,
                                                        womanwearYOff: c.manwearYOff,
                                                        womanwearZOff: c.manwearZOff,
                                                    }))}
                                                >
                                                    Copy Male → Female
                                                </button>
                                            </div>
                                        </div>
                                        {showPairUploader ? (
                                            <ItemModelPairUploader
                                                authoring={authoring}
                                                modelCache={modelCache}
                                                defaultName={itemDraft.name}
                                                actionLabel="Upload & apply drop.dat + equip.dat"
                                                onCancel={() => setShowPairUploader(false)}
                                                onUploaded={(pair: UploadedItemModelPair) => {
                                                    setItemDraft((c) => ({
                                                        ...c,
                                                        model: pair.dropRef,
                                                        maleModel: pair.equipRef,
                                                        femaleModel: pair.equipRef,
                                                    }));
                                                    setShowPairUploader(false);
                                                    setCustomIconRevision((rev) => rev + 1);
                                                    setStatus(`Uploaded data/models/${pair.folder}/ (drop.dat + equip.dat) and assigned to Drop & Worn slots.`);
                                                    onSaved?.();
                                                }}
                                            />
                                        ) : null}
                                        <div className="maker-model-list">
                                            {renderItemModelRow("Inventory / Drop model", itemDraft.model, (next) => setItemDraft((c) => ({ ...c, model: next })))}
                                            {renderItemModelRow("Male worn (primary)", itemDraft.maleModel, (next) => setItemDraft((c) => ({ ...c, maleModel: next })))}
                                            {renderItemModelRow("Male worn (extra 1)", itemDraft.maleModel1, (next) => setItemDraft((c) => ({ ...c, maleModel1: next })))}
                                            {renderItemModelRow("Male worn (extra 2)", itemDraft.maleModel2, (next) => setItemDraft((c) => ({ ...c, maleModel2: next })))}
                                            {renderItemModelRow("Female worn (primary)", itemDraft.femaleModel, (next) => setItemDraft((c) => ({ ...c, femaleModel: next })))}
                                            {renderItemModelRow("Female worn (extra 1)", itemDraft.femaleModel1, (next) => setItemDraft((c) => ({ ...c, femaleModel1: next })))}
                                            {renderItemModelRow("Female worn (extra 2)", itemDraft.femaleModel2, (next) => setItemDraft((c) => ({ ...c, femaleModel2: next })))}
                                        </div>
                                    </section>

                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <h3>Worn model position offsets (in-hand / on-body)</h3>
                                            <div className="maker-effect-card-actions">
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button maker-mini-btn"
                                                    onClick={() => setItemDraft((c) => ({
                                                        ...c,
                                                        womanwearXOff: c.manwearXOff,
                                                        womanwearYOff: c.manwearYOff,
                                                        womanwearZOff: c.manwearZOff,
                                                    }))}
                                                >
                                                    Copy Male → Female
                                                </button>
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button maker-mini-btn"
                                                    onClick={() => resetWearOffsets("all")}
                                                >
                                                    Reset offsets
                                                </button>
                                            </div>
                                        </div>
                                        <p className="cache-editor-help">
                                            Adjust where the worn model sits on the player character (X: left/right, Y: negative = up / positive = down, Z: back/forward). Saved to <code>custom-items.json</code> and applied in-game.
                                        </p>
                                        <div className="maker-grid-3">
                                            <label className="maker-field">
                                                <span>Male X offset</span>
                                                <input type="number" min={-512} max={512} value={itemDraft.manwearXOff} onChange={(e) => updateWearOffset("X", Number(e.target.value), "male")} />
                                            </label>
                                            <label className="maker-field">
                                                <span>Male Y offset (−up / +down)</span>
                                                <input type="number" min={-512} max={512} value={itemDraft.manwearYOff} onChange={(e) => updateWearOffset("Y", Number(e.target.value), "male")} />
                                            </label>
                                            <label className="maker-field">
                                                <span>Male Z offset</span>
                                                <input type="number" min={-512} max={512} value={itemDraft.manwearZOff} onChange={(e) => updateWearOffset("Z", Number(e.target.value), "male")} />
                                            </label>
                                        </div>
                                        <div className="maker-grid-3">
                                            <label className="maker-field">
                                                <span>Female X offset</span>
                                                <input type="number" min={-512} max={512} value={itemDraft.womanwearXOff} onChange={(e) => updateWearOffset("X", Number(e.target.value), "female")} />
                                            </label>
                                            <label className="maker-field">
                                                <span>Female Y offset (−up / +down)</span>
                                                <input type="number" min={-512} max={512} value={itemDraft.womanwearYOff} onChange={(e) => updateWearOffset("Y", Number(e.target.value), "female")} />
                                            </label>
                                            <label className="maker-field">
                                                <span>Female Z offset</span>
                                                <input type="number" min={-512} max={512} value={itemDraft.womanwearZOff} onChange={(e) => updateWearOffset("Z", Number(e.target.value), "female")} />
                                            </label>
                                        </div>
                                    </section>

                                    <section className="maker-card">
                                        <h3>Model scale, lighting & actions</h3>
                                        <div className="maker-grid-5">
                                            <label className="maker-field"><span>Resize X</span><input type="number" value={itemDraft.resizeX} onChange={(e) => setItemDraft((c) => ({ ...c, resizeX: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Resize Y</span><input type="number" value={itemDraft.resizeY} onChange={(e) => setItemDraft((c) => ({ ...c, resizeY: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Resize Z</span><input type="number" value={itemDraft.resizeZ} onChange={(e) => setItemDraft((c) => ({ ...c, resizeZ: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Ambient</span><input type="number" value={itemDraft.ambient} onChange={(e) => setItemDraft((c) => ({ ...c, ambient: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Contrast</span><input type="number" value={itemDraft.contrast} onChange={(e) => setItemDraft((c) => ({ ...c, contrast: Number(e.target.value) }))} /></label>
                                        </div>
                                        <div className="maker-grid-5" style={{ marginTop: 10 }}>
                                            {itemDraft.inventoryActions.map((action, index) => (
                                                <label className="maker-field" key={`inv:${index}`}>
                                                    <span>Inv Op {index + 1}</span>
                                                    <input
                                                        value={action ?? ""}
                                                        placeholder={index === 1 ? "Wield" : index === 4 ? "Drop" : "None"}
                                                        onChange={(e) => {
                                                            const next = [...itemDraft.inventoryActions];
                                                            next[index] = e.target.value.trim() ? e.target.value : null;
                                                            setItemDraft((c) => ({ ...c, inventoryActions: next }));
                                                        }}
                                                    />
                                                </label>
                                            ))}
                                        </div>
                                    </section>
                                </div>
                            ) : null}

                            {kind === "item" && activeTab === "gameplay" ? (
                                <div className="maker-stack">
                                    <section className="maker-card">
                                        <h3>Equipment slot & weapon style</h3>
                                        <div className="maker-slot-grid" role="group" aria-label="Equipment slots">
                                            {EQUIPMENT_SLOT_BUTTONS.map((slot) => (
                                                <button
                                                    type="button"
                                                    key={slot.key}
                                                    className={`cache-editor-chip ${EQUIPMENT_SLOTS[itemDraft.equipmentType] === slot.slot ? "is-selected" : ""}`}
                                                    onClick={() => setItemDraft((c) => {
                                                        const nextKey = slot.key === "BODY" ? "PLATEBODY" : slot.key;
                                                        const cov = defaultWearCoverageForSlot(nextKey, nextKey === "WEAPON" && c.doubleHanded);
                                                        return {
                                                            ...c,
                                                            equipmentType: nextKey,
                                                            wearPos2: cov.wearPos2,
                                                            wearPos3: cov.wearPos3,
                                                            inventoryActions: defaultInventoryActionsForSlot(nextKey),
                                                        };
                                                    })}
                                                >
                                                    {slot.label}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="maker-grid-2" style={{ marginTop: 10 }}>
                                            <label className="maker-field">
                                                <span>Slot & body coverage</span>
                                                <select
                                                    value={itemDraft.equipmentType}
                                                    onChange={(e) => {
                                                        const nextSlot = e.target.value as EquipmentSlotKey;
                                                        const cov = defaultWearCoverageForSlot(nextSlot, nextSlot === "WEAPON" && itemDraft.doubleHanded);
                                                        setItemDraft((c) => ({
                                                            ...c,
                                                            equipmentType: nextSlot,
                                                            wearPos2: cov.wearPos2,
                                                            wearPos3: cov.wearPos3,
                                                            inventoryActions: defaultInventoryActionsForSlot(nextSlot),
                                                        }));
                                                    }}
                                                >
                                                    {(Object.keys(EQUIPMENT_SLOTS) as EquipmentSlotKey[]).map((key) => (
                                                        <option key={key} value={key}>{key.replace(/_/g, " ")}</option>
                                                    ))}
                                                </select>
                                            </label>
                                            {itemDraft.equipmentType === "BODY" || itemDraft.equipmentType === "PLATEBODY" ? (
                                                <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 8 }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={itemDraft.equipmentType === "PLATEBODY" || itemDraft.wearPos2 === 6}
                                                        onChange={(e) => {
                                                            const coversArms = e.target.checked;
                                                            setItemDraft((c) => ({
                                                                ...c,
                                                                equipmentType: coversArms ? "PLATEBODY" : "BODY",
                                                                wearPos2: coversArms ? 6 : -1,
                                                            }));
                                                        }}
                                                    />
                                                    <span>Covers arms (hide base arms)</span>
                                                </label>
                                            ) : null}
                                            {EQUIPMENT_SLOTS[itemDraft.equipmentType] === 0 ? (
                                                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignSelf: "end", paddingBottom: 8 }}>
                                                    <label className="maker-check">
                                                        <input
                                                            type="checkbox"
                                                            checked={itemDraft.wearPos2 === 8 || itemDraft.wearPos3 === 8}
                                                            onChange={(e) => {
                                                                const hideHead = e.target.checked;
                                                                setItemDraft((c) => {
                                                                    const hideJaw = c.wearPos2 === 11 || c.wearPos3 === 11;
                                                                    return {
                                                                        ...c,
                                                                        wearPos2: hideHead ? 8 : (hideJaw ? 11 : -1),
                                                                        wearPos3: hideHead && hideJaw ? 11 : -1,
                                                                    };
                                                                });
                                                            }}
                                                        />
                                                        <span>Hide base head / hair</span>
                                                    </label>
                                                    <label className="maker-check">
                                                        <input
                                                            type="checkbox"
                                                            checked={itemDraft.wearPos2 === 11 || itemDraft.wearPos3 === 11}
                                                            onChange={(e) => {
                                                                const hideJaw = e.target.checked;
                                                                setItemDraft((c) => {
                                                                    const hideHead = c.wearPos2 === 8 || c.wearPos3 === 8;
                                                                    return {
                                                                        ...c,
                                                                        wearPos2: hideHead ? 8 : (hideJaw ? 11 : -1),
                                                                        wearPos3: hideHead && hideJaw ? 11 : -1,
                                                                    };
                                                                });
                                                            }}
                                                        />
                                                        <span>Hide base jaw / beard</span>
                                                    </label>
                                                </div>
                                            ) : null}
                                            {itemDraft.equipmentType === "WEAPON" ? (
                                                <label className="maker-field">
                                                    <span>Weapon style</span>
                                                    <select value={itemDraft.weaponInterface} onChange={(e) => setItemDraft((c) => ({ ...c, weaponInterface: e.target.value }))}>
                                                        <option value="">Inherit base item style</option>
                                                        {weaponInterfaces.map((iface) => <option key={iface} value={iface}>{iface.replace(/_/g, " ")}</option>)}
                                                    </select>
                                                </label>
                                            ) : null}
                                        </div>
                                        {itemDraft.equipmentType === "WEAPON" ? (
                                            <div className="maker-grid-3" style={{ marginTop: 10 }}>
                                                <label className="maker-check">
                                                    <input
                                                        type="checkbox"
                                                        checked={itemDraft.doubleHanded}
                                                        onChange={(e) => setItemDraft((c) => ({
                                                            ...c,
                                                            doubleHanded: e.target.checked,
                                                            wearPos2: e.target.checked ? 5 : -1,
                                                        }))}
                                                    />
                                                    <span>Two-handed (uses shield slot)</span>
                                                </label>
                                                <label className="maker-field"><span>Attack speed (ticks)</span><input type="number" min={1} max={20} value={itemDraft.attackSpeed} onChange={(e) => setItemDraft((c) => ({ ...c, attackSpeed: Number(e.target.value) }))} /></label>
                                                <label className="maker-field"><span>Attack range (tiles)</span><input type="number" min={1} max={20} value={itemDraft.attackRange} onChange={(e) => setItemDraft((c) => ({ ...c, attackRange: Number(e.target.value) }))} /></label>
                                            </div>
                                        ) : null}
                                    </section>

                                    <section className={`maker-card ${bonusesActive ? "" : "maker-bonuses-disabled"}`}>
                                        <div className="maker-card-header">
                                            <div>
                                                <h3>14 Equipment bonuses</h3>
                                                {!bonusesActive ? (
                                                    <span className="cache-editor-help">Disabled — this item has no combat stats.</span>
                                                ) : null}
                                            </div>
                                            <div className="maker-effect-card-actions">
                                                {bonusesActive ? (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="cache-editor-secondary-button maker-mini-btn"
                                                            onClick={() => setItemDraft((c) => ({ ...c, bonuses: Array(14).fill(0) }))}
                                                        >
                                                            Zero all
                                                        </button>
                                                        {!itemHasStats ? (
                                                            <button
                                                                type="button"
                                                                className="cache-editor-secondary-button maker-mini-btn"
                                                                onClick={() => setBonusesUnlocked(false)}
                                                            >
                                                                Disable
                                                            </button>
                                                        ) : null}
                                                    </>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className="cache-editor-secondary-button maker-mini-btn"
                                                        onClick={() => setBonusesUnlocked(true)}
                                                    >
                                                        Enable bonuses
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                        {BONUS_GROUPS.map((group) => (
                                            <div key={group.title} style={{ marginBottom: 10 }}>
                                                <div className="cache-editor-list-heading">{group.title}</div>
                                                <div className="maker-grid-5">
                                                    {group.indices.map((index) => (
                                                        <label className="maker-field" key={index}>
                                                            <span>{BONUS_LABELS[index]}</span>
                                                            <input
                                                                type="number"
                                                                step={index === 12 ? 0.1 : 1}
                                                                disabled={!bonusesActive}
                                                                value={itemDraft.bonuses[index]}
                                                                onChange={(e) => {
                                                                    const next = [...itemDraft.bonuses];
                                                                    next[index] = Number(e.target.value) || 0;
                                                                    setItemDraft((c) => ({ ...c, bonuses: next }));
                                                                }}
                                                            />
                                                        </label>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </section>

                                    <section className="maker-card">
                                        <h3>Wear requirements (24 skills)</h3>
                                        <div className="maker-chip-row" style={{ marginBottom: 8 }}>
                                            {([[0, 40], [1, 40], [4, 70], [6, 70]] as const).map(([skill, level]) => (
                                                <button
                                                    type="button"
                                                    key={`${skill}:${level}`}
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => setItemDraft((c) => {
                                                        const reqs = [...c.requirements];
                                                        reqs[skill] = level;
                                                        return { ...c, requirements: reqs };
                                                    })}
                                                >
                                                    {level} {SKILL_LABELS[skill]}
                                                </button>
                                            ))}
                                            <button type="button" className="cache-editor-secondary-button" onClick={() => setItemDraft((c) => ({ ...c, requirements: Array(24).fill(0) }))}>Clear all</button>
                                        </div>
                                        {itemDraft.requirements.map((level, index) => level > 0 ? (
                                            <div className="cache-editor-inline-control" key={index} style={{ marginBottom: 6 }}>
                                                <span style={{ minWidth: 120 }}>{SKILL_LABELS[index]}</span>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    max={126}
                                                    value={level}
                                                    onChange={(e) => setItemDraft((c) => {
                                                        const reqs = [...c.requirements];
                                                        reqs[index] = Number(e.target.value) || 0;
                                                        return { ...c, requirements: reqs };
                                                    })}
                                                    style={{ width: 90 }}
                                                />
                                                <button type="button" className="cache-editor-secondary-button" onClick={() => setItemDraft((c) => {
                                                    const reqs = [...c.requirements];
                                                    reqs[index] = 0;
                                                    return { ...c, requirements: reqs };
                                                })}>Remove</button>
                                            </div>
                                        ) : null)}
                                        <div className="cache-editor-inline-control" style={{ marginTop: 8 }}>
                                            <select value={addSkillIndex} onChange={(e) => setAddSkillIndex(Number(e.target.value))}>
                                                {SKILL_LABELS.map((skill, index) => <option key={skill} value={index}>{skill}</option>)}
                                            </select>
                                            <button
                                                type="button"
                                                className="cache-editor-secondary-button"
                                                onClick={() => setItemDraft((c) => {
                                                    const reqs = [...c.requirements];
                                                    reqs[addSkillIndex] = reqs[addSkillIndex] || 1;
                                                    return { ...c, requirements: reqs };
                                                })}
                                            >
                                                + Add requirement
                                            </button>
                                        </div>
                                    </section>
                                </div>
                            ) : null}

                            {kind === "item" && activeTab === "effects" ? (
                                <div className="maker-stack">
                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <h3>Add weapon effect</h3>
                                            <span className="cache-editor-help">{itemDraft.effects.length} / 16</span>
                                        </div>
                                        <p className="cache-editor-help">
                                            Stack status effects, passive or on-hit boosts, sustain, drains, or bonus procs on this weapon.
                                            Saved inside <code>custom-items.json</code> and hot-reloaded on save for existing items.
                                        </p>
                                        <div className="maker-effect-preset-groups">
                                            {([
                                                ["status", "Status procs"],
                                                ["boost", "Damage & Stat boosts"],
                                                ["combat", "Sustain, Drain & Bonus hits"],
                                            ] as const).map(([category, heading]) => (
                                                <div key={category} className="maker-effect-preset-group">
                                                    <span className="maker-effect-group-title">{heading}</span>
                                                    <div className="maker-effect-presets">
                                                        {WEAPON_EFFECT_PRESETS.filter((preset) => preset.category === category).map((preset) => (
                                                            <button
                                                                type="button"
                                                                key={preset.type}
                                                                title={preset.hint}
                                                                disabled={itemDraft.effects.length >= 16}
                                                                className="cache-editor-secondary-button maker-mini-btn"
                                                                onClick={() => addWeaponEffect(preset.type)}
                                                            >
                                                                + {preset.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </section>

                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <h3>Active weapon effects ({itemDraft.effects.length})</h3>
                                            {itemDraft.effects.length > 0 ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button maker-mini-btn"
                                                    onClick={() => setItemDraft((c) => ({ ...c, effects: [] }))}
                                                >
                                                    Clear all
                                                </button>
                                            ) : null}
                                        </div>

                                        {itemDraft.effects.length === 0 ? (
                                            <p className="cache-editor-help">
                                                No weapon effects configured yet. Click any preset above (for example <strong>+ Poison</strong>, <strong>+ Venom</strong>, or <strong>+ Damage / Bane Boost</strong>) to add one.
                                            </p>
                                        ) : (
                                            <div className="maker-effect-list">
                                                {itemDraft.effects.map((effect, index) => {
                                                    const preset = WEAPON_EFFECT_PRESETS.find((p) => p.type === effect.type);
                                                    const isEnabled = effect.enabled !== false;
                                                    return (
                                                        <div key={`${effect.type}-${index}`} className={`maker-effect-card ${isEnabled ? "" : "is-disabled"}`}>
                                                            <div className="maker-effect-card-head">
                                                                <div className="maker-effect-card-title">
                                                                    <strong>{preset?.label ?? effect.type}</strong>
                                                                    <span className="maker-effect-summary">{summarizeWeaponEffect(effect)}</span>
                                                                </div>
                                                                <div className="maker-effect-card-actions">
                                                                    <label className="maker-check">
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={isEnabled}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => ({ ...cur, enabled: e.target.checked }))}
                                                                        />
                                                                        <span>Enabled</span>
                                                                    </label>
                                                                    <button
                                                                        type="button"
                                                                        className="cache-editor-secondary-button maker-mini-btn"
                                                                        onClick={() => removeWeaponEffect(index)}
                                                                    >
                                                                        Remove
                                                                    </button>
                                                                </div>
                                                            </div>

                                                            {effect.type === "poison" ? (
                                                                <div className="maker-grid-3">
                                                                    <label className="maker-field">
                                                                        <span>Poison strength</span>
                                                                        <select
                                                                            value={effect.tier}
                                                                            onChange={(e) => {
                                                                                const tier = e.target.value as WeaponPoisonTier;
                                                                                updateWeaponEffect(index, (cur) => cur.type === "poison"
                                                                                    ? (tier === "custom" ? { ...cur, tier, startDamage: cur.startDamage ?? 6 } : { type: "poison", enabled: cur.enabled, tier, chance: cur.chance })
                                                                                    : cur);
                                                                            }}
                                                                        >
                                                                            <option value="p">Regular (p · starts at 4)</option>
                                                                            <option value="p+">Extra (p+ · starts at 5)</option>
                                                                            <option value="p++">Super (p++ · starts at 6)</option>
                                                                            <option value="custom">Custom starting hit</option>
                                                                        </select>
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Proc chance (%)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.chance}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "poison" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    {effect.tier === "custom" ? (
                                                                        <label className="maker-field">
                                                                            <span>Starting hit (1–20)</span>
                                                                            <input
                                                                                type="number"
                                                                                min={1}
                                                                                max={20}
                                                                                value={effect.startDamage ?? 6}
                                                                                onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "poison" ? { ...cur, startDamage: Number(e.target.value) } : cur)}
                                                                            />
                                                                        </label>
                                                                    ) : null}
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "venom" ? (
                                                                <div className="maker-grid-2">
                                                                    <label className="maker-field">
                                                                        <span>Proc chance (%)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.chance}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "venom" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Starting venom hit (2–20)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={2}
                                                                            max={20}
                                                                            value={effect.startDamage}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "venom" ? { ...cur, startDamage: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "burn" ? (
                                                                <div className="maker-grid-3">
                                                                    <label className="maker-field">
                                                                        <span>Proc chance (%)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.chance}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "burn" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Total burn damage (1–50)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={50}
                                                                            value={effect.damage}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "burn" ? { ...cur, damage: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Severity</span>
                                                                        <select
                                                                            value={effect.severity}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "burn" ? { ...cur, severity: e.target.value as WeaponBurnSeverity } : cur)}
                                                                        >
                                                                            <option value="normal">Normal burn</option>
                                                                            <option value="incendiary">Incendiary (bypasses normal immunity)</option>
                                                                        </select>
                                                                    </label>
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "freeze" ? (
                                                                <div className="maker-grid-2">
                                                                    <label className="maker-field">
                                                                        <span>Proc chance (%)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.chance}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "freeze" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Freeze duration (ticks, 1–50)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={50}
                                                                            value={effect.ticks}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "freeze" ? { ...cur, ticks: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "damage_boost" ? (
                                                                <div className="maker-grid-4">
                                                                    <label className="maker-field">
                                                                        <span>Combat style</span>
                                                                        <select
                                                                            value={effect.style}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "damage_boost" ? { ...cur, style: e.target.value as WeaponBoostStyle } : cur)}
                                                                        >
                                                                            <option value="all">All styles</option>
                                                                            <option value="melee">Melee</option>
                                                                            <option value="ranged">Ranged</option>
                                                                            <option value="magic">Magic</option>
                                                                        </select>
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Target filter</span>
                                                                        <select
                                                                            value={effect.target}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "damage_boost" ? { ...cur, target: e.target.value as WeaponTargetCategory } : cur)}
                                                                        >
                                                                            {WEAPON_TARGET_CATEGORIES.map((opt) => (
                                                                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                                            ))}
                                                                        </select>
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Damage % (-50..200)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={-50}
                                                                            max={200}
                                                                            value={effect.damagePercent}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "damage_boost" ? { ...cur, damagePercent: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Accuracy % (-50..200)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={-50}
                                                                            max={200}
                                                                            value={effect.accuracyPercent}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "damage_boost" ? { ...cur, accuracyPercent: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "stat_boost" ? (
                                                                <div className="maker-grid-4">
                                                                    <label className="maker-field">
                                                                        <span>Trigger</span>
                                                                        <select
                                                                            value={effect.trigger}
                                                                            onChange={(e) => {
                                                                                const trigger = e.target.value as "passive" | "on_hit";
                                                                                updateWeaponEffect(index, (cur) => cur.type === "stat_boost"
                                                                                    ? (trigger === "on_hit" ? { ...cur, trigger, chance: cur.chance ?? 25 } : { type: "stat_boost", enabled: cur.enabled, trigger, skill: cur.skill, amount: cur.amount, percent: cur.percent })
                                                                                    : cur);
                                                                            }}
                                                                        >
                                                                            <option value="passive">Passive (while wielded)</option>
                                                                            <option value="on_hit">On hit (temporary)</option>
                                                                        </select>
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Skill</span>
                                                                        <select
                                                                            value={effect.skill}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_boost" ? { ...cur, skill: e.target.value as WeaponBoostSkill } : cur)}
                                                                        >
                                                                            {WEAPON_BOOST_SKILLS.map((opt) => (
                                                                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                                            ))}
                                                                        </select>
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Flat levels (0–30)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={30}
                                                                            value={effect.amount}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_boost" ? { ...cur, amount: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>% of base (0–50)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={50}
                                                                            value={effect.percent}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_boost" ? { ...cur, percent: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    {effect.trigger === "on_hit" ? (
                                                                        <label className="maker-field">
                                                                            <span>Proc chance (%)</span>
                                                                            <input
                                                                                type="number"
                                                                                min={1}
                                                                                max={100}
                                                                                value={effect.chance ?? 25}
                                                                                onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_boost" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                            />
                                                                        </label>
                                                                    ) : null}
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "lifesteal" ? (
                                                                <div className="maker-grid-4">
                                                                    <label className="maker-field">
                                                                        <span>Proc chance (%)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.chance}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "lifesteal" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Heal % of damage (1–100)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.percent}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "lifesteal" ? { ...cur, percent: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Minimum HP healed</span>
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={50}
                                                                            value={effect.minHeal}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "lifesteal" ? { ...cur, minHeal: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={Boolean(effect.overheal)}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "lifesteal" ? { ...cur, overheal: e.target.checked } : cur)}
                                                                        />
                                                                        <span>Allow overheal (+15)</span>
                                                                    </label>
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "prayer_restore" ? (
                                                                <div className="maker-grid-3">
                                                                    <label className="maker-field">
                                                                        <span>Proc chance (%)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.chance}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "prayer_restore" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>% of damage restored</span>
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={100}
                                                                            value={effect.percent}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "prayer_restore" ? { ...cur, percent: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Flat Prayer points</span>
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={50}
                                                                            value={effect.flat}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "prayer_restore" ? { ...cur, flat: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "stat_drain" ? (
                                                                <div className="maker-grid-4">
                                                                    <label className="maker-field">
                                                                        <span>Proc chance (%)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={1}
                                                                            max={100}
                                                                            value={effect.chance}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_drain" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Target skill</span>
                                                                        <select
                                                                            value={effect.skill}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_drain" ? { ...cur, skill: e.target.value as WeaponDrainSkill } : cur)}
                                                                        >
                                                                            {WEAPON_DRAIN_SKILLS.map((opt) => (
                                                                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                                            ))}
                                                                        </select>
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>Flat levels (0–50)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={50}
                                                                            value={effect.flat}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_drain" ? { ...cur, flat: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                    <label className="maker-field">
                                                                        <span>% of current (0–50)</span>
                                                                        <input
                                                                            type="number"
                                                                            min={0}
                                                                            max={50}
                                                                            value={effect.percent}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "stat_drain" ? { ...cur, percent: Number(e.target.value) } : cur)}
                                                                        />
                                                                    </label>
                                                                </div>
                                                            ) : null}

                                                            {effect.type === "bonus_damage" ? (
                                                                <div className="maker-stack">
                                                                    <div className="maker-grid-4">
                                                                        <label className="maker-field">
                                                                            <span>Proc chance (%)</span>
                                                                            <input
                                                                                type="number"
                                                                                min={1}
                                                                                max={100}
                                                                                value={effect.chance}
                                                                                onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "bonus_damage" ? { ...cur, chance: Number(e.target.value) } : cur)}
                                                                            />
                                                                        </label>
                                                                        <label className="maker-field">
                                                                            <span>Min damage</span>
                                                                            <input
                                                                                type="number"
                                                                                min={1}
                                                                                max={100}
                                                                                value={effect.minDamage}
                                                                                onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "bonus_damage" ? { ...cur, minDamage: Number(e.target.value) } : cur)}
                                                                            />
                                                                        </label>
                                                                        <label className="maker-field">
                                                                            <span>Max damage</span>
                                                                            <input
                                                                                type="number"
                                                                                min={1}
                                                                                max={100}
                                                                                value={effect.maxDamage}
                                                                                onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "bonus_damage" ? { ...cur, maxDamage: Number(e.target.value) } : cur)}
                                                                            />
                                                                        </label>
                                                                        <label className="maker-field">
                                                                            <span>Spotanim GFX (-1 = none)</span>
                                                                            <input
                                                                                type="number"
                                                                                min={-1}
                                                                                max={65534}
                                                                                value={effect.graphicId ?? -1}
                                                                                onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "bonus_damage" ? { ...cur, graphicId: Number(e.target.value) } : cur)}
                                                                            />
                                                                        </label>
                                                                    </div>
                                                                    <label className="maker-field">
                                                                        <span>Optional proc chat message</span>
                                                                        <input
                                                                            maxLength={120}
                                                                            placeholder="e.g. A bolt of lightning arcs from your weapon!"
                                                                            value={effect.message ?? ""}
                                                                            onChange={(e) => updateWeaponEffect(index, (cur) => cur.type === "bonus_damage" ? { ...cur, message: e.target.value } : cur)}
                                                                        />
                                                                    </label>
                                                                </div>
                                                            ) : null}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </section>
                                </div>
                            ) : null}

                            {kind === "item" && activeTab === "special" ? (
                                <div className="maker-stack">
                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <div>
                                                <h3>Special Attack Mode</h3>
                                                <p className="cache-editor-help">
                                                    Borrow a weapon&apos;s stock special as-is, or build a <strong>Custom Special Attack</strong> with your own buffs &amp; conditions while using any weapon&apos;s animation as a template.
                                                </p>
                                            </div>
                                            <div className="maker-effect-card-actions">
                                                <div className="maker-segmented-mini" role="group" aria-label="Special attack mode">
                                                    <button
                                                        type="button"
                                                        className={`maker-seg-btn ${!itemDraft.specialCustom ? "is-selected" : ""}`}
                                                        onClick={() => setItemDraft((c) => ({ ...c, specialCustom: null }))}
                                                    >
                                                        Stock Template
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={`maker-seg-btn ${itemDraft.specialCustom ? "is-selected" : ""}`}
                                                        onClick={() => setItemDraft((c) => ({
                                                            ...c,
                                                            specialCustom: c.specialCustom ?? createDefaultCustomSpecial(
                                                                c.weaponInterface.includes("BOW") || c.weaponInterface.includes("CROSSBOW") || c.weaponInterface.includes("DART") || c.weaponInterface.includes("BLOWPIPE")
                                                                    ? "ranged"
                                                                    : c.weaponInterface.includes("STAFF") || c.weaponInterface.includes("WAND")
                                                                        ? "magic"
                                                                        : "melee",
                                                            ),
                                                        }))}
                                                    >
                                                        Custom (Buffs &amp; Conditions)
                                                    </button>
                                                </div>
                                                {itemDraft.specialFrom > 0 || itemDraft.specialCustom ? (
                                                    <button
                                                        type="button"
                                                        className="cache-editor-secondary-button"
                                                        onClick={() => {
                                                            setItemDraft((c) => ({ ...c, specialFrom: -1, specialCustom: null }));
                                                            setPreviewSpecialWeapon(null);
                                                            setItemAnimKey((current) => (current === "special" ? "idle" : current));
                                                            setFrame(0);
                                                        }}
                                                    >
                                                        Clear special
                                                    </button>
                                                ) : null}
                                            </div>
                                        </div>
                                    </section>

                                    {itemDraft.specialCustom ? (
                                        <SpecialAttackCustomizer
                                            config={itemDraft.specialCustom}
                                            energy={itemDraft.specialEnergy}
                                            templateWeaponName={selectedSpecialWeapon?.name ?? null}
                                            templateFrom={itemDraft.specialFrom}
                                            onChange={(nextCustom) => setItemDraft((c) => ({ ...c, specialCustom: nextCustom }))}
                                            onEnergyChange={(nextEnergy) => setItemDraft((c) => ({ ...c, specialEnergy: nextEnergy }))}
                                            onApplyPreset={({ config, energy, templateFrom }) => {
                                                setItemDraft((c) => ({
                                                    ...c,
                                                    specialCustom: config,
                                                    specialEnergy: energy,
                                                    ...(templateFrom ? { specialFrom: templateFrom } : {}),
                                                }));
                                            }}
                                            onDisableCustom={() => setItemDraft((c) => ({ ...c, specialCustom: null }))}
                                        />
                                    ) : null}

                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <h3>{itemDraft.specialCustom ? "Animation & Graphic Template (listed by weapon name)" : "Special Attack (listed by weapon name)"}</h3>
                                            {itemDraft.specialCustom && itemDraft.specialFrom > 0 ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button maker-mini-btn"
                                                    onClick={() => setItemDraft((c) => ({ ...c, specialFrom: -1 }))}
                                                >
                                                    Clear template
                                                </button>
                                            ) : null}
                                        </div>
                                        <p className="cache-editor-help">
                                            {itemDraft.specialCustom
                                                ? "Pick any OSRS special weapon below to reuse its special attack animation & graphic as your visual template. Your custom multipliers, conditions, and buffs above control its combat effects."
                                                : "Choose any weapon with a registered special attack below. Filter automatically by typing the weapon name or item ID."}
                                        </p>
                                        {itemDraft.specialFrom > 0 ? (
                                            <div className="cache-editor-selected-base">
                                                <div>
                                                    <span className="cache-editor-asset-badge">{itemDraft.specialCustom ? "Animation template" : "Active special"}</span>
                                                    <strong>{selectedSpecialWeapon ? selectedSpecialWeapon.name : `Weapon #${itemDraft.specialFrom}`}</strong>
                                                    <span>
                                                        Item #{itemDraft.specialFrom} · {itemDraft.specialEnergy}% energy
                                                        {selectedSpecialWeapon?.animationId ? ` · Seq #${selectedSpecialWeapon.animationId}` : ""}
                                                        {selectedSpecialWeapon?.graphicId !== undefined && selectedSpecialWeapon.graphicId !== null ? ` · GFX #${selectedSpecialWeapon.graphicId}` : ""}
                                                    </span>
                                                </div>
                                                {selectedSpecialWeapon ? (
                                                    <button
                                                        type="button"
                                                        className="cache-editor-secondary-button"
                                                        onClick={() => triggerSpecialPreview(selectedSpecialWeapon, false)}
                                                    >
                                                        Preview special
                                                    </button>
                                                ) : null}
                                            </div>
                                        ) : null}
                                        <div className="maker-grid-2">
                                            <label className="maker-field">
                                                <span>{itemDraft.specialCustom ? "Animation Template Weapon ID (-1 = none)" : "Donor Weapon ID (-1 = none)"}</span>
                                                <input type="number" min={-1} value={itemDraft.specialFrom} onChange={(e) => setItemDraft((c) => ({ ...c, specialFrom: Number(e.target.value) }))} />
                                            </label>
                                            <label className="maker-field">
                                                <span>Special energy cost (%)</span>
                                                <input type="number" min={1} max={100} value={itemDraft.specialEnergy} onChange={(e) => setItemDraft((c) => ({ ...c, specialEnergy: Number(e.target.value) }))} />
                                            </label>
                                        </div>

                                        <div className="maker-field" style={{ marginTop: 4 }}>
                                            <span>Filter special attacks by weapon name or ID ({filteredSpecialWeapons.length} of {specialWeapons.length})</span>
                                            <input
                                                type="search"
                                                aria-label="Filter special attacks by weapon name or ID"
                                                placeholder="Type weapon name or ID (e.g. Abyssal whip, Dragon dagger, Godsword, 5698)…"
                                                value={specialQuery}
                                                onChange={(e) => setSpecialQuery(e.target.value)}
                                            />
                                        </div>

                                        <div className="maker-special-list" role="listbox" aria-label="Special attack weapons">
                                            {filteredSpecialWeapons.map((weapon) => {
                                                const active = itemDraft.specialFrom === weapon.id;
                                                const previewing = activeItemAnim?.key === "special" && effectiveSpecialWeapon?.id === weapon.id;
                                                return (
                                                    <div key={weapon.id} className={`maker-special-item ${active ? "is-selected" : ""}`}>
                                                        <button
                                                            type="button"
                                                            role="option"
                                                            aria-selected={active}
                                                            className={`maker-special-row ${active ? "is-selected" : ""}`}
                                                            onClick={() => {
                                                                setItemDraft((c) => ({
                                                                    ...c,
                                                                    specialFrom: weapon.id,
                                                                    specialEnergy: c.specialCustom ? c.specialEnergy : weapon.energy,
                                                                }));
                                                                triggerSpecialPreview(weapon, false);
                                                            }}
                                                        >
                                                            <span className="maker-special-name">
                                                                <ItemIcon client={client} clientReady={clientReady} itemId={weapon.id} size={22} />
                                                                <span>{weapon.name}</span>
                                                            </span>
                                                            <span className="maker-special-meta">
                                                                {weapon.animationId ? <span className="maker-badge is-cache">seq {weapon.animationId}</span> : null}
                                                                {weapon.graphicId !== undefined && weapon.graphicId !== null ? <span className="maker-badge is-asset">gfx {weapon.graphicId}</span> : null}
                                                                <span className="cache-editor-mono">#{weapon.id}</span>
                                                                <span className="maker-badge is-library">{weapon.energy}%</span>
                                                            </span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={`maker-special-preview-btn ${previewing ? "is-previewing" : ""}`}
                                                            aria-label={`Preview ${weapon.name} special animation`}
                                                            title={`Preview ${weapon.name} special attack animation on your weapon`}
                                                            onClick={() => triggerSpecialPreview(weapon, !active)}
                                                        >
                                                            {previewing ? "Playing" : "Preview"}
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                            {filteredSpecialWeapons.length === 0 ? (
                                                <div className="cache-editor-empty-list">
                                                    {specialWeapons.length === 0 ? "No registered special-attack weapons loaded." : `No special-attack weapons match "${specialQuery}".`}
                                                </div>
                                            ) : null}
                                        </div>
                                    </section>
                                </div>
                            ) : null}

                            {kind === "item" && activeTab === "secondary" ? (
                                <div className="maker-stack">
                                    {isEditingRegularItem ? (
                                        <section className="maker-card">
                                            <h3>Examine text</h3>
                                            <label className="maker-field">
                                                <span>Examine</span>
                                                <input value={itemDraft.examine} maxLength={200} placeholder="Examine text for this item…" onChange={(e) => setItemDraft((c) => ({ ...c, examine: e.target.value }))} />
                                            </label>
                                        </section>
                                    ) : null}
                                    <section className="maker-card">
                                        <h3>Value, alchemy & flags</h3>
                                        <div className="maker-grid-4">
                                            <label className="maker-field"><span>Value (gp)</span><input type="number" min={0} value={itemDraft.value} onChange={(e) => setItemDraft((c) => ({ ...c, value: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>High alch (gp)</span><input type="number" min={0} value={itemDraft.highAlch} onChange={(e) => setItemDraft((c) => ({ ...c, highAlch: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Low alch (gp)</span><input type="number" min={0} value={itemDraft.lowAlch} onChange={(e) => setItemDraft((c) => ({ ...c, lowAlch: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Weight (kg)</span><input type="number" step={0.1} value={itemDraft.weight} onChange={(e) => setItemDraft((c) => ({ ...c, weight: Number(e.target.value) }))} /></label>
                                        </div>
                                        <div className="maker-checks">
                                            {([
                                                ...(!isEditingRegularItem ? [["isMembers", "Members only"] as const] : []),
                                                ["stackable", "Stackable"] as const,
                                                ["tradeable", "Tradeable"] as const,
                                                ["dropable", "Dropable"] as const,
                                                ["sellable", "Sellable to shops"] as const,
                                            ]).map(([key, label]) => (
                                                <label key={key} className="maker-check">
                                                    <input type="checkbox" checked={itemDraft[key]} onChange={(e) => setItemDraft((c) => ({ ...c, [key]: e.target.checked }))} />
                                                    <span>{label}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </section>

                                    {!isEditingRegularItem ? (
                                    <section className="maker-card">
                                        <div className="maker-card-header">
                                            <h3>Inventory model camera</h3>
                                            <button type="button" className="cache-editor-secondary-button" onClick={() => setItemDraft((c) => ({ ...c, zoom2d: 2000, xan2d: 0, yan2d: 0, zan2d: 0, offsetX2d: 0, offsetY2d: 0 }))}>Reset camera</button>
                                        </div>
                                        <div className="maker-grid-3">
                                            <label className="maker-field"><span>Zoom (zoom2d)</span><input type="number" min={1} max={20000} value={itemDraft.zoom2d} onChange={(e) => setItemDraft((c) => ({ ...c, zoom2d: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Tilt (xan2d)</span><input type="number" min={0} max={2047} value={itemDraft.xan2d} onChange={(e) => setItemDraft((c) => ({ ...c, xan2d: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Turn (yan2d)</span><input type="number" min={0} max={2047} value={itemDraft.yan2d} onChange={(e) => setItemDraft((c) => ({ ...c, yan2d: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Roll (zan2d)</span><input type="number" min={0} max={2047} value={itemDraft.zan2d} onChange={(e) => setItemDraft((c) => ({ ...c, zan2d: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Offset X</span><input type="number" min={-2000} max={2000} value={itemDraft.offsetX2d} onChange={(e) => setItemDraft((c) => ({ ...c, offsetX2d: Number(e.target.value) }))} /></label>
                                            <label className="maker-field"><span>Offset Y</span><input type="number" min={-2000} max={2000} value={itemDraft.offsetY2d} onChange={(e) => setItemDraft((c) => ({ ...c, offsetY2d: Number(e.target.value) }))} /></label>
                                        </div>
                                    </section>
                                    ) : null}

                                    <section className="maker-card">
                                        <h3>Copy gameplay from another base item</h3>
                                        <p className="cache-editor-help">Type any cache item name or ID to copy its gameplay group (slot, bonuses, requirements, value, or inventory camera) while keeping your authored models.</p>
                                        <div className="cache-editor-inline-control">
                                            <select value={copyItemGroup} onChange={(e) => setCopyItemGroup(e.target.value as ItemCopyGroup)}>
                                                {ITEM_COPY_GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                                            </select>
                                            <input type="search" placeholder="Type donor item name or ID (e.g. Bandos chestplate)…" value={copyQuery} onChange={(e) => setCopyQuery(e.target.value)} style={{ flex: 1 }} />
                                            {itemDraft.baseId !== null ? (
                                                <button type="button" className="cache-editor-secondary-button" onClick={() => void applyCopyDonor(itemDraft.baseId!)}>Restore from base</button>
                                            ) : null}
                                        </div>
                                        {copyHits.length > 0 ? (
                                            <div className="maker-base-hits">
                                                {copyHits.map((hit) => (
                                                    <button type="button" key={hit.id} className="cache-editor-base-result maker-item-search-row" onClick={() => void applyCopyDonor(hit.id)}>
                                                        <ItemIcon client={client} clientReady={clientReady} itemId={hit.id} size={24} />
                                                        <span className="cache-editor-result-id">#{hit.id}</span>
                                                        <span className="cache-editor-result-name">{hit.name ?? "Unnamed"}</span>
                                                        {renderCategoryPill(hit.category)}
                                                        <span className="cache-editor-base-result-action">Copy group</span>
                                                    </button>
                                                ))}
                                            </div>
                                        ) : null}
                                    </section>
                                </div>
                            ) : null}

                            {/* ============ SHARED MODEL RECOLORS & TEXTURE EFFECTS TAB ============ */}
                            {activeTab === "recolors" ? (
                                <section className="cache-editor-recolor-panel">
                                    <div className="cache-editor-recolor-heading">
                                        <div>
                                            <h3>{kind === "item" ? "Colors & Texture Effects" : "Model recolors"}</h3>
                                            <p>
                                                {kind === "item"
                                                    ? (isEditingRegularItem
                                                        ? "Every face color and native texture slot on this item supports animated custom texture effects (Fire cape lava, Infernal magma, blue/void flames, icy water, runic shimmer, and more). Changes animate live in both 3D viewports and apply live in-game when saved."
                                                        : "Original face colors and textures are discovered automatically from every assigned model — including custom models from server/data/models/. Each color slot supports both solid recoloring and animated Fire-cape-style texture effects.")
                                                    : "Original face colors are discovered automatically from every assigned model — including custom models loaded from server/data/models/. Changes update both live 3D viewports immediately."}
                                            </p>
                                        </div>
                                        <div className="maker-texfx-header-actions">
                                            {kind === "item" && activeTextureEffectCount > 0 ? (
                                                <>
                                                    <span className="maker-texfx-budget" title="Native cache textures use 0 custom atlas slots; procedural or customized effects share up to 32 atlas slots.">
                                                        {activeTextureEffectCount} effect{activeTextureEffectCount === 1 ? "" : "s"} · {itemDynamicAtlasSlotCount} dynamic slot{itemDynamicAtlasSlotCount === 1 ? "" : "s"}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        className="cache-editor-secondary-button"
                                                        onClick={() => setItemDraft((current) => ({ ...current, textureEffects: [] }))}
                                                    >
                                                        Clear effects
                                                    </button>
                                                </>
                                            ) : null}
                                            {!isEditingRegularItem ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button"
                                                    onClick={() => setRecolors([...recolorPairs.map((p) => p.from), 0], [...recolorPairs.map((p) => p.to), 0])}
                                                >
                                                    + Add color pair
                                                </button>
                                            ) : null}
                                        </div>
                                    </div>

                                    {kind === "item" && itemNativeTextureSlots.length > 0 ? (
                                        <div className="maker-texfx-native-group">
                                            <div className="maker-texfx-group-title">
                                                <strong>Native Texture Slots</strong>
                                                <span className="cache-editor-help">Faces on this item that already carry an OSRS texture (e.g. Fire cape #40). Override with a custom effect or another texture.</span>
                                            </div>
                                            <div className="cache-editor-recolor-list">
                                                {itemNativeTextureSlots.map((texId) => {
                                                    const knownTex = POPULAR_CACHE_TEXTURES.find((t) => t.id === texId);
                                                    const slotEffect = getSlotTextureEffect("texture", texId);
                                                    const slotLabel = `Texture #${texId}`;
                                                    return (
                                                        <div className="maker-color-slot-card" key={`tex-${texId}`}>
                                                            <div className="maker-texfx-native-slot-header">
                                                                <TextureEffectSwatch client={client} cacheTextureId={texId} size={32} />
                                                                <div>
                                                                    <strong>{knownTex ? `${knownTex.label} (#${texId})` : `Native Texture #${texId}`}</strong>
                                                                    <span className="cache-editor-help">Original textured faces on this item</span>
                                                                </div>
                                                            </div>
                                                            <SlotTextureEffectControls
                                                                client={client}
                                                                target="texture"
                                                                slot={texId}
                                                                effect={slotEffect}
                                                                slotLabel={slotLabel}
                                                                onChange={(next) => setSlotTextureEffect("texture", texId, next)}
                                                            />
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    ) : null}

                                    {recolorPairs.length === 0 ? (
                                        <div className="cache-editor-recolor-empty">
                                            {allColorScanIds.length === 0 ? "Assign at least one model to list its face colors automatically, or add a pair manually." : "No face colors found yet."}
                                        </div>
                                    ) : null}
                                    <div className="cache-editor-recolor-list">
                                        {recolorPairs.map((pair, index) => {
                                            const slotEffect = kind === "item" ? getSlotTextureEffect("color", pair.from) : null;
                                            return (
                                                <div className={`maker-color-slot-card ${slotEffect ? "has-texfx" : ""}`} key={`${pair.from}-${index}`}>
                                                    <div className="cache-editor-recolor-row">
                                                        <div className="cache-editor-recolor-color-field">
                                                            <label htmlFor={`maker-recolor-from-${index}`}>Original {index + 1}</label>
                                                            <div className="cache-editor-recolor-value-control">
                                                                <span className="cache-editor-recolor-swatch" style={{ backgroundColor: packedHslToHex(isEditingRegularItem ? pair.to : pair.from) }} aria-hidden="true" />
                                                                <input id={`maker-recolor-from-${index}`} type="number" min={0} max={65535} value={pair.from} readOnly={pair.isModelColor || isEditingRegularItem} onChange={(e) => updateRecolorPair(index, "from", Number(e.target.value))} />
                                                            </div>
                                                        </div>
                                                        {!isEditingRegularItem ? (
                                                            <>
                                                                <span className="cache-editor-recolor-arrow" aria-hidden="true">→</span>
                                                                <div className="cache-editor-recolor-color-field">
                                                                    <label htmlFor={`maker-recolor-to-${index}`}>Replace {index + 1}{slotEffect ? " (use Texture color below)" : ""}</label>
                                                                    <div className="cache-editor-recolor-value-control">
                                                                        <input className="cache-editor-recolor-picker" type="color" value={packedHslToHex(pair.to)} onChange={(e) => updateRecolorPair(index, "to", hexToPackedHsl(e.target.value))} />
                                                                        <input id={`maker-recolor-to-${index}`} type="number" min={0} max={65535} value={pair.to} onChange={(e) => updateRecolorPair(index, "to", Number(e.target.value))} />
                                                                    </div>
                                                                </div>
                                                                {pair.isModelColor ? <span aria-hidden="true" /> : (
                                                                    <button
                                                                        type="button"
                                                                        className="cache-editor-recolor-remove"
                                                                        title="Remove pair"
                                                                        onClick={() => {
                                                                            setRecolors(
                                                                                recolorPairs.map((p) => p.from).filter((_, i) => i !== index),
                                                                                recolorPairs.map((p) => p.to).filter((_, i) => i !== index),
                                                                            );
                                                                            if (kind === "item") setSlotTextureEffect("color", pair.from, null);
                                                                        }}
                                                                    >
                                                                        ×
                                                                    </button>
                                                                )}
                                                            </>
                                                        ) : (
                                                            <div className="maker-regular-slot-note">
                                                                <span className="cache-editor-help">Color slot #{index + 1} (HSL {pair.from})</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                    {kind === "item" ? (
                                                        <SlotTextureEffectControls
                                                            client={client}
                                                            target="color"
                                                            slot={pair.from}
                                                            effect={slotEffect}
                                                            slotLabel={`color slot ${index + 1} (HSL ${pair.from})`}
                                                            onChange={(next) => setSlotTextureEffect("color", pair.from, next)}
                                                            onApplyToAll={applyTextureEffectToAllColorSlots}
                                                            canApplyToAll={recolorPairs.length > 1}
                                                        />
                                                    ) : null}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </section>
                            ) : null}
                        </div>
                    </section>
                </div>

                <footer className="cache-editor-draft-footer">
                    <div className="cache-editor-draft-summary">
                        <strong>
                            {isEditingRegularItem
                                ? (regularItemLoaded ? `Regular item #${activeId}` : "No regular item selected")
                                : isEditingRegularNpc
                                    ? (regularNpcLoaded ? `Regular NPC #${activeId}` : "No regular NPC selected")
                                    : `Custom ${kind} #${activeId}`}
                        </strong>
                        <span>
                            {isEditingRegularItem
                                ? "Overwrites this item's entry in server/data/definitions/item-gameplay.json and applies stats & weapon effects live."
                                : isEditingRegularNpc
                                    ? "Overwrites this NPC's entry in server/data/definitions/npc-combat-defs.json and applies combat stats & animations live."
                                    : kind === "item"
                                        ? (savedItemsDoc.items.some((entry) => entry.id === activeId)
                                            ? "Overwrites this entry in server/data/definitions/custom-items.json (restart the server to apply in-game)."
                                            : "Adds a new entry to server/data/definitions/custom-items.json (restart the server to apply in-game).")
                                        : (savedNpcsDoc.npcs.some((entry) => entry.id === activeId)
                                            ? "Overwrites this entry in server/data/definitions/custom-npcs.json (restart the server to apply in-game)."
                                            : "Adds a new entry to server/data/definitions/custom-npcs.json (restart the server to apply in-game).")}
                        </span>
                    </div>
                    <div className="cache-editor-draft-actions">
                        {isEditingRegularItem ? (
                            <button type="button" className="cache-editor-secondary-button" disabled={!regularItemLoaded} onClick={() => void loadRegularItem(itemDraft.id)}>Reload from disk</button>
                        ) : isEditingRegularNpc ? (
                            <button type="button" className="cache-editor-secondary-button" disabled={!regularNpcLoaded} onClick={() => void loadRegularNpc(npcDraft.id)}>Reload from disk</button>
                        ) : (
                            <button type="button" className="cache-editor-secondary-button" onClick={startNewBlank}>Reset / New</button>
                        )}
                        <button
                            type="button"
                            className="cache-editor-create-button"
                            disabled={saving || (isEditingRegularItem && !regularItemLoaded) || (isEditingRegularNpc && !regularNpcLoaded)}
                            onClick={() => void saveMaker()}
                        >
                            {saving
                                ? "Saving…"
                                : isEditingRegularItem
                                    ? "Save to item-gameplay.json"
                                    : isEditingRegularNpc
                                        ? "Save to npc-combat-defs.json"
                                        : `Save custom ${kind}`}
                        </button>
                    </div>
                </footer>
            </div>

            {pickerTarget ? (
                <AssetModelPicker
                    title={pickerTarget.label}
                    authoring={authoring}
                    client={client}
                    clientReady={clientReady}
                    modelCache={modelCache}
                    onPick={pickerTarget.apply}
                    onPickPair={kind === "item" ? (pair) => {
                        setItemDraft((c) => ({
                            ...c,
                            model: pair.drop,
                            maleModel: pair.equip,
                            femaleModel: pair.equip,
                        }));
                        setCustomIconRevision((rev) => rev + 1);
                        setStatus(`Uploaded and applied ${formatModelSlotRef(pair.drop)} (drop) + ${formatModelSlotRef(pair.equip)} (worn).`);
                    } : undefined}
                    onClose={() => setPickerTarget(null)}
                    onAssetUploaded={onSaved}
                />
            ) : null}
        </div>
    );
}
