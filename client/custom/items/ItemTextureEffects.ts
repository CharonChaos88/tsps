import type { ModelData } from "../../rs/model/ModelData";
import type { TextureLoader } from "../../rs/texture/TextureLoader";
import { PATTERNS, renderTexture } from "./GearVisualMath.mjs";

export type ItemTextureEffectTarget = "color" | "texture";
export type ItemTextureEffectSource = "cache" | "pattern";
export type ItemTextureEffectPattern =
    | "flame"
    | "water"
    | "noise"
    | "runes"
    | "stripes"
    | "checker"
    | "gradient"
    | "stars";
export type ItemTextureEffectWrap = "repeat" | "mirror" | "clamp";
export type ItemTextureEffectProjection = "box" | "xy" | "xz" | "yz" | "existing";

export type ItemTextureEffect = {
    /** Match original model face colors (`color`) or native face textures (`texture`). */
    target: ItemTextureEffectTarget;
    /** Original packed HSL color (0..65535) or original cache texture ID (0..29999). */
    slot: number;
    /** Native OSRS cache texture or procedural animated pattern. */
    source: ItemTextureEffectSource;
    /** OSRS cache texture ID when `source === "cache"` (e.g. 40 = Fire cape, 59 = Infernal cape). */
    textureId?: number;
    /** Procedural pattern when `source === "pattern"`. */
    pattern?: ItemTextureEffectPattern;
    /** 2..8 hex gradient colors used by procedural patterns. */
    colours?: string[];
    /** UV scroll speed [u, v] in texture widths per second. Omit on cache textures to keep native scroll. */
    scroll?: [number, number];
    /** UV tiling scale [u, v] (0.05..16). */
    scale?: [number, number];
    /** UV offset [u, v] (-16..16). */
    offset?: [number, number];
    /** Static rotation angle in degrees (-360..360). */
    rotation?: number;
    /** Continuous spin speed in degrees per second (-720..720). */
    spin?: number;
    /** Texture wrapping mode. */
    wrap?: ItemTextureEffectWrap;
    /** UV projection strategy for faces without UV coordinates. */
    projection?: ItemTextureEffectProjection;
    /** Luminance-preserving hex colorization (e.g. `#1e7bff` recolors Fire cape to vivid blue). */
    colorize?: string;
    /** Hex tint color (default `#ffffff`). */
    tint?: string;
    /** Hue rotation in degrees (-180..180). */
    hue?: number;
    /** Saturation multiplier (0..4). */
    saturation?: number;
    /** Brightness multiplier (0..4). */
    brightness?: number;
    /** Contrast multiplier (0..4). */
    contrast?: number;
    /** Opacity multiplier (0..1). */
    opacity?: number;
    /** Deterministic noise/star seed (0..2147483647). */
    seed?: number;
    /** Optional preset ID remembered for UI display. */
    preset?: string;
};

export type ItemTextureEffectRow = {
    itemId: number;
    effects: ItemTextureEffect[];
};

export type ItemTextureEffectPreset = {
    id: string;
    label: string;
    category: "cape" | "elemental" | "arcane" | "custom";
    hint: string;
    effect: Omit<ItemTextureEffect, "target" | "slot">;
};

export const FIRE_CAPE_TEXTURE_ID = 40;
export const INFERNAL_CAPE_TEXTURE_ID = 59;
export const MAX_ITEM_TEXTURE_EFFECTS = 16;

/** Quick 1-click color swatches for luminance-preserving texture recoloring. */
export const TEXTURE_COLOR_SWATCHES: ReadonlyArray<{ label: string; hex: string }> = [
    { label: "Blue", hex: "#1e7bff" },
    { label: "Cyan", hex: "#19d4ff" },
    { label: "Venom", hex: "#24e05a" },
    { label: "Purple", hex: "#9b42ff" },
    { label: "Crimson", hex: "#ff2438" },
    { label: "Gold", hex: "#ffb81c" },
    { label: "Pink", hex: "#ff3ea5" },
    { label: "Ice", hex: "#d8eeff" },
    { label: "Shadow", hex: "#382854" },
];

/** Curated native OSRS cache textures for quick picking in the Item Editor. */
export const POPULAR_CACHE_TEXTURES: ReadonlyArray<{ id: number; label: string; animated?: boolean }> = [
    { id: 40, label: "Fire cape lava", animated: true },
    { id: 59, label: "Infernal cape magma", animated: true },
    { id: 1, label: "Flowing water", animated: true },
    { id: 24, label: "Shimmering water", animated: true },
    { id: 25, label: "Dark water", animated: true },
    { id: 31, label: "Molten rock", animated: true },
    { id: 34, label: "Starry void", animated: true },
    { id: 46, label: "Magic portal", animated: true },
    { id: 52, label: "Abyssal energy", animated: true },
    { id: 55, label: "Blood / crimson", animated: true },
    { id: 60, label: "Ice / frost", animated: true },
];

