---
name: osrs-custom-interfaces
description: Self-contained OSRS rev-242 custom IF3 interface design system, verified Archive 8 sprite & CS2 reference, copy-paste layout primitives, concept blueprints, and dual-client (Web Client + Official RuneLite) verification playbook for building authentic Jagex-grade custom interfaces.
---

# OSRS Custom Interfaces Skill (Rev-242 Dual-Client Design System)

A **100% self-contained** design system, verified sprite & CS2 reference, component kit, and verification playbook for building Jagex-grade custom IF3 interfaces (`groupId >= 30000`) that render identically on **Web Client**, **WebRTC**, and **Official RuneLite** (Archive 3 IF3 compilation).

Every sprite ID, CS2 script ID, color hex, bitmap font advance, border thickness, and parity rule in this guide is verified directly against live OSRS rev-242 cache archives (`Archive 3` Interfaces, `Archive 8` Sprites, `Archive 12` CS2).

---

## 0. Six-Step Interface Workflow

Follow this exact sequence for every custom interface — never guess coordinates, never approximate stock colors by eye, never draw icons out of rectangles, and never ship without inspecting real in-game renders.

### Step 1 — Claim a Free `GROUP_ID` & Dump the Closest Stock Jagex Window
1. Pick an unused `30xxx` group ID so it never collides with stock OSRS groups or other custom windows.
2. Before writing a single widget, inspect Jagex's closest stock rev-242 interface and CS2 scripts directly from your cache:
   - Common stock references: `12` Bank, `116` Side Settings, `134` All Settings, `149` Inventory, `161` Toplevel, `238` Trade/Offer Side Inventory, `300` Shop, `387` Worn Equipment, `465` Grand Exchange, `621` Collection Log, `712` Character Summary, `860` Skill Guide.
   - Common stock CS2 scripts: `134` riveted stone button, `227`/`228` `steelborder` frame, `715` thin inset border, `771` GE etched box, `2728` CLog tabs, `3282` equip slot, `3838`/`3839` Settings vertical tabs, `3840`/`3841`/`3846`/`3850`/`9114` Settings list & pop-up dropdowns, `7631`/`72` native scrollbars, `9494` 3D model framing.
3. When mounting a click-through overlay inside a stock interface, verify the host component's raw IF3 flags (`hidden`, `noClickThrough`, `widthMode`, `heightMode`):
   - **Bank Header Overlay:** Mount on **`12:109`** (`bankmain:popup`, `hidden=0`, `noClickThrough=0`, `488×330`) — never `12:108` (`hidden=1`).
   - **Worn Equipment Extra Slot:** Mount a `36×36` slot overlay on **`387:29`** (`wornitems:deadman_sigils`) at `(36, 4)`.
   - **Side-Panel Replacements (`190×261`):** Mount on **`161:78`** (Quest/Journal slot) or **`161:84`** (Account/Community slot).

### Step 2 — Pick Real Rev-242 Cache Sprites (NEVER Draw Icons with Rectangles)
1. Always inspect each sprite's exact native `width × height`, `subWidth × subHeight`, and `xOffset`/`yOffset` from `Archive 8` (or official `SpriteID` definitions).
2. **Mandatory 1:1 native sizing:** Every icon, glyph, checkbox, arrow, and 9-slice corner MUST be placed at its exact native pixel dimensions. WebGL smoothly downscales mismatches (hiding bugs), while Official RuneLite's CPU renderer uses nearest-neighbor pixel-dropping (garbled letters, jagged icons, clipped bevels). *(Only flat fill tiles like `297`, `1040`, `170`, `179` or 9-slice tiled edges/centers may be stretched.)*
3. **Respect `xOffset`/`yOffset` padding:** Many stock sprites have transparent padding (e.g., `172`/`173` equip connectors are `36×36` with a 6px bar at offset `15`; spellbooks `903`/`1580`/`1581`/`1708` are `33×36` with a `25×24` icon at `(4, 6)`; `1342` Lock is `29×22` with `17×21` at `xOffset=7`). Place at full native `width × height` and offset `rawX`/`rawY` to center the visible pixels.
4. Remember `TYPE_GRAPHIC` always renders **frame 0**.

### Step 3 — Offline 1:1 Mockup & Rev-242 Bitmap Font Fit Gate
- For any new window, render a quick offline 1:1 preview using real decoded `Archive 8` sprites to catch alignment, contrast, and seam issues before wiring server logic.
- **Measure every label against real rev-242 bitmap font advances (`494`/`495`/`496`)** (see Section 1) — never eyeball string widths! Assert `textWidth(font, str) <= widgetWidth` and `lineCount(font, str, widgetWidth) <= maxLines` in automated tests.

