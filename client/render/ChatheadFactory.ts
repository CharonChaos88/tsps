import { Model } from "../rs/model/Model";
import { ModelData } from "../rs/model/ModelData";
import type { ModelLoader } from "../rs/model/ModelLoader";
import type { TextureLoader } from "../rs/texture/TextureLoader";
import {
    type BuiltCustomNpcChathead,
    type CustomNpcChatheadConfig,
    buildCustomNpcChatheadModel,
} from "../custom/npcs/CustomNpcChathead";

/**
 * Builds lit, scaled NPC chathead models with recolor/retexture applied.
 * Caches by npcType.id to avoid repeat work.
 */
export class ChatheadFactory {
    private cache = new Map<number, Model>();
    private customCache = new Map<number, BuiltCustomNpcChathead>();
    private customCacheRevision = -1;

    constructor(
        private readonly modelLoader: ModelLoader,
        private readonly textureLoader: TextureLoader,
    ) {}

    get(npcType: any): Model | undefined {
        if (!npcType || !Array.isArray(npcType.chatheadModelIds)) return undefined;
        const key = npcType.id | 0;
        const cached = this.cache.get(key);
        if (cached) return cached;

        const parts: ModelData[] = [];
        for (const mid of npcType.chatheadModelIds) {
            const md = this.modelLoader.getModel(mid);
            if (!md) return undefined;
            parts.push(md);
        }
        if (!parts.length) return undefined;

        const merged = ModelData.merge(parts, parts.length);

        try {
            if (npcType.recolorFrom && npcType.recolorTo) {
                for (let i = 0; i < npcType.recolorFrom.length; i++) {
                    merged.recolor(npcType.recolorFrom[i], npcType.recolorTo[i]);
                }
            }
            if (npcType.retextureFrom && npcType.retextureTo) {
                for (let i = 0; i < npcType.retextureFrom.length; i++) {
                    merged.retexture(npcType.retextureFrom[i], npcType.retextureTo[i]);
                }
            }
        } catch {}

        let model = merged.light(
            this.textureLoader,
            (npcType.ambient | 0) + 64,
            (npcType.contrast | 0) * 5 + 850,
            -30,
            -50,
            -30,
        );

        try {
            const hasScale = (npcType.widthScale | 0) !== 128 || (npcType.heightScale | 0) !== 128;
            if (hasScale) {
                model = Model.copyAnimated(model, true, true);
                model.scale(
                    npcType.widthScale | 0,
                    npcType.heightScale | 0,
                    npcType.widthScale | 0,
                );
            }
        } catch {}

        this.cache.set(key, model);
        return model;
    }

    getCustom(npcType: any, config: CustomNpcChatheadConfig, revision: number): BuiltCustomNpcChathead | undefined {
        if (!npcType) return undefined;
        if (this.customCacheRevision !== revision) {
            this.customCache.clear();
            this.customCacheRevision = revision;
        }
        const key = npcType.id | 0;
        const cached = this.customCache.get(key);
        if (cached) return cached;

        const sourceIds: number[] = config.source === "custom" && Array.isArray(config.modelIds) && config.modelIds.length > 0
            ? config.modelIds
            : (Array.isArray(npcType.modelIds) ? npcType.modelIds : []);
        if (!sourceIds.length) return undefined;

        const built = buildCustomNpcChatheadModel(sourceIds, config, {
            resolveModel: (id) => this.modelLoader.getModel(id),
            textureLoader: this.textureLoader,
            recolorFrom: npcType.recolorFrom,
            recolorTo: npcType.recolorTo,
            retextureFrom: npcType.retextureFrom,
            retextureTo: npcType.retextureTo,
            ambient: npcType.ambient,
            contrast: npcType.contrast,
            widthScale: npcType.widthScale,
            heightScale: npcType.heightScale,
        });
        if (!built) return undefined;
        this.customCache.set(key, built);
        return built;
    }

    clear(): void {
        this.cache.clear();
        this.customCache.clear();
    }
}