/** Ready-to-use presets inspired by the Fire cape, Infernal cape, and elemental effects. */
export const ITEM_TEXTURE_EFFECT_PRESETS: ReadonlyArray<ItemTextureEffectPreset> = [
    {
        id: "fire-cape",
        label: "Fire cape (Cache #40)",
        category: "cape",
        hint: "Authentic OSRS Fire cape scrolling lava (uses native cache texture, 0 custom atlas slots)",
        effect: {
            source: "cache",
            textureId: FIRE_CAPE_TEXTURE_ID,
            projection: "box",
            preset: "fire-cape",
        },
    },
    {
        id: "infernal-cape",
        label: "Infernal cape (Cache #59)",
        category: "cape",
        hint: "Authentic OSRS Infernal cape magma (uses native cache texture, 0 custom atlas slots)",
        effect: {
            source: "cache",
            textureId: INFERNAL_CAPE_TEXTURE_ID,
            projection: "box",
            preset: "infernal-cape",
        },
    },
    {
        id: "blue-fire-cape",
        label: "Blue fire cape",
        category: "cape",
        hint: "Fire cape lava hue-shifted into electric blue flames",
        effect: {
            source: "cache",
            textureId: FIRE_CAPE_TEXTURE_ID,
            hue: -165,
            saturation: 1.25,
            brightness: 1.1,
            contrast: 1.05,
            projection: "box",
            preset: "blue-fire-cape",
        },
    },
    {
        id: "toxic-fire-cape",
        label: "Toxic / Venom lava",
        category: "cape",
        hint: "Fire cape lava hue-shifted into glowing venom green",
        effect: {
            source: "cache",
            textureId: FIRE_CAPE_TEXTURE_ID,
            hue: 92,
            saturation: 1.2,
            brightness: 1.05,
            contrast: 1.05,
            projection: "box",
            preset: "toxic-fire-cape",
        },
    },
    {
        id: "shadow-fire-cape",
        label: "Shadow / Void lava",
        category: "cape",
        hint: "Fire cape lava shifted into deep violet-crimson void fire",
        effect: {
            source: "cache",
            textureId: FIRE_CAPE_TEXTURE_ID,
            hue: -92,
            saturation: 1.35,
            brightness: 0.95,
            contrast: 1.2,
            projection: "box",
            preset: "shadow-fire-cape",
        },
    },
    {
        id: "flowing-flame",
        label: "Custom flowing flame",
        category: "elemental",
        hint: "Procedural animated flame with customizable 3-color gradient",
        effect: {
            source: "pattern",
            pattern: "flame",
            colours: ["#260808", "#e23e18", "#ffd778"],
            scroll: [0, -0.45],
            scale: [1, 1],
            projection: "box",
            preset: "flowing-flame",
        },
    },
    {
        id: "icy-water",
        label: "Icy water",
        category: "elemental",
        hint: "Flowing frost & water ripples with customizable palette",
        effect: {
            source: "pattern",
            pattern: "water",
            colours: ["#07192b", "#1687b5", "#d0f7ff"],
            scroll: [0.08, -0.22],
            scale: [1, 1],
            projection: "box",
            preset: "icy-water",
        },
    },
    {
        id: "runic-shimmer",
        label: "Runic shimmer",
        category: "arcane",
        hint: "Pulsing arcane runes drifting across the surface",
        effect: {
            source: "pattern",
            pattern: "runes",
            colours: ["#18082c", "#7645b2", "#e2c5ff"],
            scroll: [0, -0.1],
            scale: [1, 1],
            projection: "box",
            preset: "runic-shimmer",
        },
    },
    {
        id: "cosmic-stars",
        label: "Cosmic stars",
        category: "arcane",
        hint: "Drifting starfield with twinkling highlights",
        effect: {
            source: "pattern",
            pattern: "stars",
            colours: ["#050818", "#2d2568", "#d8e6ff"],
            scroll: [0.03, -0.08],
            scale: [1, 1],
            projection: "box",
            preset: "cosmic-stars",
        },
    },
    {
        id: "plasma-energy",
        label: "Plasma energy",
        category: "arcane",
        hint: "Swirling animated energy noise",
        effect: {
            source: "pattern",
            pattern: "noise",
            colours: ["#0b1f2a", "#1ec8a5", "#c8fff0"],
            scroll: [0.12, -0.28],
            scale: [1, 1],
            projection: "box",
            preset: "plasma-energy",
        },
    },
    {
        id: "moving-stripes",
        label: "Moving stripes",
        category: "custom",
        hint: "Animated luminous bands",
        effect: {
            source: "pattern",
            pattern: "stripes",
            colours: ["#121622", "#d4a442", "#fff2b8"],
            scroll: [0.22, 0],
            scale: [1, 1],
            projection: "box",
            preset: "moving-stripes",
        },
    },
    {
        id: "cache-water",
        label: "Cache water (Cache #1)",
        category: "elemental",
        hint: "Authentic OSRS animated water (uses native cache texture, 0 custom atlas slots)",
        effect: {
            source: "cache",
            textureId: 1,
            projection: "box",
            preset: "cache-water",
        },
    },
];

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const VALID_PATTERNS = new Set<string>(PATTERNS);
const VALID_WRAPS = new Set<string>(["repeat", "mirror", "clamp"]);
const VALID_PROJECTIONS = new Set<string>(["box", "xy", "xz", "yz", "existing"]);
const ANIMATED_PATTERNS = new Set<string>(["flame", "water", "noise", "runes", "stars"]);

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

