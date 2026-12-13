import { loadFromPayload } from "../../../common/gamemode/GamemodeContentStore";
import { getCustomDefinitions, parseCustomDefinitions, replaceCustomDefinitions } from "../../../custom/definitions/CustomDefinitionStore";
import { CustomItemRegistry } from "../../../custom/items/CustomItemRegistry";
import { CustomItemTextureRegistry } from "../../../custom/items/CustomItemTextureRegistry";
import type { CustomItemDefinition } from "../../../custom/items/CustomItemTypes";
import { CustomModelRegistry } from "../../../custom/items/CustomModelRegistry";
import { CustomNpcAppearanceRegistry } from "../../../custom/npcs/CustomNpcAppearanceRegistry";
import { fetchContent, getContentApiBase } from "../../../network/serverConnection/contentApi";
import type { OsrsClient } from "../../OsrsClient";

export const EDITOR_CUSTOM_CONTENT_REQUEST = "elvarg:custom-content-request";
export const EDITOR_CUSTOM_CONTENT_MESSAGE = "elvarg:custom-content";

export type EditorCustomContentSnapshot = {
    type: typeof EDITOR_CUSTOM_CONTENT_MESSAGE;
    definitions: unknown;
    models: unknown;
    npcAppearances?: unknown;
    items?: unknown;
    itemTextures?: unknown;
    animations?: unknown;
};

const lastServerSnapshot = new WeakMap<
    OsrsClient,
    { signature: string; workerPool: unknown; renderer: unknown }
>();

export async function applyEditorCustomContent(client: OsrsClient, value: unknown): Promise<void> {
    const message = value as {
        type?: string;
        definitions?: unknown;
        models?: unknown;
        npcAppearances?: unknown;
        items?: unknown;
        itemTextures?: unknown;
        animations?: unknown;
    } | null;
    if (message?.type !== EDITOR_CUSTOM_CONTENT_MESSAGE) throw new Error("Invalid editor custom content");
    if (message.items !== undefined && !Array.isArray(message.items)) {
        throw new Error("Custom items must be a list");
    }
    const definitions = parseCustomDefinitions(message.definitions);
    // Validate both snapshots before changing either registry.
    CustomModelRegistry.replace(message.models);
    replaceCustomDefinitions(definitions);
    if (message.items !== undefined) {
        CustomItemRegistry.replaceAll(message.items as CustomItemDefinition[]);
    }
    // Apply custom item textures after CustomItemRegistry.replaceAll because it resets GearVisualRegistry.
    if (message.itemTextures !== undefined) {
        CustomItemTextureRegistry.replace(message.itemTextures);
    }
    if (message.npcAppearances !== undefined) {
        CustomNpcAppearanceRegistry.replace(message.npcAppearances);
    }
    const hasAnimations = Array.isArray(message.animations) && message.animations.length > 0;
    if (hasAnimations) {
        loadFromPayload({
            gamemodeId: "editor",
            datasets: [{ key: "customAnimations", rows: message.animations as unknown[] }],
        });
    }
    client.npcTypeLoader?.clearCache();
    client.locTypeLoader?.clearCache();
    client.objTypeLoader?.clearCache();
    client.objModelLoader?.clearCache();
    (client.modelLoader as { clearCache?: () => void } | undefined)?.clearCache?.();
    if (hasAnimations) {
        client.seqTypeLoader?.clearCache();
        client.seqFrameLoader?.clearCache();
        client.spotAnimTypeLoader?.clearCache();
    }
    const datasets: Array<{ key: string; rows: unknown[] }> = [
        { key: "customModels", rows: [] },
        { key: "customModels", rows: CustomModelRegistry.getAll() },
        { key: "customDefinitions", rows: definitions },
    ];
    if (message.items !== undefined) {
        datasets.push({ key: "customItems", rows: message.items as unknown[] });
    }
    if (message.itemTextures !== undefined) {
        datasets.push({ key: "customItemTextures", rows: CustomItemTextureRegistry.getAll() });
    }
    if (message.npcAppearances !== undefined) {
        datasets.push({ key: "customNpcAppearances", rows: CustomNpcAppearanceRegistry.getAll() });
    }
    if (hasAnimations) {
        datasets.push({ key: "customAnimations", rows: message.animations as unknown[] });
    }
    const payload = { gamemodeId: "editor", datasets };
    await client.workerPool?.runAll(worker => worker.setCustomContent(payload));
    client.renderer?.invalidateDefinitionCaches();
}

export interface LoadServerEditorCustomContentOptions {
    fetcher?: (path: string) => Promise<any>;
    force?: boolean;
}

