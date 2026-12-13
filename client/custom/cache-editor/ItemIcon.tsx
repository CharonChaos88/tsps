import { useEffect, useState } from "react";
import type { OsrsClient } from "../../game/OsrsClient";
import { ModelData } from "../../rs/model/ModelData";
import type { TextureLoader } from "../../rs/texture/TextureLoader";
import { getPaletteBrightness } from "../../rs/util/ColorUtil";
import { ItemIconRenderer } from "../../ui/item/ItemIconRenderer";
import { CustomItemRegistry } from "../items/CustomItemRegistry";
import { CustomItemTextureRegistry } from "../items/CustomItemTextureRegistry";
import { CustomModelRegistry } from "../items/CustomModelRegistry";
import { GearTextureLoader } from "../items/GearTextureLoader";
import {
    type ItemTextureEffect,
    applyItemTextureEffectsToModelData,
    isNativeCacheTextureEffect,
    itemTextureEffectDynamicKey,
    renderItemTextureEffectPixels,
} from "../items/ItemTextureEffects";

const ICON_PREVIEW_TEXTURE_START = 31000;

export type DropModelIconSpec = {
    modelId: number | null;
    extraModels?: ReadonlyMap<number, Int8Array>;
    recolorFrom?: readonly number[];
    recolorTo?: readonly number[];
    retextureFrom?: readonly number[];
    retextureTo?: readonly number[];
    textureEffects?: readonly ItemTextureEffect[];
    zoom2d?: number;
    xan2d?: number;
    yan2d?: number;
    zan2d?: number;
    offsetX2d?: number;
    offsetY2d?: number;
    resizeX?: number;
    resizeY?: number;
    resizeZ?: number;
    ambient?: number;
    contrast?: number;
};

type CachedRenderer = {
    renderer: ItemIconRenderer;
    contentKey: string;
    urls: Map<number, string | null>;
};

const renderers = new WeakMap<object, CachedRenderer>();

function getRendererEntry(client: OsrsClient | undefined): CachedRenderer | null {
    if (!client) return null;
    const { objTypeLoader, modelLoader, textureLoader } = client;
    if (!objTypeLoader || !modelLoader || !textureLoader) return null;
    const contentKey = `${CustomItemRegistry.revision}:${CustomModelRegistry.revision}:${CustomItemTextureRegistry.revision}`;
    let entry = renderers.get(objTypeLoader);
    if (!entry) {
        entry = {
            renderer: new ItemIconRenderer(objTypeLoader, modelLoader, textureLoader, client.cacheSystem),
            contentKey,
            urls: new Map(),
        };
        renderers.set(objTypeLoader, entry);
    } else if (entry.contentKey !== contentKey) {
        entry.urls.clear();
        entry.contentKey = contentKey;
    }
    return entry;
}

function renderDropModelUrl(client: OsrsClient | undefined, spec: DropModelIconSpec): string | null {
    if (!client || spec.modelId === null || !Number.isInteger(spec.modelId)) return null;
    const entry = getRendererEntry(client);
    if (!entry) return null;
    const rawExtra = spec.extraModels?.get(spec.modelId);
    let modelData: ModelData | undefined;
    try {
        if (rawExtra) {
            modelData = ModelData.decode(rawExtra);
        } else if (spec.modelId >= 0) {
            const loaded = client.modelLoader?.getModel?.(spec.modelId);
            if (loaded) {
                modelData = ModelData.copyFrom(loaded, true, false, false, false);
            }
        }
    } catch {
        return null;
    }
    if (!modelData) return null;
    const origColors = spec.textureEffects?.length ? new Uint16Array(modelData.faceColors) : undefined;
    const origTextures = spec.textureEffects?.length
        ? (modelData.faceTextures ? new Int16Array(modelData.faceTextures) : null)
        : undefined;
    const rx = spec.resizeX ?? 128;
    const ry = spec.resizeY ?? 128;
    const rz = spec.resizeZ ?? 128;
    if (rx !== 128 || ry !== 128 || rz !== 128) {
        modelData.resize(rx, ry, rz);
    }
    const fromColors = spec.recolorFrom ?? [];
    const toColors = spec.recolorTo ?? [];
    for (let i = 0; i < Math.min(fromColors.length, toColors.length); i++) {
        modelData.recolor(fromColors[i], toColors[i]);
    }
    const fromTex = spec.retextureFrom ?? [];
    const toTex = spec.retextureTo ?? [];
    for (let i = 0; i < Math.min(fromTex.length, toTex.length); i++) {
        modelData.retexture(fromTex[i], toTex[i]);
    }
    const dynamicEffects = new Map<number, ItemTextureEffect>();
    if (spec.textureEffects?.length) {
        const keyToId = new Map<string, number>();
        let nextId = ICON_PREVIEW_TEXTURE_START;
        applyItemTextureEffectsToModelData(
            modelData,
            spec.textureEffects,
            (effect) => {
                if (isNativeCacheTextureEffect(effect)) return effect.textureId;
                const key = itemTextureEffectDynamicKey(effect);
                let id = keyToId.get(key);
                if (id === undefined) {
                    id = nextId++;
                    keyToId.set(key, id);
                    dynamicEffects.set(id, effect);
                }
                return id;
            },
            origColors,
            origTextures,
        );
    }
    try {
        const baseLoader: TextureLoader =
            client.textureLoader instanceof GearTextureLoader ? client.textureLoader.base : client.textureLoader;
        const brightness = getPaletteBrightness();
        const dynamicPixels = new Map<number, Int32Array>();
        for (const [texId, effect] of dynamicEffects.entries()) {
            dynamicPixels.set(texId, renderItemTextureEffectPixels(effect, baseLoader, 0, 128, brightness));
        }
        const iconTexLoader: TextureLoader = dynamicPixels.size > 0
            ? new Proxy(client.textureLoader, {
                get(target, prop, receiver) {
                    if (prop === "isSd") return (id: number) => (dynamicPixels.has(id) ? true : target.isSd(id));
                    if (prop === "getPixelsArgb" || prop === "getPixelsRgb") {
                        return (id: number, size: number, flipH: boolean, b: number, frame?: number) => {
                            const custom = dynamicPixels.get(id);
                            if (custom) return custom;
                            return (target as any)[prop](id, size, flipH, b, frame);
                        };
                    }
                    const value = Reflect.get(target, prop, receiver);
                    return typeof value === "function" ? value.bind(target) : value;
                },
            })
            : client.textureLoader;
        const lit = modelData.light(
            iconTexLoader,
            (spec.ambient ?? 0) + 64,
            (spec.contrast ?? 0) + 768,
            -50,
            -10,
            -50,
        );
        const iconRenderer = dynamicPixels.size > 0
            ? new ItemIconRenderer(client.objTypeLoader, client.modelLoader, iconTexLoader, client.cacheSystem)
            : entry.renderer;
        const canvas = iconRenderer.renderModelToCanvas(
            lit,
            {
                zoom2d: spec.zoom2d ?? 2000,
                xan2d: spec.xan2d ?? 0,
                yan2d: spec.yan2d ?? 0,
                zan2d: spec.zan2d ?? 0,
                offsetX2d: spec.offsetX2d ?? 0,
                offsetY2d: spec.offsetY2d ?? 0,
            },
            { outline: 1, quantityMode: 0 },
        );
        return canvas ? canvas.toDataURL() : null;
    } catch {
        return null;
    }
}

