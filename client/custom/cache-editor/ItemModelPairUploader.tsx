import { useRef, useState } from "react";
import { CustomModelRegistry } from "../items/CustomModelRegistry";
import type { ModelBytesCache } from "./AssetModelPicker";
import { type AssetRow, base64ToInt8Array, folderNameOf } from "./CacheEditorModel";
import type { ModelSlotRef } from "./MakerModel";

export type UploadedItemModelPair = {
    folder: string;
    dropPath: string;
    equipPath: string;
    dropRef: ModelSlotRef;
    equipRef: ModelSlotRef;
    dropAsset: AssetRow;
    equipAsset: AssetRow;
};

type FileLike = { name: string; webkitRelativePath?: string };

const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
});

/** Classifies a multi-file or folder selection into `drop.dat` and `equip.dat` slots. */
export function classifyItemModelPairFiles<T extends FileLike>(
    files: readonly T[],
): { drop?: T; equip?: T; folderHint?: string; unmatched: T[] } {
    let drop: T | undefined;
    let equip: T | undefined;
    let folderHint: string | undefined;
    const unmatched: T[] = [];

    for (const file of files) {
        const rel = file.webkitRelativePath;
        if (!folderHint && rel && rel.includes("/")) {
            const top = rel.split("/")[0]?.trim();
            if (top) folderHint = top;
        }
        const base = file.name.trim().toLowerCase();
        if (!base.endsWith(".dat")) continue;
        if (!drop && /(^|[-_\s])(drop|inv|inventory|ground)([-_\s.]|$)/.test(base)) {
            drop = file;
        } else if (!equip && /(^|[-_\s])(equip|worn|wear|male|female|body)([-_\s.]|$)/.test(base)) {
            equip = file;
        } else {
            unmatched.push(file);
        }
    }
    return { drop, equip, folderHint, unmatched };
}

export function suggestPairFolderName(rawName: string, folderHint?: string): string {
    const cleaned = folderNameOf(rawName || folderHint || "");
    return cleaned === "asset" ? "" : cleaned;
}

