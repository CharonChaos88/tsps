import {
    CUSTOM_SPECIAL_PRESETS,
    MAX_CUSTOM_SPECIAL_BUFFS,
    MAX_CUSTOM_SPECIAL_CONDITIONS,
    SPECIAL_BOOST_SKILLS,
    SPECIAL_BUFF_TYPES,
    SPECIAL_CONDITION_TYPES,
    SPECIAL_DRAIN_SKILLS,
    SPECIAL_TARGET_CATEGORIES,
    type CustomSpecialAttackConfig,
    type CustomSpecialBoostSkill,
    type CustomSpecialBuff,
    type CustomSpecialBuffTrigger,
    type CustomSpecialBuffType,
    type CustomSpecialComparator,
    type CustomSpecialCondition,
    type CustomSpecialConditionMode,
    type CustomSpecialConditionType,
    type CustomSpecialDrainSkill,
    type CustomSpecialPrayerFilter,
    type CustomSpecialStyle,
    type CustomSpecialTargetCategory,
    type CustomSpecialTargetStatus,
    cloneCustomSpecial,
    createDefaultCustomSpecial,
    createDefaultSpecialBuff,
    createDefaultSpecialCondition,
    summarizeSpecialBuff,
    summarizeSpecialCondition,
} from "./CustomSpecialAttackModel";