function roundTo(value: number, decimals = 4): number {
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor;
}

function normalizePair(
    raw: unknown,
    min: number,
    max: number,
    fallback: [number, number],
): [number, number] {
    if (!Array.isArray(raw) || raw.length !== 2) return [fallback[0], fallback[1]];
    return [
        roundTo(clampNumber(raw[0], min, max, fallback[0])),
        roundTo(clampNumber(raw[1], min, max, fallback[1])),
    ];
}

export function createEffectFromPreset(
    presetId: string,
    target: ItemTextureEffectTarget,
    slot: number,
): ItemTextureEffect {
    const preset = ITEM_TEXTURE_EFFECT_PRESETS.find((entry) => entry.id === presetId) ?? ITEM_TEXTURE_EFFECT_PRESETS[0];
    return {
        target,
        slot,
        ...preset.effect,
        ...(preset.effect.colours ? { colours: [...preset.effect.colours] } : {}),
        ...(preset.effect.scroll ? { scroll: [preset.effect.scroll[0], preset.effect.scroll[1]] } : {}),
        ...(preset.effect.scale ? { scale: [preset.effect.scale[0], preset.effect.scale[1]] } : {}),
        ...(preset.effect.offset ? { offset: [preset.effect.offset[0], preset.effect.offset[1]] } : {}),
    };
}

export function normalizeItemTextureEffect(raw: unknown): ItemTextureEffect | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const input = raw as Record<string, unknown>;
    const target: ItemTextureEffectTarget = input.target === "texture" ? "texture" : "color";
    const slotNum = Number(input.slot);
    if (!Number.isInteger(slotNum)) return null;
    if (target === "color" && (slotNum < 0 || slotNum > 65535)) return null;
    if (target === "texture" && (slotNum < 0 || slotNum > 29999)) return null;

    const source: ItemTextureEffectSource = input.source === "pattern" ? "pattern" : "cache";
    const projection: ItemTextureEffectProjection =
        typeof input.projection === "string" && VALID_PROJECTIONS.has(input.projection)
            ? (input.projection as ItemTextureEffectProjection)
            : "box";

    const effect: ItemTextureEffect = {
        target,
        slot: slotNum,
        source,
        projection,
    };

    if (source === "cache") {
        const texId = Number(input.textureId);
        if (!Number.isInteger(texId) || texId < 0 || texId > 29999) return null;
        effect.textureId = texId;
    } else {
        const pattern = typeof input.pattern === "string" && VALID_PATTERNS.has(input.pattern)
            ? (input.pattern as ItemTextureEffectPattern)
            : "flame";
        effect.pattern = pattern;
        const rawColours = Array.isArray(input.colours)
            ? input.colours.filter((c): c is string => typeof c === "string" && HEX_COLOR_RE.test(c)).map((c) => c.toLowerCase())
            : [];
        effect.colours = rawColours.length >= 2
            ? rawColours.slice(0, 8)
            : ["#260808", "#e23e18", "#ffd778"];
    }

    if (Array.isArray(input.scroll) && input.scroll.length === 2) {
        effect.scroll = normalizePair(input.scroll, -8, 8, [0, 0]);
    } else if (source === "pattern") {
        effect.scroll = [0, -0.3];
    }

    if (Array.isArray(input.scale) && input.scale.length === 2) {
        const scale = normalizePair(input.scale, 0.05, 16, [1, 1]);
        if (scale[0] !== 1 || scale[1] !== 1) effect.scale = scale;
    }
    if (Array.isArray(input.offset) && input.offset.length === 2) {
        const offset = normalizePair(input.offset, -16, 16, [0, 0]);
        if (offset[0] !== 0 || offset[1] !== 0) effect.offset = offset;
    }
    const rotation = roundTo(clampNumber(input.rotation, -360, 360, 0), 2);
    if (rotation !== 0) effect.rotation = rotation;
    const spin = roundTo(clampNumber(input.spin, -720, 720, 0), 2);
    if (spin !== 0) effect.spin = spin;
    if (typeof input.wrap === "string" && VALID_WRAPS.has(input.wrap) && input.wrap !== "repeat") {
        effect.wrap = input.wrap as ItemTextureEffectWrap;
    }
    if (typeof input.colorize === "string" && HEX_COLOR_RE.test(input.colorize)) {
        effect.colorize = input.colorize.toLowerCase();
    }
    if (typeof input.tint === "string" && HEX_COLOR_RE.test(input.tint) && input.tint.toLowerCase() !== "#ffffff") {
        effect.tint = input.tint.toLowerCase();
    }
    const hue = roundTo(clampNumber(input.hue, -180, 180, 0), 2);
    if (hue !== 0) effect.hue = hue;
    const saturation = roundTo(clampNumber(input.saturation, 0, 4, 1), 3);
    if (saturation !== 1) effect.saturation = saturation;
    const brightness = roundTo(clampNumber(input.brightness, 0, 4, 1), 3);
    if (brightness !== 1) effect.brightness = brightness;
    const contrast = roundTo(clampNumber(input.contrast, 0, 4, 1), 3);
    if (contrast !== 1) effect.contrast = contrast;
    const opacity = roundTo(clampNumber(input.opacity, 0, 1, 1), 3);
    if (opacity !== 1) effect.opacity = opacity;
    const seed = Math.round(clampNumber(input.seed, 0, 2147483647, 1));
    if (source === "pattern" && seed !== 1) effect.seed = seed;
    if (typeof input.preset === "string" && input.preset.trim() && input.preset.length <= 64) {
        effect.preset = input.preset.trim();
    }

    return effect;
}

