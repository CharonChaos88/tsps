import { useEffect, useRef, useState } from "react";
import type { OsrsClient } from "../../game/OsrsClient";
import type { TextureLoader } from "../../rs/texture/TextureLoader";
import { getPaletteBrightness } from "../../rs/util/ColorUtil";
import { GearTextureLoader } from "../items/GearTextureLoader";
import { PATTERNS } from "../items/GearVisualMath.mjs";
import {
    ITEM_TEXTURE_EFFECT_PRESETS,
    POPULAR_CACHE_TEXTURES,
    TEXTURE_COLOR_SWATCHES,
    type ItemTextureEffect,
    type ItemTextureEffectPattern,
    type ItemTextureEffectProjection,
    type ItemTextureEffectTarget,
    type ItemTextureEffectWrap,
    createEffectFromPreset,
    isAnimatedTextureEffect,
    isNativeCacheTextureEffect,
    nativeTextureScrollPerSecond,
    renderItemTextureEffectPixels,
} from "../items/ItemTextureEffects";

function baseTextureLoaderOf(client?: OsrsClient): TextureLoader | undefined {
    const loader = client?.textureLoader;
    if (!loader) return undefined;
    return loader instanceof GearTextureLoader ? loader.base : loader;
}

/** Draws a single native cache texture or custom texture effect into a small live preview canvas. */
export function TextureEffectSwatch({
    client,
    effect,
    cacheTextureId,
    size = 34,
    animate = true,
}: {
    client?: OsrsClient;
    effect?: ItemTextureEffect | null;
    cacheTextureId?: number;
    size?: number;
    animate?: boolean;
}) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const baseLoader = baseTextureLoaderOf(client);
        const eff: ItemTextureEffect | null = effect
            ?? (cacheTextureId !== undefined && cacheTextureId >= 0
                ? { target: "texture", slot: cacheTextureId, source: "cache", textureId: cacheTextureId, projection: "box" }
                : null);
        if (!eff) {
            ctx.clearRect(0, 0, size, size);
            return;
        }

        const drawFrame = (timeSec: number) => {
            try {
                const brightness = getPaletteBrightness();
                const pixels = renderItemTextureEffectPixels(eff, baseLoader, timeSec, size, brightness);
                const img = ctx.createImageData(size, size);
                for (let i = 0, j = 0; i < pixels.length; i++, j += 4) {
                    const p = pixels[i] >>> 0;
                    img.data[j] = (p >>> 16) & 255;
                    img.data[j + 1] = (p >>> 8) & 255;
                    img.data[j + 2] = p & 255;
                    img.data[j + 3] = (p >>> 24) & 255;
                }
                ctx.putImageData(img, 0, 0);
            } catch {
                ctx.clearRect(0, 0, size, size);
            }
        };

        const start = performance.now();
        drawFrame(0);
        if (!animate || !isAnimatedTextureEffect(eff, baseLoader)) return;
        const timer = window.setInterval(() => {
            drawFrame((performance.now() - start) / 1000);
        }, 65);
        return () => window.clearInterval(timer);
    }, [animate, cacheTextureId, client, effect, size]);

    return (
        <canvas
            ref={canvasRef}
            width={size}
            height={size}
            className="maker-texfx-swatch"
            style={{ width: size, height: size }}
            aria-hidden="true"
        />
    );
}

export function summarizeTextureEffect(effect: ItemTextureEffect): string {
    if (isNativeCacheTextureEffect(effect)) {
        const known = POPULAR_CACHE_TEXTURES.find((t) => t.id === effect.textureId);
        return `${known ? known.label : `Cache texture #${effect.textureId}`} · Native (0 atlas slots)`;
    }
    if (effect.source === "cache") {
        const known = POPULAR_CACHE_TEXTURES.find((t) => t.id === effect.textureId);
        const label = known ? known.label : `Cache #${effect.textureId}`;
        return effect.colorize ? `${label} (${effect.colorize})` : `${label} (customized)`;
    }
    const pat = effect.pattern ?? "flame";
    const baseLabel = `Procedural ${pat.charAt(0).toUpperCase()}${pat.slice(1)}`;
    return effect.colorize ? `${baseLabel} (${effect.colorize})` : baseLabel;
}

