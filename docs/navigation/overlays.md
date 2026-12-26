# Overlays

> Chapter of [Navigation](overview.md) §7.

## 7. Overlays — **built** (step 8)

Single layer scale declared in `navigation/overlay.ts` and CSS tokens (`scripts/lint-layers.mjs` rejects literal z-index outside shrinking `ALLOWLIST`). No scale transforms: modals rise 4 px.

| Kind | Token / z-index | Back precedence | Motion |
| --- | --- | --- | --- |
| Stack | `--layer-stack` `1` | — | — |
| Card | `--layer-card` `40` | Never owns Back | Slide + fade (`OVERLAY_MOTION.cardMs`) |
| Tooltip | `--layer-tooltip` `45` | None (no trap/dismiss) | — |
| Popover | `--layer-popover` `50` | `single` only | Fade + 4 px rise (`popoverMs`) |
| Sheet | `--layer-sheet` `60` | Owns Back | Slide from edge (`drawerMs`) |
| Sheet-owned Popover | `--layer-sheet-popover` `65` | Priority `85` (before sheet, after modal) | Fade + 4 px rise (`popoverMs`) |
| Modal | `--layer-modal` `70` | Owns Back | Fade + 4 px rise (`modalMs`) |
| Modal-owned Popover | `--layer-modal-popover` `75` | After modal, before blocking | Fade + 4 px rise (`popoverMs`) |
| Native-chrome Popover | `--layer-native-popover` `76` | Before help drawer, after blocking | Popover motion |
| `blocking` | `--layer-blocking` `80` | Outranks modal beneath | As modal |
| Entry stage | `--layer-entry-stage` `90` | None (above router) | None |

- `blocking` is the one sanctioned nesting: confirms over modals, `useAttachmentViewer(token, { blocking: true })`, and app-update decisions (keeps Help/Assistant rail below scrim).
- Desktop undecorated window controls sit at `calc(var(--layer-entry-stage) + 1)` so window remains movable/closable during waits.

### The entry stage