export function normalizeItemTextureEffects(raw: unknown): ItemTextureEffect[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: ItemTextureEffect[] = [];
    for (const entry of raw) {
        if (out.length >= MAX_ITEM_TEXTURE_EFFECTS) break;
        const normalized = normalizeItemTextureEffect(entry);
        if (!normalized) continue;
        const key = `${normalized.target}:${normalized.slot}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(normalized);
    }
    return out;
}

export function cloneItemTextureEffects(effects: readonly ItemTextureEffect[] | undefined | null): ItemTextureEffect[] {
    if (!Array.isArray(effects)) return [];
    return effects.map((entry) => ({
        ...entry,
        ...(entry.colours ? { colours: [...entry.colours] } : {}),
        ...(entry.scroll ? { scroll: [entry.scroll[0], entry.scroll[1]] } : {}),
        ...(entry.scale ? { scale: [entry.scale[0], entry.scale[1]] } : {}),
        ...(entry.offset ? { offset: [entry.offset[0], entry.offset[1]] } : {}),
    }));
}

/**
 * True when an effect maps directly to an unmodified OSRS cache texture (0 custom atlas slots).
 * Native GPU/software scroll speeds (e.g. Fire cape #40, Infernal cape #59) run directly.
 */
export function isNativeCacheTextureEffect(effect: ItemTextureEffect): boolean {
    if (effect.source !== "cache") return false;
    if (!Number.isInteger(effect.textureId) || (effect.textureId as number) < 0) return false;
    if (effect.scroll !== undefined) return false;
    if (effect.scale && (effect.scale[0] !== 1 || effect.scale[1] !== 1)) return false;
    if (effect.offset && (effect.offset[0] !== 0 || effect.offset[1] !== 0)) return false;
    if ((effect.rotation ?? 0) !== 0) return false;
    if ((effect.spin ?? 0) !== 0) return false;
    if (effect.wrap && effect.wrap !== "repeat") return false;
    if (effect.colorize) return false;
    if (effect.tint && effect.tint.toLowerCase() !== "#ffffff") return false;
    if ((effect.hue ?? 0) !== 0) return false;
    if ((effect.saturation ?? 1) !== 1) return false;
    if ((effect.brightness ?? 1) !== 1) return false;
    if ((effect.contrast ?? 1) !== 1) return false;
    if ((effect.opacity ?? 1) !== 1) return false;
    return true;
}

/**
 * Canonical deduplication key for dynamic (non-native) texture effects so multiple color slots
 * or items using the same effect share a single reserved atlas slot.
 */
export function itemTextureEffectDynamicKey(effect: ItemTextureEffect): string {
    return JSON.stringify({
        s: effect.source,
        tid: effect.source === "cache" ? effect.textureId ?? 0 : -1,
        p: effect.source === "pattern" ? effect.pattern ?? "flame" : "",
        c: effect.source === "pattern" ? effect.colours ?? [] : [],
        sc: effect.scroll ?? null,
        sl: effect.scale ?? [1, 1],
        of: effect.offset ?? [0, 0],
        r: effect.rotation ?? 0,
        sp: effect.spin ?? 0,
        w: effect.wrap ?? "repeat",
        cz: (effect.colorize ?? "").toLowerCase(),
        t: (effect.tint ?? "#ffffff").toLowerCase(),
        h: effect.hue ?? 0,
        sa: effect.saturation ?? 1,
        b: effect.brightness ?? 1,
        co: effect.contrast ?? 1,
        o: effect.opacity ?? 1,
        sd: effect.source === "pattern" ? effect.seed ?? 1 : 1,
    });
}

/** Native OSRS cache scroll speed converted to texture-widths per second (matches `material.glsl`). */
export function nativeTextureScrollPerSecond(
    textureLoader: TextureLoader | undefined,
    textureId: number,
): [number, number] {
    if (!textureLoader || textureId < 0) return [0, 0];
    try {
        const material = textureLoader.getMaterial?.(textureId);
        if (!material) return [0, 0];
        const factor = 50 / 128; // (1 / 0.02) * (1 / 128)
        return [material.animU * factor, material.animV * factor];
    } catch {
        return [0, 0];
    }
}

export function isAnimatedTextureEffect(
    effect: ItemTextureEffect,
    textureLoader?: TextureLoader,
): boolean {
    if (effect.source === "cache") {
        if (effect.scroll && (effect.scroll[0] !== 0 || effect.scroll[1] !== 0)) return true;
        if ((effect.spin ?? 0) !== 0) return true;
        if (effect.scroll === undefined && textureLoader && effect.textureId !== undefined) {
            try {
                const mat = textureLoader.getMaterial?.(effect.textureId);
                if (mat && (mat.animU !== 0 || mat.animV !== 0 || (mat.frameCount ?? 1) > 1)) return true;
            } catch {
                // Ignore missing texture metadata while cache is loading.
            }
        }
        return false;
    }
    if (effect.scroll && (effect.scroll[0] !== 0 || effect.scroll[1] !== 0)) return true;
    if ((effect.spin ?? 0) !== 0) return true;
    return ANIMATED_PATTERNS.has(effect.pattern ?? "flame");
}

/** Builds a `GearVisualMath.renderTexture`-compatible descriptor for a dynamic effect. */
export function toGearTextureRow(
    effect: ItemTextureEffect,
    baseTextureLoader?: TextureLoader,
): Record<string, unknown> {
    let scroll: [number, number];
    if (effect.scroll) {
        scroll = [effect.scroll[0], effect.scroll[1]];
    } else if (effect.source === "cache" && effect.textureId !== undefined) {
        // Inherit native cache scroll speed (e.g. Fire cape -2 -> -0.78125/sec) so tinted Fire capes still flow!
        scroll = nativeTextureScrollPerSecond(baseTextureLoader, effect.textureId);
    } else {
        scroll = [0, 0];
    }
    return {
        id: `item-fx:${itemTextureEffectDynamicKey(effect)}`,
        name: effect.preset || (effect.source === "cache" ? `Cache #${effect.textureId}` : effect.pattern || "Effect"),
        partId: "item-slot",
        enabled: true,
        faces: [],
        source: effect.source,
        pattern: effect.pattern ?? "flame",
        sourceId: effect.source === "cache" ? (effect.textureId ?? 0) : -1,
        frames: [],
        frameRate: 8,
        scroll,
        offset: effect.offset ? [effect.offset[0], effect.offset[1]] : [0, 0],
        scale: effect.scale ? [effect.scale[0], effect.scale[1]] : [1, 1],
        rotation: effect.rotation ?? 0,
        spin: effect.spin ?? 0,
        wrap: effect.wrap ?? "repeat",
        projection: effect.projection ?? "box",
        colours: effect.colours && effect.colours.length >= 2 ? [...effect.colours] : ["#260808", "#e23e18", "#ffd778"],
        colorize: effect.colorize ?? "",
        tint: effect.tint ?? "#ffffff",
        hue: effect.hue ?? 0,
        saturation: effect.saturation ?? 1,
        brightness: effect.brightness ?? 1,
        opacity: effect.opacity ?? 1,
        contrast: effect.contrast ?? 1,
        seed: effect.seed ?? 1,
        // Flag so GearVisualRegistry resolves native cache scroll dynamically if base wasn't ready at registration.
        inheritCacheScroll: effect.source === "cache" && effect.scroll === undefined,
    };
}