/**
 * Fetches live custom definitions (including custom NPCs and geared NPCs), models, appearances,
 * custom items, texture effects, and custom animations from the game server's read-only content
 * endpoints so standalone and logged-in Map Editor sessions see them immediately.
 */
export async function loadServerEditorCustomContent(
    client: OsrsClient,
    options?: LoadServerEditorCustomContentOptions,
): Promise<boolean> {
    const fetcher = options?.fetcher ?? fetchContent;
    if (!options?.fetcher && !getContentApiBase()) return false;

    const [definitionsRes, modelsRes, npcAppearancesRes, itemsRes, itemTexturesRes, animationsRes] = await Promise.all([
        fetcher("/api/cache-custom-definitions").catch(() => null),
        fetcher("/api/cache-custom-models").catch(() => null),
        fetcher("/api/custom-npc-appearances").catch(() => null),
        fetcher("/api/custom-items").catch(() => null),
        fetcher("/api/custom-item-textures").catch(() => null),
        fetcher("/api/custom-animations-data").catch(() => null),
    ]);

    let definitions = Array.isArray(definitionsRes?.rows) ? definitionsRes.rows : null;
    if (definitions === null) {
        const rawCustomNpcs = await fetcher("/api/custom-npcs").catch(() => null);
        if (Array.isArray(rawCustomNpcs)) {
            definitions = rawCustomNpcs
                .filter((entry: any) => entry && Number.isInteger(entry.id) && entry.id >= 50000 && entry.id < 65535)
                .map((entry: any) => ({
                    kind: "npc",
                    id: entry.id,
                    baseId: entry.baseNpcId ?? null,
                    fields: entry.npcType ?? {},
                }));
        }
    }

    const models = Array.isArray(modelsRes?.rows) ? modelsRes.rows : null;
    const npcAppearances = Array.isArray(npcAppearancesRes?.rows) ? npcAppearancesRes.rows : undefined;
    const items = Array.isArray(itemsRes) ? itemsRes : undefined;
    const itemTextures = Array.isArray(itemTexturesRes?.rows) ? itemTexturesRes.rows : undefined;
    const animations = Array.isArray(animationsRes?.rows) ? animationsRes.rows : undefined;

    if (
        definitions === null &&
        models === null &&
        npcAppearances === undefined &&
        items === undefined &&
        itemTextures === undefined &&
        animations === undefined
    ) {
        return false;
    }

    const snapshot: EditorCustomContentSnapshot = {
        type: EDITOR_CUSTOM_CONTENT_MESSAGE,
        definitions: definitions ?? getCustomDefinitions(),
        models: models ?? CustomModelRegistry.getAll(),
        ...(npcAppearances !== undefined ? { npcAppearances } : {}),
        ...(items !== undefined ? { items } : {}),
        ...(itemTextures !== undefined ? { itemTextures } : {}),
        ...(animations !== undefined ? { animations } : {}),
    };

    const signature = JSON.stringify(snapshot);
    const previous = lastServerSnapshot.get(client);
    if (
        !options?.force &&
        previous &&
        previous.signature === signature &&
        previous.workerPool === client.workerPool &&
        previous.renderer === client.renderer
    ) {
        return false;
    }

    await applyEditorCustomContent(client, snapshot);
    lastServerSnapshot.set(client, {
        signature,
        workerPool: client.workerPool,
        renderer: client.renderer,
    });
    return true;
}

/** Only the parent host can supply editor content; old hosts can ignore the bounded requests. */
export function connectEditorCustomContent(client: OsrsClient, host: WindowProxy, origin: string, ready: () => void): () => void {
    let applying = false;
    let pending: unknown;
    let attempts = 0;
    const stop = () => {
        window.clearInterval(retry);
        window.removeEventListener("message", receive);
    };
    const receive = (event: MessageEvent) => {
        if (event.source !== host || event.origin !== origin || event.data?.type !== EDITOR_CUSTOM_CONTENT_MESSAGE) return;
        pending = event.data;
        if (applying) return;
        applying = true;
        void (async () => {
            while (pending) {
                const content = pending;
                pending = undefined;
                try {
                    await applyEditorCustomContent(client, content);
                    window.clearInterval(retry);
                    ready();
                } catch (error) {
                    console.warn("[edit-mode] could not load custom content", error);
                }
            }
            applying = false;
        })();
    };
    const request = () => {
        if (applying) return;
        if (host.closed || attempts++ >= 5) { window.clearInterval(retry); return; }
        host.postMessage({ type: EDITOR_CUSTOM_CONTENT_REQUEST }, origin);
    };
    window.addEventListener("message", receive);
    const retry = window.setInterval(request, 2000);
    request();
    return stop;
}