- Team entry waiting card ([one waiting surface](../standards/team-hosts.md#one-waiting-surface)) renders via `components/overlays/EntryStageSurface.tsx` above the router (not `useOverlay`), at `--layer-entry-stage` (90). Covered app is `inert`; owns no Back, never dismissed.
- In-app team switch opens an invisible `blocking` overlay (`layouts/admin-shell/TeamOpeningOverlay.tsx`) to trap focus, block Escape mid-switch, and restore picker focus on refusal (no Back registered; closes once `useEntryWayOut` exposes a way out).

### Every overlay leaves the page tree

- **`OverlayPortal` (`components/overlays/OverlayPortal.tsx`):** every `useOverlay` consumer portals into `.admin-overlay-root` (`display: contents`) on `document.body`, avoiding clipping/stacking traps (`main`, `.phone-navigation-viewport`, `.phone-navigation-screen`). Bidirectional check: `admin/test/overlay-portal.test.ts`.
- Focus mode mirrors `overlays-focus-mode` onto `document.body` so portalled overlays inherit monochrome surface rules.
- Sole opt-out: `active={false}` on `ChannelConversationComposePage` (Flow; travels inside phone stack on `single`, portals only on `split`).
- **`useOverlay({ id, kind, label, open, onClose, … })`** (`components/overlays/useOverlay.ts`): registers `overlay:<id>` Back owner, focus trap/restore (modal/sheet/blocking) or Escape (popover), drag-safe scrim dismiss, layer, and open/close motion (0 ms on reduced motion; state closes immediately while `mounted` stays true until exit finishes). `motionReady` disables entrance/exit motion for persistent responsive panels transitioning to wide-screen rails.
- Internals `useModalA11y` and `useOverlayDismiss` may not be imported outside `useOverlay.ts` (`admin/test/centred-modal-a11y.test.ts`).
- **Focus guard & Tab trap:** next-rAF recovery post blur/focus (cancelled on close; never steals from active control/newer overlay). Child-removal observer handles WebKit removing active field without `focusout`.
  - Follows native Tab stops incl. `contenteditable`, first `details > summary`, same-origin iframes (explicit `-1`, disabled, closed `details` excluded; protected iframes keep browser focus).
  - Modal boundary guards contain Tab after protected iframes; opaque shadow root w/ iframe exposes 1 delegated focusable host (no 2nd trap). Chat→Help focuses Help tab. Ref: [input-focus-audit.md](../testing/input-focus-audit.md).

### An overlay belongs to its layer

- `OverlayLayerProvider` (`navigation/overlay-layer.tsx`) publishes layer DOM element from `PhoneNavigationLayer` and `NestedStage` (portalled children would otherwise read underlying route layer).
- `useOverlayLayerCovered()` watches element + enclosing `[data-phone-navigation-route]` for `hidden`/`inert`. When covered:
  - `OverlayPortal` sets `.admin-overlay-slot` (`display: contents`) to `hidden` — removes from paint/focus/a11y without unmounting (state/drafts survive).
  - `useOverlay` returns `covered` and goes dormant (no Back, focus trap, Escape, or native-chrome suspension).
- `NestedStage` applies `useLayerCovered` to itself so pushed routes disable underlying stage's Back registration.
- Outside stack host, overlays are never covered. `Popover` compares slots for "press in higher overlay". Gates: `admin/test/overlay-layer.test.ts`, `pnpm --filter @nessie/admin test:e2e:overlay-layer`.
- **Conversation Details:** on `split`, `/info` routes (`splitInline`) open `ConversationDetails` as right `Sheet` whose exits all call `performRouteBack` (avoids self-targeting Back owner); section menu uses `menuLayer="modal"` (above sheet 60). On `single`, renders as pushed `/info` screen.

### Primitives & carve-outs

| Primitive | Contract |
| --- | --- |
| `Dialog` (`components/shared/Dialog.tsx`) | Modal on `useOverlay` (`blocking` optional). `dismissDisabled` dims/disables close & blocks scrim/Escape/Back. `footer` keeps header/footer fixed w/ scrolling body (keeps form assoc). Non-blocking provides `OverlayOwnerProvider` (`overlay-owner.ts`) → descendant `Popover`s default layer 75 (`blocking` announces nothing). `ConfirmDialog` adds disabled confirm + stacked phone actions |
| `Sheet` (`components/overlays/Sheet.tsx`) | `side`, 4-value `size`, full viewport on `single`, axis swipe-to-close (`sheet-swipe.ts`). Provides `OverlayOwnerProvider` (menus: layer 65 / Back 85). Replaced `MobileNavDrawer`, `AttachmentsDrawer`, `AgentDetailDrawer`, channel agent/user info drawers |
| `Popover` (`components/overlays/Popover.tsx`) | `anchorRef`/`anchorRect`, `placement`, `label`, `role` (`menu\|listbox\|dialog\|tooltip`), capture `pointerdown`, Escape. `placePopover` (`lib/popover-placement.ts`) flips/clamps 6 placements in `viewportBounds()`/container → `{ left, top, placement, maxHeight }`. Outside press closes highest & eats click (2nd tap acts; trigger toggles). `.frosted-menu-panel` (70% panel, opaque text; Create + `anchorOrigin`, account, knowledge bar). Native `<select>` uses OS |
| `OverlayCard` / `CardViewport` | Ambient (`OverlayCard.tsx`, in `ToastProvider`); top-right (`split`) / above tab bar (`single`). Calls `runOverlayTransition({ kind: 'card' })` (no Back/trap, `role="status"`), waits `whenStackSettled()`. In-call banner stays in flow; incoming ring stays `Dialog` |
| `SiteAgentGlobalRail` (Help/Chat) | Persistent `useOverlay` in `OverlayPortal` (1 DOM node across nav/resize/dismiss). Wide docked rail = card layer + popover dismiss below account/team menus. Opened from covering overlay: captures suspension lifetime (modal-owned; bg rail stays under new dialog; close restores outer owner). Native account/team/toolbar menus: `native` layer 76, focus 1st control, yield Escape to blocking |

- **Carve-outs (`useOverlay` direct; `admin/test/dialog-adopters.test.ts`):** `SessionDebugDialog` (safe-area/44 px/dvh flex), `AttachmentViewer` (scroll lock), `DocumentStreamDialog` (phone scrim), `ThoughtProcessDialog` (fixed header/footer scrolling log), `AgentScreenPanel` (full-bleed, no scrim), `UoaBillingCancellationDialog` (`admin-card`), `ChannelConversationComposePage` (Flow; `useOverlay` on `split` only).
- `CircleImageCropper` & `ExecutorRunLauncherDialog` → `Dialog`/`ConfirmDialog`; `DocumentStreamLeaveConfirm` → `Dialog blocking` (3 actions).
- **Outside `Sheet`:** reply-thread panel (CSS 3-mode breakpoint), design-assistant panel (docked in flow). `RailTooltip` stays hover hint (not `Popover`).
- Note: `flowPresentation` (`§1`) exists on registry rows; centred-panel Flow rendering on `split` is still planned (all Flows declare `screen`).

### The reply thread panel on `split`

Route `/channels/:id/threads/:threadId/replies/:rootId` pushes conversation ≥1280 px, overlays 900–1279 px, full screen below. Drag-resized width persists; `T` opens focused message thread.
- `closeThread` sets `isClosing`, waits `THREAD_PANEL_CLOSE_MS` (0 ms reduced motion), then navigates (prevents blanking root-keyed queries mid-exit).
- Animates footprint via negative `margin-inline-end` + `translateX` (never width, avoiding rewrap); row clips only during motion.
- Conversation surface `onClickCapture` closes panel (ignores clicks ending text selection); `openThread` cancels pending close on same click.

### Submenus

- Reuse `Popover` + `placePopover` (row anchor + `returnFocusRef` to disclosure button). `useOverlay` Escape closes highest-layer, most-recent popover only (leaves parent menu open, returns focus to trigger). Only an overlay claim consumes Escape (focused row `preventDefault()` cannot block dismissal).
- Gates: `navigation-overlay.test.ts`, `dialog-shell.test.ts`, `sheet.test.ts`, `place-popover.test.ts`, `popover.test.ts`, `card-viewport.test.ts`.