/** Renders a dynamic texture effect directly into an ARGB `Int32Array` for live previews or atlas uploads. */
export function renderItemTextureEffectPixels(
    effect: ItemTextureEffect,
    baseTextureLoader: TextureLoader | undefined,
    timeSeconds: number,
    size = 128,
    brightness = 1.0,
): Int32Array {
    const row = toGearTextureRow(effect, baseTextureLoader);
    let source: { size: number; pixels: Uint8Array } | undefined;
    if (effect.source === "cache" && baseTextureLoader && effect.textureId !== undefined && effect.textureId >= 0) {
        try {
            const count = Math.max(1, baseTextureLoader.getFrameCount?.(effect.textureId) ?? 1);
            const frameIdx = count > 1 ? Math.floor(timeSeconds * 8) % count : 0;
            const native = baseTextureLoader.getPixelsArgb(effect.textureId, size, true, brightness, frameIdx);
            const rgba = new Uint8Array(size * size * 4);
            for (let i = 0; i < native.length; i++) {
                const v = native[i];
                rgba[i * 4] = (v >>> 16) & 255;
                rgba[i * 4 + 1] = (v >>> 8) & 255;
                rgba[i * 4 + 2] = v & 255;
                rgba[i * 4 + 3] = v >>> 24;
            }
            source = { size, pixels: rgba };
        } catch {
            // Fall back to empty transparent pixels if the source texture hasn't streamed yet.
            return new Int32Array(size * size);
        }
    }
    const rgba = renderTexture(row, size, timeSeconds, source);
    const pixels = new Int32Array(size * size);
    for (let i = 0, j = 0; i < pixels.length; i++, j += 4) {
        pixels[i] = (rgba[j + 3] << 24) | (rgba[j] << 16) | (rgba[j + 1] << 8) | rgba[j + 2];
    }
    return pixels;
}