### Step 4 — Build Dual-Client IF3 Layout + Defensive Controller
- Partition `fileId`s strictly ascending inside every parent layer (`backgrounds < hover < active < foreground icons & text < hitboxes < topmost popups/backdrops`).
- Keep `max fileId <= 2047` (Official RuneLite expanded child array cap) and keep serialized interface JSON well under **`2 MB`** (WebRTC payload budget — share row pools across large tabs instead of duplicating hundreds of rows).
- Keep all per-player UI state in **`WeakMap`s**, enforce `isOpen(player)` anti-spoof guards on every click, and clear popups/drafts/input prompts on tab switch, close, and logout.

### Step 5 — Live In-Game Screenshot Verification
Offline mockups do not catch WebGPU transparency quirks, active-tab seams, stray hover tooltips, or real scrollport clipping. Always open the real interface in-game, inspect every tab/state/dropdown/scroll bottom, and compare side-by-side with the closest stock Jagex window.

### Step 6 — Automated Geometry, Unit & RuneLite Archive 3 Parity Tests
- Assert unique ascending `fileId`s (`<= 2047`), parent-before-child ordering, 1:1 sprite dimensions, rev-242 font fit, **zero overlapping text/item widgets**, and all visible widgets strictly inside frame bounds.
- Compile the layout through your Archive 3 IF3 encoder and verify byte-for-byte `decode`/`encode` round-trip parity.

---

## 1. Two Official OSRS Visual Languages

Choose **one** of Jagex's two official visual languages per window — never mix their borders or row fills inside the same panel.

### Language A — Warm Stone / GE / Hub Style
*Best for: Shops, Teleporters, Pedestal Hubs, Progression Windows, Offer/Trade Flows, Drop Viewers, Loadout Managers.*

| Token | Hex | Usage |
| :--- | :---: | :--- |
| `ORANGE` / `ORANGE_ACTIVE` | `0xff981f` / `0xffa82f` | Window titles, section headers, inactive tabs, primary labels, active CLog tab (`CS2 2728`). |
| `GOLD` / `SEL_RIM` | `0xffb83f` / `0xc8963e` | Recessed currency/stat numbers; **`0xc8963e`** refined antique-gold active selection rim (cleaner than harsh neon orange). |
| `WHITE` | `0xffffff` | Hover text (`mouseOverColor`), active selected row/pill text, crimson CTA text. |
| `PARCHMENT` / `MUTED` | `0xe8dfd0` / `0xb8afa0` | Primary body descriptions / secondary metadata, counts, empty states. |
| `GREEN` / `RED` | `0x4ee48a` / `0xf04848` | Ready/affordable/owned vs missing/destructive status badges. |
| `GE_ETCH_OUTER` / `GE_ETCH_INNER` | `0x383023` / `0x5a5245` | `CS2 771` exact 2px double-bevel etched container & horizontal/vertical dividers (**prefer neutral etched stone borders** on cards and pedestals over harsh colored outlines). |
| `TINT_DARK` / `TINT_HDR` / `OBS_CARD` | `0x1e1913` (`op: 195`) / `0x1a1510` (`op: 155–165`) / `0x201a14` | Translucent panel fill, darker header strip, and obsidian pedestal cards over `297` stone. |
| `PROGRESS_BG` / `WELL` | `0x16120d` / `0x0f0c09` | Deep recessed stat/balance wells and progress bar tracks. |
| `ROW_EVEN` / `ROW_ODD` | `0x3a3228` (`op: 210`) / `0x2b251d` (`op: 175`) | Warm zebra list rows. |
| `CRIMSON_FILL` / `CRIMSON_RIM` | `0x5c1a14` (`op: 75`) / `0x823028` | Active row/mode selection face matching Bank crimson pills (`1150..1158`). |
| `DISABLED` (Unaffordable Button) | `opacity: 150` | Calm see-through stone pill with **no hitbox** when an action/purchase is locked or unaffordable. |
| **Buttons & Top Tabs** | `1141..1149` / `1150..1158` & `2277..2282` | Bank 9-slice pills (`corner = 6`) & Collection Log `tabs_short` (`20×21` caps, 1px outer inset). |

### Language B — Stock Settings (`group 134`) Style
*Best for: Preferences, Filters, Toggle Lists, Multi-Category Config Windows, Pop-Up Dropdown Forms.*

