import type { OsrsClient } from "../../game/OsrsClient";
import { LocModelLoader } from "../../rs/config/loctype/LocModelLoader";
import { NpcModelLoader } from "../../rs/config/npctype/NpcModelLoader";
import { ObjModelLoader } from "../../rs/config/objtype/ObjModelLoader";
import { LocModelType } from "../../rs/config/loctype/LocModelType";
import { PlayerAppearance } from "../../rs/config/player/PlayerAppearance";
import { PlayerModelLoader } from "../../rs/config/player/PlayerModelLoader";
import {
    PLAYER_BODY_RECOLOR_FROM_1,
    PLAYER_BODY_RECOLOR_FROM_2,
    PLAYER_BODY_RECOLOR_TO_1,
    PLAYER_BODY_RECOLOR_TO_2,
} from "../../rs/config/player/PlayerDesignColors";
import { PlayerChatheadFactory } from "../../render/PlayerChatheadFactory";
import { Model } from "../../rs/model/Model";
import { ModelData } from "../../rs/model/ModelData";
import type { ModelLoader } from "../../rs/model/ModelLoader";
import type { TextureLoader } from "../../rs/texture/TextureLoader";
import { getPaletteBrightness } from "../../rs/util/ColorUtil";
import { Model2DRenderer } from "../../ui/model/Model2DRenderer";
import { CustomItemTextureRegistry } from "../items/CustomItemTextureRegistry";
import { GearTextureLoader } from "../items/GearTextureLoader";
import { GearVisualRegistry, isGearTextureId } from "../items/GearVisualRegistry";
import {
    type ItemTextureEffect,
    applyItemTextureEffectsToModelData,
    isAnimatedTextureEffect,
    isNativeCacheTextureEffect,
    itemTextureEffectDynamicKey,
    renderItemTextureEffectPixels,
} from "../items/ItemTextureEffects";
import {
    type CustomNpcAppearanceConfig,
    buildPlayerAppearanceFromConfig,
} from "../npcs/CustomNpcAppearance";
import {
    type CustomNpcChatheadConfig,
    buildCustomNpcChatheadModel,
} from "../npcs/CustomNpcChathead";
import type { CacheDefinition } from "./CacheEditorModel";

const PREVIEW_TEXTURE_START = 31000;

/**
 * Previews for the cache editor, drawn with the client's own software model renderer.
 *
 * A definition is a *list* of model ids plus recolours, so the parts are merged first and then drawn
 * as one model - that is what makes a loc look like a loc and not like three loose planks. Sequence
 * playback reuses the same renderer's `sequenceId`/`sequenceFrame`, so an animated graphic shows a
 * frame rather than a still of its first part.
 */

export type PlayerBaseModelSpec = {
    gender: "male" | "female";
    /** Equipment slot key (WEAPON, HAT, FULL_HELMET, PLATEBODY, etc.) used to suppress covered body kits. */
    equipmentType?: string;
    /** OSRS ObjType secondary/tertiary wear positions (e.g. 6 = arms, 8 = hair, 11 = jaw). */
    wearPos2?: number;
    wearPos3?: number;
    /** Optional caster spotanim/graphic overlaid onto the animated character (e.g. special attack VFX). */
    spotAnimId?: number;
    /** Vertical offset in OSRS units (0 = low, 50 = middle, 100 = high). */
    spotAnimHeight?: number;
    /** Optional wearable model offsets from ObjType (manwear*Off / womanwear*Off). */
    wearOffsetX?: number;
    wearOffsetY?: number;
    wearOffsetZ?: number;
};

export type PreviewSpec = {
    modelIds: number[];
    sequenceId?: number;
    sequenceFrame?: number;
    /** Reshape hints a definition carries (zoom, rotation, offsets). */
    zoom2d?: number;
    xan2d?: number;
    yan2d?: number;
    zan2d?: number;
    offsetX2d?: number;
    offsetY2d?: number;
    /** Render with exact OSRS inventory-icon camera projection so zoom2d/xan2d/yan2d/zan2d/offsetX2d/offsetY2d match in-game 1:1. */
    exactCamera?: boolean;
    ambient?: number;
    contrast?: number;
    /** When true, build directly from modelIds + live overrides (drafts, makers, unloaded custom models). */
    direct?: boolean;
    /** When set, compose the item's worn models onto a default male/female player base model with animations. */
    playerBase?: PlayerBaseModelSpec;
    /** When set, compose a player-geared NPC using PlayerModelLoader (or PlayerChatheadFactory when npcAppearanceChathead is true). */
    npcAppearance?: CustomNpcAppearanceConfig;
    /** When true alongside npcAppearance, render the player-style dialogue chathead instead of the full body. */
    npcAppearanceChathead?: boolean;
    /** When set, crop/center/frame the NPC models into a custom dialogue chathead preview. */
    chathead?: CustomNpcChatheadConfig;
    recolorFrom?: number[];
    recolorTo?: number[];
    retextureFrom?: number[];
    retextureTo?: number[];
    /** Per-color-slot and per-texture-slot custom texture effects. */
    textureEffects?: ItemTextureEffect[];
    resizeX?: number;
    resizeY?: number;
    resizeZ?: number;
    widthScale?: number;
    heightScale?: number;
};

/** Raw encoded .dat bytes keyed by model ID (positive asset ID or negative virtual preview ID). */
export type ExtraModelBytes = ReadonlyMap<number, Int8Array>;

function resolveModelData(modelLoader: ModelLoader | undefined, id: number, extraModels?: ExtraModelBytes): ModelData | undefined {
    const raw = extraModels?.get(id);
    if (raw) return ModelData.decode(raw);
    return modelLoader?.getModel(id);
}

const numbers = (value: unknown): number[] =>
    (Array.isArray(value) ? value : [value]).filter((entry): entry is number => Number.isInteger(entry) && (entry as number) >= 0);

/** The models a definition draws, in order, per kind. Locs carry them grouped, npcs and items flat. */
export function previewModels(definition: CacheDefinition, kind = definition.kind): number[] {
    const values = definition.values ?? {};
    if (kind === "loc") {
        // Flatten only the preview summary; authored definitions retain their placement groups.
        return numbers(Array.isArray(values.models) ? values.models.flat(Infinity) : []);
    }
    if (kind === "npc") {
        return numbers(values.modelIds ?? values.models ?? []);
    }
    if (kind === "item") {
        return numbers([values.model, values.maleModel, values.femaleModel].filter((entry) => entry !== undefined));
    }
    if (kind === "spotanim") {
        return numbers(values.modelId ?? []);
    }
    return [];
}

export type ModelColorScan = { colors: number[]; unavailableModelIds: number[]; waiting: boolean };