function growInt8(arr: Int8Array | undefined, oldLen: number, newLen: number, fill = 0): Int8Array {
    const out = new Int8Array(newLen);
    if (fill !== 0) out.fill(fill);
    if (arr) out.set(arr.subarray(0, Math.min(oldLen, arr.length)));
    return out;
}

function growInt16(arr: Int16Array | undefined, oldLen: number, newLen: number, fill = 0): Int16Array {
    const out = new Int16Array(newLen);
    if (fill !== 0) out.fill(fill);
    if (arr) out.set(arr.subarray(0, Math.min(oldLen, arr.length)));
    return out;
}

function growInt32(arr: Int32Array | undefined, oldLen: number, newLen: number, fill = 0): Int32Array {
    const out = new Int32Array(newLen);
    if (fill !== 0) out.fill(fill);
    if (arr) out.set(arr.subarray(0, Math.min(oldLen, arr.length)));
    return out;
}

function addType2BoxProjection(modelData: ModelData, faceIndices: readonly number[]): number {
    const existingCount = modelData.textureFaceCount ?? 0;
    if (existingCount >= 254) return -1;

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const f of faceIndices) {
        for (const vi of [modelData.indices1[f], modelData.indices2[f], modelData.indices3[f]]) {
            const vx = modelData.verticesX[vi];
            const vy = modelData.verticesY[vi];
            const vz = modelData.verticesZ[vi];
            if (vx < minX) minX = vx;
            if (vx > maxX) maxX = vx;
            if (vy < minY) minY = vy;
            if (vy > maxY) maxY = vy;
            if (vz < minZ) minZ = vz;
            if (vz > maxZ) maxZ = vz;
        }
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const spanZ = Math.max(1, maxZ - minZ);
    // Uniform span guarantees distortion-free square texels and keeps U/V strictly inside [0, 1]
    // so native U-clamping never smears the edges of scrolling cache textures.
    const uniformSpan = Math.max(16, spanX, spanY, spanZ);
    const scaleVal = Math.max(64, Math.round(64 * uniformSpan));

    const nextCount = existingCount + 1;
    modelData.textureRenderTypes = growInt8(modelData.textureRenderTypes, existingCount, nextCount);
    modelData.textureMappingP = growInt16(modelData.textureMappingP, existingCount, nextCount);
    modelData.textureMappingM = growInt16(modelData.textureMappingM, existingCount, nextCount);
    modelData.textureMappingN = growInt16(modelData.textureMappingN, existingCount, nextCount);
    modelData.textureScaleX = growInt32(modelData.textureScaleX, existingCount, nextCount);
    modelData.textureScaleY = growInt32(modelData.textureScaleY, existingCount, nextCount);
    modelData.textureScaleZ = growInt32(modelData.textureScaleZ, existingCount, nextCount);
    modelData.textureRotation = growInt8(modelData.textureRotation, existingCount, nextCount);
    modelData.textureDirection = growInt8(modelData.textureDirection, existingCount, nextCount);
    modelData.textureSpeed = growInt32(modelData.textureSpeed, existingCount, nextCount);
    modelData.textureTransU = growInt32(modelData.textureTransU, existingCount, nextCount);
    modelData.textureTransV = growInt32(modelData.textureTransV, existingCount, nextCount);

    modelData.textureRenderTypes[existingCount] = 2; // OSRS planar/box projection
    modelData.textureMappingP[existingCount] = 0;
    modelData.textureMappingM[existingCount] = 32767; // Identity axis matrix
    modelData.textureMappingN[existingCount] = 0;
    modelData.textureScaleX[existingCount] = scaleVal;
    modelData.textureScaleY[existingCount] = scaleVal;
    modelData.textureScaleZ[existingCount] = scaleVal;
    modelData.textureRotation[existingCount] = 0;
    modelData.textureDirection[existingCount] = 0;
    modelData.textureSpeed[existingCount] = 0;
    modelData.textureTransU[existingCount] = 0;
    modelData.textureTransV[existingCount] = 0;
    modelData.textureFaceCount = nextCount;
    return existingCount;
}