| Token | Value | Exact Stock CS2 Source & Usage |
| :--- | :---: | :--- |
| **Window Backing** | Bare `297` stone (**NO dark brown tint box!**) | Let `CS2 227` `tradebacking` show straight through the content panel. |
| `LINE_OUTER` / `LINE_INNER` | `0x0e0e0c` / `0x474745` | `CS2 715` exact 2px hairline border (`921100` outer, `4671301` inner). |
| `BAND` (`0x000000`) | `opacity: 200` (darker) / `220` (lighter) | `CS2 3840`/`3846`/`3868`: Pure black bands inset `5px` inside the viewport. |
| `SECTION_GAP` | **`10px` bare `297` stone** | `CS2 3841`: `if (s > 0) y += 10` before every section after the first. Reset band per section: **header = `200`**, rows = `220, 200, 220...`. |
| **Text Colors** | `0xffffff` header / `0xff981f` title / `0x9f9f9f` desc | `CS2 3846`/`3868`: Section header `496` white; row title `496` orange (dimmed `0x9f9f9f`); row desc `495` `0x9f9f9f` (never tiny `494`). |
| **Riveted Stone Buttons** | `297` + `913..920` (`9×9` corners/edges) | `CS2 134` (`v2_stone_button`): header action pills & in-list buttons. |
| **Left Vertical Tabs** | Active `1004..1011` / Idle `1012..1014`+`2834..2839` | `CS2 3838`/`3839` (`4×4` pieces, `26px` tall). Active tab hides panel's left border along its span and extends `1011` **`+5px` past the border** to the band edge for zero seam! |
| **Checkboxes** | `2849`/`2850` (on) & `2847`/`2848` (dimmed) | `CS2 3846` (`18×18` native 1:1). Show `2847`/`2848` when a parent master switch is off. |
| **Pop-Up Dropdowns** | `297` box + `788`↔`773` arrow + `1040` popup | `CS2 3850`/`9114`: `1040` (`TRADEBACKING_LIGHT` `88×60`) popup, `788` down / `773` up (`16×16`), `20px` rows, `0xff981f` active vs `0x9f9f9f` idle. |

> **CRITICAL — OSRS `opacity` Is Transparency, NOT Alpha!**
> `0` = fully opaque, `75` = bold tint, `150` = calm disabled pill, `168` = ghost slot, `195–220` = subtle translucent shading over `297` stone, `228–235` = soft white hover sheen, `254` = invisible clickable hitbox, `255` = completely invisible (`actions` still clickable for click-away backdrops!).

---

### Core CS2 Scripts & Fonts

| Asset | ID | Notes |
| --- | :---: | --- |
| **`steelborder` Frame** | `CS2 227` | `postScripts: [{ scriptId: 227, args: [frameUid, "Window Title"] }]` — riveted steel border, `297` stone, `b12_full` title, `535`/`536` close `X`. |
| **Hover Show/Hide** | `CS2 69` | Stock `if_sethide(hideFlag, targetUid)`. Keep hover listeners strictly to `CS2 69` for 100% stock-client compatibility. |
| **Hover Text Color** | `CS2 45` | Auto-synthesized on RuneLite from `mouseOverColor` **ONLY if the widget has NO `onMouseOver`/`onMouseLeave` listener!** |
| **Swap Graphic** | `CS2 44` | Stock `IF_SETGRAPHIC(spriteId, widgetUid)` — swaps gameframe side-stone icons across Fixed (`548:73`), Resizable Classic (`161:68`), and Modern (`164:61`). |
| **Native Scrollbar** | `CS2 7631` / `72` | `scrollbar_setup` + `scrollbar_resize(bar, view, 0)` — native OSRS draggable thumb + wheel scrolling. |
| **3D Model Framing** | `CS2 9494` | Runtime NPC/monster 3D portrait framing inside a clipping `TYPE_LAYER`. |
| **Bitmap Fonts (`textShadowed: true`)** | `494` (`p11`), `495` (`p12`), `496` (`b12`) | `494` compact labels/badges, `495` body/tabs/descriptions, `496` bold headers/titles. **NEVER use `497` (`q8_full`)!** |

### Exact Rev-242 Bitmap Font Width & Wrapping Helper
Drop this straight into your layout builders and unit tests to guarantee zero clipped or broken-wrapped strings (ASCII `32..126`, space to `~`):