export function SpecialAttackCustomizer({
    config,
    energy,
    templateWeaponName,
    templateFrom,
    onChange,
    onEnergyChange,
    onApplyPreset,
    onDisableCustom,
}: {
    config: CustomSpecialAttackConfig;
    energy: number;
    templateWeaponName: string | null;
    templateFrom: number;
    onChange: (next: CustomSpecialAttackConfig) => void;
    onEnergyChange: (energy: number) => void;
    onApplyPreset: (preset: { config: CustomSpecialAttackConfig; energy: number; templateFrom?: number }) => void;
    onDisableCustom: () => void;
}) {
    const isUtility = config.style === "utility";

    const updateCondition = (index: number, updater: (cur: CustomSpecialCondition) => CustomSpecialCondition) => {
        onChange({
            ...config,
            conditions: config.conditions.map((entry, idx) => (idx === index ? updater(entry) : entry)),
        });
    };

    const removeCondition = (index: number) => {
        onChange({
            ...config,
            conditions: config.conditions.filter((_, idx) => idx !== index),
        });
    };

    const addCondition = (type: CustomSpecialConditionType) => {
        if (config.conditions.length >= MAX_CUSTOM_SPECIAL_CONDITIONS) return;
        onChange({
            ...config,
            conditions: [...config.conditions, createDefaultSpecialCondition(type)],
        });
    };

    const updateBuff = (index: number, updater: (cur: CustomSpecialBuff) => CustomSpecialBuff) => {
        onChange({
            ...config,
            buffs: config.buffs.map((entry, idx) => (idx === index ? updater(entry) : entry)),
        });
    };

    const removeBuff = (index: number) => {
        onChange({
            ...config,
            buffs: config.buffs.filter((_, idx) => idx !== index),
        });
    };

    const addBuff = (type: CustomSpecialBuffType) => {
        if (config.buffs.length >= MAX_CUSTOM_SPECIAL_BUFFS) return;
        const created = createDefaultSpecialBuff(type);
        if (isUtility && created.trigger !== "on_cast") {
            created.trigger = "on_cast";
        }
        onChange({
            ...config,
            buffs: [...config.buffs, created],
        });
    };

    return (
        <div className="maker-stack">
            {/* Starter Presets */}
            <section className="maker-card">
                <div className="maker-card-header">
                    <div>
                        <h3>Custom Special Attack Builder</h3>
                        <p className="cache-editor-help">
                            Pick any weapon below as the <strong>animation &amp; graphic template</strong>, then customize hit multipliers, conditions, and buffs/effects. Applies live when saved!
                        </p>
                    </div>
                    <button
                        type="button"
                        className="cache-editor-secondary-button maker-mini-btn"
                        onClick={onDisableCustom}
                        title="Switch back to using the template weapon's stock OSRS special behavior"
                    >
                        Use stock special
                    </button>
                </div>

                <div className="maker-effect-preset-group">
                    <span className="maker-effect-group-title">Quick custom presets</span>
                    <div className="maker-effect-presets">
                        {CUSTOM_SPECIAL_PRESETS.map((preset) => (
                            <button
                                type="button"
                                key={preset.id}
                                className="cache-editor-secondary-button maker-mini-btn"
                                title={preset.hint}
                                onClick={() => onApplyPreset({
                                    config: cloneCustomSpecial(preset.config) ?? createDefaultCustomSpecial(),
                                    energy: preset.energy,
                                    templateFrom: templateFrom > 0 ? undefined : preset.defaultTemplateFrom,
                                })}
                            >
                                {preset.label}
                            </button>
                        ))}
                    </div>
                </div>
            </section>

            {/* Combat Profile & Visuals */}
            <section className="maker-card">
                <h3>Combat Profile &amp; Animation Template</h3>
                <div className="maker-grid-3">
                    <label className="maker-field">
                        <span>Special name (optional)</span>
                        <input
                            type="text"
                            maxLength={64}
                            placeholder="e.g. Infernal Cleave"
                            value={config.name ?? ""}
                            onChange={(e) => onChange({ ...config, name: e.target.value })}
                        />
                    </label>
                    <label className="maker-field">
                        <span>Style</span>
                        <select
                            aria-label="Custom special combat style"
                            value={config.style}
                            onChange={(e) => {
                                const nextStyle = e.target.value as CustomSpecialStyle;
                                onChange({
                                    ...config,
                                    style: nextStyle,
                                    hitCount: nextStyle === "utility" ? 0 : Math.max(1, config.hitCount || 1),
                                    ...(nextStyle === "utility" ? { aoe: undefined, guaranteedHit: false, ignoreProtectionPrayer: false } : {}),
                                });
                            }}
                        >
                            <option value="melee">Melee attack</option>
                            <option value="ranged">Ranged attack</option>
                            <option value="magic">Magic attack</option>
                            <option value="utility">Utility / Self-buff (instant, no swing)</option>
                        </select>
                    </label>
                    <label className="maker-field">
                        <span>Special energy cost (%)</span>
                        <input
                            type="number"
                            min={1}
                            max={100}
                            value={energy}
                            onChange={(e) => onEnergyChange(Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 50))))}
                        />
                    </label>
                </div>

                {!isUtility ? (
                    <>
                        <div className="maker-grid-3" style={{ marginTop: 8 }}>
                            <label className="maker-field">
                                <span>Hit count (1–4)</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={4}
                                    value={config.hitCount}
                                    onChange={(e) => onChange({ ...config, hitCount: Math.max(1, Math.min(4, Math.round(Number(e.target.value) || 1))) })}
                                />
                            </label>
                            <label className="maker-field">
                                <span>Accuracy multiplier (0.25–5×)</span>
                                <input
                                    type="number"
                                    min={0.25}
                                    max={5}
                                    step={0.05}
                                    value={config.accuracyMultiplier}
                                    onChange={(e) => onChange({ ...config, accuracyMultiplier: Math.max(0.25, Math.min(5, Number(e.target.value) || 1)) })}
                                />
                            </label>
                            <label className="maker-field">
                                <span>Damage multiplier (0.25–4×)</span>
                                <input
                                    type="number"
                                    min={0.25}
                                    max={4}
                                    step={0.05}
                                    value={config.damageMultiplier}
                                    onChange={(e) => onChange({ ...config, damageMultiplier: Math.max(0.25, Math.min(4, Number(e.target.value) || 1)) })}
                                />
                            </label>
                        </div>

                        <div className="maker-checks" style={{ marginTop: 8 }}>
                            <label className="maker-check">
                                <input
                                    type="checkbox"
                                    checked={Boolean(config.guaranteedHit)}
                                    onChange={(e) => onChange({ ...config, guaranteedHit: e.target.checked || undefined })}
                                />
                                <span>Guaranteed hit (cannot splash/miss)</span>
                            </label>
                            <label className="maker-check">
                                <input
                                    type="checkbox"
                                    checked={Boolean(config.ignoreProtectionPrayer)}
                                    onChange={(e) => onChange({ ...config, ignoreProtectionPrayer: e.target.checked || undefined })}
                                />
                                <span>Ignore protection prayers</span>
                            </label>
                            <label className="maker-check">
                                <input
                                    type="checkbox"
                                    checked={Boolean(config.aoe)}
                                    onChange={(e) => onChange({
                                        ...config,
                                        aoe: e.target.checked ? { radius: 1, maxTargets: 5, requiresMultiCombat: true } : undefined,
                                    })}
                                />
                                <span>AoE sweep (hit surrounding targets)</span>
                            </label>
                        </div>

                        {config.aoe ? (
                            <div className="maker-grid-3" style={{ marginTop: 8 }}>
                                <label className="maker-field">
                                    <span>AoE radius (tiles, 1–2)</span>
                                    <input
                                        type="number"
                                        min={1}
                                        max={2}
                                        value={config.aoe.radius}
                                        onChange={(e) => onChange({
                                            ...config,
                                            aoe: { ...config.aoe!, radius: Math.max(1, Math.min(2, Math.round(Number(e.target.value) || 1))) },
                                        })}
                                    />
                                </label>
                                <label className="maker-field">
                                    <span>Max targets (2–9)</span>
                                    <input
                                        type="number"
                                        min={2}
                                        max={9}
                                        value={config.aoe.maxTargets}
                                        onChange={(e) => onChange({
                                            ...config,
                                            aoe: { ...config.aoe!, maxTargets: Math.max(2, Math.min(9, Math.round(Number(e.target.value) || 5))) },
                                        })}
                                    />
                                </label>
                                <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                    <input
                                        type="checkbox"
                                        checked={config.aoe.requiresMultiCombat !== false}
                                        onChange={(e) => onChange({
                                            ...config,
                                            aoe: { ...config.aoe!, requiresMultiCombat: e.target.checked },
                                        })}
                                    />
                                    <span>Requires multi-combat</span>
                                </label>
                            </div>
                        ) : null}
                    </>
                ) : null}

                <div className="maker-grid-2" style={{ marginTop: 8 }}>
                    <label className="maker-field">
                        <span>Overhead shout (optional, e.g. Raarrrrrgggggghh!)</span>
                        <input
                            type="text"
                            maxLength={80}
                            placeholder="None"
                            value={config.shout ?? ""}
                            onChange={(e) => onChange({ ...config, shout: e.target.value })}
                        />
                    </label>
                    <label className="maker-field">
                        <span>Caster chat message (optional)</span>
                        <input
                            type="text"
                            maxLength={140}
                            placeholder="e.g. You unleash a surge of ancient power!"
                            value={config.message ?? ""}
                            onChange={(e) => onChange({ ...config, message: e.target.value })}
                        />
                    </label>
                </div>

                <div className="maker-spec-visual-overrides">
                    <span className="maker-effect-group-title">
                        Animation &amp; Graphic Overrides (leave blank/-1 to inherit from template{templateWeaponName ? `: ${templateWeaponName}` : ""})
                    </span>
                    <div className="maker-grid-4">
                        <label className="maker-field">
                            <span>Anim Seq ID (-1 = template)</span>
                            <input
                                type="number"
                                min={-1}
                                max={65534}
                                value={config.animationId ?? -1}
                                onChange={(e) => {
                                    const val = Math.round(Number(e.target.value));
                                    onChange({ ...config, animationId: Number.isInteger(val) && val >= 0 ? val : undefined });
                                }}
                            />
                        </label>
                        <label className="maker-field">
                            <span>Caster GFX (-1 = template)</span>
                            <input
                                type="number"
                                min={-1}
                                max={65534}
                                value={config.graphicId ?? -1}
                                onChange={(e) => {
                                    const val = Math.round(Number(e.target.value));
                                    onChange({ ...config, graphicId: Number.isInteger(val) && val >= 0 ? val : undefined });
                                }}
                            />
                        </label>
                        <label className="maker-field">
                            <span>Caster GFX height</span>
                            <select
                                value={config.graphicHeight ?? 100}
                                onChange={(e) => onChange({ ...config, graphicHeight: Number(e.target.value) as 0 | 50 | 100 })}
                            >
                                <option value={0}>Low (0)</option>
                                <option value={50}>Middle (50)</option>
                                <option value={100}>High (100)</option>
                            </select>
                        </label>
                        <label className="maker-field">
                            <span>Target Impact GFX (-1 = none)</span>
                            <input
                                type="number"
                                min={-1}
                                max={65534}
                                value={config.targetGraphicId ?? -1}
                                onChange={(e) => {
                                    const val = Math.round(Number(e.target.value));
                                    onChange({ ...config, targetGraphicId: Number.isInteger(val) && val >= 0 ? val : undefined });
                                }}
                            />
                        </label>
                    </div>
                </div>
            </section>

            {/* Conditions Builder */}
            <section className="maker-card">
                <div className="maker-card-header">
                    <div>
                        <h3>Conditions ({config.conditions.length}/{MAX_CUSTOM_SPECIAL_CONDITIONS})</h3>
                        <p className="cache-editor-help">
                            Use <strong>Bonus</strong> conditions to boost special damage/accuracy (and gate conditional buffs), or <strong>Require</strong> conditions to restrict when the special can activate.
                        </p>
                    </div>
                </div>

                <div className="maker-effect-presets">
                    {SPECIAL_CONDITION_TYPES.map((entry) => (
                        <button
                            type="button"
                            key={entry.type}
                            className="cache-editor-secondary-button maker-mini-btn"
                            disabled={config.conditions.length >= MAX_CUSTOM_SPECIAL_CONDITIONS}
                            onClick={() => addCondition(entry.type)}
                        >
                            + {entry.label}
                        </button>
                    ))}
                </div>

                {config.conditions.length === 0 ? (
                    <div className="cache-editor-empty-list">No conditions — special always fires at its base power.</div>
                ) : (
                    <div className="maker-effect-list">
                        {config.conditions.map((cond, idx) => (
                            <div className={`maker-effect-card ${cond.enabled === false ? "is-disabled" : ""}`} key={`cond-${idx}`}>
                                <div className="maker-effect-card-head">
                                    <div className="maker-effect-card-title">
                                        <strong>{SPECIAL_CONDITION_TYPES.find((t) => t.type === cond.type)?.label ?? cond.type}</strong>
                                        <span className="maker-effect-summary">{summarizeSpecialCondition(cond)}</span>
                                    </div>
                                    <div className="maker-effect-card-actions">
                                        <label className="maker-check">
                                            <input
                                                type="checkbox"
                                                checked={cond.enabled !== false}
                                                onChange={(e) => updateCondition(idx, (c) => ({ ...c, enabled: e.target.checked }))}
                                            />
                                            <span>Enabled</span>
                                        </label>
                                        <button
                                            type="button"
                                            className="cache-editor-recolor-remove"
                                            aria-label={`Remove condition ${idx + 1}`}
                                            onClick={() => removeCondition(idx)}
                                        >
                                            ×
                                        </button>
                                    </div>
                                </div>

                                <div className="maker-grid-3">
                                    <label className="maker-field">
                                        <span>Mode</span>
                                        <select
                                            value={cond.mode}
                                            onChange={(e) => updateCondition(idx, (c) => ({
                                                ...c,
                                                mode: e.target.value as CustomSpecialConditionMode,
                                            }))}
                                        >
                                            <option value="bonus">Bonus (extra power &amp; conditional buffs)</option>
                                            <option value="require">Require (must be met to activate)</option>
                                        </select>
                                    </label>

                                    {cond.type === "target_hp_percent" || cond.type === "self_hp_percent" || cond.type === "self_prayer_percent" ? (
                                        <>
                                            <label className="maker-field">
                                                <span>Comparison</span>
                                                <select
                                                    value={cond.comparator}
                                                    onChange={(e) => updateCondition(idx, (c) => ("comparator" in c ? { ...c, comparator: e.target.value as CustomSpecialComparator } : c))}
                                                >
                                                    <option value="below">At or below (≤)</option>
                                                    <option value="above">At or above (≥)</option>
                                                </select>
                                            </label>
                                            <label className="maker-field">
                                                <span>Threshold (%)</span>
                                                <input
                                                    type="number"
                                                    min={cond.type === "self_prayer_percent" ? 0 : 1}
                                                    max={100}
                                                    value={cond.threshold}
                                                    onChange={(e) => updateCondition(idx, (c) => ("threshold" in c ? { ...c, threshold: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) } : c))}
                                                />
                                            </label>
                                        </>
                                    ) : null}

                                    {cond.type === "target_category" ? (
                                        <>
                                            <label className="maker-field">
                                                <span>Target category</span>
                                                <select
                                                    value={cond.category}
                                                    onChange={(e) => updateCondition(idx, (c) => (c.type === "target_category" ? { ...c, category: e.target.value as CustomSpecialTargetCategory } : c))}
                                                >
                                                    {SPECIAL_TARGET_CATEGORIES.map((cat) => (
                                                        <option key={cat.value} value={cat.value}>{cat.label}</option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(cond.negate)}
                                                    onChange={(e) => updateCondition(idx, (c) => (c.type === "target_category" ? { ...c, negate: e.target.checked || undefined } : c))}
                                                />
                                                <span>Negate (NOT this type)</span>
                                            </label>
                                        </>
                                    ) : null}

                                    {cond.type === "target_status" ? (
                                        <>
                                            <label className="maker-field">
                                                <span>Status ailment</span>
                                                <select
                                                    value={cond.status}
                                                    onChange={(e) => updateCondition(idx, (c) => (c.type === "target_status" ? { ...c, status: e.target.value as CustomSpecialTargetStatus } : c))}
                                                >
                                                    <option value="poisoned">Poisoned</option>
                                                    <option value="venomed">Venomed</option>
                                                    <option value="frozen">Frozen</option>
                                                    <option value="burning">Burning</option>
                                                </select>
                                            </label>
                                            <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(cond.negate)}
                                                    onChange={(e) => updateCondition(idx, (c) => (c.type === "target_status" ? { ...c, negate: e.target.checked || undefined } : c))}
                                                />
                                                <span>Negate (NOT afflicted)</span>
                                            </label>
                                        </>
                                    ) : null}

                                    {cond.type === "target_praying" ? (
                                        <>
                                            <label className="maker-field">
                                                <span>Protection prayer</span>
                                                <select
                                                    value={cond.prayer}
                                                    onChange={(e) => updateCondition(idx, (c) => (c.type === "target_praying" ? { ...c, prayer: e.target.value as CustomSpecialPrayerFilter } : c))}
                                                >
                                                    <option value="any_protection">Any protection prayer</option>
                                                    <option value="melee">Protect from Melee</option>
                                                    <option value="ranged">Protect from Missiles</option>
                                                    <option value="magic">Protect from Magic</option>
                                                </select>
                                            </label>
                                            <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(cond.negate)}
                                                    onChange={(e) => updateCondition(idx, (c) => (c.type === "target_praying" ? { ...c, negate: e.target.checked || undefined } : c))}
                                                />
                                                <span>Negate (NOT praying)</span>
                                            </label>
                                        </>
                                    ) : null}

                                    {cond.type === "in_multi_combat" ? (
                                        <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                            <input
                                                type="checkbox"
                                                checked={Boolean(cond.negate)}
                                                onChange={(e) => updateCondition(idx, (c) => (c.type === "in_multi_combat" ? { ...c, negate: e.target.checked || undefined } : c))}
                                            />
                                            <span>Negate (Single-way only)</span>
                                        </label>
                                    ) : null}
                                </div>

                                {cond.mode === "bonus" ? (
                                    <div className="maker-grid-2">
                                        <label className="maker-field">
                                            <span>Bonus damage % (-50 to +200%)</span>
                                            <input
                                                type="number"
                                                min={-50}
                                                max={200}
                                                value={cond.bonusDamagePercent ?? 0}
                                                onChange={(e) => updateCondition(idx, (c) => ({ ...c, bonusDamagePercent: Math.round(Number(e.target.value) || 0) }))}
                                            />
                                        </label>
                                        <label className="maker-field">
                                            <span>Bonus accuracy % (-50 to +200%)</span>
                                            <input
                                                type="number"
                                                min={-50}
                                                max={200}
                                                value={cond.bonusAccuracyPercent ?? 0}
                                                onChange={(e) => updateCondition(idx, (c) => ({ ...c, bonusAccuracyPercent: Math.round(Number(e.target.value) || 0) }))}
                                            />
                                        </label>
                                    </div>
                                ) : (
                                    <label className="maker-field">
                                        <span>Custom fail message (optional)</span>
                                        <input
                                            type="text"
                                            maxLength={120}
                                            placeholder="Leave blank for automatic requirement message"
                                            value={cond.failMessage ?? ""}
                                            onChange={(e) => updateCondition(idx, (c) => ({ ...c, failMessage: e.target.value }))}
                                        />
                                    </label>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {/* Buffs & Effects Builder */}
            <section className="maker-card">
                <div className="maker-card-header">
                    <div>
                        <h3>Buffs &amp; Effects ({config.buffs.length}/{MAX_CUSTOM_SPECIAL_BUFFS})</h3>
                        <p className="cache-editor-help">
                            Stack up to {MAX_CUSTOM_SPECIAL_BUFFS} self-buffs, timed combat auras, healing, prayer restore, special refunds, target stat drains, and status effects on cast, on hit, or on kill.
                        </p>
                    </div>
                </div>

                <div className="maker-effect-preset-groups">
                    {([
                        ["buff", "Self-Buffs & Auras"],
                        ["sustain", "Sustain & Energy"],
                        ["debuff", "Debuffs, Status & Bonus Damage"],
                    ] as const).map(([groupKey, groupTitle]) => (
                        <div className="maker-effect-preset-group" key={groupKey}>
                            <span className="maker-effect-group-title">{groupTitle}</span>
                            <div className="maker-effect-presets">
                                {SPECIAL_BUFF_TYPES.filter((entry) => entry.group === groupKey).map((entry) => (
                                    <button
                                        type="button"
                                        key={entry.type}
                                        className="cache-editor-secondary-button maker-mini-btn"
                                        disabled={config.buffs.length >= MAX_CUSTOM_SPECIAL_BUFFS}
                                        onClick={() => addBuff(entry.type)}
                                    >
                                        + {entry.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>

                {config.buffs.length === 0 ? (
                    <div className="cache-editor-empty-list">No buffs or extra effects added yet.</div>
                ) : (
                    <div className="maker-effect-list">
                        {config.buffs.map((buff, idx) => (
                            <div className={`maker-effect-card ${buff.enabled === false ? "is-disabled" : ""}`} key={`buff-${idx}`}>
                                <div className="maker-effect-card-head">
                                    <div className="maker-effect-card-title">
                                        <strong>{SPECIAL_BUFF_TYPES.find((t) => t.type === buff.type)?.label ?? buff.type}</strong>
                                        <span className="maker-effect-summary">{summarizeSpecialBuff(buff)}</span>
                                    </div>
                                    <div className="maker-effect-card-actions">
                                        <label className="maker-check">
                                            <input
                                                type="checkbox"
                                                checked={buff.enabled !== false}
                                                onChange={(e) => updateBuff(idx, (b) => ({ ...b, enabled: e.target.checked }))}
                                            />
                                            <span>Enabled</span>
                                        </label>
                                        <button
                                            type="button"
                                            className="cache-editor-recolor-remove"
                                            aria-label={`Remove buff ${idx + 1}`}
                                            onClick={() => removeBuff(idx)}
                                        >
                                            ×
                                        </button>
                                    </div>
                                </div>

                                <div className="maker-grid-3">
                                    <label className="maker-field">
                                        <span>Trigger</span>
                                        <select
                                            value={buff.trigger}
                                            onChange={(e) => updateBuff(idx, (b) => ({ ...b, trigger: e.target.value as CustomSpecialBuffTrigger }))}
                                        >
                                            <option value="on_cast">On Cast (activation)</option>
                                            {!isUtility ? <option value="on_hit">On Hit (deals damage)</option> : null}
                                            {!isUtility ? <option value="on_kill">On Kill (finishing blow)</option> : null}
                                        </select>
                                    </label>
                                    <label className="maker-field">
                                        <span>Proc chance (%)</span>
                                        <input
                                            type="number"
                                            min={1}
                                            max={100}
                                            value={buff.chance}
                                            onChange={(e) => updateBuff(idx, (b) => ({ ...b, chance: Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 100))) }))}
                                        />
                                    </label>
                                    <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                        <input
                                            type="checkbox"
                                            checked={Boolean(buff.onlyWhenConditionsMet)}
                                            onChange={(e) => updateBuff(idx, (b) => ({ ...b, onlyWhenConditionsMet: e.target.checked || undefined }))}
                                        />
                                        <span>Only if bonus conditions met</span>
                                    </label>
                                </div>

                                {buff.type === "temp_combat_buff" ? (
                                    <>
                                        <div className="maker-grid-4">
                                            <label className="maker-field">
                                                <span>Duration (ticks · 50 = 30s)</span>
                                                <input
                                                    type="number"
                                                    min={5}
                                                    max={200}
                                                    value={buff.durationTicks}
                                                    onChange={(e) => updateBuff(idx, (b) => (b.type === "temp_combat_buff" ? { ...b, durationTicks: Math.max(5, Math.min(200, Math.round(Number(e.target.value) || 30))) } : b))}
                                                />
                                            </label>
                                            <label className="maker-field">
                                                <span>Damage boost (%)</span>
                                                <input
                                                    type="number"
                                                    min={-50}
                                                    max={150}
                                                    value={buff.damagePercent}
                                                    onChange={(e) => updateBuff(idx, (b) => (b.type === "temp_combat_buff" ? { ...b, damagePercent: Math.round(Number(e.target.value) || 0) } : b))}
                                                />
                                            </label>
                                            <label className="maker-field">
                                                <span>Accuracy boost (%)</span>
                                                <input
                                                    type="number"
                                                    min={-50}
                                                    max={150}
                                                    value={buff.accuracyPercent}
                                                    onChange={(e) => updateBuff(idx, (b) => (b.type === "temp_combat_buff" ? { ...b, accuracyPercent: Math.round(Number(e.target.value) || 0) } : b))}
                                                />
                                            </label>
                                            <label className="maker-field">
                                                <span>Damage reduction (0–60%)</span>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    max={60}
                                                    value={buff.damageReductionPercent}
                                                    onChange={(e) => updateBuff(idx, (b) => (b.type === "temp_combat_buff" ? { ...b, damageReductionPercent: Math.max(0, Math.min(60, Math.round(Number(e.target.value) || 0))) } : b))}
                                                />
                                            </label>
                                        </div>
                                        <label className="maker-field">
                                            <span>Optional buff chat message</span>
                                            <input
                                                type="text"
                                                maxLength={120}
                                                placeholder="Leave blank for automatic summary message"
                                                value={buff.message ?? ""}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "temp_combat_buff" ? { ...b, message: e.target.value } : b))}
                                            />
                                        </label>
                                    </>
                                ) : null}

                                {buff.type === "stat_boost" ? (
                                    <div className="maker-grid-3">
                                        <label className="maker-field">
                                            <span>Skill</span>
                                            <select
                                                value={buff.skill}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "stat_boost" ? { ...b, skill: e.target.value as CustomSpecialBoostSkill } : b))}
                                            >
                                                {SPECIAL_BOOST_SKILLS.map((opt) => (
                                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                ))}
                                            </select>
                                        </label>
                                        <label className="maker-field">
                                            <span>Flat levels (0–30)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={30}
                                                value={buff.flat}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "stat_boost" ? { ...b, flat: Math.max(0, Math.min(30, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                        <label className="maker-field">
                                            <span>% of base level (0–50%)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={50}
                                                value={buff.percent}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "stat_boost" ? { ...b, percent: Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                    </div>
                                ) : null}

                                {buff.type === "heal" ? (
                                    <div className="maker-grid-3">
                                        <label className="maker-field">
                                            <span>Flat HP healed (0–99)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={99}
                                                value={buff.flat}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "heal" ? { ...b, flat: Math.max(0, Math.min(99, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                        <label className="maker-field">
                                            <span>% of damage healed (0–100%)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={100}
                                                value={buff.damagePercent}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "heal" ? { ...b, damagePercent: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                        <label className="maker-check" style={{ alignSelf: "end", paddingBottom: 6 }}>
                                            <input
                                                type="checkbox"
                                                checked={Boolean(buff.overheal)}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "heal" ? { ...b, overheal: e.target.checked || undefined } : b))}
                                            />
                                            <span>Allow overheal (+15)</span>
                                        </label>
                                    </div>
                                ) : null}

                                {buff.type === "prayer_restore" ? (
                                    <div className="maker-grid-2">
                                        <label className="maker-field">
                                            <span>Flat Prayer points (0–99)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={99}
                                                value={buff.flat}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "prayer_restore" ? { ...b, flat: Math.max(0, Math.min(99, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                        <label className="maker-field">
                                            <span>% of damage restored (0–100%)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={100}
                                                value={buff.damagePercent}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "prayer_restore" ? { ...b, damagePercent: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                    </div>
                                ) : null}

                                {buff.type === "special_refund" ? (
                                    <label className="maker-field">
                                        <span>Special energy refunded (5–100%)</span>
                                        <input
                                            type="number"
                                            min={5}
                                            max={100}
                                            value={buff.percent}
                                            onChange={(e) => updateBuff(idx, (b) => (b.type === "special_refund" ? { ...b, percent: Math.max(5, Math.min(100, Math.round(Number(e.target.value) || 25))) } : b))}
                                        />
                                    </label>
                                ) : null}

                                {buff.type === "stat_drain" ? (
                                    <div className="maker-grid-4">
                                        <label className="maker-field">
                                            <span>Target skill</span>
                                            <select
                                                value={buff.skill}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "stat_drain" ? { ...b, skill: e.target.value as CustomSpecialDrainSkill } : b))}
                                            >
                                                {SPECIAL_DRAIN_SKILLS.map((opt) => (
                                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                                ))}
                                            </select>
                                        </label>
                                        <label className="maker-field">
                                            <span>Flat levels (0–50)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={50}
                                                value={buff.flat}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "stat_drain" ? { ...b, flat: Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                        <label className="maker-field">
                                            <span>% of current (0–50%)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={50}
                                                value={buff.percent}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "stat_drain" ? { ...b, percent: Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                        <label className="maker-field">
                                            <span>% of damage (0–100%)</span>
                                            <input
                                                type="number"
                                                min={0}
                                                max={100}
                                                value={buff.damagePercent}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "stat_drain" ? { ...b, damagePercent: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) } : b))}
                                            />
                                        </label>
                                    </div>
                                ) : null}

                                {buff.type === "poison" ? (
                                    <div className="maker-grid-2">
                                        <label className="maker-field">
                                            <span>Poison tier</span>
                                            <select
                                                value={buff.tier}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "poison" ? { ...b, tier: e.target.value as "p" | "p+" | "p++" | "custom" } : b))}
                                            >
                                                <option value="p">(p) — starts at 4</option>
                                                <option value="p+">(p+) — starts at 5</option>
                                                <option value="p++">(p++) — starts at 6</option>
                                                <option value="custom">Custom start damage</option>
                                            </select>
                                        </label>
                                        {buff.tier === "custom" ? (
                                            <label className="maker-field">
                                                <span>Start damage (1–20)</span>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={20}
                                                    value={buff.startDamage ?? 6}
                                                    onChange={(e) => updateBuff(idx, (b) => (b.type === "poison" ? { ...b, startDamage: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || 6))) } : b))}
                                                />
                                            </label>
                                        ) : null}
                                    </div>
                                ) : null}

                                {buff.type === "venom" ? (
                                    <label className="maker-field">
                                        <span>Starting venom damage (2–20)</span>
                                        <input
                                            type="number"
                                            min={2}
                                            max={20}
                                            value={buff.startDamage}
                                            onChange={(e) => updateBuff(idx, (b) => (b.type === "venom" ? { ...b, startDamage: Math.max(2, Math.min(20, Math.round(Number(e.target.value) || 6))) } : b))}
                                        />
                                    </label>
                                ) : null}

                                {buff.type === "burn" ? (
                                    <div className="maker-grid-2">
                                        <label className="maker-field">
                                            <span>Total burn damage (1–50)</span>
                                            <input
                                                type="number"
                                                min={1}
                                                max={50}
                                                value={buff.damage}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "burn" ? { ...b, damage: Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 10))) } : b))}
                                            />
                                        </label>
                                        <label className="maker-field">
                                            <span>Severity</span>
                                            <select
                                                value={buff.severity}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "burn" ? { ...b, severity: e.target.value as "normal" | "incendiary" } : b))}
                                            >
                                                <option value="normal">Normal burn</option>
                                                <option value="incendiary">Incendiary (strong)</option>
                                            </select>
                                        </label>
                                    </div>
                                ) : null}

                                {buff.type === "freeze" ? (
                                    <label className="maker-field">
                                        <span>Freeze duration (ticks · 10 = 6s, 33 = 20s)</span>
                                        <input
                                            type="number"
                                            min={1}
                                            max={50}
                                            value={buff.ticks}
                                            onChange={(e) => updateBuff(idx, (b) => (b.type === "freeze" ? { ...b, ticks: Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 10))) } : b))}
                                        />
                                    </label>
                                ) : null}

                                {buff.type === "bonus_hit" ? (
                                    <div className="maker-stack">
                                        <div className="maker-grid-3">
                                            <label className="maker-field">
                                                <span>Min damage (1–100)</span>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={100}
                                                    value={buff.minDamage}
                                                    onChange={(e) => updateBuff(idx, (b) => (b.type === "bonus_hit" ? { ...b, minDamage: Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 1))) } : b))}
                                                />
                                            </label>
                                            <label className="maker-field">
                                                <span>Max damage (1–100)</span>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={100}
                                                    value={buff.maxDamage}
                                                    onChange={(e) => updateBuff(idx, (b) => (b.type === "bonus_hit" ? { ...b, maxDamage: Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 1))) } : b))}
                                                />
                                            </label>
                                            <label className="maker-field">
                                                <span>Target GFX (-1 = none)</span>
                                                <input
                                                    type="number"
                                                    min={-1}
                                                    max={65534}
                                                    value={buff.graphicId ?? -1}
                                                    onChange={(e) => {
                                                        const val = Math.round(Number(e.target.value));
                                                        updateBuff(idx, (b) => (b.type === "bonus_hit" ? { ...b, graphicId: Number.isInteger(val) && val >= 0 ? val : undefined } : b));
                                                    }}
                                                />
                                            </label>
                                        </div>
                                        <label className="maker-field">
                                            <span>Optional chat message</span>
                                            <input
                                                type="text"
                                                maxLength={120}
                                                placeholder="e.g. A burst of energy strikes your foe!"
                                                value={buff.message ?? ""}
                                                onChange={(e) => updateBuff(idx, (b) => (b.type === "bonus_hit" ? { ...b, message: e.target.value } : b))}
                                            />
                                        </label>
                                    </div>
                                ) : null}

                                {buff.type === "prayer_disable" ? (
                                    <label className="maker-field">
                                        <span>Protection prayer lock (ticks · 8 = 4.8s)</span>
                                        <input
                                            type="number"
                                            min={1}
                                            max={50}
                                            value={buff.ticks}
                                            onChange={(e) => updateBuff(idx, (b) => (b.type === "prayer_disable" ? { ...b, ticks: Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 8))) } : b))}
                                        />
                                    </label>
                                ) : null}
                            </div>
                        ))}
                    </div>
                )}
            </section>
        </div>
    );
}
