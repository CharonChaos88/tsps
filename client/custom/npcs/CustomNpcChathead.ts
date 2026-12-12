import { Model } from "../../rs/model/Model";
import { ModelData } from "../../rs/model/ModelData";
import type { ModelLoader } from "../../rs/model/ModelLoader";
import type { TextureLoader } from "../../rs/texture/TextureLoader";

export type CustomNpcChatheadSource = "body" | "custom";

export type CustomNpcChatheadConfig = {
    /** "body" crops/frames the NPC's own body modelIds; "custom" uses explicit modelIds. */
    source: CustomNpcChatheadSource;
    /** Explicit model IDs when source === "custom". */
    modelIds?: number[];
    /** % of vertical height clipped off the bottom (0..95). */
    cropBottom: number;
    /** % of vertical height clipped off the top (0..60). */
    cropTop: number;
    /** % of horizontal Z depth clipped off the back (0..80). */
    cropBack: number;
    /** Framing zoom % relative to auto-fit (25..400, default 100). */
    zoom: number;
    /** Yaw rotation offset in degrees (-180..180, default 0). */
    yaw: number;
    /** Pitch tilt offset in degrees (-60..60, default 0). */
    pitch: number;
    /** Horizontal shift inside the chathead box (-128..128). */
    offsetX: number;
    /** Vertical shift inside the chathead box (-128..128). */
    offsetY: number;
    /** Dialogue sequence ID (-1 = static pose so incompatible human seq 588 never distorts monster models). */
    animationId: number;
};

export type CustomNpcChatheadRow = CustomNpcChatheadConfig & {
    npcId: number;
};

export type ChatheadBounds = {
    width: number;
    height: number;
    depth: number;
    extent: number;
    keptFaces: number;
};

export const DEFAULT_CUSTOM_NPC_CHATHEAD: Readonly<CustomNpcChatheadConfig> = {
    source: "body",
    cropBottom: 55,
    cropTop: 0,
    cropBack: 0,
    zoom: 100,
    yaw: 12,
    pitch: 6,
    offsetX: 0,
    offsetY: 0,
    animationId: -1,
};

export const CHATHEAD_PRESETS: ReadonlyArray<{
    id: string;
    label: string;
    values: Pick<CustomNpcChatheadConfig, "cropBottom" | "cropTop" | "cropBack" | "zoom" | "yaw" | "pitch" | "offsetX" | "offsetY">;
}> = [
    {
        id: "humanoid_head",
        label: "Humanoid head",
        values: { cropBottom: 70, cropTop: 0, cropBack: 0, zoom: 115, yaw: 12, pitch: 5, offsetX: 0, offsetY: 0 },
    },
    {
        id: "upper_bust",
        label: "Upper bust",
        values: { cropBottom: 52, cropTop: 0, cropBack: 0, zoom: 100, yaw: 12, pitch: 6, offsetX: 0, offsetY: 0 },
    },
    {
        id: "quadruped",
        label: "Dragon / beast",
        values: { cropBottom: 42, cropTop: 0, cropBack: 48, zoom: 115, yaw: 18, pitch: 6, offsetX: 0, offsetY: 0 },
    },
    {
        id: "full_creature",
        label: "Full model",
        values: { cropBottom: 0, cropTop: 0, cropBack: 0, zoom: 95, yaw: 14, pitch: 8, offsetX: 0, offsetY: 0 },
    },
];

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeCustomNpcChathead(raw: unknown): CustomNpcChatheadConfig | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    const source: CustomNpcChatheadSource = obj.source === "custom" ? "custom" : "body";
    const modelIds = Array.isArray(obj.modelIds)
        ? obj.modelIds.map((entry) => Number(entry)).filter((id) => Number.isInteger(id) && id >= 0)
        : undefined;
    const cropBottom = clampInt(obj.cropBottom, 0, 95, DEFAULT_CUSTOM_NPC_CHATHEAD.cropBottom);
    const cropTop = clampInt(obj.cropTop, 0, Math.min(60, 95 - cropBottom), DEFAULT_CUSTOM_NPC_CHATHEAD.cropTop);
    return {
        source,
        ...(source === "custom" && modelIds ? { modelIds } : {}),
        cropBottom,
        cropTop,
        cropBack: clampInt(obj.cropBack, 0, 80, DEFAULT_CUSTOM_NPC_CHATHEAD.cropBack),
        zoom: clampInt(obj.zoom, 25, 400, DEFAULT_CUSTOM_NPC_CHATHEAD.zoom),
        yaw: clampInt(obj.yaw, -180, 180, DEFAULT_CUSTOM_NPC_CHATHEAD.yaw),
        pitch: clampInt(obj.pitch, -60, 60, DEFAULT_CUSTOM_NPC_CHATHEAD.pitch),
        offsetX: clampInt(obj.offsetX, -128, 128, DEFAULT_CUSTOM_NPC_CHATHEAD.offsetX),
        offsetY: clampInt(obj.offsetY, -128, 128, DEFAULT_CUSTOM_NPC_CHATHEAD.offsetY),
        animationId: clampInt(obj.animationId, -1, 65534, DEFAULT_CUSTOM_NPC_CHATHEAD.animationId),
    };
}

