import {
    type CustomNpcChatheadConfig,
    type CustomNpcChatheadRow,
    normalizeCustomNpcChathead,
} from "./CustomNpcChathead";

/**
 * Client-side registry of custom NPC chathead configs (for both Regular NPCs and Custom NPCs)
 * pushed by the server on login or live-updated from the cache editor.
 */
class CustomNpcChatheadRegistryImpl {
    private readonly entries = new Map<number, CustomNpcChatheadConfig>();
    revision = 0;

    replace(rawRows: unknown): void {
        this.entries.clear();
        if (Array.isArray(rawRows)) {
            for (const entry of rawRows) {
                if (!entry || typeof entry !== "object") continue;
                const npcId = Number((entry as CustomNpcChatheadRow).npcId);
                if (!Number.isInteger(npcId) || npcId < 0) continue;
                const normalized = normalizeCustomNpcChathead(entry);
                if (normalized) this.entries.set(npcId, normalized);
            }
        }
        this.revision++;
    }

    set(npcId: number, config: CustomNpcChatheadConfig | null): void {
        const id = npcId | 0;
        if (!config) {
            if (this.entries.delete(id)) this.revision++;
            return;
        }
        const normalized = normalizeCustomNpcChathead(config);
        if (normalized) {
            this.entries.set(id, normalized);
            this.revision++;
        }
    }

    get(npcId: number): CustomNpcChatheadConfig | undefined {
        return this.entries.get(npcId | 0);
    }

    getAll(): CustomNpcChatheadRow[] {
        return [...this.entries.entries()].map(([npcId, config]) => ({ npcId, ...config }));
    }

    clear(): void {
        if (this.entries.size > 0) {
            this.entries.clear();
            this.revision++;
        }
    }
}

export const CustomNpcChatheadRegistry = new CustomNpcChatheadRegistryImpl();