```js
const ADVANCES = Object.freeze({
  495: [3,3,5,13,8,11,11,4,4,4,9,7,4,6,3,6,8,6,8,7,7,7,8,7,8,8,3,4,6,8,6,8,13,8,7,7,7,6,6,8,7,3,7,7,6,9,8,8,7,8,7,7,5,8,7,9,7,7,7,5,6,5,8,9,4,7,7,6,7,7,6,7,7,3,6,6,3,9,7,7,7,7,5,7,5,7,7,7,7,7,7,5,3,5,11],
  496: [4,4,7,14,9,12,12,4,5,5,10,8,4,8,4,7,9,7,9,8,8,8,9,7,9,9,4,5,7,9,7,9,14,9,8,8,8,7,7,9,8,4,8,8,7,10,9,9,8,9,8,8,6,9,8,10,8,8,8,6,7,6,9,10,5,8,8,7,8,8,7,8,8,4,7,7,4,10,8,8,8,8,6,8,6,8,8,9,8,8,8,6,4,6,12],
});

const textWidth = (fontId, str) =>
  [...String(str)].reduce((w, ch) => w + (ADVANCES[fontId][ch.charCodeAt(0) - 32] ?? 0), 0);

function lineCount(fontId, str, maxW) {
  const sp = textWidth(fontId, " ");
  let lines = 1, used = 0;
  for (const word of String(str).split(" ")) {
    const ww = textWidth(fontId, word);
    if (used > 0 && used + sp + ww > maxW) { lines++; used = ww; }
    else used += (used > 0 ? sp : 0) + ww;
  }
  return lines;
}
```

### Verified Rev-242 Sprite Quick Table (100% Native 1:1 Unless Noted)

| Category | Sprite IDs | Native Size | Usage & Notes |
| --- | :--- | :---: | --- |
| **Stone Backings** | `297` (`TRADEBACKING`), `1040` (`TRADEBACKING_LIGHT`) | `88×60` (tiled) | `297` window/button backing; `1040` light pop-up dropdown menus. |
| **Bank 9-Slice Pills** | `1141..1149` (grey), `1150..1158` (crimson) | `6×6` corners | **Always `corner = 6`** (smaller corners clip the dark outer bevel). |
| **Riveted Stone Buttons** | `297` + `913..920` (`TL,TR,BL,BR,L,T,R,B`) | `9×9` corners/edges | Exact `CS2 134` riveted buttons. |
| **CLog Top Tabs (`tabs_short`)** | `2277/2278` (on), `2279/2280` (idle), `2281/2282` (hover) | `20×21` caps | Flip right cap (`flippedH: true, horizontalFlip: true`). Inset **1px** inside `geEtchedBox`. |
| **Settings Left Vertical Tabs** | Active `1004..1011` / Idle `1012..1014`+`2834..2839` | `4×4` pieces | Exact `CS2 3838`/`3839` (`26px` tall). Active tab extends `+5px` past border to band edge. |
| **Stock 860 Skill Guide Tabs** | `3524..3531` (on), `3532..3538` (hover), `3540..3546` (idle) | Exact | Stock `skill_guide_v2` left tab column (structs `3712`–`3714`). |
| **Checkboxes & Arrows** | `2849`/`2850` (on), `2847`/`2848` (dim); `788` (down), `773` (up) | `18×18` / `16×16` | Native 1:1 tick boxes & dropdown arrows. |
| **Sockets & Paperdoll (`387`)** | `170` (stone socket), `179` (crimson socket), `172`/`173` (connectors), `156..166` (slot silhouettes) | `36×36` / `32×32` | `170`→`179` is the cleanest OSRS hover socket; `172`/`173` MUST be `36px` wide/tall with `spriteTiling: true`. |
| **Spellbooks** | `903` Std, `1580` Anc, `1581` Lun, `1708` Arc | `33×36` (`sub 25×24` @ `4,6`) | Draw 1:1 `33×36` at `(tile.x - 1, tile.y - 2)` over `170`/`179`. |
| **GE Plates / Value Bar / Sort** | `1120` (`40×36`), `1123..1125` (`4×20` caps), `1050`/`1051` (`7×5`) | Exact | Use `1123..1125` standalone on open stone only (never nested inside a square header bar). |
| **Actions & Status** | `1194` Save (`16×16`), `1195` Load (`16×16`), `662` Abc (`32×32`), `1342` Lock (`29×22`), `2851` Small Lock, `1235` Trash (`29×22`), `699` Check (`17×17`), `698` Cross, `2264` Tick (`13×13`), `2519` Arrow, `1239` Alert (`25×25`), `785`/`908`/`891` Wrenches | Native 1:1 | Reserve `2264` Tick strictly for Accepted/Done states (never on unclicked CTAs). |
| **Icons (Dark-Stone Safe)** | `3476` Perks (`24×24`), `3386` Swords (`18×18`), `3222` Star (`13×13`), `3498` Coin Sack (`24×24`), `1343` Whistle (`32×32`), `1112` Hand Coins (`20×18`), `3472` Scroll (`24×24`), `1439` Globe (`22×22`), `2411`/`2410` Community/Account, `2413` Vote, `1017`/`1093` Chat/Friends, `3390` CLog, `3389` CA, `3459` Boss, `216` Skull (`25×25`), `3387`/`3388`/`836` Skills/XP/Diary, `3366` Boosts, `1685` Gift, `7054` Players (`18×18`), `776`/`835` Quest Stars | Native 1:1 | Frameless, crisp on Warm Stone. |

