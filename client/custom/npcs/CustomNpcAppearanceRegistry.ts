import {
    type CustomNpcAppearanceConfig,
    type CustomNpcAppearanceRow,
    normalizeCustomNpcAppearance,
} from "./CustomNpcAppearance";

/**
 * Client-side registry of player-geared Custom NPC appearances pushed by the server on login,
 * forwarded to render workers, and live-updated from the NPC Editor.
 */
class CustomNpcAppearanceRegistryImpl {
    private readonly entries = new Map<number, CustomNpcAppearanceConfig>();
    revision = 0;

    replace(rawRows: unknown): void {
        this.entries.clear();
        if (Array.isArray(rawRows)) {
            for (const entry of rawRows) {
                if (!entry || typeof entry !== "object") continue;
                const npcId = Number((entry as CustomNpcAppearanceRow).npcId);
                if (!Number.isInteger(npcId) || npcId < 0) continue;
                const normalized = normalizeCustomNpcAppearance(entry);
                if (normalized) this.entries.set(npcId, normalized);
            }
        }
        this.revision++;
    }

    set(npcId: number, config: CustomNpcAppearanceConfig | null): void {
        const id = npcId | 0;
        if (!config) {
            if (this.entries.delete(id)) this.revision++;
            return;
        }
        const normalized = normalizeCustomNpcAppearance(config);
        if (normalized) {
            this.entries.set(id, normalized);
            this.revision++;
        }
    }

    get(npcId: number): CustomNpcAppearanceConfig | undefined {
        return this.entries.get(npcId | 0);
    }

    has(npcId: number): boolean {
        return this.entries.has(npcId | 0);
    }

    getAll(): CustomNpcAppearanceRow[] {
        return [...this.entries.entries()].map(([npcId, config]) => ({ npcId, ...config }));
    }

    clear(): void {
        if (this.entries.size > 0) {
            this.entries.clear();
            this.revision++;
        }
    }
}

export const CustomNpcAppearanceRegistry = new CustomNpcAppearanceRegistryImpl();
