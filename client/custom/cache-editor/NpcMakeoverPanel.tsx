import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchContent } from "../../network/serverConnection/contentApi";
import type { OsrsClient } from "../../game/OsrsClient";
import { PLAYER_BODY_RECOLOR_TO_1 } from "../../rs/config/player/PlayerDesignColors";
import {
    type CustomNpcAppearanceConfig,
    MAKEOVER_SKIN_COLORS,
    MAKEOVER_SKIN_PRESETS,
    type MakeoverCatalog,
    type MakeoverCategoryKey,
    NPC_BODY_COLOR_SLOTS,
    NPC_BODY_KIT_PARTS,
    NPC_PRONOUN_OPTIONS,
    type NpcGender,
    type NpcPronouns,
    equippedSlotCount,
    listIdentityKitsForPart,
    switchNpcBodyType,
} from "../npcs/CustomNpcAppearance";
import { makeoverStylesPath, packedHslToHex } from "./CacheEditorModel";

type MakeoverSection = "body" | "hair" | "facialHair" | "top" | "lower";

type ResolvedStyleOption = {
    kitId: number;
    name: string;
};

export type NpcMakeoverPanelProps = {
    appearance: CustomNpcAppearanceConfig;
    client?: OsrsClient;
    clientReady: boolean;
    contentBase?: string;
    hideGearInPreview: boolean;
    onToggleHideGear: (next: boolean) => void;
    npcView: "body" | "chathead";
    onChangeNpcView: (view: "body" | "chathead") => void;
    onChange: (next: CustomNpcAppearanceConfig) => void;
};

const MAKEOVER_SECTIONS: ReadonlyArray<{ id: MakeoverSection; label: string }> = [
    { id: "body", label: "Body & Skin" },
    { id: "hair", label: "Hair" },
    { id: "facialHair", label: "Facial Hair" },
    { id: "top", label: "Top & Sleeves" },
    { id: "lower", label: "Legs, Shoes & Wrists" },
];