/**
 * Crops a merged ModelData's face list to the configured head/bust region and translates it so the
 * kept geometry is centered at (0, 0, 0). Vertices are kept in-place without reindexing so UVs,
 * texture triangles, and animation vertex-skin labels remain 100% intact.
 */
export function cropAndCenterModelDataForChathead(
    merged: ModelData,
    config: Pick<CustomNpcChatheadConfig, "cropBottom" | "cropTop" | "cropBack">,
): ChatheadBounds {
    const faceCount = merged.faceCount | 0;
    const vx = merged.verticesX;
    const vy = merged.verticesY;
    const vz = merged.verticesZ;
    if (faceCount <= 0 || !vx || !vy || !vz) {
        return { width: 64, height: 64, depth: 64, extent: 64, keptFaces: 0 };
    }

    // Measure bounds over all vertices currently referenced by faces.
    let fullMinX = Infinity;
    let fullMaxX = -Infinity;
    let fullMinY = Infinity;
    let fullMaxY = -Infinity;
    let fullMinZ = Infinity;
    let fullMaxZ = -Infinity;
    for (let f = 0; f < faceCount; f++) {
        const a = merged.indices1[f];
        const b = merged.indices2[f];
        const c = merged.indices3[f];
        for (const idx of [a, b, c]) {
            const x = vx[idx];
            const y = vy[idx];
            const z = vz[idx];
            if (x < fullMinX) fullMinX = x;
            if (x > fullMaxX) fullMaxX = x;
            if (y < fullMinY) fullMinY = y;
            if (y > fullMaxY) fullMaxY = y;
            if (z < fullMinZ) fullMinZ = z;
            if (z > fullMaxZ) fullMaxZ = z;
        }
    }

    const cropBottom = Math.max(0, Math.min(95, config.cropBottom || 0));
    const cropTop = Math.max(0, Math.min(60, config.cropTop || 0));
    const cropBack = Math.max(0, Math.min(80, config.cropBack || 0));
    const spanY = Math.max(1, fullMaxY - fullMinY);
    const spanZ = Math.max(1, fullMaxZ - fullMinZ);
    // OSRS Y points downward: minY = top of head, maxY = bottom of feet.
    // OSRS Z points away from camera at yan=0: minZ = front (face), maxZ = back (tail/wings).
    const yMinCut = fullMinY + (spanY * cropTop) / 100;
    const yMaxCut = fullMaxY - (spanY * cropBottom) / 100;
    const zMaxCut = fullMaxZ - (spanZ * cropBack) / 100;

    let keptIndices: number[] | null = null;
    if (cropBottom > 0 || cropTop > 0 || cropBack > 0) {
        const kept: number[] = [];
        for (let f = 0; f < faceCount; f++) {
            const a = merged.indices1[f];
            const b = merged.indices2[f];
            const c = merged.indices3[f];
            const cy = (vy[a] + vy[b] + vy[c]) / 3;
            const cz = (vz[a] + vz[b] + vz[c]) / 3;
            if (cy >= yMinCut && cy <= yMaxCut && cz <= zMaxCut) {
                kept.push(f);
            }
        }
        // Never produce an empty model if extreme crop percentages exclude every triangle.
        if (kept.length > 0 && kept.length < faceCount) {
            keptIndices = kept;
        }
    }

    if (keptIndices) {
        const nextCount = keptIndices.length;
        const nextI1 = new Int32Array(nextCount);
        const nextI2 = new Int32Array(nextCount);
        const nextI3 = new Int32Array(nextCount);
        const nextColors = new Uint16Array(nextCount);
        const nextTypes = merged.faceRenderTypes ? new Int8Array(nextCount) : undefined;
        const nextPriorities = merged.faceRenderPriorities ? new Int8Array(nextCount) : undefined;
        const nextAlphas = merged.faceAlphas ? new Int8Array(nextCount) : undefined;
        const nextTextures = merged.faceTextures ? new Int16Array(nextCount) : undefined;
        const nextTexCoords = merged.textureCoords ? new Int8Array(nextCount) : undefined;
        const nextFaceSkins = merged.faceSkins ? new Int32Array(nextCount) : undefined;

        for (let dst = 0; dst < nextCount; dst++) {
            const src = keptIndices[dst];
            nextI1[dst] = merged.indices1[src];
            nextI2[dst] = merged.indices2[src];
            nextI3[dst] = merged.indices3[src];
            nextColors[dst] = merged.faceColors[src];
            if (nextTypes && merged.faceRenderTypes) nextTypes[dst] = merged.faceRenderTypes[src];
            if (nextPriorities && merged.faceRenderPriorities) nextPriorities[dst] = merged.faceRenderPriorities[src];
            if (nextAlphas && merged.faceAlphas) nextAlphas[dst] = merged.faceAlphas[src];
            if (nextTextures && merged.faceTextures) nextTextures[dst] = merged.faceTextures[src];
            if (nextTexCoords && merged.textureCoords) nextTexCoords[dst] = merged.textureCoords[src];
            if (nextFaceSkins && merged.faceSkins) nextFaceSkins[dst] = merged.faceSkins[src];
        }

        merged.faceCount = nextCount;
        merged.indices1 = nextI1;
        merged.indices2 = nextI2;
        merged.indices3 = nextI3;
        merged.faceColors = nextColors;
        if (nextTypes) merged.faceRenderTypes = nextTypes;
        if (nextPriorities) merged.faceRenderPriorities = nextPriorities;
        if (nextAlphas) merged.faceAlphas = nextAlphas;
        if (nextTextures) merged.faceTextures = nextTextures;
        if (nextTexCoords) merged.textureCoords = nextTexCoords;
        if (nextFaceSkins) merged.faceSkins = nextFaceSkins;
    }

    // Compute tight bounds of the kept geometry and center it at (0, 0, 0).
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let f = 0; f < merged.faceCount; f++) {
        const a = merged.indices1[f];
        const b = merged.indices2[f];
        const c = merged.indices3[f];
        for (const idx of [a, b, c]) {
            const x = vx[idx];
            const y = vy[idx];
            const z = vz[idx];
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
        }
    }

    const cx = Math.round((minX + maxX) / 2);
    const cy = Math.round((minY + maxY) / 2);
    const cz = Math.round((minZ + maxZ) / 2);
    if ((cx !== 0 || cy !== 0 || cz !== 0) && typeof merged.translate === "function") {
        merged.translate(-cx, -cy, -cz);
    }
    if (typeof merged.invalidate === "function") {
        merged.invalidate();
    }

    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const depth = Math.max(1, maxZ - minZ);
    return {
        width,
        height,
        depth,
        extent: Math.max(width, height, depth),
        keptFaces: merged.faceCount,
    };
}