---

## 2. Copy-Paste Layout Primitives & Mechanics

### A. Chrome Helpers (Language A & Language B)
```js
// Language A: GE CS2 771 double-bevel etched container
function geEtchedBox(add, parent, nextId, x, y, w, h, fillOpacity = 195) {
  if (fillOpacity !== null) {
    add(nextId(), parent, box(x + 2, y + 2, w - 4, h - 4, { color: 0x1e1913, opacity: fillOpacity }));
  }
  add(nextId(), parent, box(x, y, w, h, { filled: false, color: 0x383023 }));
  add(nextId(), parent, box(x + 1, y + 1, w - 2, h - 2, { filled: false, color: 0x5a5245 }));
}

// Language B: Stock Settings CS2 715 crisp 2px hairline border (over bare 297 stone)
function settingsBorder(add, parent, nextId, x, y, w, h) {
  add(nextId(), parent, box(x, y, w, h, { filled: false, color: 0x0e0e0c }));
  add(nextId(), parent, box(x + 1, y + 1, w - 2, h - 2, { filled: false, color: 0x474745 }));
}

// Language B: Stock CS2 134 riveted stone button (297 fill + 9x9 corners 913..916 + edges 917..920)
function rivetButton(put, x, y, w, h) {
  const c = 9, tiled = { spriteTiling: true };
  put(sprite(x + 1, y + 1, w - 2, h - 2, 297, tiled));
  put(sprite(x, y, c, c, 913));
  put(sprite(x + w - c, y, c, c, 914));
  put(sprite(x, y + h - c, c, c, 915));
  put(sprite(x + w - c, y + h - c, c, c, 916));
  if (h > c * 2) {
    put(sprite(x, y + c, c, h - c * 2, 917, tiled));
    put(sprite(x + w - c, y + c, c, h - c * 2, 919, tiled));
  }
  if (w > c * 2) {
    put(sprite(x + c, y, w - c * 2, c, 918, tiled));
    put(sprite(x + c, y + h - c, w - c * 2, c, 920, tiled));
  }
}

// Language A: Bank CS2 541 notched 9-slice pill (1141..1149 grey or 1150..1158 crimson; ALWAYS corner = 6)
function nineSlicePill(put, x, y, w, h, s, c = 6) {
  const mw = Math.max(0, w - c * 2), mh = Math.max(0, h - c * 2), tiled = { spriteTiling: true };
  if (mw > 0 && mh > 0) put(sprite(x + c, y + c, mw, mh, s[4], tiled));
  if (mw > 0) { put(sprite(x + c, y, mw, c, s[1], tiled)); put(sprite(x + c, y + h - c, mw, c, s[7], tiled)); }
  if (mh > 0) { put(sprite(x, y + c, c, mh, s[3], tiled)); put(sprite(x + w - c, y + c, c, mh, s[5], tiled)); }
  put(sprite(x, y, c, c, s[0])); put(sprite(x + w - c, y, c, c, s[2]));
  put(sprite(x, y + h - c, c, c, s[6])); put(sprite(x + w - c, y + h - c, c, c, s[8]));
}
```

### B. Floating Socket-Only Pickers & Teleporters (`#170` → `#179`)
- Place a `36×36` **`#170` stone socket** directly on the Warm Stone etched well (skip bulky nested rectangle cards around every icon) and flip it via `CS2 69` hover to **`#179` crimson socket**.
- Use **dual hitboxes** (`HIT_OPEN` with `CS2 69` hover + primary action; `HIT_LOCKED` with NO hover + `Check` action) and `#2851` corner padlock for locked states, plus `#3222` corner star for favorites.
- **Close-Before-Teleport Rule:** Always close the modal **before** calling `TeleportHandler.checkReqs` / teleporting, or `player.busy()` will reject the teleport.