/** Distinct original face colors from cache or unloaded custom models referenced by a definition. */
export function scanModelColors(modelLoader: ModelLoader | undefined, modelIds: readonly number[], extraModels?: ExtraModelBytes): ModelColorScan {
    const colors = new Set<number>();
    const unavailableModelIds: number[] = [];
    if (!modelLoader && (!extraModels || extraModels.size === 0)) return { colors: [], unavailableModelIds: [...new Set(modelIds)], waiting: false };

    const missesBefore = modelLoader?.missCount ?? 0;
    for (const id of new Set(modelIds)) {
        try {
            const model = resolveModelData(modelLoader, id, extraModels);
            if (!model) {
                unavailableModelIds.push(id);
                continue;
            }
            for (let face = 0; face < model.faceCount; face++) colors.add(model.faceColors[face] & 0xffff);
        } catch {
            unavailableModelIds.push(id);
        }
    }
    const missesAfter = modelLoader?.missCount ?? 0;
    return {
        colors: [...colors].sort((left, right) => left - right),
        unavailableModelIds,
        waiting: unavailableModelIds.length > 0 && missesAfter > missesBefore,
    };
}

/** Distinct original native face texture IDs (>= 0) from cache or unloaded custom models. */
export function scanModelTextures(modelLoader: ModelLoader | undefined, modelIds: readonly number[], extraModels?: ExtraModelBytes): number[] {
    const textures = new Set<number>();
    if (!modelLoader && (!extraModels || extraModels.size === 0)) return [];
    for (const id of new Set(modelIds)) {
        try {
            const model = resolveModelData(modelLoader, id, extraModels);
            if (!model?.faceTextures) continue;
            for (let face = 0; face < model.faceCount; face++) {
                if (model.faceTextures[face] >= 0) textures.add(model.faceTextures[face]);
            }
        } catch {
            // Unavailable models are already reported by scanModelColors.
        }
    }
    return [...textures].sort((left, right) => left - right);
}

export type ModelRecolorPair = { from: number; to: number; isModelColor: boolean };

/** Preserve stored mapping order, then append identity pairs for model colors without a mapping. */
export function buildModelRecolorPairs(
    modelColors: readonly number[],
    recolorFrom: readonly number[],
    recolorTo: readonly number[],
): ModelRecolorPair[] {
    const modelColorSet = new Set(modelColors);
    const pairCount = Math.max(recolorFrom.length, recolorTo.length);
    const pairs: ModelRecolorPair[] = Array.from({ length: pairCount }, (_, index) => {
        const from = recolorFrom[index] ?? 0;
        return { from, to: recolorTo[index] ?? from, isModelColor: modelColorSet.has(from) };
    });
    const configuredColors = new Set(recolorFrom);
    for (const from of modelColorSet) {
        if (!configuredColors.has(from)) pairs.push({ from, to: from, isModelColor: true });
    }
    return pairs;
}

/** A preview spec from a definition: what to draw, how it is oriented, and which frame. */
export function previewSpec(definition: CacheDefinition, kind = definition.kind, frame = 0): PreviewSpec | null {
    const values = definition.values ?? {};
    const modelIds = previewModels(definition, kind);
    if (!modelIds.length) return null;
    const asNumber = (value: unknown) => (Number.isInteger(value) ? (value as number) : undefined);
    // A spotanim's `animationId` is a sequence; a loc's `seqId` and an npc's `idleSeqId` are too.
    const sequenceId = asNumber(values.animationId) ?? asNumber(values.seqId) ?? asNumber(values.idleSeqId);
    return {
        modelIds,
        ...(sequenceId !== undefined && sequenceId >= 0 ? { sequenceId, sequenceFrame: frame } : {}),
        ...(asNumber(values.zoom2d) !== undefined ? { zoom2d: asNumber(values.zoom2d) } : {}),
        ...(asNumber(values.xan2d) !== undefined ? { xan2d: asNumber(values.xan2d) } : {}),
        ...(asNumber(values.yan2d) !== undefined ? { yan2d: asNumber(values.yan2d) } : {}),
        ...(asNumber(values.zan2d) !== undefined ? { zan2d: asNumber(values.zan2d) } : {}),
        ...(asNumber(values.offsetX2d) !== undefined ? { offsetX2d: asNumber(values.offsetX2d) } : {}),
        ...(asNumber(values.offsetY2d) !== undefined ? { offsetY2d: asNumber(values.offsetY2d) } : {}),
        ...(asNumber(values.ambient) !== undefined ? { ambient: asNumber(values.ambient) } : {}),
        ...(asNumber(values.contrast) !== undefined ? { contrast: asNumber(values.contrast) } : {}),
    };
}

/** How many frames a sequence has, when the client can read it. */
export function sequenceFrameCount(client: OsrsClient | undefined, sequenceId: number | undefined): number {
    if (!client || sequenceId === undefined || sequenceId < 0) return 1;
    try {
        const sequence = client.seqTypeLoader?.load?.(sequenceId);
        return Math.max(1, sequence?.isSkeletalSeq?.() ? sequence.getSkeletalDuration() : sequence?.frameIds?.length ?? 1);
    } catch {
        return 1;
    }
}

/** Combined frame count for an animated character + optional spotanim overlay. */
export function previewFrameCount(
    client: OsrsClient | undefined,
    sequenceId: number | undefined,
    spotAnimId?: number,
): number {
    let total = sequenceFrameCount(client, sequenceId);
    if (client && spotAnimId !== undefined && spotAnimId >= 0) {
        try {
            const spot = client.spotAnimTypeLoader?.load?.(spotAnimId);
            if (spot && spot.sequenceId >= 0) {
                total = Math.max(total, sequenceFrameCount(client, spot.sequenceId));
            }
        } catch {
            // Keep the primary sequence frame count if the spotanim cannot be decoded yet.
        }
    }
    return total;
}

/** Maps OSRS composition slots (wearPos2 / wearPos3) to player base kit indices (matches PlayerModelLoader). */
const COMPOSITION_SLOT_TO_KIT_PART: Readonly<Record<number, number>> = {
    4: 2,  // torso
    6: 3,  // arms
    7: 5,  // legs
    8: 0,  // head/hair
    9: 4,  // hands
    10: 6, // feet
    11: 1, // jaw/beard
};