function addType0PlanarProjection(
    modelData: ModelData,
    faceIndices: readonly number[],
    plane: "xy" | "xz" | "yz",
): number {
    const existingCount = modelData.textureFaceCount ?? 0;
    if (existingCount >= 254) return -1;

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    const faceVerts = new Set<number>();
    for (const f of faceIndices) {
        for (const vi of [modelData.indices1[f], modelData.indices2[f], modelData.indices3[f]]) {
            faceVerts.add(vi);
            const vx = modelData.verticesX[vi];
            const vy = modelData.verticesY[vi];
            const vz = modelData.verticesZ[vi];
            if (vx < minX) minX = vx;
            if (vx > maxX) maxX = vx;
            if (vy < minY) minY = vy;
            if (vy > maxY) maxY = vy;
            if (vz < minZ) minZ = vz;
            if (vz > maxZ) maxZ = vz;
        }
    }
    const maxCorner: [number, number, number] = [
        maxX > minX ? maxX : minX + 16,
        maxY > minY ? maxY : minY + 16,
        maxZ > minZ ? maxZ : minZ + 16,
    ];
    const minCorner: [number, number, number] = [minX, minY, minZ];
    const axes = plane.split("").map((axis) => (axis === "x" ? 0 : axis === "y" ? 1 : 2));
    const pPos: [number, number, number] = [...minCorner];
    const mPos: [number, number, number] = [...minCorner];
    const nPos: [number, number, number] = [...minCorner];
    mPos[axes[0]] = maxCorner[axes[0]];
    nPos[axes[1]] = maxCorner[axes[1]];

    const nearestVert = (pos: [number, number, number]): number => {
        let best = 0;
        let bestDist = Infinity;
        for (const vi of faceVerts) {
            const dx = modelData.verticesX[vi] - pos[0];
            const dy = modelData.verticesY[vi] - pos[1];
            const dz = modelData.verticesZ[vi] - pos[2];
            const d = dx * dx + dy * dy + dz * dz;
            if (d < bestDist) {
                bestDist = d;
                best = vi;
            }
        }
        return best;
    };

    const oldV = modelData.verticesCount;
    const newV = oldV + 3;
    modelData.verticesX = growInt32(modelData.verticesX, oldV, newV);
    modelData.verticesY = growInt32(modelData.verticesY, oldV, newV);
    modelData.verticesZ = growInt32(modelData.verticesZ, oldV, newV);
    if (modelData.vertexSkins) {
        modelData.vertexSkins = growInt32(modelData.vertexSkins, oldV, newV, -1);
    }
    const triple = [pPos, mPos, nPos];
    for (let k = 0; k < 3; k++) {
        const pos = triple[k];
        const anchor = nearestVert(pos);
        modelData.verticesX[oldV + k] = Math.round(pos[0]);
        modelData.verticesY[oldV + k] = Math.round(pos[1]);
        modelData.verticesZ[oldV + k] = Math.round(pos[2]);
        if (modelData.vertexSkins) {
            modelData.vertexSkins[oldV + k] = modelData.vertexSkins[anchor];
        }
        if (modelData.animMayaGroups) {
            modelData.animMayaGroups[oldV + k] = modelData.animMayaGroups[anchor]
                ? new Int32Array(modelData.animMayaGroups[anchor])
                : new Int32Array(0);
        }
        if (modelData.animMayaScales) {
            modelData.animMayaScales[oldV + k] = modelData.animMayaScales[anchor]
                ? new Int32Array(modelData.animMayaScales[anchor])
                : new Int32Array(0);
        }
    }
    modelData.verticesCount = newV;
    modelData.usedVertexCount = newV;

    const nextCount = existingCount + 1;
    modelData.textureRenderTypes = growInt8(modelData.textureRenderTypes, existingCount, nextCount);
    modelData.textureMappingP = growInt16(modelData.textureMappingP, existingCount, nextCount);
    modelData.textureMappingM = growInt16(modelData.textureMappingM, existingCount, nextCount);
    modelData.textureMappingN = growInt16(modelData.textureMappingN, existingCount, nextCount);
    modelData.textureScaleX = growInt32(modelData.textureScaleX, existingCount, nextCount);
    modelData.textureScaleY = growInt32(modelData.textureScaleY, existingCount, nextCount);
    modelData.textureScaleZ = growInt32(modelData.textureScaleZ, existingCount, nextCount);
    modelData.textureRotation = growInt8(modelData.textureRotation, existingCount, nextCount);
    modelData.textureDirection = growInt8(modelData.textureDirection, existingCount, nextCount);
    modelData.textureSpeed = growInt32(modelData.textureSpeed, existingCount, nextCount);
    modelData.textureTransU = growInt32(modelData.textureTransU, existingCount, nextCount);
    modelData.textureTransV = growInt32(modelData.textureTransV, existingCount, nextCount);

    modelData.textureRenderTypes[existingCount] = 0;
    modelData.textureMappingP[existingCount] = oldV;
    modelData.textureMappingM[existingCount] = oldV + 1;
    modelData.textureMappingN[existingCount] = oldV + 2;
    modelData.textureFaceCount = nextCount;
    return existingCount;
}