### C. Real Dual-Client IF3 Pop-Up Dropdowns (Settings `134` Pattern)
1. **Non-scrolling tab guard:** Assert `TAB_CONTENT_HEIGHT[tab] <= VIEW_HEIGHT` at build time so dropdown coordinates stay fixed in `PANEL` space (zero scroll drift).
2. **Closed box (`20px` tall):** Tiled `297` + `settingsBorder` + value text (`495`, `0xff981f`) + two `16×16` arrows (`788` down, `773` up hidden) + box-only hitbox (`FLAG_OP1`, `230` hover sheen).
3. **Topmost overlay layer (`fileId` strictly AFTER every row & scrollbar):**
   - Full-modal `DROPDOWN` container (`noClickThrough: true`, starts hidden) blocks all clicks behind it on both Web and RuneLite.
   - Full-modal invisible click-away `DROPDOWN_BACKDROP` (`opacity: 255`, `FLAG_OP1`).
   - Popup sub-layer auto-flipped upward if `box.y + box.height + popupHeight > VIEW_Y + VIEW_HEIGHT`: tiled **`1040`** (`TRADEBACKING_LIGHT`) + `settingsBorder` + `20px` option rows (`220`/`200` bands, `230` sheen, dual `IDLE` `0x9f9f9f` + `ACTIVE` `0xff981f` text widgets toggled via `sendInterfaceDisplayState`, `FLAG_OP1` hitbox).
4. Close the open dropdown on select, re-click, backdrop click, tab switch, header action, reopen, and logout.

### D. Runtime State Without Unsupported Packets
Custom IF3 windows cannot reliably swap sprite IDs or text colors dynamically across both clients. Use these two 100% dual-client patterns instead:
- **Show/Hide Pre-Built Variants (`sendInterfaceDisplayState` / `IfSetHide`):** Pre-build active/idle/dimmed variants (`TITLE` + `TITLE_DIM`, `EMPTY`/`TICKED`/`EMPTY_DIM`/`TICKED_DIM`, or static tab page layers) and toggle visibility.
- **Clipped Slide (`IF_SETPOSITION` / `sendInterfacePosition`):** Place progress bar fills or spin reels inside a clipping `TYPE_LAYER` and slide `(x, y)` smoothly at runtime.
- **Real 3D Item Icons (`sendItemOnInterface`):** Populate `#170` sockets with real cache item models (`itemQuantityMode: 0` for display icons, `itemQuantityMode: 2` for stacks) rather than drawing flat stand-in sprites.

### E. `512×334` Multi-Window Flows, `prefetch`, Side Inventory & Native Shop Shells
- **Full Fixed Viewport (`512×334`):** Content area `12..500 × 39..322` clears the `CS2 227`/`228` title bar cleanly and fits dense 8-column shops, 20-slot 5×4 offer grids, and 3-card Teller windows.
- **Zero-Hitch Chained Windows (`prefetch`):** Declare `prefetch: [STEP2_GROUP_ID, RESULT_GROUP_ID]` on Step 1's definition so follow-up screens open instantaneously.
- **Window-to-Window Swap Guard:** When transitioning from Modal A → Modal B (e.g. Offer → Confirm), update the player session's active `groupId` **before** calling `setInterfaceId(MODAL_B)` so the close callback fired for Modal A doesn't tear down the live session.
- **Side Inventory Offering:** Pair main modals with stock side inventory `238` (via `CS2 149`, Offer…Offer-X) or `467` (GE/Market list mode).
- **Native Shop Shell:** Mount stock shop group `300` inside a hidden `HOST` layer so native inventory `Sell` and `Buy X` work automatically, with a title-line `Noted` toggle pill (`2849`/`2850`).
- **3D Portraits & Ghost Slots:** Always wrap `TYPE_MODEL` inside a clipping `TYPE_LAYER` so 3D geometry never bleeds outside the box. For collect/store grids, layer a faded ghost item (`opacity: 168`) strictly below a clickable solid `itemSlot`.
- **Shared Row Pools:** If two tabs need large lists (50+ rows), build **one** shared row pool above both pages and repopulate it on tab switch so the serialized JSON stays well under WebRTC's `2 MB` cap.

---

## 3. Proven Layout Concept Archetypes (1:1 Visual Reference)

Every modal uses `ROOT` (`widthMode: 1, heightMode: 1`) → centered `PANEL` (`xPositionMode: 1, yPositionMode: 1, noClickThrough: true`, fitting inside `512×334`) → `FRAME` (`CS2 227`).