/** Body-kit parts (0=head, 1=jaw, 2=torso, 3=arms, 4=hands, 5=legs, 6=feet) replaced by an equipment slot or wearPos2/3. */
export function hiddenKitPartsForEquipmentType(
    equipmentType?: string,
    wearPos2?: number,
    wearPos3?: number,
): ReadonlySet<number> {
    const hidden = new Set<number>();
    const hasExplicitCoverage = typeof wearPos2 === "number" || typeof wearPos3 === "number";
    switch (equipmentType) {
        case "FULL_HELMET":
        case "MASK":
            // Only fall back to hiding head/jaw when the caller did not pass OSRS wearPos2/wearPos3
            // (matches PlayerModelLoader, where open hats/tiaras/top hats with wearPos2=-1 keep the head).
            if (!hasExplicitCoverage) {
                hidden.add(0);
                hidden.add(1);
            }
            break;
        case "MED_HELMET":
        case "COIF":
        case "HOODED_CAPE":
            if (!hasExplicitCoverage) hidden.add(0);
            break;
        case "BODY":
            hidden.add(2);
            break;
        case "PLATEBODY":
            hidden.add(2);
            if (!hasExplicitCoverage) hidden.add(3);
            break;
        case "LEGS":
            hidden.add(5);
            break;
        case "GLOVES":
            hidden.add(4);
            break;
        case "BOOTS":
            hidden.add(6);
            break;
        default:
            break;
    }
    for (const slot of [wearPos2, wearPos3]) {
        if (typeof slot === "number" && slot in COMPOSITION_SLOT_TO_KIT_PART) {
            hidden.add(COMPOSITION_SLOT_TO_KIT_PART[slot]);
        }
    }
    return hidden;
}

/**
 * How a loc is drawn. A loc is not "a model": its `models` are grouped by `types`, and which group is
 * drawn depends on the shape it is placed as (`LocModelType`), with mirroring, model resize and offsets
 * applied by `LocModelLoader`. A centrepiece and the same loc placed as a wall are different geometry.
 */
export type LocShapeOption = { type: LocModelType; label: string };

export type PreviewRequest = {
    kind: string;
    id: number;
    spec: PreviewSpec | null;
    /** Raw .dat bytes for custom models not yet loaded in the cache (library or freshly uploaded). */
    extraModels?: ExtraModelBytes;
    /** For locs: which placement shape to draw, and which quarter-turn. */
    shape?: LocModelType;
    rotation?: number;
    /** Drag-to-orbit: degrees added to the definition's own orientation. */
    yaw?: number;
    pitch?: number;
    /** Wheel zoom, multiplied into the auto-fit scale. */
    zoom?: number;
    /** Animation clock in milliseconds for animated cache and custom textures (e.g. Fire cape). */
    textureTimeMs?: number;
};

const SHAPE_LABELS: Partial<Record<LocModelType, string>> = {
    [LocModelType.WALL]: "wall",
    [LocModelType.WALL_CORNER]: "wall corner",
    [LocModelType.WALL_DECORATION_INSIDE]: "wall decoration (inside)",
    [LocModelType.WALL_DECORATION_OUTSIDE]: "wall decoration (outside)",
    [LocModelType.NORMAL]: "centrepiece",
    [LocModelType.NORMAL_DIAGIONAL]: "diagonal",
    [LocModelType.ROOF_SLOPED]: "roof (sloped)",
    [LocModelType.ROOF_FLAT]: "roof (flat)",
    [LocModelType.FLOOR_DECORATION]: "floor decoration",
};

export const shapeLabel = (type: LocModelType): string => SHAPE_LABELS[type] ?? `shape ${type}`;

/** The visible bounds are measured once per view, never refitted during playback. */
function visibleBounds(source: HTMLCanvasElement) {
    const context = source.getContext("2d");
    if (!context) return null;
    const pixels = context.getImageData(0, 0, source.width, source.height);
    let minX = source.width;
    let minY = source.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < source.height; y++) {
        for (let x = 0; x < source.width; x++) {
            if (pixels.data[(y * source.width + x) * 4 + 3] < 8) continue;
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
        }
    }
    return maxX < minX ? null : {
        x: (minX + maxX + 1) / 2 - source.width / 2,
        y: (minY + maxY + 1) / 2 - source.height / 2,
        extent: Math.max(maxX - minX + 1, maxY - minY + 1),
    };
}

function itemPreviewRenderLayer(equipmentType?: string): number {
    switch (equipmentType) {
        case "LEGS":
        case "BOOTS":
            return 3;
        case "BODY":
        case "PLATEBODY":
            // Sit cleanly above bare torso (0..2), bare arms/shoulders (2) and legs (3) so sleeveless tops never clip.
            return 5;
        case "AMULET":
        case "GLOVES":
            return 6;
        default:
            // Weapons, shields, capes and helms sit on top at contact points.
            return 7;
    }
}

export type PreviewRenderer = {
    /** Draws a request into the canvas, or explains why it cannot. */
    draw(canvas: HTMLCanvasElement, request: PreviewRequest, size?: number): string | null;
    /** The placement shapes this loc actually carries models for, so the picker offers only those. */
    locShapes(id: number): LocShapeOption[];
    /** True when the most recently drawn model uses any scrolling or dynamic animated texture. */
    hasAnimatedTextures(): boolean;
};

/**
 * Builds a renderer once per client. The renderer is a plain software rasteriser, so it needs no WebGL
 * context and works on the editor page, which never enters the game render loop.
 */