/** Inline per-slot texture effect controls + expandable customizer for a color slot or native texture slot. */
export function SlotTextureEffectControls({
    client,
    target,
    slot,
    effect,
    slotLabel,
    onChange,
    onApplyToAll,
    canApplyToAll,
}: {
    client?: OsrsClient;
    target: ItemTextureEffectTarget;
    slot: number;
    effect: ItemTextureEffect | null;
    slotLabel: string;
    onChange: (next: ItemTextureEffect | null) => void;
    onApplyToAll?: (effect: ItemTextureEffect) => void;
    canApplyToAll?: boolean;
}) {
    const [expanded, setExpanded] = useState(false);
    const baseLoader = baseTextureLoaderOf(client);
    const nativeMode = effect ? isNativeCacheTextureEffect(effect) : false;

    const patchEffect = (patch: Partial<ItemTextureEffect>) => {
        if (!effect) return;
        onChange({ ...effect, ...patch, preset: undefined });
    };

    const applyColorize = (hex: string | undefined) => {
        if (!effect) {
            if (!hex || target !== "texture") return;
            onChange({
                target: "texture",
                slot,
                source: "cache",
                textureId: slot,
                projection: "existing",
                colorize: hex.toLowerCase(),
            });
            return;
        }
        if (!hex) {
            if (target === "texture" && effect.source === "cache" && effect.textureId === slot && !effect.preset) {
                // If this effect was only recoloring the native texture, clearing color restores the untouched native texture.
                const withoutColor = { ...effect, colorize: undefined };
                if (isNativeCacheTextureEffect(withoutColor)) {
                    onChange(null);
                    return;
                }
            }
            onChange({ ...effect, colorize: undefined, preset: undefined });
            return;
        }
        onChange({
            ...effect,
            colorize: hex.toLowerCase(),
            // Clear preset hue shifts so the chosen color matches faithfully.
            hue: 0,
            preset: undefined,
        });
    };

    const handlePresetSelect = (presetId: string) => {
        if (!presetId) {
            setExpanded(false);
            onChange(null);
            return;
        }
        const created = createEffectFromPreset(presetId, target, slot);
        onChange(created);
    };

    const selectedPresetValue = effect
        ? (effect.preset && ITEM_TEXTURE_EFFECT_PRESETS.some((p) => p.id === effect.preset) ? effect.preset : "__custom__")
        : "";

    const nativeScroll = effect?.source === "cache" && effect.textureId !== undefined
        ? nativeTextureScrollPerSecond(baseLoader, effect.textureId)
        : [0, 0];
    const scrollU = effect?.scroll ? effect.scroll[0] : nativeScroll[0];
    const scrollV = effect?.scroll ? effect.scroll[1] : nativeScroll[1];
    const scaleU = effect?.scale ? effect.scale[0] : 1;
    const scaleV = effect?.scale ? effect.scale[1] : 1;
    const colours = effect?.colours && effect.colours.length >= 2
        ? effect.colours
        : ["#260808", "#e23e18", "#ffd778"];

    return (
        <div className={`maker-texfx-slot ${effect ? "is-active" : ""}`}>
            <div className="maker-texfx-bar">
                <div className="maker-texfx-bar-left">
                    {effect ? <TextureEffectSwatch client={client} effect={effect} size={30} /> : null}
                    <label className="maker-texfx-preset-label">
                        <span className="maker-texfx-eyebrow">Texture effect</span>
                        <select
                            aria-label={`Texture effect for ${slotLabel}`}
                            value={selectedPresetValue}
                            onChange={(event) => {
                                const val = event.target.value;
                                if (val === "__custom__") return;
                                handlePresetSelect(val);
                            }}
                        >
                            <option value="">{target === "texture" ? "Keep original texture" : "None (solid color)"}</option>
                            <optgroup label="Cape & Lava Effects">
                                {ITEM_TEXTURE_EFFECT_PRESETS.filter((p) => p.category === "cape").map((p) => (
                                    <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                            </optgroup>
                            <optgroup label="Elemental & Arcane">
                                {ITEM_TEXTURE_EFFECT_PRESETS.filter((p) => p.category === "elemental" || p.category === "arcane").map((p) => (
                                    <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                            </optgroup>
                            <optgroup label="Patterns">
                                {ITEM_TEXTURE_EFFECT_PRESETS.filter((p) => p.category === "custom").map((p) => (
                                    <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                            </optgroup>
                            {selectedPresetValue === "__custom__" ? (
                                <option value="__custom__">Custom ({summarizeTextureEffect(effect!)})</option>
                            ) : null}
                        </select>
                    </label>
                </div>

                {effect ? (
                    <div className="maker-texfx-bar-actions">
                        <span className={`maker-texfx-badge ${nativeMode ? "is-native" : "is-dynamic"}`}>
                            {nativeMode ? "Native · 0 slots" : "Custom FX"}
                        </span>
                        <button
                            type="button"
                            className="cache-editor-secondary-button maker-mini-btn"
                            aria-expanded={expanded}
                            onClick={() => setExpanded((open) => !open)}
                        >
                            {expanded ? "Hide options" : "Customize"}
                        </button>
                        {canApplyToAll && onApplyToAll ? (
                            <button
                                type="button"
                                className="cache-editor-secondary-button maker-mini-btn"
                                title="Copy this texture effect to every color slot on this item"
                                onClick={() => onApplyToAll(effect)}
                            >
                                Apply all
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className="cache-editor-recolor-remove"
                            aria-label={`Remove texture effect from ${slotLabel}`}
                            title="Remove texture effect"
                            onClick={() => { setExpanded(false); onChange(null); }}
                        >
                            ×
                        </button>
                    </div>
                ) : null}
            </div>

            {effect || target === "texture" ? (
                <div className="maker-texfx-color-row">
                    <label className="maker-texfx-color-picker-wrap" title="Recolor this texture to any color while preserving its glow and shading">
                        <span className="maker-texfx-eyebrow">Texture color</span>
                        <span className="maker-texfx-color-input-group">
                            <input
                                type="color"
                                className="maker-texfx-color-picker"
                                aria-label={`Texture color for ${slotLabel}`}
                                value={effect?.colorize ?? "#ff7a18"}
                                onChange={(e) => applyColorize(e.target.value)}
                            />
                            <span className="maker-texfx-color-hex">
                                {effect?.colorize ? effect.colorize.toUpperCase() : "Original"}
                            </span>
                        </span>
                    </label>
                    <div className="maker-texfx-color-swatches" role="group" aria-label={`Quick texture colors for ${slotLabel}`}>
                        <button
                            type="button"
                            className={`maker-texfx-color-reset ${!effect?.colorize ? "is-selected" : ""}`}
                            title="Use the texture's original colors"
                            onClick={() => applyColorize(undefined)}
                        >
                            Original
                        </button>
                        {TEXTURE_COLOR_SWATCHES.map((swatch) => (
                            <button
                                type="button"
                                key={swatch.hex}
                                className={`maker-texfx-color-dot ${effect?.colorize?.toLowerCase() === swatch.hex ? "is-selected" : ""}`}
                                style={{ backgroundColor: swatch.hex }}
                                title={`Color texture ${swatch.label} (${swatch.hex})`}
                                aria-label={`Color ${slotLabel} ${swatch.label}`}
                                onClick={() => applyColorize(swatch.hex)}
                            />
                        ))}
                    </div>
                </div>
            ) : null}

            {effect && expanded ? (
                <div className="maker-texfx-editor">
                    <div className="maker-texfx-row">
                        <div className="maker-segmented-mini" role="group" aria-label={`Effect source for ${slotLabel}`}>
                            <button
                                type="button"
                                className={`maker-seg-btn ${effect.source === "cache" ? "is-selected" : ""}`}
                                onClick={() => onChange({
                                    ...effect,
                                    source: "cache",
                                    textureId: effect.textureId ?? 40,
                                    scroll: undefined,
                                    preset: undefined,
                                })}
                            >
                                OSRS Cache Texture
                            </button>
                            <button
                                type="button"
                                className={`maker-seg-btn ${effect.source === "pattern" ? "is-selected" : ""}`}
                                onClick={() => onChange({
                                    ...effect,
                                    source: "pattern",
                                    pattern: effect.pattern ?? "flame",
                                    colours: colours.length >= 2 ? [...colours] : ["#260808", "#e23e18", "#ffd778"],
                                    scroll: effect.scroll ?? [0, -0.45],
                                    preset: undefined,
                                })}
                            >
                                Procedural Pattern
                            </button>
                        </div>

                        <label className="maker-texfx-inline-field">
                            <span>UV Projection</span>
                            <select
                                aria-label={`UV projection for ${slotLabel}`}
                                value={effect.projection ?? "box"}
                                onChange={(e) => patchEffect({ projection: e.target.value as ItemTextureEffectProjection })}
                            >
                                <option value="box">Auto (Tri-planar Box)</option>
                                <option value="xy">Planar X / Y</option>
                                <option value="xz">Planar X / Z</option>
                                <option value="yz">Planar Y / Z</option>
                                <option value="existing">Original UVs</option>
                            </select>
                        </label>
                    </div>

                    {effect.source === "cache" ? (
                        <div className="maker-texfx-section">
                            <div className="maker-texfx-row">
                                <label className="maker-texfx-inline-field">
                                    <span>Cache texture ID</span>
                                    <input
                                        type="number"
                                        min={0}
                                        max={29999}
                                        value={effect.textureId ?? 40}
                                        aria-label={`Cache texture ID for ${slotLabel}`}
                                        onChange={(e) => {
                                            const nextId = Math.max(0, Math.min(29999, Math.round(Number(e.target.value) || 0)));
                                            patchEffect({ textureId: nextId });
                                        }}
                                    />
                                </label>
                                {!nativeMode ? (
                                    <button
                                        type="button"
                                        className="cache-editor-secondary-button maker-mini-btn"
                                        onClick={() => onChange({
                                            target,
                                            slot,
                                            source: "cache",
                                            textureId: effect.textureId ?? 40,
                                            projection: effect.projection ?? "box",
                                        })}
                                    >
                                        Reset to native look (0 slots)
                                    </button>
                                ) : null}
                            </div>
                            <div className="maker-texfx-gallery" role="group" aria-label="Popular cache textures">
                                {POPULAR_CACHE_TEXTURES.map((tex) => (
                                    <button
                                        type="button"
                                        key={tex.id}
                                        className={`maker-texfx-chip ${effect.textureId === tex.id ? "is-selected" : ""}`}
                                        title={`Cache texture #${tex.id} — ${tex.label}`}
                                        onClick={() => patchEffect({ textureId: tex.id })}
                                    >
                                        <TextureEffectSwatch client={client} cacheTextureId={tex.id} size={24} animate={false} />
                                        <span>#{tex.id} {tex.label}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div className="maker-texfx-section">
                            <div className="maker-texfx-row">
                                <label className="maker-texfx-inline-field">
                                    <span>Pattern</span>
                                    <select
                                        aria-label={`Procedural pattern for ${slotLabel}`}
                                        value={effect.pattern ?? "flame"}
                                        onChange={(e) => patchEffect({ pattern: e.target.value as ItemTextureEffectPattern })}
                                    >
                                        {PATTERNS.map((pat) => (
                                            <option key={pat} value={pat}>{pat.charAt(0).toUpperCase() + pat.slice(1)}</option>
                                        ))}
                                    </select>
                                </label>
                                <label className="maker-texfx-inline-field">
                                    <span>Seed</span>
                                    <input
                                        type="number"
                                        min={0}
                                        max={2147483647}
                                        value={effect.seed ?? 1}
                                        onChange={(e) => patchEffect({ seed: Math.max(0, Math.round(Number(e.target.value) || 1)) })}
                                    />
                                </label>
                                <label className="maker-texfx-inline-field">
                                    <span>Wrap</span>
                                    <select
                                        value={effect.wrap ?? "repeat"}
                                        onChange={(e) => patchEffect({ wrap: e.target.value as ItemTextureEffectWrap })}
                                    >
                                        <option value="repeat">Repeat</option>
                                        <option value="mirror">Mirror</option>
                                        <option value="clamp">Clamp</option>
                                    </select>
                                </label>
                            </div>
                            <div className="maker-texfx-gradient-row">
                                <span className="maker-texfx-eyebrow">Gradient colors</span>
                                <div className="maker-texfx-gradient-stops">
                                    {colours.map((hex, idx) => (
                                        <span className="maker-texfx-stop" key={idx}>
                                            <input
                                                type="color"
                                                aria-label={`Gradient color ${idx + 1} for ${slotLabel}`}
                                                value={hex}
                                                onChange={(e) => {
                                                    const next = colours.map((c, i) => (i === idx ? e.target.value : c));
                                                    patchEffect({ colours: next });
                                                }}
                                            />
                                            {colours.length > 2 ? (
                                                <button
                                                    type="button"
                                                    className="maker-texfx-stop-remove"
                                                    title="Remove color stop"
                                                    onClick={() => patchEffect({ colours: colours.filter((_, i) => i !== idx) })}
                                                >
                                                    ×
                                                </button>
                                            ) : null}
                                        </span>
                                    ))}
                                    {colours.length < 8 ? (
                                        <button
                                            type="button"
                                            className="cache-editor-secondary-button maker-mini-btn"
                                            onClick={() => patchEffect({ colours: [...colours, colours[colours.length - 1]] })}
                                        >
                                            + Stop
                                        </button>
                                    ) : null}
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="maker-texfx-controls-grid">
                        <label className="maker-texfx-inline-field">
                            <span>Scroll U</span>
                            <input
                                type="number"
                                min={-8}
                                max={8}
                                step={0.05}
                                value={Number(scrollU.toFixed(3))}
                                onChange={(e) => patchEffect({ scroll: [Number(e.target.value) || 0, scrollV] })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Scroll V</span>
                            <input
                                type="number"
                                min={-8}
                                max={8}
                                step={0.05}
                                value={Number(scrollV.toFixed(3))}
                                onChange={(e) => patchEffect({ scroll: [scrollU, Number(e.target.value) || 0] })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Scale U</span>
                            <input
                                type="number"
                                min={0.05}
                                max={16}
                                step={0.1}
                                value={scaleU}
                                onChange={(e) => patchEffect({ scale: [Math.max(0.05, Number(e.target.value) || 1), scaleV] })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Scale V</span>
                            <input
                                type="number"
                                min={0.05}
                                max={16}
                                step={0.1}
                                value={scaleV}
                                onChange={(e) => patchEffect({ scale: [scaleU, Math.max(0.05, Number(e.target.value) || 1)] })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Angle (°)</span>
                            <input
                                type="number"
                                min={-360}
                                max={360}
                                step={5}
                                value={effect.rotation ?? 0}
                                onChange={(e) => patchEffect({ rotation: Number(e.target.value) || 0 })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Spin (°/s)</span>
                            <input
                                type="number"
                                min={-720}
                                max={720}
                                step={5}
                                value={effect.spin ?? 0}
                                onChange={(e) => patchEffect({ spin: Number(e.target.value) || 0 })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Hue ({Math.round(effect.hue ?? 0)}°)</span>
                            <input
                                type="range"
                                min={-180}
                                max={180}
                                step={1}
                                value={effect.hue ?? 0}
                                onChange={(e) => patchEffect({ hue: Number(e.target.value) })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Tint</span>
                            <input
                                type="color"
                                value={effect.tint ?? "#ffffff"}
                                onChange={(e) => patchEffect({ tint: e.target.value })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Saturation</span>
                            <input
                                type="number"
                                min={0}
                                max={4}
                                step={0.05}
                                value={effect.saturation ?? 1}
                                onChange={(e) => patchEffect({ saturation: Math.max(0, Math.min(4, Number(e.target.value) || 0)) })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Brightness</span>
                            <input
                                type="number"
                                min={0}
                                max={4}
                                step={0.05}
                                value={effect.brightness ?? 1}
                                onChange={(e) => patchEffect({ brightness: Math.max(0, Math.min(4, Number(e.target.value) || 0)) })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Contrast</span>
                            <input
                                type="number"
                                min={0}
                                max={4}
                                step={0.05}
                                value={effect.contrast ?? 1}
                                onChange={(e) => patchEffect({ contrast: Math.max(0, Math.min(4, Number(e.target.value) || 0)) })}
                            />
                        </label>
                        <label className="maker-texfx-inline-field">
                            <span>Opacity</span>
                            <input
                                type="number"
                                min={0}
                                max={1}
                                step={0.05}
                                value={effect.opacity ?? 1}
                                onChange={(e) => patchEffect({ opacity: Math.max(0, Math.min(1, Number(e.target.value) || 0)) })}
                            />
                        </label>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