| Archetype | Ideal Size | Visual Language | Core Recipe & Visual Example |
| :--- | :---: | :--- | :--- |
| **1. Floating Socket Grid Teleporter / Picker** | `486×334` | Language A | `tabs_short` flush at `y 39` on `y 60` etched well, static tab pages, `36×36` `#170`→`#179` sockets via `CS2 69`, `#3222` fav stars, `#2851` locks, detached 50/50 or 3-cell footer with clipped green bar. *(See `examples/01-warm-stone-socket-teleporter.png` & `02-runic-altar-teleporter.png`)* |
| **2. 3-Column Obsidian Pedestals** | `494×316` | Language A | 3 persistent `tabs_short` tabs over ONE unified etched frame (`12, 59, 470, 247`), 3 tall pedestal pillars with real `sendItemOnInterface` reward sockets, color-coded clipped progress bars, crimson/grey Bank 9-slice CTAs, compact bottom summary/toggle strip. *(See `examples/03-obsidian-pedestals-3tab.png`)* |
| **3. Merchant Shop + Right Inspector** | `494×316` | Language A | Top banner with clipped 3D NPC chathead, title, quote, and balance; filter pills + price sort over a 4-col native scroll grid; right-hand inspector showing selected item, description, before/after balance, and crimson Buy CTA. *(See `examples/04-merchant-shop-inspector.png`)* |
| **4. Custom 2-Tab & 3-Tab Side Panels (`190×261`)** | `190×261` | Language A | Side-panel replacements on `161:78` (Quest/Summary) or `161:84` (Community/Account): open-bottom chamfered tabs, carved inward-notch plaques, clipped sliding event progress bars (`sendInterfacePosition`), `CS2 44` top stone icon sync, and grey `1141..1149` action pills. *(See `examples/05-community-account-side-panels.png` & `06-quest-tab-side-panels.png`)* |
| **5. Dual Hero Pedestals + Inline Picker** | `494×316` | Language A | Unified etched container with two symmetrical hero pedestals (progress bars, preview sockets, primary + secondary pills), plain-English tab-aware top-right badge (`"85 Points"` — never cryptic abbreviations), inline `#170`→`#179` picker sub-view, and `DISABLED = 150` unaffordable shop cards. *(See `examples/07-two-hero-pedestals.png`)* |
| **6. 3-Card Teller + Live Activity Tape** | `512×334` | Language A | Three equal-height top cards (Source Well \| Action Controls w/ quick amounts + `X` shorthand text input e.g. `4B` \| Target Well), middle color-coded live history tape (green/red tiles), and status/action footer. *(See `examples/08-teller-3card-live-tape.png`)* |
| **7. Stock Settings (`group 134`) Modal** | `500×320` | Language B | Bare `297` stone, `CS2 715` hairlines, seamless left vertical tabs (`1004..1011` active `+5px` merge), `#000000` `200`/`220` bands, `10px` bare stone section gaps, `CS2 134` riveted stone buttons (`913..920`), `2847..2850` checkboxes, and `1040` pop-up dropdowns (`788`↔`773`). |
| **8. Multi-Step Offer / Confirm + Side Inv & Paperdoll** | `512×334` / `496×330` | Language A | Step 1 (`prefetch: [STEP2, RESULT]`): twin 4×5 offer cards + center rules/mode column (active mode = crimson fill `op: 75` + `0xc8963e` gold rim + white text; CTA = bold white, no tick; `#2264` tick for Accepted only) paired with side inventory `238`. Step 2: two read-only 5×4 grids (`42×32` pitch, no scrolling) + `#1342` lock notice. Paperdoll: exact `Group 387` (`±41px` neck, `±56px` arms/legs, `36px` `172`/`173` connectors). |

---

## 4. Fifteen Critical Dual-Client & Polish Invariants

