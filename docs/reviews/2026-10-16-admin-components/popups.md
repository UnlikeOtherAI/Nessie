# Admin popup component audit

Audit date: 2026-10-16. Scope: `admin/src` dialogs, modal and sheet shells, anchored popovers, menus, pickers, tooltips, confirmations, notices and transient feedback. This is a source audit; no runtime code or bundle was changed.

## Finding

The admin already has a coherent overlay system: `Dialog` and `ConfirmDialog` for modal decisions, `Sheet` for edge panels, `Popover` for anchored surfaces, `ContextMenu` as a responsive composition of Popover and Sheet, and `OverlayCard`/`CardViewport` for toast feedback. These share `useOverlay`, `OverlayPortal`, navigation Back ownership, focus behavior, layering and motion. The highest-value work is finishing adoption and keeping feature-only content out of always-loaded shell modules, not creating another popup abstraction.

The clearest remaining shell-level duplicate is `NativeSearchOverlay`. It is the single entry in the `BESPOKE_DIALOG_ALLOWLIST` in `admin/test/navigation-gates.test.ts:105-107`; it renders a `role="dialog"` panel and backdrop directly in `admin/src/layouts/admin-shell/NativeSearchOverlay.tsx:60-75`. Convert its shell to `Dialog` or `useOverlay` while preserving the native event bridge, route-change dismissal, search focus behavior and iPad inset. This is a maintainability and behavioral-consistency gain. Its size or bundle effect is unmeasured.

## Shared families and adoption

| Family | Shared home | Current adoption and boundaries |
| --- | --- | --- |
| Modal dialogs | `admin/src/components/shared/Dialog.tsx:154-207` | Feature dialogs use the shared shell; it delegates portal, layer, Back, focus, dismissal and motion to `useOverlay`. Its `size`, `blocking`, `footer`, `initialFocusRef` and `dismissDisabled` props represent meaningful geometry and flow differences. Do not replace these with one-size markup. |
| Confirmation | `admin/src/components/shared/ConfirmDialog.tsx:1-90` | Builds on Dialog with cancel/confirm semantics. Use for a binary decision. Keep multi-action decisions such as `DocumentStreamLeaveConfirm` on `Dialog blocking`, as documented in `docs/navigation/overlays.md`. |
| Edge panels | `admin/src/components/overlays/Sheet.tsx:1-225` | One shell for drawers and phone bottom sheets. Its side, size, single-layout behavior and swipe dismissal are supported variants. `MobileNavDrawer`, `AttachmentsDrawer`, `AgentDetailDrawer`, channel info drawers and `ConversationDetails` are named adopters in `docs/navigation/overlays.md`. |
| Anchored surfaces | `admin/src/components/overlays/Popover.tsx:1-240` and `placePopover.ts` | Shared flip/clamp placement plus outside press and overlay handling. Used by shell menus, alerts, emoji/status/color pickers, people/assignee pickers, comboboxes, spreadsheet controls, reaction details and editor suggestions. Roles (`menu`, `listbox`, `dialog`, `tooltip`) are semantic variants, not a reason to fork positioning. |
| Context menus | `admin/src/components/overlays/ContextMenu.tsx:143-165`, responsive rendering at `418-434` | Composes Popover on `split` and Sheet on `single`; owns menu keyboard/focus patterns, item models and submenu navigation. Right-click, row actions and touch menus are one family. Do not migrate these into a separate menu shell. |
| Toasts and transient notices | `admin/src/providers/ToastProvider.tsx`, `admin/src/components/overlays/OverlayCard.tsx`, `CardViewport` | Toasts use the ambient Card kind, which deliberately avoids Back, focus trapping and modal semantics. In-call banners and blocking incoming-call decisions have different jobs and should stay distinct. |
| Tooltips and hover hints | `admin/src/layouts/admin-shell/RailTooltip.tsx`, `admin/src/components/primitives/HoverHint.tsx` | RailTooltip is a non-dismissible hover hint; HoverHint is a button that supports mouse, touch and keyboard. They are not Popovers with a menu-like interaction contract, but the repeated “small explanation attached to a mark” pattern merits an adoption review. |
| Selection controls | `PersonPicker`, `AssigneePicker`, `StatusEmojiPicker`, `ColorSwatchPicker`, `TaskTypeMenu`, `TicketSearchPicker`, `ModelCombobox`, and other feature pickers | Most render their content inside Popover or ContextMenu. Keep data-specific filtering, selection and empty states in the feature component; reuse the shell and placement behavior. The UI design skill says people selection should use `RecipientBar` where the job is addressing a message. |