export type BuiltCustomNpcChathead = {
    model: Model;
    bounds: ChatheadBounds;
};

/**
 * Builds a lit, cropped, centered chathead Model from the given source model IDs and NPC styling.
 * Works identically in both the live game dialogue renderer and the cache editor preview.
 */
export function buildCustomNpcChatheadModel(
    modelIds: readonly number[],
    config: CustomNpcChatheadConfig,
    options: {
        resolveModel: (id: number) => ModelData | undefined;
        textureLoader: TextureLoader;
        recolorFrom?: readonly number[];
        recolorTo?: readonly number[];
        retextureFrom?: readonly number[];
        retextureTo?: readonly number[];
        ambient?: number;
        contrast?: number;
        widthScale?: number;
        heightScale?: number;
    },
): BuiltCustomNpcChathead | null {
    const parts: ModelData[] = [];
    for (const id of modelIds) {
        if (!Number.isInteger(id)) continue;
        const md = options.resolveModel(id);
        if (!md) return null;
        parts.push(md);
    }
    if (!parts.length) return null;

    // Always merge into a fresh ModelData so cropping/centering never mutates cached ModelData instances.
    const merged = ModelData.merge(parts, parts.length);

    try {
        if (options.recolorFrom && options.recolorTo) {
            const count = Math.min(options.recolorFrom.length, options.recolorTo.length);
            for (let i = 0; i < count; i++) merged.recolor(options.recolorFrom[i], options.recolorTo[i]);
        }
        if (options.retextureFrom && options.retextureTo) {
            const count = Math.min(options.retextureFrom.length, options.retextureTo.length);
            for (let i = 0; i < count; i++) merged.retexture(options.retextureFrom[i], options.retextureTo[i]);
        }
    } catch {
        // Ignore recolor/retexture errors on malformed definitions.
    }

    const bounds = cropAndCenterModelDataForChathead(merged, config);
    const model = merged.light(
        options.textureLoader,
        ((options.ambient ?? 0) | 0) + 64,
        ((options.contrast ?? 0) | 0) * 5 + 850,
        -30,
        -50,
        -30,
    );
    return { model, bounds };
}