1. **Strictly Ascending `fileId` Painter Order & `<= 2047` Cap:** Official RuneLite renders sibling widgets in ascending `fileId` order (NOT array insertion order) and enforces `max fileId <= 2047`. Partition IDs: `backgrounds < hover < active < foreground < hitboxes (op: 254) < topmost dropdown backdrops (noClickThrough: true)`.
2. **Stock-Only Hover Scripts (`CS2 69` Only):** Keep `onMouseOver`/`onMouseLeave` listeners strictly to `CS2 69` (`if_sethide`) so both Web Client and RuneLite remap target UIDs cleanly.
3. **WebRTC `< 2 MB` Budget:** Share row pools across large tabs instead of duplicating 50+ rows per tab.
4. **RuneLite `mouseOverColor` vs `hoverShows` (`CS2 45` Gotcha):** RuneLite skips synthesizing `CS2 45` text color hover whenever a widget already declares `onMouseOver`/`onMouseLeave`. On text-only hover labels (like tab titles), set `mouseOverColor: 0xffffff` with **NO** `hoverShows`.
5. **Mandatory 1:1 Native Sprites:** Never scale icons, glyphs, checkboxes, arrows, or 9-slice corners (`corner = 6` on Bank `1141..1158`, `corner = 9` on riveted `913..920`, `piece = 4` on Settings tabs, `36px` on `172`/`173` connectors, `18×18` on `2847..2850`, `16×16` on `788`/`773`).
6. **Zero Synthetic Rectangle Icons & Zero Client-Only Hacks:** Never build `+`, `-`, ticks, locks, trash bins, or arrows from rectangles, and never rely on custom client renderer hacks.
7. **Pixel-Exact Tab Alignment:** Fixed `tabs_short` over `x = 12, w = 470` MUST span `x = 13..480` (`w = 468`) so outer `#5d5848` rims align 1:1 with `geEtchedBox`'s inner `#5a5245` line. Settings vertical active tabs (`1004..1011`) MUST hide the panel border behind them and extend `+5px` to the band edge.
8. **Whole-Row Scrollports & `10px` Section Gaps:** Keep `VIEW_HEIGHT % ROW_HEIGHT === 0` on fixed-height lists so bottom rows never clip mid-text; in Settings-style lists, insert `10px` bare stone before every section after the first and reset bands (`200` header → `220, 200...`).
9. **No Box-in-Box Clutter:** Never nest rounded `1123..1125` bars inside sharp etched headers, and prefer neutral etched stone borders (`0x383023` / `0x5a5245`) + floating `#170`→`#179` sockets over stacked boxes.
10. **No `borderType >= 2` for Red Alert Outlines:** Stock OSRS/RuneLite renders `borderType >= 2` as bright white `#ffffff`. Keep `borderType: 1` on item icons and use native badges (`1239`, `698`, crimson tint/rim) for alerts.
11. **OSRS Text, Menu & Stack Rules:** Never use font `497` (`q8_full`); never write `&amp;` (use plain `&`); escape literal `<`/`>` as `<lt>`/`<gt>` outside `<col=...>`/`<img=N>`; never use `"Cancel"` as a widget action string; set `itemQuantityMode: 0` on single display icons and `2` on stacks.
12. **Plain-English Labels & Clean Icon Semantics:** Write readable header badges (`"85 Points"` instead of `"C:85"`), keep unclicked CTAs tick-free, and reserve `#2264` ticks strictly for Accepted/Completed states.
13. **4-Arg Sound Effect Signature:** Play UI clicks with `(2266, 1, 0, 255)` (`soundId, loopType, delay, volume`).
14. **Controller Hygiene (`WeakMap`, Anti-Spoof, Teleport & Swap Guards):** Verify `player.getInterfaceId() === GROUP_ID` on every click; store per-player UI state in `WeakMap`s; clear popups/drafts/input prompts (`setEnteredSyntaxAction(null)`) on switch/close/logout; close modals **before** teleporting (`player.busy()`); advance session `groupId` **before** `setInterfaceId` when swapping modals.
15. **Automated Font-Fit & Zero-Overlap Geometry Tests:** Assert rev-242 `textWidth`/`lineCount` fit, every visible widget inside its parent and frame bounds, and **zero overlapping shown text or item slots** in unit tests.

---

## 5. Pre-Ship Verification Checklist

- [ ] **Unique `GROUP_ID`** with `max fileId <= 2047` and serialized JSON `< 2 MB`.
- [ ] **Single Visual Language:** Pure Language A (Warm Stone / Pedestals / `#170`→`#179` Sockets) or Language B (Stock Settings `134`) — zero synthetic rectangle icons, 1:1 native sprites, aligned tabs, whole-row scrollports.
- [ ] **Automated Layout & Controller Tests:** Ascending `fileId`s, parent-before-child, rev-242 font fit, zero text/slot overlaps, inside-bounds check, anti-spoof rejection when closed, `WeakMap` & logout cleanup.
- [ ] **Live Visual Check:** Real in-game screenshots inspected across every tab, hover/dimmed state, open dropdown, and scrolled bottom with cursor parked neutrally.
- [ ] **RuneLite Archive 3 Parity:** Byte-for-byte `If3Encoder.decode`/`encode` round-trip test passes on every widget in the group.