export function ItemModelPairUploader({
    authoring,
    modelCache,
    defaultName = "",
    compact = false,
    actionLabel = "Upload drop.dat + equip.dat",
    onUploaded,
    onCancel,
}: {
    authoring?: string;
    modelCache: ModelBytesCache;
    defaultName?: string;
    compact?: boolean;
    actionLabel?: string;
    onUploaded: (pair: UploadedItemModelPair) => void;
    onCancel?: () => void;
}) {
    const [modelName, setModelName] = useState(() => suggestPairFolderName(defaultName));
    const [dropFile, setDropFile] = useState<File | null>(null);
    const [equipFile, setEquipFile] = useState<File | null>(null);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);

    const dropInputRef = useRef<HTMLInputElement | null>(null);
    const equipInputRef = useRef<HTMLInputElement | null>(null);
    const bothInputRef = useRef<HTMLInputElement | null>(null);

    const handleMultiPick = (fileList: FileList | null) => {
        if (!fileList || fileList.length === 0) return;
        const picked = Array.from(fileList);
        const { drop, equip, folderHint, unmatched } = classifyItemModelPairFiles(picked);
        if (drop) setDropFile(drop);
        if (equip) setEquipFile(equip);
        if (!modelName.trim() && folderHint) {
            setModelName(suggestPairFolderName(folderHint));
        }
        setError(null);
        if (!drop && !equip) {
            setError("Could not auto-detect drop.dat and equip.dat from those file names — pick each slot below.");
        } else if (!drop || !equip) {
            const missing = !drop ? "drop.dat" : "equip.dat";
            setNote(`Matched ${drop ? "drop.dat" : "equip.dat"}; select ${missing} to complete the pair.${unmatched.length ? " (Unmatched file ignored.)" : ""}`);
        } else {
            setNote(`Matched ${drop.name} (drop) and ${equip.name} (equip).`);
        }
    };

    const submitUpload = async () => {
        if (!authoring) {
            setError("Start the server with CACHE_EDITOR_ENABLED=1 to upload models.");
            return;
        }
        if (!dropFile || !equipFile) {
            setError("Both drop.dat and equip.dat are required before uploading.");
            return;
        }
        const effectiveName = suggestPairFolderName(modelName || defaultName || dropFile.name.replace(/\.dat$/i, ""));
        if (!effectiveName) {
            setError("Enter a model set name (letters, digits, or dashes, e.g. infernal-blade).");
            return;
        }
        setUploading(true);
        setError(null);
        setNote(null);
        try {
            const [dropData, equipData] = await Promise.all([readBase64(dropFile), readBase64(equipFile)]);
            const send = async (overwrite: boolean) => {
                const response = await fetch(`${authoring}/assets/item-model-pair`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: effectiveName, dropData, equipData, overwrite }),
                });
                const answer = await response.json().catch(() => null);
                if (!response.ok) {
                    throw Object.assign(
                        new Error(answer?.error ?? `Upload failed (${response.status})`),
                        { code: answer?.code, status: response.status },
                    );
                }
                return answer;
            };

            let body;
            try {
                body = await send(false);
            } catch (failure) {
                if ((failure as { code?: string }).code !== "EXISTS"
                    || !window.confirm(`data/models/${effectiveName} already exists. Overwrite drop.dat and equip.dat?`)) {
                    throw failure;
                }
                body = await send(true);
            }

            const dropBytes = base64ToInt8Array(dropData);
            const equipBytes = base64ToInt8Array(equipData);
            modelCache.registerLibraryBytes(body.dropPath, dropBytes);
            modelCache.registerLibraryBytes(body.equipPath, equipBytes);
            if (body.dropAsset?.id) {
                modelCache.registerAssetBytes(body.dropAsset.id, dropBytes);
                try { CustomModelRegistry.register({ id: body.dropAsset.id, data: dropData }); } catch { /* ignore */ }
            }
            if (body.equipAsset?.id) {
                modelCache.registerAssetBytes(body.equipAsset.id, equipBytes);
                try { CustomModelRegistry.register({ id: body.equipAsset.id, data: equipData }); } catch { /* ignore */ }
            }

            const dropRef: ModelSlotRef = {
                source: "library",
                path: body.dropPath,
                name: body.dropAsset?.name ?? body.dropPath,
                storedId: body.dropAsset?.id ?? null,
            };
            const equipRef: ModelSlotRef = {
                source: "library",
                path: body.equipPath,
                name: body.equipAsset?.name ?? body.equipPath,
                storedId: body.equipAsset?.id ?? null,
            };

            setDropFile(null);
            setEquipFile(null);
            setModelName("");
            setNote(`Uploaded data/models/${body.folder}/ (drop.dat + equip.dat).`);
            onUploaded({
                folder: body.folder,
                dropPath: body.dropPath,
                equipPath: body.equipPath,
                dropRef,
                equipRef,
                dropAsset: body.dropAsset,
                equipAsset: body.equipAsset,
            });
        } catch (failure) {
            setError(String((failure as Error).message ?? failure));
        } finally {
            setUploading(false);
        }
    };

    const ready = Boolean(dropFile && equipFile && authoring && !uploading);

    return (
        <div className={`maker-pair-uploader ${compact ? "is-compact" : ""}`} role="region" aria-label="Upload item model pair (drop.dat and equip.dat)">
            <div className="maker-pair-uploader-head">
                <div>
                    <strong>Item model pair (<code>drop.dat</code> + <code>equip.dat</code>)</strong>
                    <span className="cache-editor-help">Both files are required and saved together under <code>server/data/models/&lt;name&gt;/</code>.</span>
                </div>
                <div className="maker-pair-uploader-head-actions">
                    <button
                        type="button"
                        className="cache-editor-secondary-button maker-mini-btn"
                        disabled={uploading}
                        title="Select both drop.dat and equip.dat in one file dialog"
                        onClick={() => bothInputRef.current?.click()}
                    >
                        Pick both files
                    </button>
                    <input
                        ref={bothInputRef}
                        type="file"
                        accept=".dat"
                        multiple
                        style={{ display: "none" }}
                        aria-label="Select both drop.dat and equip.dat"
                        onChange={(e) => { handleMultiPick(e.target.files); e.target.value = ""; }}
                    />
                    {onCancel ? (
                        <button type="button" className="cache-editor-secondary-button maker-mini-btn" onClick={onCancel}>
                            Close
                        </button>
                    ) : null}
                </div>
            </div>

            <div className="maker-pair-name-row">
                <label className="maker-field" style={{ flex: 1 }}>
                    <span>Model set folder name</span>
                    <input
                        type="text"
                        placeholder={defaultName ? suggestPairFolderName(defaultName) || "e.g. infernal-blade" : "e.g. infernal-blade"}
                        value={modelName}
                        onChange={(e) => setModelName(e.target.value)}
                    />
                </label>
            </div>

            <div className="maker-pair-slots">
                <div className={`maker-pair-slot ${dropFile ? "is-ready" : ""}`}>
                    <div className="maker-pair-slot-info">
                        <span className="maker-pair-slot-title">
                            Drop / Inventory (<code>drop.dat</code>)
                            <span className={`maker-pair-req ${dropFile ? "is-ok" : ""}`}>
                                {dropFile ? "Ready" : "Required"}
                            </span>
                        </span>
                        <span className="cache-editor-mono maker-pair-file-name">
                            {dropFile ? `${dropFile.name} (${dropFile.size} B)` : "No drop.dat selected"}
                        </span>
                    </div>
                    <button
                        type="button"
                        className="cache-editor-secondary-button maker-mini-btn"
                        disabled={uploading}
                        onClick={() => dropInputRef.current?.click()}
                    >
                        {dropFile ? "Change drop.dat" : "Choose drop.dat"}
                    </button>
                    <input
                        ref={dropInputRef}
                        type="file"
                        accept=".dat"
                        style={{ display: "none" }}
                        aria-label="Choose drop.dat model file"
                        onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            if (file) { setDropFile(file); setError(null); }
                            e.target.value = "";
                        }}
                    />
                </div>

                <div className={`maker-pair-slot ${equipFile ? "is-ready" : ""}`}>
                    <div className="maker-pair-slot-info">
                        <span className="maker-pair-slot-title">
                            Worn / Equipment (<code>equip.dat</code>)
                            <span className={`maker-pair-req ${equipFile ? "is-ok" : ""}`}>
                                {equipFile ? "Ready" : "Required"}
                            </span>
                        </span>
                        <span className="cache-editor-mono maker-pair-file-name">
                            {equipFile ? `${equipFile.name} (${equipFile.size} B)` : "No equip.dat selected"}
                        </span>
                    </div>
                    <button
                        type="button"
                        className="cache-editor-secondary-button maker-mini-btn"
                        disabled={uploading}
                        onClick={() => equipInputRef.current?.click()}
                    >
                        {equipFile ? "Change equip.dat" : "Choose equip.dat"}
                    </button>
                    <input
                        ref={equipInputRef}
                        type="file"
                        accept=".dat"
                        style={{ display: "none" }}
                        aria-label="Choose equip.dat model file"
                        onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            if (file) { setEquipFile(file); setError(null); }
                            e.target.value = "";
                        }}
                    />
                </div>
            </div>

            {error ? <div className="cache-editor-create-error" role="alert">{error}</div> : null}
            {note ? <div className="cache-editor-help">{note}</div> : null}

            <div className="maker-pair-footer">
                <span className="cache-editor-help">
                    {!dropFile && !equipFile
                        ? "Select both drop.dat and equip.dat to enable upload."
                        : !dropFile
                            ? "Still missing drop.dat."
                            : !equipFile
                                ? "Still missing equip.dat."
                                : "Both drop.dat and equip.dat selected."}
                </span>
                <button
                    type="button"
                    className="cache-editor-create-button maker-mini-btn"
                    disabled={!ready}
                    onClick={() => void submitUpload()}
                >
                    {uploading ? "Uploading…" : actionLabel}
                </button>
            </div>
        </div>
    );
}