The navigation contract in `docs/navigation/overlays.md` §7 is the authoritative behavior guide: all overlays leave the page tree through `OverlayPortal`; `useOverlay` composes Back and focus rules; layer order is centralized; a modal-owned Popover must sit above its owner; and a toast remains an ambient card. `docs/standards/design-system.md` has the dialog-shell rule at lines 458-460 and documents related picker and content-system decisions.

## Bespoke surfaces and recommendations

### Convert or explicitly review

- **`NativeSearchOverlay`** — only current navigation-gates exception. Adopt the shared modal mechanics while preserving native bridge messages, route dismissal and native-specific panel placement. Entry point: the shell's native search event and search control. The allowlist self-check at `admin/test/navigation-gates.test.ts:142-149` ensures the entry cannot become stale.
- **`RailTooltip` and the remaining hand-written hint callers** — `HoverHint.tsx:14-23` records five predecessors (`AppIconBadge`, `ReactionPills`, `UserStatusEmoji`, `RailTooltip`, `GroupDmSidebarLabel`). Current imports also show adopters in apps, the agent-store trust mark, voice-call messages and the comms dashboard (`rg -n 'HoverHint' admin/src -g '*.tsx'`). The component comment's two-app-callsite count is stale. Inventory the remaining predecessor patterns before migrating: preserve whether the mark remains independently clickable, touch behavior, alignment at the rail edge, and portal/stacking constraints. This is a small shared-control adoption opportunity, not a Dialog/Popover migration.
- **`HelpRail` mobile drawer branch** — `admin/src/components/shared/HelpRail.tsx:163-180` draws its own fixed sheet-like backdrop and close panel. The desktop rail is docked and intentionally remains in layout; only the mobile overlay branch looks like a Sheet. Review whether a `Sheet` presentation can preserve the rail's push/drawer modes, persisted open state, heading relationships and wide-screen layout. Do not replace the full responsive rail with a modal.

### Keep as semantic or geometry-specific variants

The following direct `useOverlay` implementations are intentional in `docs/navigation/overlays.md` §7 and should not be forced into a generic centered Dialog without a separate behavior review:

- `SessionDebugDialog` (`components/shared/SessionDebugDialog.tsx:90-132`) — safe-area-aware, phone-tuned full-height scrolling content and large close target.
- `AttachmentViewer` (`components/shared/AttachmentViewer.tsx:65-130`) — full-size media viewer locks page scroll; it can be a blocking child opened from another modal.
- `DocumentStreamDialog` (`components/features/channels/DocumentStreamDialog.tsx:72-146`) — phone mode is a full-screen page-like surface; desktop mode is a centered dialog.
- `ThoughtProcessDialog` (`components/features/channels/ThoughtProcessDialog.tsx:68-148`) — fixed header/footer around a scrolling log and can host the blocking attachment viewer.
- `AgentScreenPanel` (`components/features/browser-cloud/AgentScreenPanel.tsx:161-213`) — full-viewport takeover without a dismissible scrim.
- `UoaBillingCancellationDialog` (`components/features/billing/UoaBillingCancellationDialog.tsx:75-118`) — uses an established billing card panel family.
- `ChannelConversationComposePage` (`pages/ChannelConversationComposePage.tsx:142-324`) — a Flow that is a full screen on `single` and a centered dialog on `split`; overlay behavior is registered only in the latter case.
- `SidePanelShell` (`components/shared/SidePanelShell.tsx:168-210`) — a route-backed thread panel that pushes the conversation at wide widths, overlays it in the 900–1279px band and becomes full screen on phones. The CSS-band behavior, resizing and route choreography are not a Sheet variant; it is governed by `docs/navigation/overlays.md`'s thread-panel section.
- `DropZoneOverlay` (`components/shared/DropZoneOverlay.tsx:57`) — pointer-transparent drag feedback inside an active drop target; it is not a dialog or notice card.
- `MentionSuggestionList` (`components/shared/MentionSuggestionList.tsx:21`) — inline editor completion anchored to a caret; it does not own a separate user-facing overlay lifecycle.
- `ExternalAuthNotice` (`components/overlays/ExternalAuthNotice.tsx:4`) — short-lived in-flow notice; review only if its interaction or accessibility semantics change.

