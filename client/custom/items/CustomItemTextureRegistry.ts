import type { ModelData } from "../../rs/model/ModelData";
import { GearVisualRegistry } from "./GearVisualRegistry";
import {
    type ItemTextureEffect,
    type ItemTextureEffectRow,
    applyItemTextureEffectsToModelData,
    isNativeCacheTextureEffect,
    itemTextureEffectDynamicKey,
    normalizeItemTextureEffects,
    toGearTextureRow,
} from "./ItemTextureEffects";

/**
 * Client-side registry of per-color-slot and per-texture-slot custom texture effects
 * for BOTH Regular OSRS items (< 50000) and Custom Items (>= 50000).
 *
 * Pure native OSRS cache textures (e.g. Fire cape #40, Infernal cape #59) map straight to their
 * native cache IDs and consume zero dynamic atlas slots. Procedural or color-shifted/custom-speed
 * effects allocate deduplicated slots in `GearVisualRegistry`'s reserved atlas range (30000..30031),
 * so WebGL, WebGPU, ground items, player worn models, and 2D icons all render them automatically.
 */
class CustomItemTextureRegistryImpl {
    private readonly entries = new Map<number, ItemTextureEffect[]>();
    private dynamicAliases = new Map<string, number>();
    revision = 0;

    private rebuildDynamicAtlas(): void {
        const unique = new Map<string, Record<string, unknown>>();
        for (const effects of this.entries.values()) {
            for (const effect of effects) {
                if (isNativeCacheTextureEffect(effect)) continue;
                const key = itemTextureEffectDynamicKey(effect);
                if (!unique.has(key)) {
                    unique.set(key, toGearTextureRow(effect));
                }
            }
        }
        const rows = [...unique.entries()].map(([key, row]) => ({ key, row }));
        this.dynamicAliases = GearVisualRegistry.setSharedTextures(rows);
    }

    replace(rawRows: unknown): void {
        this.entries.clear();
        if (Array.isArray(rawRows)) {
            for (const entry of rawRows) {
                if (!entry || typeof entry !== "object") continue;
                const row = entry as Partial<ItemTextureEffectRow>;
                const itemId = Number(row.itemId);
                if (!Number.isInteger(itemId) || itemId < 0) continue;
                const effects = normalizeItemTextureEffects(row.effects);
                if (effects.length > 0) this.entries.set(itemId, effects);
            }
        }
        this.rebuildDynamicAtlas();
        this.revision++;
    }

    set(itemId: number, rawEffects: readonly ItemTextureEffect[] | null | undefined): void {
        const id = itemId | 0;
        const normalized = normalizeItemTextureEffects(rawEffects ?? []);
        if (normalized.length === 0) {
            if (!this.entries.delete(id)) return;
        } else {
            this.entries.set(id, normalized);
        }
        this.rebuildDynamicAtlas();
        this.revision++;
    }

    get(itemId: number): readonly ItemTextureEffect[] | undefined {
        return this.entries.get(itemId | 0);
    }

    has(itemId: number): boolean {
        return this.entries.has(itemId | 0);
    }

    getAll(): ItemTextureEffectRow[] {
        return [...this.entries.entries()].map(([itemId, effects]) => ({
            itemId,
            effects: effects.map((entry) => ({
                ...entry,
                ...(entry.colours ? { colours: [...entry.colours] } : {}),
                ...(entry.scroll ? { scroll: [entry.scroll[0], entry.scroll[1]] as [number, number] } : {}),
                ...(entry.scale ? { scale: [entry.scale[0], entry.scale[1]] as [number, number] } : {}),
                ...(entry.offset ? { offset: [entry.offset[0], entry.offset[1]] as [number, number] } : {}),
            })),
        }));
    }

    dynamicSlotCount(): number {
        return this.dynamicAliases.size;
    }

    resolveTextureId(effect: ItemTextureEffect): number | undefined {
        if (isNativeCacheTextureEffect(effect)) {
            return effect.textureId;
        }
        return this.dynamicAliases.get(itemTextureEffectDynamicKey(effect));
    }

    applyToModelData(
        itemId: number,
        modelData: ModelData,
        originalFaceColors?: Uint16Array,
        originalFaceTextures?: Int16Array | null,
    ): boolean {
        const effects = this.entries.get(itemId | 0);
        if (!effects?.length) return false;
        return applyItemTextureEffectsToModelData(
            modelData,
            effects,
            (effect) => this.resolveTextureId(effect),
            originalFaceColors,
            originalFaceTextures,
        );
    }

    appearanceKey(equipment: readonly number[]): string {
        for (const itemId of equipment) {
            if (itemId >= 0 && this.entries.has(itemId | 0)) {
                return `~itemfx${this.revision}`;
            }
        }
        return "";
    }

    clear(): void {
        if (this.entries.size === 0 && this.dynamicAliases.size === 0) return;
        this.entries.clear();
        this.dynamicAliases = GearVisualRegistry.setSharedTextures([]);
        this.revision++;
    }
}

export const CustomItemTextureRegistry = new CustomItemTextureRegistryImpl();