/**
 * Applies per-color-slot and per-texture-slot texture effects directly onto a `ModelData` before `light()`.
 *
 * Pass `originalFaceColors` / `originalFaceTextures` captured before `recolor()`/`retexture()` when both
 * recolors and texture effects are present on the same item so color slots match their original model values.
 */
export function applyItemTextureEffectsToModelData(
    modelData: ModelData,
    effects: readonly ItemTextureEffect[] | undefined | null,
    resolveTextureId: (effect: ItemTextureEffect) => number | undefined,
    originalFaceColors?: Uint16Array,
    originalFaceTextures?: Int16Array | null,
): boolean {
    if (!effects?.length || modelData.faceCount <= 0) return false;

    const faceCount = modelData.faceCount;
    const matchColors = originalFaceColors ?? modelData.faceColors;
    const matchTextures = originalFaceTextures !== undefined ? originalFaceTextures : (modelData.faceTextures ?? null);
    let appliedAny = false;

    for (const effect of effects) {
        const resolvedId = resolveTextureId(effect);
        if (resolvedId === undefined || resolvedId < 0) continue;

        const matchedFaces: number[] = [];
        if (effect.target === "texture") {
            if (!matchTextures) continue;
            for (let f = 0; f < faceCount; f++) {
                if (matchTextures[f] === effect.slot) matchedFaces.push(f);
            }
        } else {
            for (let f = 0; f < faceCount; f++) {
                if ((matchColors[f] & 0xffff) === effect.slot) matchedFaces.push(f);
            }
        }
        if (!matchedFaces.length) continue;

        if (!modelData.faceTextures) {
            modelData.faceTextures = new Int16Array(faceCount).fill(-1);
        }
        if (!modelData.textureCoords) {
            modelData.textureCoords = new Int8Array(faceCount).fill(-1);
        }

        const projection = effect.projection ?? "box";
        const facesNeedingProjection = projection === "existing"
            ? matchedFaces.filter((f) => modelData.textureCoords![f] === -1)
            : matchedFaces;

        let mappingIdx = -1;
        if (facesNeedingProjection.length > 0) {
            if (projection === "xy" || projection === "xz" || projection === "yz") {
                mappingIdx = addType0PlanarProjection(modelData, facesNeedingProjection, projection);
            } else {
                mappingIdx = addType2BoxProjection(modelData, facesNeedingProjection);
            }
        }

        for (const f of matchedFaces) {
            modelData.faceTextures[f] = resolvedId;
            if (mappingIdx >= 0 && (projection !== "existing" || modelData.textureCoords[f] === -1)) {
                modelData.textureCoords[f] = mappingIdx;
            }
        }
        appliedAny = true;
    }

    if (appliedAny && typeof modelData.invalidate === "function") {
        modelData.invalidate();
    }
    return appliedAny;
}