export function createPreviewRenderer(client: OsrsClient): PreviewRenderer {
    const renderer = new Model2DRenderer(
        client.objTypeLoader,
        client.modelLoader,
        client.textureLoader,
        client.seqTypeLoader,
        client.seqFrameLoader,
        client.skeletalSeqLoader,
    );
    const baseTextureLoader: TextureLoader | undefined =
        client.textureLoader instanceof GearTextureLoader ? client.textureLoader.base : client.textureLoader;
    const previewTextureLoader: TextureLoader = client.textureLoader
        ? new Proxy(client.textureLoader, {
            get(target, prop, receiver) {
                if (prop === "isSd") {
                    return (id: number) => (id >= PREVIEW_TEXTURE_START ? true : target.isSd(id));
                }
                if (prop === "getMaterial") {
                    return (id: number) => (id >= PREVIEW_TEXTURE_START
                        ? { animU: 0, animV: 0, alphaCutOff: 0.01, frameCount: 1, animSpeed: 0 }
                        : target.getMaterial(id));
                }
                const value = Reflect.get(target, prop, receiver);
                return typeof value === "function" ? value.bind(target) : value;
            },
        })
        : client.textureLoader;

    function buildDynamicEffectPlan(effects: readonly ItemTextureEffect[] | undefined) {
        const dynamicEffects = new Map<number, ItemTextureEffect>();
        const keyToId = new Map<string, number>();
        let nextId = PREVIEW_TEXTURE_START;
        const resolveId = (effect: ItemTextureEffect): number | undefined => {
            if (isNativeCacheTextureEffect(effect)) return effect.textureId;
            const key = itemTextureEffectDynamicKey(effect);
            let id = keyToId.get(key);
            if (id === undefined) {
                id = nextId++;
                keyToId.set(key, id);
                dynamicEffects.set(id, effect);
            }
            return id;
        };
        if (effects?.length) {
            for (const effect of effects) resolveId(effect);
        }
        return { dynamicEffects, resolveId };
    }

    function detectAnimatedTextures(
        model: Model | null,
        effects: readonly ItemTextureEffect[] | undefined,
    ): boolean {
        if (effects?.some((effect) => isAnimatedTextureEffect(effect, baseTextureLoader))) {
            return true;
        }
        const faceTextures = model?.faceTextures;
        if (!faceTextures) return false;
        const seen = new Set<number>();
        for (let i = 0; i < faceTextures.length; i++) {
            const tid = faceTextures[i];
            if (tid < 0 || seen.has(tid)) continue;
            seen.add(tid);
            if (isGearTextureId(tid)) return true;
            try {
                const mat = baseTextureLoader?.getMaterial?.(tid);
                if (mat && (mat.animU !== 0 || mat.animV !== 0 || (mat.frameCount ?? 1) > 1)) {
                    return true;
                }
            } catch {
                // Ignore missing material definitions.
            }
        }
        return false;
    }

    function merge(modelIds: readonly number[], extraModels?: ExtraModelBytes): Model | null {
        const parts: Model[] = [];
        for (const id of modelIds) {
            try {
                const model = resolveModelData(client.modelLoader, id, extraModels);
                if (model) parts.push(model as unknown as Model);
            } catch {
                // A missing model is the caller's answer, not a crash.
            }
        }
        if (!parts.length) return null;
        if (parts.length === 1) return parts[0];
        try {
            return Model.merge(parts, parts.length);
        } catch {
            return parts[0];
        }
    }

    function buildDirect(kind: string, spec: PreviewSpec, extraModels?: ExtraModelBytes): { model: Model | null; error?: string } {
        const parts: ModelData[] = [];
        const missesBefore = client.modelLoader?.missCount ?? 0;
        let missingId: number | null = null;
        for (const id of spec.modelIds) {
            try {
                const part = resolveModelData(client.modelLoader, id, extraModels);
                if (part) parts.push(part);
                else if (missingId === null) missingId = id;
            } catch {
                if (missingId === null) missingId = id;
            }
        }
        if (!parts.length) {
            if ((client.modelLoader?.missCount ?? 0) > missesBefore) return { model: null, error: "Loading model data…" };
            return { model: null, error: missingId !== null ? `Model ${missingId} is not available in the cache or custom assets` : "No models selected to preview" };
        }
        const merged = parts.length === 1 ? parts[0] : ModelData.merge(parts, parts.length);
        const origColors = spec.textureEffects?.length ? new Uint16Array(merged.faceColors) : undefined;
        const origTextures = spec.textureEffects?.length
            ? (merged.faceTextures ? new Int16Array(merged.faceTextures) : null)
            : undefined;
        const rx = spec.resizeX ?? 128;
        const ry = spec.resizeY ?? 128;
        const rz = spec.resizeZ ?? 128;
        if ((rx !== 128 || ry !== 128 || rz !== 128) && typeof merged.resize === "function") {
            merged.resize(rx, ry, rz);
        }
        if (spec.recolorFrom && spec.recolorTo && typeof merged.recolor === "function") {
            const count = Math.min(spec.recolorFrom.length, spec.recolorTo.length);
            for (let i = 0; i < count; i++) merged.recolor(spec.recolorFrom[i], spec.recolorTo[i]);
        }
        if (spec.retextureFrom && spec.retextureTo && typeof merged.retexture === "function") {
            const count = Math.min(spec.retextureFrom.length, spec.retextureTo.length);
            for (let i = 0; i < count; i++) merged.retexture(spec.retextureFrom[i], spec.retextureTo[i]);
        }
        if (spec.textureEffects?.length) {
            const { resolveId } = buildDynamicEffectPlan(spec.textureEffects);
            applyItemTextureEffectsToModelData(merged, spec.textureEffects, resolveId, origColors, origTextures);
        }
        let lit: Model;
        if (typeof merged.light === "function") {
            if (kind === "npc") {
                lit = merged.light(previewTextureLoader, (spec.ambient ?? 0) + 64, (spec.contrast ?? 0) * 5 + 850, -30, -50, -30);
            } else {
                lit = merged.light(previewTextureLoader, (spec.ambient ?? 0) + 64, (spec.contrast ?? 0) + 768, -50, -10, -50);
            }
        } else {
            lit = merged as unknown as Model;
        }
        const widthScale = spec.widthScale ?? 128;
        const heightScale = spec.heightScale ?? 128;
        if (kind === "npc" && (widthScale !== 128 || heightScale !== 128) && typeof lit.scale === "function") {
            const scaled = Model.copyAnimated(lit, true, true);
            scaled.scale(widthScale, heightScale, widthScale);
            lit = scaled;
        }
        return { model: lit };
    }

    let cachedMaleAppearance: PlayerAppearance | null = null;
    let cachedFemaleAppearance: PlayerAppearance | null = null;

    function defaultAppearanceFor(gender: "male" | "female"): PlayerAppearance | null {
        if (!client.idkTypeLoader) return null;
        if (gender === "female") {
            cachedFemaleAppearance ??= PlayerAppearance.defaultFemale(client.idkTypeLoader);
            return cachedFemaleAppearance;
        }
        cachedMaleAppearance ??= PlayerAppearance.defaultMale(client.idkTypeLoader);
        return cachedMaleAppearance;
    }

    function buildPlayerWithItem(spec: PreviewSpec, extraModels?: ExtraModelBytes): { model: Model | null; error?: string } {
        const base = spec.playerBase;
        if (!base) return buildDirect("item", spec, extraModels);
        const appearance = defaultAppearanceFor(base.gender);
        if (!appearance) return buildDirect("item", spec, extraModels);

        const missesBefore = client.modelLoader?.missCount ?? 0;
        const hiddenParts = hiddenKitPartsForEquipmentType(base.equipmentType, base.wearPos2, base.wearPos3);
        const parts: ModelData[] = [];
        // null = keep torso's cache priorities remapped into 0..2 so overlays never z-fight.
        const partRenderLayers: Array<number | null> = [];

        for (let part = 0; part <= 6; part++) {
            if (hiddenParts.has(part)) continue;
            const kitId = appearance.kits[part] ?? -1;
            if (kitId < 0) continue;
            try {
                const kit = client.idkTypeLoader?.load?.(kitId) as any;
                const ids: number[] = kit?.modelIds ?? [];
                for (let i = 0; i < ids.length; i++) {
                    const md = client.modelLoader?.getModel?.(ids[i]);
                    if (!md) continue;
                    if (kit.recolorFrom && kit.recolorTo) {
                        for (let r = 0; r < kit.recolorFrom.length; r++) md.recolor(kit.recolorFrom[r], kit.recolorTo[r]);
                    }
                    if (kit.retextureFrom && kit.retextureTo) {
                        for (let r = 0; r < kit.retextureFrom.length; r++) md.retexture(kit.retextureFrom[r], kit.retextureTo[r]);
                    }
                    parts.push(md);
                    // Legs/feet = 0, torso = remapped 0..2, arms = 2 (under tops), hands = 3 (under gloves), head/jaw = 6 (under hats/helms at 7).
                    partRenderLayers.push(part === 2 ? null : (part === 5 || part === 6 ? 0 : (part === 3 ? 2 : (part === 4 ? 3 : 6))));
                }
            } catch {
                // Ignore unreadable individual body kits and continue with remaining parts.
            }
        }

        const itemParts: ModelData[] = [];
        let missingItemId: number | null = null;
        for (const id of spec.modelIds) {
            try {
                const md = resolveModelData(client.modelLoader, id, extraModels);
                if (!md) {
                    if (missingItemId === null) missingItemId = id;
                    continue;
                }
                const origColors = spec.textureEffects?.length ? new Uint16Array(md.faceColors) : undefined;
                const origTextures = spec.textureEffects?.length
                    ? (md.faceTextures ? new Int16Array(md.faceTextures) : null)
                    : undefined;
                const rx = spec.resizeX ?? 128;
                const ry = spec.resizeY ?? 128;
                const rz = spec.resizeZ ?? 128;
                if ((rx !== 128 || ry !== 128 || rz !== 128) && typeof md.resize === "function") {
                    md.resize(rx, ry, rz);
                }
                if (spec.recolorFrom && spec.recolorTo && typeof md.recolor === "function") {
                    const count = Math.min(spec.recolorFrom.length, spec.recolorTo.length);
                    for (let i = 0; i < count; i++) md.recolor(spec.recolorFrom[i], spec.recolorTo[i]);
                }
                if (spec.retextureFrom && spec.retextureTo && typeof md.retexture === "function") {
                    const count = Math.min(spec.retextureFrom.length, spec.retextureTo.length);
                    for (let i = 0; i < count; i++) md.retexture(spec.retextureFrom[i], spec.retextureTo[i]);
                }
                if (spec.textureEffects?.length) {
                    const { resolveId } = buildDynamicEffectPlan(spec.textureEffects);
                    applyItemTextureEffectsToModelData(md, spec.textureEffects, resolveId, origColors, origTextures);
                }
                const ox = base.wearOffsetX ?? 0;
                const oy = base.wearOffsetY ?? 0;
                const oz = base.wearOffsetZ ?? 0;
                if ((ox !== 0 || oy !== 0 || oz !== 0) && typeof md.translate === "function") {
                    md.translate(ox, oy, oz);
                }
                itemParts.push(md);
            } catch {
                if (missingItemId === null) missingItemId = id;
            }
        }

        if ((client.modelLoader?.missCount ?? 0) > missesBefore) {
            return { model: null, error: "Loading player model…" };
        }
        if (spec.modelIds.length > 0 && itemParts.length === 0) {
            return {
                model: null,
                error: missingItemId !== null
                    ? `Model ${missingItemId} is not available in the cache or custom assets`
                    : "No worn model available to preview",
            };
        }
        const itemLayer = itemPreviewRenderLayer(base.equipmentType);
        for (const md of itemParts) {
            parts.push(md);
            partRenderLayers.push(itemLayer);
        }
        if (!parts.length) return { model: null, error: "No player model available to draw" };

        const merged = parts.length === 1 ? parts[0] : ModelData.merge(parts, parts.length);
        const colors = Array.isArray(appearance.colors) ? appearance.colors : [];
        if (typeof merged.recolor === "function") {
            for (let c = 0; c < 5; c++) {
                const idx = (colors[c] ?? 0) | 0;
                const pal1 = PLAYER_BODY_RECOLOR_TO_1[c] ?? [];
                if (idx >= 0 && idx < pal1.length) {
                    merged.recolor(PLAYER_BODY_RECOLOR_FROM_1[c] & 0xffff, pal1[idx] & 0xffff);
                }
                const pal2 = PLAYER_BODY_RECOLOR_TO_2[c] ?? [];
                if (idx >= 0 && idx < pal2.length) {
                    merged.recolor(PLAYER_BODY_RECOLOR_FROM_2[c] & 0xffff, pal2[idx] & 0xffff);
                }
            }
        }
        const lit = typeof merged.light === "function"
            ? merged.light(previewTextureLoader, (spec.ambient ?? 0) + 74, (spec.contrast ?? 0) * 5 + 850, -30, -50, -30)
            : merged as unknown as Model;
        // Assign explicit per-face depth layers (matching PlayerModelLoader) so Model2DRenderer
        // runs with Z-buffering + opaque-before-translucent sorting and body faces never paint over weapons.
        if (merged.faceCount > 0) {
            const layers = new Uint8Array(merged.faceCount);
            if (lit.faceRenderPriorities) layers.set(lit.faceRenderPriorities);
            const torsoRanges: Array<[number, number]> = [];
            let faceOffset = 0;
            for (let i = 0; i < parts.length; i++) {
                const faceEnd = faceOffset + parts[i].faceCount;
                const layer = partRenderLayers[i];
                if (layer === null) torsoRanges.push([faceOffset, faceEnd]);
                else layers.fill(layer, faceOffset, faceEnd);
                faceOffset = faceEnd;
            }
            if (torsoRanges.length > 0) {
                const distinct = new Set<number>();
                for (const [start, end] of torsoRanges) {
                    for (let f = start; f < end; f++) distinct.add(layers[f]);
                }
                const sorted = [...distinct].sort((a, b) => a - b);
                const last = sorted.length - 1;
                const remapped = new Map<number, number>();
                sorted.forEach((p, idx) => remapped.set(p, idx === last ? 2 : Math.min(idx, 1)));
                for (const [start, end] of torsoRanges) {
                    for (let f = start; f < end; f++) layers[f] = remapped.get(layers[f]) ?? 0;
                }
            }
            lit.faceRenderLayers = layers;
        }
        return { model: lit };
    }

    function buildSpotAnimOverlay(
        spotAnimId: number,
        frame: number,
        height: number,
        extraModels?: ExtraModelBytes,
    ): Model | null {
        try {
            const spot = client.spotAnimTypeLoader?.load?.(spotAnimId);
            if (!spot || spot.modelId == null || spot.modelId < 0) return null;
            const data = resolveModelData(client.modelLoader, spot.modelId, extraModels);
            if (!data) return null;
            if (spot.recolorFrom && spot.recolorTo && typeof data.recolor === "function") {
                const count = Math.min(spot.recolorFrom.length, spot.recolorTo.length);
                for (let i = 0; i < count; i++) data.recolor(spot.recolorFrom[i], spot.recolorTo[i]);
            }
            if (spot.retextureFrom && spot.retextureTo && typeof data.retexture === "function") {
                const count = Math.min(spot.retextureFrom.length, spot.retextureTo.length);
                for (let i = 0; i < count; i++) data.retexture(spot.retextureFrom[i], spot.retextureTo[i]);
            }
            let lit: Model = typeof data.light === "function"
                ? data.light(client.textureLoader, (spot.ambient ?? 0) + 64, (spot.contrast ?? 0) + 850, -30, -50, -30)
                : data as unknown as Model;
            let copied = false;
            if (spot.sequenceId >= 0) {
                const spotFrames = sequenceFrameCount(client, spot.sequenceId);
                const animated = renderer.animateModel(lit, spot.sequenceId, spotFrames > 0 ? frame % spotFrames : 0);
                copied = animated !== lit;
                lit = animated;
            }
            const needsTransform =
                (spot.widthScale !== 128 || spot.heightScale !== 128)
                || spot.orientation === 90 || spot.orientation === 180 || spot.orientation === 270
                || height !== 0;
            if (needsTransform && !copied) {
                lit = Model.copyAnimated(lit, true, true);
            }
            if ((spot.widthScale !== 128 || spot.heightScale !== 128) && typeof lit.scale === "function") {
                lit.scale(spot.widthScale, spot.heightScale, spot.widthScale);
            }
            if (spot.orientation === 90) lit.rotate90?.();
            else if (spot.orientation === 180) lit.rotate180?.();
            else if (spot.orientation === 270) lit.rotate270?.();
            if (height !== 0 && typeof lit.translate === "function") {
                lit.translate(0, -height, 0);
            }
            return lit;
        } catch {
            return null;
        }
    }

    let npcPlayerModelLoader: PlayerModelLoader | null = null;
    let npcPlayerChatheadFactory: PlayerChatheadFactory | null = null;

    function buildNpcPlayerAppearance(spec: PreviewSpec): { model: Model | null; error?: string } {
        const cfg = spec.npcAppearance;
        if (!cfg) return { model: null, error: "No player appearance configured" };
        if (!client.idkTypeLoader || !client.objTypeLoader || !client.modelLoader) {
            return { model: null, error: "Waiting for player kit and item loaders…" };
        }
        const missesBefore = client.modelLoader.missCount ?? 0;
        const appearance = buildPlayerAppearanceFromConfig(cfg, client.idkTypeLoader);
        let built: Model | undefined;
        if (spec.npcAppearanceChathead) {
            npcPlayerChatheadFactory ??= new PlayerChatheadFactory(
                client.modelLoader,
                previewTextureLoader,
                client.idkTypeLoader,
                client.objTypeLoader,
            );
            built = npcPlayerChatheadFactory.get(appearance);
        } else {
            npcPlayerModelLoader ??= new PlayerModelLoader(
                client.idkTypeLoader,
                client.objTypeLoader,
                client.modelLoader,
                previewTextureLoader,
            );
            built = npcPlayerModelLoader.buildStaticModelFromEquipment(appearance, appearance.equip);
        }
        if (!built) {
            if ((client.modelLoader.missCount ?? 0) > missesBefore) {
                return { model: null, error: "Loading player gear models…" };
            }
            return { model: null, error: "Could not compose player gear model" };
        }
        const widthScale = spec.widthScale ?? 128;
        const heightScale = spec.heightScale ?? 128;
        if (!spec.npcAppearanceChathead && (widthScale !== 128 || heightScale !== 128) && typeof built.scale === "function") {
            const scaled = Model.copyAnimated(built, true, true);
            scaled.scale(widthScale, heightScale, widthScale);
            built = scaled;
        }
        return { model: built };
    }

    function buildCustomChathead(spec: PreviewSpec, extraModels?: ExtraModelBytes): { model: Model | null; error?: string } {
        const cfg = spec.chathead;
        if (!cfg) return buildDirect("npc", spec, extraModels);
        const missesBefore = client.modelLoader?.missCount ?? 0;
        let missingId: number | null = null;
        const built = buildCustomNpcChatheadModel(spec.modelIds, cfg, {
            resolveModel: (id) => {
                const md = resolveModelData(client.modelLoader, id, extraModels);
                if (!md && missingId === null) missingId = id;
                return md;
            },
            textureLoader: client.textureLoader,
            recolorFrom: spec.recolorFrom,
            recolorTo: spec.recolorTo,
            retextureFrom: spec.retextureFrom,
            retextureTo: spec.retextureTo,
            ambient: spec.ambient,
            contrast: spec.contrast,
            widthScale: spec.widthScale,
            heightScale: spec.heightScale,
        });
        if (!built) {
            if ((client.modelLoader?.missCount ?? 0) > missesBefore) return { model: null, error: "Loading model data…" };
            return {
                model: null,
                error: missingId !== null
                    ? `Model ${missingId} is not available in the cache or custom assets`
                    : "No model available to create a chathead",
            };
        }
        return { model: built.model };
    }

    const locModels = new LocModelLoader(
        client.locTypeLoader, client.modelLoader, client.textureLoader,
        client.seqTypeLoader, client.seqFrameLoader, client.skeletalSeqLoader,
    );

    /** A loc id resolved through the client's own cache, or null when the cache has no such loc. */
    function locTypeOf(id: number) {
        try {
            return client.locTypeLoader?.load?.(id);
        } catch {
            return undefined;
        }
    }

    let framing: { key: string; x: number; y: number; extent: number } | null = null;
    let builtCache: {
        key: string;
        model: Model;
        referenceModel: Model | null;
        animatedByBuilder: boolean;
        dynamicEffects: Map<number, ItemTextureEffect>;
        hasAnimatedTextures: boolean;
    } | null = null;
    let lastHasAnimatedTextures = false;

    return {
        locShapes(id) {
            const type = locTypeOf(id);
            const types: LocModelType[] = type?.types?.length ? [...type.types] : [LocModelType.NORMAL];
            return types.map((entry) => ({ type: entry, label: shapeLabel(entry) }));
        },
        hasAnimatedTextures() {
            return lastHasAnimatedTextures;
        },
        draw(canvas, { kind, id, spec, extraModels, shape = LocModelType.NORMAL, rotation = 0, yaw = 0, pitch = 0, zoom = 1, textureTimeMs = 0 }, size = 320) {
            if (!client.objTypeLoader || !client.modelLoader) return "Waiting for the cache to load…";
            const context = canvas.getContext("2d");
            if (!context) return "This browser cannot draw a 2D canvas";
            canvas.width = size;
            canvas.height = size;
            context.clearRect(0, 0, size, size);
            if (!spec) {
                lastHasAnimatedTextures = false;
                return "This definition has no models to draw";
            }
            // 2048 angle units per turn, the same units a definition stores.
            const turn = 2048 / 360;
            const orbitYaw = Math.round(yaw * turn) & 2047;
            const orbitPitch = Math.round(pitch * turn) & 2047;
            const renderSize = Math.min(1024, size * 2);
            const framingSpec = spec.playerBase
                ? {
                    ...spec,
                    sequenceId: undefined,
                    sequenceFrame: undefined,
                    playerBase: {
                        ...spec.playerBase,
                        spotAnimId: undefined,
                        spotAnimHeight: undefined,
                        wearOffsetX: undefined,
                        wearOffsetY: undefined,
                        wearOffsetZ: undefined,
                    },
                }
                : spec.npcAppearance
                    ? {
                        ...spec,
                        sequenceId: undefined,
                        sequenceFrame: undefined,
                    }
                    : spec.chathead
                    ? {
                        ...spec,
                        sequenceId: undefined,
                        sequenceFrame: undefined,
                        chathead: {
                            ...spec.chathead,
                            zoom: 100,
                            yaw: 0,
                            pitch: 0,
                            offsetX: 0,
                            offsetY: 0,
                            animationId: -1,
                        },
                    }
                    : { ...spec, sequenceFrame: undefined };
            const framingKey = JSON.stringify({
                kind,
                id,
                spec: framingSpec,
                extra: extraModels ? [...extraModels.keys()] : undefined,
                shape,
                rotation,
                yaw: spec.playerBase || spec.npcAppearance || spec.chathead ? 0 : yaw,
                pitch: spec.chathead ? 0 : pitch,
                size,
            });
            const modelCacheKey = JSON.stringify({
                kind,
                id,
                spec,
                extra: extraModels ? [...extraModels.entries()].map(([k, v]) => [k, v.length]) : undefined,
                shape,
                rotation,
                texRev: CustomItemTextureRegistry.revision,
            });
            // Each kind has its own builder in the client, and each differs: a loc's geometry depends
            // on the shape it is placed as, an npc's on its stance animations and transforms, an item's
            // on its model plus recolours, and a graphic's on its model plus a sequence frame.
            let model: Model | null = null;
            let referenceModel: Model | null = null;
            let animatedByBuilder = false;
            let dynamicEffects: Map<number, ItemTextureEffect>;
            if (builtCache && builtCache.key === modelCacheKey) {
                model = builtCache.model;
                referenceModel = builtCache.referenceModel;
                animatedByBuilder = builtCache.animatedByBuilder;
                dynamicEffects = builtCache.dynamicEffects;
                lastHasAnimatedTextures = builtCache.hasAnimatedTextures;
            } else {
                dynamicEffects = buildDynamicEffectPlan(spec.textureEffects).dynamicEffects;
                if (spec.playerBase) {
                    const built = buildPlayerWithItem(spec, extraModels);
                    if (!built.model) return built.error ?? "No player model available to draw";
                    referenceModel = built.model;
                    const frameIndex = spec.sequenceFrame ?? 0;
                    const playerFrames = sequenceFrameCount(client, spec.sequenceId);
                    let animated = spec.sequenceId !== undefined && spec.sequenceId >= 0
                        ? renderer.animateModel(built.model, spec.sequenceId, playerFrames > 0 ? frameIndex % playerFrames : 0)
                        : built.model;
                    if (spec.playerBase.spotAnimId !== undefined && spec.playerBase.spotAnimId >= 0) {
                        const spot = buildSpotAnimOverlay(
                            spec.playerBase.spotAnimId,
                            frameIndex,
                            spec.playerBase.spotAnimHeight ?? 0,
                            extraModels,
                        );
                        if (spot) {
                            const playerLayers = animated.faceRenderLayers;
                            const playerFaceCount = animated.faceCount;
                            const spotFaceCount = spot.faceCount;
                            animated = Model.merge([animated, spot], 2);
                            if (playerLayers) {
                                const mergedLayers = new Uint8Array(playerFaceCount + spotFaceCount);
                                mergedLayers.set(playerLayers.subarray(0, playerFaceCount), 0);
                                mergedLayers.fill(7, playerFaceCount);
                                animated.faceRenderLayers = mergedLayers;
                            }
                        }
                    }
                    model = animated;
                    animatedByBuilder = true;
                } else if (spec.npcAppearance) {
                    const built = buildNpcPlayerAppearance(spec);
                    if (!built.model) return built.error ?? "No player gear model available to draw";
                    referenceModel = built.model;
                    const frameIndex = spec.sequenceFrame ?? 0;
                    const seqFrames = sequenceFrameCount(client, spec.sequenceId);
                    model = spec.sequenceId !== undefined && spec.sequenceId >= 0
                        ? renderer.animateModel(built.model, spec.sequenceId, seqFrames > 0 ? frameIndex % seqFrames : 0)
                        : built.model;
                    animatedByBuilder = true;
                } else if (spec.chathead) {
                    const built = buildCustomChathead(spec, extraModels);
                    if (!built.model) return built.error ?? "No chathead model available to draw";
                    referenceModel = built.model;
                    const frameIndex = spec.sequenceFrame ?? 0;
                    const seqFrames = sequenceFrameCount(client, spec.sequenceId);
                    model = spec.sequenceId !== undefined && spec.sequenceId >= 0
                        ? renderer.animateModel(built.model, spec.sequenceId, seqFrames > 0 ? frameIndex % seqFrames : 0)
                        : built.model;
                    animatedByBuilder = true;
                } else if (spec.direct) {
                    const built = buildDirect(kind, spec, extraModels);
                    if (!built.model) return built.error ?? "No model available to draw";
                    model = built.model;
                } else if (kind === "npc") {
                    try {
                        const npcType = client.npcTypeLoader?.load?.(id);
                        if (npcType) {
                            const npcModels = new NpcModelLoader(
                                client.npcTypeLoader, client.modelLoader, client.textureLoader,
                                client.seqTypeLoader, client.seqFrameLoader, client.skeletalSeqLoader,
                                client.varManager, 0, client.idkTypeLoader, client.objTypeLoader,
                            );
                            model = npcModels.getModel(npcType, spec.sequenceId ?? -1, spec.sequenceFrame ?? 0) ?? null;
                            animatedByBuilder = model !== null;
                        }
                    } catch (error) {
                        return `Could not build npc ${id}: ${String((error as Error).message ?? error)}`;
                    }
                } else if (kind === "spotanim") {
                    // A graphic is one model plus a sequence; the renderer applies the frame below. The model
                    // loader gives model data, which only animates once lit, so light it as the game lights
                    // a graphic (its ambient + 64, contrast + 850).
                    const data = merge(spec.modelIds, extraModels) as unknown as { light?: (...args: unknown[]) => Model } | null;
                    if (!data) return `Graphic ${id} has no model`;
                    model = typeof data.light === "function"
                        ? data.light(client.textureLoader, (spec.ambient ?? 0) + 64, (spec.contrast ?? 0) + 850, -30, -50, -30)
                        : data as unknown as Model;
                } else if (kind === "item") {
                    try {
                        const objModels = new ObjModelLoader(client.objTypeLoader, client.modelLoader, client.textureLoader);
                        model = objModels.getModel(id, 1) ?? null;
                    } catch (error) {
                        return `Could not build item ${id}: ${String((error as Error).message ?? error)}`;
                    }
                } else if (kind === "loc") {
                    const type = locTypeOf(id);
                    if (type) {
                        try {
                            model = (locModels.getModel(type, shape, rotation) as unknown as Model) ?? null;
                        } catch (error) {
                            return `Could not build loc ${id} as ${shapeLabel(shape)}: ${String((error as Error).message ?? error)}`;
                        }
                        if (!model) return `Loc ${id} has no model for ${shapeLabel(shape)}`;
                    }
                }
                model ??= merge(spec.modelIds, extraModels);
                if (!model) {
                    lastHasAnimatedTextures = false;
                    return spec.modelIds.length ? `Model ${spec.modelIds[0]} is not in the cache's model archive` : `${kind} ${id} has no model to draw`;
                }
                lastHasAnimatedTextures = detectAnimatedTextures(model, spec.textureEffects);
                builtCache = {
                    key: modelCacheKey,
                    model,
                    referenceModel,
                    animatedByBuilder,
                    dynamicEffects,
                    hasAnimatedTextures: lastHasAnimatedTextures,
                };
            }
            try {
                if (lastHasAnimatedTextures) {
                    GearVisualRegistry.setTime(textureTimeMs);
                }
                let customTextures: Map<number, { size: number; pixels: Int32Array }> | undefined;
                if (dynamicEffects.size > 0) {
                    customTextures = new Map();
                    const timeSec = textureTimeMs / 1000;
                    const brightness = getPaletteBrightness();
                    for (const [texId, effect] of dynamicEffects.entries()) {
                        const pixels = renderItemTextureEffectPixels(effect, baseTextureLoader, timeSec, 128, brightness);
                        customTextures.set(texId, { size: 128, pixels });
                    }
                }
                const chatheadPitch = spec.chathead ? Math.round((spec.chathead.pitch || 0) * turn) : 0;
                const chatheadYaw = spec.chathead ? Math.round((spec.chathead.yaw || 0) * turn) : 0;
                const chatheadZoom = spec.chathead ? Math.max(0.25, Math.min(4, (spec.chathead.zoom || 100) / 100)) : 1;
                const chatheadOffX = spec.chathead ? Math.round(spec.chathead.offsetX || 0) : 0;
                const chatheadOffY = spec.chathead ? Math.round(spec.chathead.offsetY || 0) : 0;
                const params = {
                    xan2d: ((spec.xan2d ?? 0) + chatheadPitch + orbitPitch) & 2047,
                    yan2d: ((spec.yan2d ?? 0) + chatheadYaw + orbitYaw) & 2047,
                    zan2d: spec.zan2d,
                    zoom2d: spec.zoom2d ?? 1800,
                    offsetX2d: (spec.offsetX2d ?? 0) + chatheadOffX,
                    offsetY2d: (spec.offsetY2d ?? 0) + chatheadOffY,
                    ambient: spec.ambient, contrast: spec.contrast,
                    depthTest: Boolean(spec.playerBase) || Boolean(spec.npcAppearance) || Boolean(spec.chathead) || orbitYaw !== 0 || orbitPitch !== 0,
                    sequenceId: animatedByBuilder ? undefined : spec.sequenceId,
                    sequenceFrame: animatedByBuilder ? undefined : spec.sequenceFrame,
                    textureTimeMs,
                    customTextures,
                };
                if (spec.exactCamera) {
                    model.calculateBoundsCylinder?.();
                    const scale = renderSize / 36;
                    const drawn = renderer.renderModelInstanceToCanvasWidget(model, {
                        ...params,
                        zoom3d: Math.max(1, Math.round(512 * scale)),
                        centerX: Math.round((16 / 36) * renderSize),
                        centerY: Math.round(renderSize / 2),
                        modelHeightOffset2d: ((model.height ?? 0) / 2) | 0,
                    }, renderSize, renderSize);
                    if (!drawn) return "The model renderer returned nothing";
                    canvas.width = renderSize;
                    canvas.height = renderSize;
                    canvas.style.width = `${size}px`;
                    canvas.style.height = `${size}px`;
                    context.drawImage(drawn.canvas, 0, 0);
                    return null;
                }
                if (framing?.key !== framingKey) {
                    const refParams = referenceModel
                        ? {
                            ...params,
                            xan2d: spec.chathead ? 0 : params.xan2d,
                            yan2d: spec.yan2d ?? 0,
                            offsetX2d: spec.offsetX2d ?? 0,
                            offsetY2d: spec.offsetY2d ?? 0,
                            sequenceId: undefined,
                            sequenceFrame: undefined,
                        }
                        : params;
                    const reference = renderer.renderModelInstanceToCanvasWidget(referenceModel ?? model, refParams, renderSize, renderSize);
                    if (!reference) return "The model renderer returned nothing";
                    const bounds = visibleBounds(reference.canvas);
                    if (!bounds) return "The model drew nothing";
                    framing = { key: framingKey, ...bounds };
                }
                const fillRatio = (spec.playerBase || (spec.npcAppearance && !spec.npcAppearanceChathead)) ? 0.66 : spec.chathead ? 0.78 : 0.8;
                const scale = renderSize * fillRatio / framing.extent * zoom * chatheadZoom;
                // Increase projection resolution before rasterising, rather than enlarging pixels afterwards.
                const drawn = renderer.renderModelInstanceToCanvasWidget(model, {
                    ...params,
                    zoom3d: 512 * scale,
                    centerX: renderSize / 2 - framing.x * scale,
                    centerY: renderSize / 2 - framing.y * scale,
                }, renderSize, renderSize);
                if (!drawn) return "The model renderer returned nothing";
                canvas.width = renderSize;
                canvas.height = renderSize;
                canvas.style.width = `${size}px`;
                canvas.style.height = `${size}px`;
                context.drawImage(drawn.canvas, 0, 0);
                return null;
            } catch (error) {
                return `Could not draw model ${spec.modelIds[0]}: ${String((error as Error).message ?? error)}`;
            }
        },
    };
}