/**
 * Computes Model2DRenderer parameters for rendering a custom chathead inside a dialogue widget
 * (e.g. interface 231:2) so the framed head fills the box cleanly at the authored zoom/angle/offset.
 */
export function customChatheadWidgetParams(
    bounds: ChatheadBounds,
    config: CustomNpcChatheadConfig,
    baseParams: Record<string, any>,
): Record<string, any> {
    const widget = baseParams.widget;
    const boxWidth = Math.max(24, (widget?.width | 0) || 64);
    const boxHeight = Math.max(24, (widget?.height | 0) || 64);
    const zoom3d = Math.max(1, (baseParams.zoom3d ?? 512) | 0);
    const targetSpan = Math.max(1, Math.min(boxWidth, boxHeight) * 0.82);
    const baseZoom2d = Math.max(
        100,
        Math.round((Math.max(bounds.width, bounds.height, bounds.extent * 0.9) * zoom3d) / targetSpan),
    );
    const zoomMultiplier = Math.max(0.25, Math.min(4, (config.zoom || 100) / 100));
    const zoom2d = Math.max(80, Math.round(baseZoom2d / zoomMultiplier));
    const turn = 2048 / 360;
    const xan2d = Math.round((config.pitch || 0) * turn) & 2047;
    const yan2d = Math.round((config.yaw || 0) * turn) & 2047;

    return {
        ...baseParams,
        zoom2d,
        xan2d,
        yan2d,
        zan2d: 0,
        offsetX2d: Math.round(config.offsetX || 0),
        offsetY2d: Math.round(config.offsetY || 0),
        depthTest: true,
        // Never apply an incompatible human dialogue sequence (e.g. 588) when animationId is -1.
        sequenceId: config.animationId >= 0 ? config.animationId : undefined,
        sequenceFrame: config.animationId >= 0 ? baseParams.sequenceFrame : undefined,
    };
}
