import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchContent } from "../../network/serverConnection/contentApi";
import type { OsrsClient } from "../../game/OsrsClient";
import { deriveEquipSlotFromParams } from "../../rs/config/player/Equipment";
import { PLAYER_BODY_RECOLOR_TO_1 } from "../../rs/config/player/PlayerDesignColors";
import {
    type CustomNpcAppearanceConfig,
    NPC_BODY_COLOR_SLOTS,
    NPC_BODY_KIT_PARTS,
    NPC_EQUIPMENT_SLOTS,
    NPC_GEAR_PRESETS,
    type NpcEquipmentSlotKey,
    type NpcGearPreset,
    type NpcGender,
    equippedSlotCount,
    listIdentityKitsForPart,
    npcEquipmentSlotFromItem,
} from "../npcs/CustomNpcAppearance";
import {
    gameplayPath,
    packedHslToHex,
    searchPath,
} from "./CacheEditorModel";
import { ItemIcon } from "./ItemIcon";
import type { CustomItemJsonRow, ServerItemGameplay } from "./MakerModel";

type GearSearchHit = {
    id: number;
    name: string;
    custom?: boolean;
    detectedSlot: NpcEquipmentSlotKey | null;
    doubleHanded?: boolean;
};

export type NpcGearBuilderProps = {
    appearance: CustomNpcAppearanceConfig;
    client?: OsrsClient;
    clientReady: boolean;
    contentBase?: string;
    customItems: readonly CustomItemJsonRow[];
    autoSyncWeaponAnims: boolean;
    onToggleAutoSyncWeaponAnims: (next: boolean) => void;
    onChange: (next: CustomNpcAppearanceConfig) => void;
    onWeaponSynced?: (gameplay: Partial<ServerItemGameplay> | null, weaponName?: string) => void;
    onPresetApplied?: (preset: NpcGearPreset) => void;
    onOpenMakeover?: () => void;
};