function renderItemIconUrl(client: OsrsClient | undefined, itemId: number): string | null {
    if (!client || !Number.isInteger(itemId) || itemId < 0) return null;
    if (typeof (client.objTypeLoader as { load?: unknown } | undefined)?.load !== "function") return null;
    const entry = getRendererEntry(client);
    if (!entry) return null;
    if (entry.urls.has(itemId)) return entry.urls.get(itemId) ?? null;
    try {
        const canvas = entry.renderer.renderToCanvas(itemId, 1, { outline: 1, quantityMode: 0 });
        const url = canvas ? canvas.toDataURL() : null;
        if (url) entry.urls.set(itemId, url);
        return url;
    } catch {
        return null;
    }
}

export function ItemIcon({
    client,
    clientReady,
    itemId,
    dropModel,
    refreshKey,
    size = 24,
}: {
    client?: OsrsClient;
    clientReady?: boolean;
    itemId: number;
    /** Optional drop model spec so custom items (including unsaved/unloaded `.dat` models) render their drop model as their default icon picture. */
    dropModel?: DropModelIconSpec | null;
    refreshKey?: string | number;
    size?: number;
}) {
    const dropKey = dropModel
        ? [
            dropModel.modelId ?? "",
            dropModel.zoom2d ?? "", dropModel.xan2d ?? "", dropModel.yan2d ?? "", dropModel.zan2d ?? "",
            dropModel.offsetX2d ?? "", dropModel.offsetY2d ?? "",
            dropModel.resizeX ?? "", dropModel.resizeY ?? "", dropModel.resizeZ ?? "",
            dropModel.ambient ?? "", dropModel.contrast ?? "",
            (dropModel.recolorFrom ?? []).join(","), (dropModel.recolorTo ?? []).join(","),
            dropModel.textureEffects?.length ? JSON.stringify(dropModel.textureEffects) : "",
            dropModel.extraModels?.size ?? 0,
        ].join("|")
        : "";

    const computeUrl = () => {
        if (!client || !clientReady) return null;
        if (dropModel && dropModel.modelId !== null) {
            const fromDrop = renderDropModelUrl(client, dropModel);
            if (fromDrop) return fromDrop;
        }
        return renderItemIconUrl(client, itemId);
    };

    const [url, setUrl] = useState<string | null>(computeUrl);

    useEffect(() => {
        if (!client || !clientReady) {
            setUrl(null);
            return;
        }
        const immediate = computeUrl();
        if (immediate) {
            setUrl(immediate);
            return;
        }
        setUrl(null);
        // Models may still be streaming from cache or authoring; retry once shortly after.
        let cancelled = false;
        const timer = window.setTimeout(() => {
            if (!cancelled) setUrl(computeUrl());
        }, 250);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [client, clientReady, itemId, dropKey, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!url) {
        return (
            <span
                className="maker-item-icon is-placeholder"
                data-item-icon-id={itemId}
                data-drop-model-id={dropModel?.modelId ?? undefined}
                style={{ width: size, height: Math.round(size * (32 / 36)) }}
                aria-hidden="true"
            />
        );
    }
    return (
        <img
            className="maker-item-icon"
            data-item-icon-id={itemId}
            data-drop-model-id={dropModel?.modelId ?? undefined}
            src={url}
            alt=""
            width={size}
            height={Math.round(size * (32 / 36))}
            loading="lazy"
        />
    );
}