export function NpcMakeoverPanel({
    appearance,
    client,
    clientReady,
    contentBase,
    hideGearInPreview,
    onToggleHideGear,
    npcView,
    onChangeNpcView,
    onChange,
}: NpcMakeoverPanelProps) {
    const [section, setSection] = useState<MakeoverSection>("body");
    const [catalog, setCatalog] = useState<MakeoverCatalog | null>(null);
    const [hairFilter, setHairFilter] = useState("");

    // Load all named Makeover / Hairdresser / Thessalia / Yrsa styles from the server cache once.
    useEffect(() => {
        if (!contentBase) return;
        let cancelled = false;
        void fetchContent(makeoverStylesPath())
            .then((body) => {
                if (!cancelled && body?.categories && typeof body.categories === "object") {
                    setCatalog(body.categories as MakeoverCatalog);
                }
            })
            .catch(() => {
                // Fall back seamlessly to local client IdkTypeLoader kit enumeration.
            });
        return () => { cancelled = true; };
    }, [contentBase]);

    const optionsForPart = useCallback((
        partIndex: number,
        category: MakeoverCategoryKey,
        gender: NpcGender = appearance.gender,
    ): ResolvedStyleOption[] => {
        const kitField = gender === "female" ? "kitB" : "kitA";
        const fromCatalog = catalog?.[category];
        const out: ResolvedStyleOption[] = [];
        const seen = new Set<number>();

        if (Array.isArray(fromCatalog) && fromCatalog.length > 0) {
            for (const entry of fromCatalog) {
                const kitId = entry[kitField];
                if (!Number.isInteger(kitId) || kitId < 0 || seen.has(kitId)) continue;
                seen.add(kitId);
                out.push({ kitId, name: entry.name || `Style #${entry.index + 1}` });
            }
        }

        // Append any cache IdentityKits not listed in the DB enum so every single valid kit is reachable.
        if (clientReady && client?.idkTypeLoader) {
            const localKits = listIdentityKitsForPart(client.idkTypeLoader, gender, partIndex);
            for (const kitId of localKits) {
                if (seen.has(kitId)) continue;
                seen.add(kitId);
                const label = gender === "female" && partIndex === 1 && kitId === 296
                    ? "Clean-shaven"
                    : `Style #${out.length + 1} (Kit ${kitId})`;
                out.push({ kitId, name: label });
            }
        }
        return out;
    }, [appearance.gender, catalog, client?.idkTypeLoader, clientReady]);

    const partOptions = useMemo(() => {
        const map = new Map<number, ResolvedStyleOption[]>();
        for (const meta of NPC_BODY_KIT_PARTS) {
            map.set(meta.part, optionsForPart(meta.part, meta.category, appearance.gender));
        }
        return map;
    }, [appearance.gender, optionsForPart]);

    const setKit = useCallback((partIndex: number, kitId: number) => {
        const nextKits = [...appearance.kits];
        nextKits[partIndex] = kitId;
        onChange({ ...appearance, kits: nextKits });
    }, [appearance, onChange]);

    const stepKit = useCallback((partIndex: number, delta: -1 | 1) => {
        const list = partOptions.get(partIndex) ?? [];
        if (!list.length) return;
        const current = appearance.kits[partIndex] ?? -1;
        const idx = list.findIndex((opt) => opt.kitId === current);
        const nextIdx = idx < 0
            ? (delta > 0 ? 0 : list.length - 1)
            : (idx + delta + list.length) % list.length;
        setKit(partIndex, list[nextIdx].kitId);
    }, [appearance.kits, partOptions, setKit]);

    const setColor = useCallback((colorIndex: number, value: number) => {
        const nextColors = [...appearance.colors];
        nextColors[colorIndex] = value;
        onChange({ ...appearance, colors: nextColors });
    }, [appearance, onChange]);

    const stepColor = useCallback((colorIndex: number, delta: -1 | 1) => {
        const palette = PLAYER_BODY_RECOLOR_TO_1[colorIndex] ?? [];
        if (!palette.length) return;
        const cur = appearance.colors[colorIndex] ?? 0;
        const next = (cur + delta + palette.length) % palette.length;
        setColor(colorIndex, next);
    }, [appearance.colors, setColor]);

    const handleBodyType = useCallback((nextGender: NpcGender) => {
        onChange(switchNpcBodyType(appearance, nextGender, catalog));
    }, [appearance, catalog, onChange]);

    const handlePronouns = useCallback((pronouns: NpcPronouns) => {
        onChange({ ...appearance, pronouns });
    }, [appearance, onChange]);

    const randomizeMakeover = useCallback(() => {
        const nextKits = NPC_BODY_KIT_PARTS.map(({ part }) => {
            const list = partOptions.get(part) ?? [];
            if (!list.length) return -1;
            // Keep clean-shaven common on Body Type B unless user picks facial hair directly.
            if (appearance.gender === "female" && part === 1) return -1;
            return list[Math.floor(Math.random() * list.length)].kitId;
        });
        const nextColors = NPC_BODY_COLOR_SLOTS.map(({ index }) => {
            const palette = PLAYER_BODY_RECOLOR_TO_1[index] ?? [0];
            const limit = index === 4 ? Math.min(8, palette.length) : palette.length;
            return Math.floor(Math.random() * Math.max(1, limit));
        });
        onChange({ ...appearance, kits: nextKits, colors: nextColors });
    }, [appearance, onChange, partOptions]);

    const resetMakeover = useCallback(() => {
        onChange({
            ...appearance,
            kits: [-1, -1, -1, -1, -1, -1, -1],
            colors: [0, 0, 0, 0, 0],
        });
    }, [appearance, onChange]);

    const currentStyleName = useCallback((partIndex: number): string => {
        const kitId = appearance.kits[partIndex] ?? -1;
        if (kitId < 0) return "Default";
        const found = (partOptions.get(partIndex) ?? []).find((opt) => opt.kitId === kitId);
        return found ? found.name : `Kit ${kitId}`;
    }, [appearance.kits, partOptions]);

    const renderPalette = (colorIndex: number, heading: string) => {
        const palette = PLAYER_BODY_RECOLOR_TO_1[colorIndex] ?? [];
        const selected = appearance.colors[colorIndex] ?? 0;
        return (
            <div className="makeover-palette-block">
                <div className="makeover-palette-head">
                    <strong>{heading}</strong>
                    <div className="makeover-stepper-mini">
                        <button type="button" className="cache-editor-secondary-button maker-mini-btn" aria-label={`Previous ${heading}`} onClick={() => stepColor(colorIndex, -1)}>‹</button>
                        <span className="cache-editor-mono">#{selected + 1}/{palette.length}</span>
                        <button type="button" className="cache-editor-secondary-button maker-mini-btn" aria-label={`Next ${heading}`} onClick={() => stepColor(colorIndex, 1)}>›</button>
                    </div>
                </div>
                <div className="npc-color-swatches" role="group" aria-label={heading}>
                    {palette.map((hsl, idx) => {
                        const hex = packedHslToHex(hsl & 0xffff);
                        const active = selected === idx;
                        return (
                            <button
                                type="button"
                                key={idx}
                                className={`npc-color-swatch ${active ? "is-selected" : ""}`}
                                style={{ backgroundColor: hex }}
                                title={`${heading} #${idx + 1} (${hex})`}
                                aria-label={`${heading} ${idx + 1}`}
                                aria-pressed={active}
                                onClick={() => setColor(colorIndex, idx)}
                            />
                        );
                    })}
                </div>
            </div>
        );
    };

    const renderStyleGrid = (partIndex: number, heading: string, filterText = "") => {
        const all = partOptions.get(partIndex) ?? [];
        const needle = filterText.trim().toLowerCase();
        const filtered = needle
            ? all.filter((opt) => opt.name.toLowerCase().includes(needle) || String(opt.kitId).includes(needle))
            : all;
        const currentId = appearance.kits[partIndex] ?? -1;
        return (
            <div className="makeover-style-block">
                <div className="makeover-palette-head">
                    <strong>{heading} ({filtered.length})</strong>
                    <div className="makeover-stepper-mini">
                        <button type="button" className="cache-editor-secondary-button maker-mini-btn" disabled={!all.length} aria-label={`Previous ${heading}`} onClick={() => stepKit(partIndex, -1)}>‹</button>
                        <span className="makeover-current-name">{currentStyleName(partIndex)}</span>
                        <button type="button" className="cache-editor-secondary-button maker-mini-btn" disabled={!all.length} aria-label={`Next ${heading}`} onClick={() => stepKit(partIndex, 1)}>›</button>
                        {currentId >= 0 ? (
                            <button type="button" className="cache-editor-secondary-button maker-mini-btn" onClick={() => setKit(partIndex, -1)}>Default</button>
                        ) : null}
                    </div>
                </div>
                {filtered.length === 0 ? (
                    <p className="cache-editor-help">No styles match &ldquo;{filterText.trim()}&rdquo;.</p>
                ) : (
                    <div className="makeover-style-grid" role="listbox" aria-label={heading}>
                        {filtered.map((opt) => {
                            const active = currentId === opt.kitId;
                            return (
                                <button
                                    type="button"
                                    key={opt.kitId}
                                    role="option"
                                    aria-selected={active}
                                    className={`makeover-style-chip ${active ? "is-selected" : ""}`}
                                    title={`${opt.name} (Kit #${opt.kitId})`}
                                    onClick={() => setKit(partIndex, opt.kitId)}
                                >
                                    <span>{opt.name}</span>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>
        );
    };

    const equippedCount = equippedSlotCount(appearance);
    const activePronouns: NpcPronouns = appearance.pronouns ?? (appearance.gender === "female" ? 1 : 0);
    const skinPalette = PLAYER_BODY_RECOLOR_TO_1[4] ?? [];
    const currentSkin = appearance.colors[4] ?? 0;

    return (
        <div className="maker-stack makeover-panel" aria-label="Makeover Mage appearance studio">
            {/* Makeover Mage Header: Body Type, Pronouns, Preview Toggles, Randomize */}
            <section className="maker-card">
                <div className="maker-card-header">
                    <div>
                        <h3>Makeover Mage Studio</h3>
                        <p className="cache-editor-help">
                            Change body type, pronouns, skin tone (including Halloween &amp; special skins), hairstyles, facial hair, and base clothing styles — just like the Makeover Mage, Hairdresser, Thessalia, and Yrsa.
                        </p>
                    </div>
                    <div className="maker-effect-card-actions">
                        <button
                            type="button"
                            className="cache-editor-secondary-button maker-mini-btn"
                            onClick={randomizeMakeover}
                        >
                            Randomize look
                        </button>
                        <button
                            type="button"
                            className="cache-editor-secondary-button maker-mini-btn"
                            onClick={resetMakeover}
                        >
                            Reset defaults
                        </button>
                    </div>
                </div>

                <div className="makeover-top-controls">
                    <div className="makeover-control-group">
                        <span className="makeover-control-label">Body Type</span>
                        <div className="maker-segmented-mini" role="group" aria-label="Makeover body type">
                            <button
                                type="button"
                                className={`maker-seg-btn ${appearance.gender === "male" ? "is-selected" : ""}`}
                                onClick={() => handleBodyType("male")}
                            >
                                Body Type A (Male)
                            </button>
                            <button
                                type="button"
                                className={`maker-seg-btn ${appearance.gender === "female" ? "is-selected" : ""}`}
                                onClick={() => handleBodyType("female")}
                            >
                                Body Type B (Female)
                            </button>
                        </div>
                    </div>

                    <div className="makeover-control-group">
                        <span className="makeover-control-label">Pronouns</span>
                        <div className="maker-segmented-mini" role="group" aria-label="NPC pronouns">
                            {NPC_PRONOUN_OPTIONS.map((opt) => (
                                <button
                                    type="button"
                                    key={opt.value}
                                    className={`maker-seg-btn ${activePronouns === opt.value ? "is-selected" : ""}`}
                                    onClick={() => handlePronouns(opt.value)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="makeover-control-group">
                        <span className="makeover-control-label">Preview</span>
                        <div className="maker-effect-card-actions">
                            {equippedCount > 0 ? (
                                <label className="maker-check" title="Temporarily hide equipped armour & weapons in the 3D preview so you can see hair, face, skin, and base clothes clearly">
                                    <input
                                        type="checkbox"
                                        checked={hideGearInPreview}
                                        onChange={(e) => onToggleHideGear(e.target.checked)}
                                    />
                                    <span>Hide gear in preview ({equippedCount})</span>
                                </label>
                            ) : null}
                            <button
                                type="button"
                                className={`cache-editor-secondary-button maker-mini-btn ${npcView === "chathead" ? "is-selected" : ""}`}
                                onClick={() => onChangeNpcView(npcView === "chathead" ? "body" : "chathead")}
                            >
                                {npcView === "chathead" ? "Show full body" : "Zoom face (chathead)"}
                            </button>
                        </div>
                    </div>
                </div>

                {/* Category Sub-Tabs (Makeover Interface 516 + 679) */}
                <div className="makeover-section-tabs" role="tablist" aria-label="Makeover categories">
                    {MAKEOVER_SECTIONS.map((tab) => (
                        <button
                            type="button"
                            role="tab"
                            key={tab.id}
                            aria-selected={section === tab.id}
                            className={`makeover-section-tab ${section === tab.id ? "is-selected" : ""}`}
                            onClick={() => setSection(tab.id)}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>
            </section>

            {/* BODY & SKIN TAB */}
            {section === "body" ? (
                <div className="maker-stack">
                    <section className="maker-card">
                        <div className="maker-card-header">
                            <div>
                                <h3>Skin Colour</h3>
                                <p className="cache-editor-help">
                                    All 13 Makeover Mage skin colours — including Zombie Green, Shadow Black, Ghost White, Frost Blue, and Royal Purple.
                                </p>
                            </div>
                            <span className="maker-badge is-asset">
                                {MAKEOVER_SKIN_COLORS[currentSkin]?.label ?? `Skin #${currentSkin + 1}`}
                            </span>
                        </div>

                        <div className="makeover-skin-grid" role="group" aria-label="Skin colours">
                            {MAKEOVER_SKIN_COLORS.map((skin) => {
                                const hsl = skinPalette[skin.index] ?? 4550;
                                const hex = packedHslToHex(hsl & 0xffff);
                                const active = currentSkin === skin.index;
                                return (
                                    <button
                                        type="button"
                                        key={skin.index}
                                        className={`makeover-skin-tile ${active ? "is-selected" : ""} ${skin.special ? "is-special" : ""}`}
                                        aria-pressed={active}
                                        onClick={() => setColor(4, skin.index)}
                                    >
                                        <span className="makeover-skin-dot" style={{ backgroundColor: hex }} />
                                        <span className="makeover-skin-name">{skin.label}</span>
                                    </button>
                                );
                            })}
                        </div>

                        <div className="makeover-themes-row">
                            <span className="makeover-control-label">Quick Makeover Themes:</span>
                            <div className="maker-chip-row">
                                {MAKEOVER_SKIN_PRESETS.map((theme) => (
                                    <button
                                        type="button"
                                        key={theme.id}
                                        className="cache-editor-secondary-button maker-mini-btn"
                                        onClick={() => {
                                            const nextColors = [...appearance.colors];
                                            nextColors[4] = theme.skinColor;
                                            if (theme.hairColor !== undefined) nextColors[0] = theme.hairColor;
                                            if (theme.torsoColor !== undefined) nextColors[1] = theme.torsoColor;
                                            if (theme.legsColor !== undefined) nextColors[2] = theme.legsColor;
                                            if (theme.feetColor !== undefined) nextColors[3] = theme.feetColor;
                                            onChange({ ...appearance, colors: nextColors });
                                        }}
                                    >
                                        {theme.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </section>

                    <section className="maker-card">
                        <div className="maker-card-header">
                            <div>
                                <h3>Quick Part &amp; Colour Steppers</h3>
                                <p className="cache-editor-help">
                                    Cycle every Makeover Mage body part and colour directly, or open any category tab above to browse the full named catalogue.
                                </p>
                            </div>
                        </div>
                        <div className="npc-kit-grid">
                            {NPC_BODY_KIT_PARTS.map((meta) => {
                                const list = partOptions.get(meta.part) ?? [];
                                return (
                                    <div key={meta.part} className="npc-kit-control">
                                        <span className="npc-kit-label">{meta.label}</span>
                                        <div className="npc-kit-stepper">
                                            <button
                                                type="button"
                                                className="cache-editor-secondary-button maker-mini-btn"
                                                disabled={!list.length}
                                                aria-label={`Previous ${meta.label}`}
                                                onClick={() => stepKit(meta.part, -1)}
                                            >
                                                ‹
                                            </button>
                                            <span className="npc-kit-value" title={currentStyleName(meta.part)}>
                                                {currentStyleName(meta.part)}
                                            </span>
                                            <button
                                                type="button"
                                                className="cache-editor-secondary-button maker-mini-btn"
                                                disabled={!list.length}
                                                aria-label={`Next ${meta.label}`}
                                                onClick={() => stepKit(meta.part, 1)}
                                            >
                                                ›
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                </div>
            ) : null}

            {/* HAIR TAB */}
            {section === "hair" ? (
                <section className="maker-card">
                    <div className="maker-stack">
                        <input
                            type="search"
                            aria-label="Filter hairstyles by name"
                            placeholder="Filter hairstyles (e.g. Afro, Mohawk, Bald, Braids, Long, Spiky)…"
                            value={hairFilter}
                            onChange={(e) => setHairFilter(e.target.value)}
                        />
                        {renderStyleGrid(0, "Hairstyles", hairFilter)}
                        {renderPalette(0, "Hair Colour")}
                    </div>
                </section>
            ) : null}

            {/* FACIAL HAIR TAB */}
            {section === "facialHair" ? (
                <section className="maker-card">
                    <div className="maker-stack">
                        {renderStyleGrid(1, "Facial Hair & Beard Styles")}
                        {renderPalette(0, "Hair / Beard Colour")}
                    </div>
                </section>
            ) : null}

            {/* TOP & SLEEVES TAB */}
            {section === "top" ? (
                <section className="maker-card">
                    <div className="maker-stack">
                        {renderStyleGrid(2, "Top / Torso Styles")}
                        {renderStyleGrid(3, "Sleeve / Arm Styles")}
                        {renderPalette(1, "Top & Sleeve Colour")}
                    </div>
                </section>
            ) : null}

            {/* LEGS, SHOES & WRISTWEAR TAB */}
            {section === "lower" ? (
                <div className="maker-stack">
                    <section className="maker-card">
                        <div className="maker-stack">
                            {renderStyleGrid(5, "Legging Styles")}
                            {renderPalette(2, "Leg Colour")}
                        </div>
                    </section>
                    <section className="maker-card">
                        <div className="maker-stack">
                            {renderStyleGrid(6, "Shoe Styles")}
                            {renderPalette(3, "Shoe Colour")}
                            {renderStyleGrid(4, "Wristwear / Hand Styles")}
                        </div>
                    </section>
                </div>
            ) : null}
        </div>
    );
}