export function NpcGearBuilder({
    appearance,
    client,
    clientReady,
    contentBase,
    customItems,
    autoSyncWeaponAnims,
    onToggleAutoSyncWeaponAnims,
    onChange,
    onWeaponSynced,
    onPresetApplied,
    onOpenMakeover,
}: NpcGearBuilderProps) {
    const [activeSlot, setActiveSlot] = useState<NpcEquipmentSlotKey>("weapon");
    const [query, setQuery] = useState("");
    const [directItemId, setDirectItemId] = useState("");
    const [remoteHits, setRemoteHits] = useState<Array<{ id: number; name: string | null; custom?: boolean }>>([]);
    const [searching, setSearching] = useState(false);
    const [syncingWeapon, setSyncingWeapon] = useState(false);
    const [gearNote, setGearNote] = useState<string | null>(null);
    const [showAppearance, setShowAppearance] = useState(true);

    const customItemsById = useMemo(() => {
        const map = new Map<number, CustomItemJsonRow>();
        for (const row of customItems) map.set(row.id, row);
        return map;
    }, [customItems]);

    const resolveItemMeta = useCallback((itemId: number): {
        name: string;
        slot: NpcEquipmentSlotKey | null;
        doubleHanded: boolean;
    } => {
        const custom = customItemsById.get(itemId);
        if (custom) {
            const name = String(custom.objType?.name ?? `Custom item #${itemId}`);
            const wearPos = typeof custom.objType?.wearPos === "number" ? custom.objType.wearPos : null;
            const eqType = typeof custom.itemDef?.equipmentType === "string" ? custom.itemDef.equipmentType : null;
            const doubleHanded = Boolean(custom.itemDef?.doubleHanded) || (wearPos === 3 && custom.objType?.wearPos2 === 5);
            return {
                name,
                slot: npcEquipmentSlotFromItem(wearPos, eqType),
                doubleHanded,
            };
        }
        try {
            const obj = client?.objTypeLoader?.load?.(itemId);
            if (obj) {
                const wearPos = deriveEquipSlotFromParams(obj) ?? (typeof obj.wearPos === "number" && obj.wearPos >= 0 ? obj.wearPos : null);
                const doubleHanded = wearPos === 3 && obj.wearPos2 === 5;
                return {
                    name: obj.name && obj.name !== "null" ? obj.name : `Item #${itemId}`,
                    slot: npcEquipmentSlotFromItem(wearPos, null),
                    doubleHanded,
                };
            }
        } catch {
            // Fall back when cache obj is not yet decoded.
        }
        return { name: `Item #${itemId}`, slot: null, doubleHanded: false };
    }, [client?.objTypeLoader, customItemsById]);

    const syncWeaponGameplay = useCallback(async (weaponId: number | null, weaponName?: string) => {
        if (!onWeaponSynced) return;
        if (weaponId === null || weaponId < 0) {
            onWeaponSynced(null);
            return;
        }
        const custom = customItemsById.get(weaponId);
        if (custom) {
            const baseId = Number.isInteger(custom.baseItemId) ? (custom.baseItemId as number) : null;
            let baseGameplay: Partial<ServerItemGameplay> | null = null;
            if (baseId !== null && contentBase) {
                try {
                    baseGameplay = await fetchContent(gameplayPath("item", baseId)) as ServerItemGameplay;
                } catch {
                    baseGameplay = null;
                }
            }
            const merged: Partial<ServerItemGameplay> = {
                ...(baseGameplay ?? {}),
                ...(custom.itemDef ?? {}),
                name: String(custom.objType?.name ?? weaponName ?? `Item #${weaponId}`),
            };
            onWeaponSynced(merged, merged.name);
            return;
        }
        if (!contentBase) return;
        setSyncingWeapon(true);
        try {
            const gp = await fetchContent(gameplayPath("item", weaponId)) as ServerItemGameplay;
            onWeaponSynced(gp, gp.name || weaponName);
        } catch {
            // Keep existing animations if gameplay lookup fails.
        } finally {
            setSyncingWeapon(false);
        }
    }, [contentBase, customItemsById, onWeaponSynced]);

    // Live item search against server /cache-search endpoint.
    useEffect(() => {
        const trimmed = query.trim();
        if (!contentBase || trimmed.length < 1) {
            setRemoteHits([]);
            setSearching(false);
            return;
        }
        let cancelled = false;
        setSearching(true);
        const timer = window.setTimeout(() => {
            void fetchContent(searchPath(trimmed, "item", 30))
                .then((body) => {
                    if (cancelled) return;
                    const hits = Array.isArray(body?.hits) ? body.hits : [];
                    setRemoteHits(hits.map((entry: any) => ({
                        id: Number(entry.id),
                        name: typeof entry.name === "string" ? entry.name : null,
                        custom: Boolean(entry.custom),
                    })));
                })
                .catch(() => {
                    if (!cancelled) setRemoteHits([]);
                })
                .finally(() => {
                    if (!cancelled) setSearching(false);
                });
        }, 160);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [contentBase, query]);

    const searchHits = useMemo<GearSearchHit[]>(() => {
        const trimmed = query.trim().toLowerCase();
        const seen = new Set<number>();
        const out: GearSearchHit[] = [];

        // Always surface matching custom items first so newly authored gear is effortless to equip.
        for (const row of customItems) {
            const name = String(row.objType?.name ?? `Custom item #${row.id}`);
            const meta = resolveItemMeta(row.id);
            const matchesText = !trimmed
                || name.toLowerCase().includes(trimmed)
                || String(row.id).includes(trimmed);
            const matchesSlotWhenEmpty = !trimmed && (meta.slot === activeSlot || meta.slot !== null);
            if ((trimmed && matchesText) || matchesSlotWhenEmpty) {
                seen.add(row.id);
                out.push({
                    id: row.id,
                    name,
                    custom: true,
                    detectedSlot: meta.slot,
                    doubleHanded: meta.doubleHanded,
                });
            }
        }

        for (const hit of remoteHits) {
            if (!Number.isInteger(hit.id) || hit.id < 0 || seen.has(hit.id)) continue;
            seen.add(hit.id);
            const meta = resolveItemMeta(hit.id);
            out.push({
                id: hit.id,
                name: hit.name ?? meta.name,
                custom: hit.custom || hit.id >= 50000,
                detectedSlot: meta.slot,
                doubleHanded: meta.doubleHanded,
            });
        }

        // Prioritize items matching the currently selected slot, then wearable items, then others.
        return out
            .sort((left, right) => {
                const lMatch = left.detectedSlot === activeSlot ? 2 : left.detectedSlot ? 1 : 0;
                const rMatch = right.detectedSlot === activeSlot ? 2 : right.detectedSlot ? 1 : 0;
                if (lMatch !== rMatch) return rMatch - lMatch;
                if (Boolean(left.custom) !== Boolean(right.custom)) return left.custom ? -1 : 1;
                return left.id - right.id;
            })
            .slice(0, 36);
    }, [activeSlot, customItems, query, remoteHits, resolveItemMeta]);

    const equipItem = useCallback((
        itemId: number,
        targetSlot?: NpcEquipmentSlotKey,
        overrideName?: string,
    ) => {
        if (!Number.isInteger(itemId) || itemId < 0 || itemId >= 65535) {
            setGearNote("Enter a valid item ID between 0 and 65534.");
            return;
        }
        const meta = resolveItemMeta(itemId);
        const slot = targetSlot ?? meta.slot ?? activeSlot;
        const nextEquipment: Partial<Record<NpcEquipmentSlotKey, number>> = {
            ...appearance.equipment,
            [slot]: itemId,
        };
        let note: string | null = null;
        if (slot === "weapon" && meta.doubleHanded && nextEquipment.shield !== undefined) {
            delete nextEquipment.shield;
            note = `${overrideName ?? meta.name} is two-handed — unequipped Shield slot.`;
        } else if (slot === "shield" && nextEquipment.weapon !== undefined) {
            const curWeapon = resolveItemMeta(nextEquipment.weapon);
            if (curWeapon.doubleHanded) {
                delete nextEquipment.weapon;
                note = `Unequipped two-handed weapon (${curWeapon.name}) to hold shield.`;
            }
        }
        setGearNote(note);
        setActiveSlot(slot);
        onChange({ ...appearance, equipment: nextEquipment });
        if (slot === "weapon" && autoSyncWeaponAnims) {
            void syncWeaponGameplay(itemId, overrideName ?? meta.name);
        }
    }, [activeSlot, appearance, autoSyncWeaponAnims, onChange, resolveItemMeta, syncWeaponGameplay]);

    const unequipSlot = useCallback((slot: NpcEquipmentSlotKey) => {
        const nextEquipment = { ...appearance.equipment };
        delete nextEquipment[slot];
        setGearNote(null);
        onChange({ ...appearance, equipment: nextEquipment });
        if (slot === "weapon" && autoSyncWeaponAnims) {
            void syncWeaponGameplay(null);
        }
    }, [appearance, autoSyncWeaponAnims, onChange, syncWeaponGameplay]);

    const applyPreset = useCallback((preset: NpcGearPreset) => {
        const next: CustomNpcAppearanceConfig = {
            ...appearance,
            equipment: { ...preset.equipment },
        };
        setGearNote(`Applied "${preset.label}" loadout.`);
        onChange(next);
        onPresetApplied?.(preset);
        if (autoSyncWeaponAnims) {
            const weaponId = preset.equipment.weapon;
            void syncWeaponGameplay(typeof weaponId === "number" ? weaponId : null);
        }
    }, [appearance, autoSyncWeaponAnims, onChange, onPresetApplied, syncWeaponGameplay]);

    const clearAllGear = useCallback(() => {
        setGearNote("Cleared all equipped gear.");
        onChange({ ...appearance, equipment: {} });
        if (autoSyncWeaponAnims) {
            void syncWeaponGameplay(null);
        }
    }, [appearance, autoSyncWeaponAnims, onChange, syncWeaponGameplay]);

    const setGender = useCallback((gender: NpcGender) => {
        if (appearance.gender === gender) return;
        // Reset kits to -1 (gender defaults) so male/female body kits stay valid while keeping all gear.
        onChange({
            ...appearance,
            gender,
            kits: [-1, -1, -1, -1, -1, -1, -1],
        });
    }, [appearance, onChange]);

    const kitsByPart = useMemo(() => {
        const out = new Map<number, number[]>();
        if (!clientReady || !client?.idkTypeLoader) return out;
        for (const part of NPC_BODY_KIT_PARTS) {
            out.set(part.part, listIdentityKitsForPart(client.idkTypeLoader, appearance.gender, part.part));
        }
        return out;
    }, [appearance.gender, client?.idkTypeLoader, clientReady]);

    const stepBodyKit = useCallback((partIndex: number, delta: -1 | 1) => {
        const list = kitsByPart.get(partIndex) ?? [];
        if (!list.length) return;
        const current = appearance.kits[partIndex] ?? -1;
        const idx = list.indexOf(current);
        const nextIdx = idx < 0
            ? (delta > 0 ? 0 : list.length - 1)
            : (idx + delta + list.length) % list.length;
        const nextKits = [...appearance.kits];
        nextKits[partIndex] = list[nextIdx];
        onChange({ ...appearance, kits: nextKits });
    }, [appearance, kitsByPart, onChange]);

    const randomizeBodyLook = useCallback(() => {
        const nextKits = appearance.kits.map((current, part) => {
            if (appearance.gender === "female" && part === 1) return -1;
            const list = kitsByPart.get(part) ?? [];
            if (!list.length) return current;
            return list[Math.floor(Math.random() * list.length)];
        });
        const nextColors = NPC_BODY_COLOR_SLOTS.map(({ index }) => {
            const palette = PLAYER_BODY_RECOLOR_TO_1[index] ?? [0];
            // Prefer natural skin tones (0..7) when randomizing skin.
            const limit = index === 4 ? Math.min(8, palette.length) : palette.length;
            return Math.floor(Math.random() * Math.max(1, limit));
        });
        onChange({ ...appearance, kits: nextKits, colors: nextColors });
    }, [appearance, kitsByPart, onChange]);

    const equippedCount = equippedSlotCount(appearance);
    const activeSlotMeta = NPC_EQUIPMENT_SLOTS.find((s) => s.key === activeSlot) ?? NPC_EQUIPMENT_SLOTS[0];
    const currentWeaponId = appearance.equipment.weapon;

    return (
        <div className="maker-stack npc-gear-builder" aria-label="Player gear and weapons builder">
            {/* Quick Starter Loadouts */}
            <section className="maker-card">
                <div className="maker-card-header">
                    <div>
                        <h3>Starter Loadouts</h3>
                        <p className="cache-editor-help">
                            Equip any OSRS or custom item onto a player-style NPC body. Animations, attack style, and dialogue chathead follow the equipped gear automatically.
                        </p>
                    </div>
                    <span className="maker-badge is-asset">{equippedCount} / {NPC_EQUIPMENT_SLOTS.length} equipped</span>
                </div>
                <div className="maker-chip-row">
                    {NPC_GEAR_PRESETS.map((preset) => (
                        <button
                            type="button"
                            key={preset.id}
                            className="cache-editor-secondary-button maker-mini-btn"
                            onClick={() => applyPreset(preset)}
                        >
                            {preset.label}
                        </button>
                    ))}
                    <button
                        type="button"
                        className="cache-editor-secondary-button maker-mini-btn"
                        onClick={randomizeBodyLook}
                        title="Randomize hair, body kits, and skin/clothing colors"
                    >
                        Randomize look
                    </button>
                    {equippedCount > 0 ? (
                        <button
                            type="button"
                            className="cache-editor-secondary-button maker-mini-btn"
                            onClick={clearAllGear}
                        >
                            Clear gear
                        </button>
                    ) : null}
                </div>
            </section>

            {/* Interactive Paper-Doll Equipment Slots + Search Picker */}
            <section className="maker-card">
                <div className="maker-card-header">
                    <div>
                        <h3>Worn Equipment &amp; Weapons</h3>
                        <p className="cache-editor-help">
                            Click any slot on the paper-doll, then pick a cache item or custom item on the right.
                        </p>
                    </div>
                    <div className="maker-effect-card-actions">
                        <label className="maker-check" title="Automatically copy stand, walk, run, attack, and block animations when equipping a weapon">
                            <input
                                type="checkbox"
                                checked={autoSyncWeaponAnims}
                                onChange={(e) => onToggleAutoSyncWeaponAnims(e.target.checked)}
                            />
                            <span>Auto-sync weapon anims</span>
                        </label>
                        {typeof currentWeaponId === "number" ? (
                            <button
                                type="button"
                                className="cache-editor-secondary-button maker-mini-btn"
                                disabled={syncingWeapon}
                                onClick={() => void syncWeaponGameplay(currentWeaponId)}
                            >
                                {syncingWeapon ? "Syncing…" : "Sync weapon anims"}
                            </button>
                        ) : null}
                    </div>
                </div>

                {gearNote ? <p className="cache-editor-help npc-gear-note">{gearNote}</p> : null}

                <div className="npc-gear-workspace">
                    {/* Left: OSRS 3×5 Paper-Doll Grid */}
                    <div className="npc-paperdoll" role="group" aria-label="NPC equipment slots">
                        {NPC_EQUIPMENT_SLOTS.map((slot) => {
                            const itemId = appearance.equipment[slot.key];
                            const hasItem = typeof itemId === "number" && itemId >= 0;
                            const meta = hasItem ? resolveItemMeta(itemId) : null;
                            const selected = activeSlot === slot.key;
                            return (
                                <div
                                    key={slot.key}
                                    className={`npc-equip-slot ${selected ? "is-selected" : ""} ${hasItem ? "is-filled" : ""}`}
                                    style={{ gridRow: slot.gridRow, gridColumn: slot.gridCol }}
                                >
                                    <button
                                        type="button"
                                        className="npc-equip-slot-btn"
                                        aria-pressed={selected}
                                        title={hasItem ? `${slot.label}: ${meta?.name} (#${itemId})` : `Select ${slot.label} slot`}
                                        onClick={() => setActiveSlot(slot.key)}
                                    >
                                        <span className="npc-equip-slot-label">{slot.shortLabel}</span>
                                        <span className="npc-equip-slot-icon">
                                            {hasItem ? (
                                                <ItemIcon
                                                    client={client}
                                                    clientReady={clientReady}
                                                    itemId={itemId}
                                                    size={32}
                                                />
                                            ) : (
                                                <span className="npc-equip-slot-empty">—</span>
                                            )}
                                        </span>
                                        <span className="npc-equip-slot-name">
                                            {hasItem ? (meta?.name ?? `#${itemId}`) : "Empty"}
                                        </span>
                                    </button>
                                    {hasItem ? (
                                        <button
                                            type="button"
                                            className="npc-equip-slot-clear"
                                            aria-label={`Unequip ${slot.label}`}
                                            title={`Unequip ${slot.label}`}
                                            onClick={() => unequipSlot(slot.key)}
                                        >
                                            ×
                                        </button>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>

                    {/* Right: Item Search & Direct ID Equip */}
                    <div className="npc-gear-picker">
                        <div className="npc-gear-picker-head">
                            <strong>Equip into {activeSlotMeta.label}</strong>
                            <span className="cache-editor-help">Wearable items auto-snap to their slot</span>
                        </div>
                        <input
                            type="search"
                            aria-label="Search gear and weapons to equip"
                            placeholder={`Search OSRS or custom items (e.g. Abyssal whip, Torva, Fire cape)…`}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />
                        <div className="npc-gear-direct-row">
                            <input
                                type="number"
                                min={0}
                                max={65534}
                                aria-label="Equip item by ID"
                                placeholder="Item ID (e.g. 4151)"
                                value={directItemId}
                                onChange={(e) => setDirectItemId(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && directItemId.trim()) {
                                        e.preventDefault();
                                        equipItem(Number(directItemId), activeSlot);
                                        setDirectItemId("");
                                    }
                                }}
                            />
                            <button
                                type="button"
                                className="cache-editor-secondary-button maker-mini-btn"
                                disabled={!directItemId.trim()}
                                onClick={() => {
                                    equipItem(Number(directItemId), activeSlot);
                                    setDirectItemId("");
                                }}
                            >
                                Equip in {activeSlotMeta.shortLabel}
                            </button>
                        </div>

                        <div className="npc-gear-results" role="listbox" aria-label="Matching items">
                            {searching && searchHits.length === 0 ? (
                                <div className="cache-editor-empty-list">Searching items…</div>
                            ) : searchHits.length === 0 ? (
                                <div className="cache-editor-empty-list">
                                    {query.trim()
                                        ? `No items match "${query.trim()}".`
                                        : "Type any weapon or armour name (or ID) to search all OSRS & custom items."}
                                </div>
                            ) : (
                                searchHits.map((hit) => {
                                    const targetSlot = hit.detectedSlot ?? activeSlot;
                                    const targetLabel = NPC_EQUIPMENT_SLOTS.find((s) => s.key === targetSlot)?.shortLabel ?? activeSlotMeta.shortLabel;
                                    const equippedHere = appearance.equipment[targetSlot] === hit.id;
                                    return (
                                        <div key={hit.id} className={`npc-gear-hit ${equippedHere ? "is-equipped" : ""}`}>
                                            <button
                                                type="button"
                                                role="option"
                                                aria-selected={equippedHere}
                                                className="npc-gear-hit-btn"
                                                onClick={() => equipItem(hit.id, targetSlot, hit.name)}
                                            >
                                                <ItemIcon
                                                    client={client}
                                                    clientReady={clientReady}
                                                    itemId={hit.id}
                                                    size={24}
                                                />
                                                <span className="npc-gear-hit-copy">
                                                    <strong>{hit.name}</strong>
                                                    <span>
                                                        #{hit.id}
                                                        {hit.custom ? " · Custom" : ""}
                                                        {hit.doubleHanded ? " · 2H" : ""}
                                                    </span>
                                                </span>
                                                <span className="maker-badge is-cache">
                                                    {equippedHere ? "Worn" : `→ ${targetLabel}`}
                                                </span>
                                            </button>
                                            {hit.detectedSlot && hit.detectedSlot !== activeSlot ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button maker-mini-btn"
                                                    title={`Force equip into ${activeSlotMeta.label} instead of ${targetLabel}`}
                                                    onClick={() => equipItem(hit.id, activeSlot, hit.name)}
                                                >
                                                    {activeSlotMeta.shortLabel}
                                                </button>
                                            ) : null}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            </section>

            {/* Character Appearance: Gender, Body Kits, & OSRS Design Colors */}
            <section className="maker-card">
                <div className="maker-card-header">
                    <div>
                        <h3>Makeover Mage &amp; Character Look</h3>
                        <p className="cache-editor-help">
                            Quick body type, kits &amp; colours — or open the full Makeover Mage studio for all 57 named hairstyles, facial hair, Thessalia clothes, pronouns &amp; Halloween skin tones.
                        </p>
                    </div>
                    <div className="maker-effect-card-actions">
                        {onOpenMakeover ? (
                            <button
                                type="button"
                                className="cache-editor-create-button maker-mini-btn"
                                onClick={onOpenMakeover}
                            >
                                Open Makeover Mage →
                            </button>
                        ) : null}
                        <div className="maker-segmented-mini" role="group" aria-label="NPC body type">
                            <button
                                type="button"
                                className={`maker-seg-btn ${appearance.gender === "male" ? "is-selected" : ""}`}
                                onClick={() => setGender("male")}
                            >
                                Male
                            </button>
                            <button
                                type="button"
                                className={`maker-seg-btn ${appearance.gender === "female" ? "is-selected" : ""}`}
                                onClick={() => setGender("female")}
                            >
                                Female
                            </button>
                        </div>
                        <button
                            type="button"
                            className="cache-editor-secondary-button maker-mini-btn"
                            onClick={() => setShowAppearance((open) => !open)}
                        >
                            {showAppearance ? "Hide" : "Show"}
                        </button>
                    </div>
                </div>

                {showAppearance ? (
                    <div className="maker-stack">
                        <div className="npc-kit-grid">
                            {NPC_BODY_KIT_PARTS.map((part) => {
                                const list = kitsByPart.get(part.part) ?? [];
                                const currentId = appearance.kits[part.part] ?? -1;
                                const pos = currentId >= 0 ? list.indexOf(currentId) : -1;
                                return (
                                    <div key={part.part} className="npc-kit-control">
                                        <span className="npc-kit-label">{part.label}</span>
                                        <div className="npc-kit-stepper">
                                            <button
                                                type="button"
                                                className="cache-editor-secondary-button maker-mini-btn"
                                                disabled={!list.length}
                                                aria-label={`Previous ${part.label}`}
                                                onClick={() => stepBodyKit(part.part, -1)}
                                            >
                                                ‹
                                            </button>
                                            <span className="npc-kit-value">
                                                {currentId < 0
                                                    ? "Default"
                                                    : (pos >= 0 ? `#${pos + 1}/${list.length}` : `Kit ${currentId}`)}
                                            </span>
                                            <button
                                                type="button"
                                                className="cache-editor-secondary-button maker-mini-btn"
                                                disabled={!list.length}
                                                aria-label={`Next ${part.label}`}
                                                onClick={() => stepBodyKit(part.part, 1)}
                                            >
                                                ›
                                            </button>
                                            {currentId >= 0 ? (
                                                <button
                                                    type="button"
                                                    className="cache-editor-secondary-button maker-mini-btn"
                                                    title="Reset to gender default"
                                                    onClick={() => {
                                                        const nextKits = [...appearance.kits];
                                                        nextKits[part.part] = -1;
                                                        onChange({ ...appearance, kits: nextKits });
                                                    }}
                                                >
                                                    Reset
                                                </button>
                                            ) : null}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="npc-color-palettes">
                            {NPC_BODY_COLOR_SLOTS.map(({ index, label }) => {
                                const palette = PLAYER_BODY_RECOLOR_TO_1[index] ?? [];
                                const selectedIndex = appearance.colors[index] ?? 0;
                                return (
                                    <div key={label} className="npc-color-row">
                                        <span className="npc-color-label">{label}</span>
                                        <div className="npc-color-swatches" role="group" aria-label={`${label} color`}>
                                            {palette.map((hsl, colorIdx) => {
                                                const hex = packedHslToHex(hsl & 0xffff);
                                                const active = selectedIndex === colorIdx;
                                                return (
                                                    <button
                                                        type="button"
                                                        key={colorIdx}
                                                        className={`npc-color-swatch ${active ? "is-selected" : ""}`}
                                                        style={{ backgroundColor: hex }}
                                                        title={`${label} #${colorIdx}`}
                                                        aria-label={`${label} color ${colorIdx}`}
                                                        aria-pressed={active}
                                                        onClick={() => {
                                                            const nextColors = [...appearance.colors];
                                                            nextColors[index] = colorIdx;
                                                            onChange({ ...appearance, colors: nextColors });
                                                        }}
                                                    />
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                ) : null}
            </section>
        </div>
    );
}