`NativeSearchOverlay` is different: it is a real modal, carries no direct `useOverlay` call and is expressly tracked by the navigation gate. A source scan also found other direct `role="dialog"` implementations using `useOverlay`; these are not gate violations. `admin/test/navigation-gates.test.ts:109-148` is a source-level guard, not evidence that every visual popup shape has the same semantics.

## Bundle-size and loading review

This audit did not run an admin build or collect bundle/chunk reports, so it makes no byte or download-time claims. Shared runtime mechanics can reduce duplicated source and drift without reducing the bundle: importing one shared primitive from several route chunks can also move its code into common output, depending on the bundler graph.

The router already uses `React.lazy` in `admin/src/router-lazy-pages.ts` for feature pages. Keep large feature-only dialog contents behind their owning lazy route/page boundary. For candidates such as the full spreadsheet import/history flows, media previews, agent-store publish/review flows and CRM dialogs, inspect the emitted chunk graph before recommending further splitting. A component rendered only after a click is not automatically lazy-loaded: if its module is statically imported by a route, its code can still enter that route's initial chunk. Conversely, a route-lazy dialog can already be deferred with its page. The useful next evidence is a bundle analyzer or Vite/Rollup chunk report with and without a targeted dynamic import, plus the route's initial/requested chunk sizes; no such measurement is recorded here.

One source-level loading hotspot worth checking is `admin/src/layouts/AdminShellLayout.tsx:42,427`, which mounts `NativeSearchOverlay` for the native split shell and whose module imports `TopBarSearch`; however, search may be intentionally kept warm for a system-level native entry. Measure startup chunks and first-open latency before moving it to dynamic import. `ToastProvider` and the shared overlay primitives are shell-level infrastructure and are expected to stay eager.

## Coverage and reproduction

The inventory includes both popup-shaped filenames and inline shells, so filename searching alone is not a complete count. The commands below reproduce the source inventory and the current shared-shell adoption counts. Counts are matching source lines, not unique popup instances; a line can contain more than one callsite.

```powershell
# Popup-shaped source filenames (broad discovery list; includes helpers and models).
rg --files admin/src | rg -i '(dialog|modal|sheet|popover|menu|picker|tooltip|toast|alert|confirm|prompt|dropdown)' | Measure-Object -Line

# Shared shell callsites (line count; see the matching lines to inventory callers).
rg -n '<Dialog\b' admin/src -g '*.tsx'
rg -n '<ConfirmDialog\b' admin/src -g '*.tsx'
rg -n '<Sheet\b' admin/src -g '*.tsx'
rg -n '<Popover\b' admin/src -g '*.tsx'
rg -n '<ContextMenu\b' admin/src -g '*.tsx'
rg -n 'useOverlay\(' admin/src -g '*.tsx'

# Popup markup that may be bespoke or inline.
rg -n 'aria-modal|role="dialog"|role="alertdialog"|fixed inset-0|createPortal\(' admin/src -g '*.tsx' -g '*.ts'

# The navigation gate and its only exception.
rg -n 'BESPOKE_DIALOG_ALLOWLIST|NativeSearchOverlay|SANCTIONED_OVERLAY_USAGE' admin/test/navigation-gates.test.ts
```

At audit time, the broad filename query returned **246 source files**; the shared-shell query returned 143 `<Dialog>`, 78 `<ConfirmDialog>`, 11 `<Sheet>`, 34 `<Popover>` and 19 `<ContextMenu>` matching lines. These counts overlap: a `ConfirmDialog` internally contains a `Dialog`, a context menu contains a Popover/Sheet, and some source lines contain several callsites. `rg -n 'useOverlay\('` should be used to enumerate direct hook adopters; it was not included in the numeric shell totals. The filename search is intentionally broad and includes non-rendering helpers and locale-adjacent names; it is a reproducible search set, not a claim of 246 visible popups.

The audit did not visually render screens or run Playwright because no UI implementation changed. It reviewed the shared contract and source callsites, the navigation-gates allowlist, and route-level lazy-loading declarations. Recommendations that imply a visual or bundle benefit need a focused implementation and verification pass.
