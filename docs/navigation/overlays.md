# Overlays

Chapter of [Navigation — how it is done](overview.md). §7: the overlay family
(Dialog, Sheet, Popover, Card), the one layer scale they share, their Back
rules, and the sanctioned carve-outs.

## 7. Overlays — **built** (step 8)

An overlay is one of four kinds — **Modal**, **Sheet**, **Popover**, **Card**
— plus the one sanctioned nesting, **blocking** (a confirm over an open
modal, or the attachment viewer opened from inside one — a screenshot in the
thought-process dialog, or a file in the ticket dialog's Attachments or its
comments, `useAttachmentViewer(token, { blocking: true })` — since two modals
tie on layer and Back and the one beneath would win). App update decisions
and the Clients trial introduction also use blocking so the shared Help/assistant
rail cannot sit above their scrim or intercept the decision. Each
kind has one layer, one Back precedence and one motion, declared
once in `navigation/overlay.ts` and mirrored as tokens:

| kind | layer token | Back | motion |
| --- | --- | --- | --- |
| Card | `--layer-card` 40 | never owns Back | slide + fade, `OVERLAY_MOTION.cardMs` |
| Popover | `--layer-popover` 50 | owns Back on `single` only | fade + 4 px rise, `popoverMs` |
| Sheet | `--layer-sheet` 60 | owns Back | slide from its edge, `drawerMs` |
| Sheet-owned Popover | `--layer-sheet-popover` 65 | before its sheet, after a modal | fade + 4 px rise, `popoverMs` |
| Modal | `--layer-modal` 70 | owns Back | fade + 4 px rise, `modalMs` |
| Modal-owned Popover | `--layer-modal-popover` 75 | after its modal, before blocking | fade + 4 px rise, `popoverMs` |
| Native-chrome Popover | `--layer-native-popover` 76 | before the help drawer, after blocking | ordinary popover motion |
| blocking | `--layer-blocking` 80 | outranks the modal beneath | as modal |

`--layer-stack` (1) is the navigation stack's own layer, and `--layer-tooltip`
(45) is the other layer without a kind: a hover hint owns no Back, traps no
focus and is never dismissed, but the two the rail and the sidebar portal
beside themselves are `position: fixed` and had picked 90 and 80 out of the
air — which put a hover hint over an open dialog. `scripts/lint-layers.mjs`
enforces the scale everywhere else in `admin/src`: any literal z-index outside
its seeded, shrinking `ALLOWLIST` fails the build, and a file comes off the
list the moment its last offense is converted. No scale, ever: a dialog rises
4 px.

### The entry stage

The one waiting card on the way into a team
([one waiting surface](../standards/team-hosts.md#one-waiting-surface)) is not
one of the four kinds. It is drawn above the router, where an overlay's Back,
Escape and focus ownership have nothing to register with, so it is drawn in
place by `components/overlays/EntryStageSurface.tsx` rather than through
`useOverlay`, at `--layer-entry-stage` (90), the top of the scale: it covers
everything the app has on screen, a blocking overlay included. What it covers
is `inert` through its provider. It owns no Back and is never dismissed.

A wait that covers a screen somebody was using — a team picked in the switcher
or on an organisation's root — also opens a `blocking` overlay through
`useOverlay` (`layouts/admin-shell/TeamOpeningOverlay.tsx`). That overlay
draws nothing; it is what traps focus, refuses Escape while the switch is in
flight, and returns focus to the picker if it is refused. It registers no
Back: it sits above the router, and the screen whose Back it would guard is
inert beneath the stage. It closes once the card offers a way out
(`useEntryWayOut`), so the keyboard can reach it. On the undecorated
desktop window the frame's controls are drawn at
`calc(var(--layer-entry-stage) + 1)`, the one value derived from the scale
rather than named on it, so the window can be moved and closed during a wait.

### Every overlay leaves the page tree

`useOverlay` applies both entrance and exit motion only while `motionReady`
is true. A persistent responsive panel sets it false when it becomes an ordinary
wide-screen rail: ending overlay ownership there must not leave a closing
transform on the still-visible panel. Back and focus ownership follow `open`
through the same hook.

The shared modal focus guard recovers focus only after the browser finishes
the native blur/focus sequence, on the next animation frame. A microtask can
observe the temporary body focus between those events and steal a clicked
field's focus. Recovery is cancelled when the dialog closes and never moves
focus away from another active control or a newer overlay.
WebKit can remove an active field without emitting focusout. A scoped observer
of the panel's child removals schedules that same settled recovery when the
last focused control has left the panel; it is disconnected on close.

The shared trap follows native Tab stops, including contenteditable message
editors, the first summary in a details disclosure, and iframe documents.
An implicit editable or summary remains eligible when `tabIndex` reports -1;
an explicit negative tabindex, native disabled controls and the hidden content
of a closed details disclosure remain excluded.
Wrapping into a same-origin frame targets its first or last eligible child,
so the next Tab continues across the frame boundary. Protected frames retain
browser-owned focus; the trap never reads their document. Coverage and the
product-wide source inventory are in [input focus](../testing/input-focus-audit.md).

The scale only decides who wins **inside one stacking context**. An overlay
left where it is declared — a task dialog inside the project board, a popover
inside a sidebar row — inherits every ancestor between it and the document, and
the admin's page path carries all three hazards: `main` clips,
`.phone-navigation-viewport` isolates, and `.phone-navigation-screen` is a
positioned, clipped layer that holds a transform for the whole of a stack
transition. Any one of them takes the viewport away as the overlay's containing
block, or traps its layer below the shell's own chrome. What that looks like is
not a subtle z-index bug: the scrim stops being the screen and becomes the
content column, so the rail and the secondary sidebar stay unblurred and paint
over the panel, and the panel is cut off at the sidebar's edge.

So no overlay renders where it is declared. Each one wraps its tree in
**`OverlayPortal`** (`components/overlays/OverlayPortal.tsx`), which portals
into one `.admin-overlay-root` host appended to `document.body` — where the
only stacking context is the root's and the only containing block is the
viewport. The host is shared by every open overlay (they are ordered by the
scale, not by DOM position) and is `display: contents`, so it is addressing
rather than layout. `admin/test/overlay-portal.test.ts` holds every `useOverlay`
consumer to it, exactly in both directions.

Two consequences worth stating:

- **The work surface's palette follows the overlay out.** Focus mode repaints
  the surface monochrome through `.focus-mode > .admin-shell`, which a portalled
  dialog is no longer inside, so the shell mirrors the mode onto the body
  (`overlays-focus-mode`) and the same rules carry a second arm for the host. A
  dialog opened in focus mode stays with the surface it came from.
- **`active={false}` is the one opt-out**, and it is not a loophole:
  `ChannelConversationComposePage` is a Flow, not a modal — on `single` it is a
  real screen in the phone navigation stack and must travel with its layer, so
  it portals only on `split`, where it visually is a centred dialog.

### An overlay belongs to its layer

Leaving the page tree also leaves the stack layer that hides a covered screen.
The stack keeps a covered screen mounted — inert beneath the one on top,
`hidden` deeper down — and that screen keeps the URL that opened the overlay: a
board under Board → Settings still carries `?task=`. Portalled to the body, the
ticket dialog stayed painted over the pushed screen, kept its focus trap and
stayed first in line for Back and Escape.

So **an overlay follows the screen it was opened from**. The layer publishes
its DOM element through **`OverlayLayerProvider`**
(`navigation/overlay-layer.tsx`): `PhoneNavigationLayer` for a route's screen,
and `NestedStage` for a stage, whose children are portalled from the page's
React position and would otherwise read the route layer beneath them.
`useOverlayLayerCovered()` watches that element, and the
`[data-phone-navigation-route]` screen around it, for `hidden` or `inert`.
While it is covered:

- **`OverlayPortal` hides the overlay's slot.** Every overlay renders inside
  its own `.admin-overlay-slot` (`display: contents`, so still addressing
  rather than layout); a covered slot is `hidden`, which takes the overlay out
  of paint, focus and the accessibility tree without unmounting it. Its state
  and draft survive, and it is back as it was when its screen is on top again.
- **`useOverlay` is dormant.** It returns `covered`, and a covered overlay
  registers no Back, holds no focus trap, answers no Escape and holds no native
  chrome suspended — so Back and Escape act on the screen on top.

A **nested stage asks the same question about itself**
(`useLayerCovered` on its own container): a route pushed over an open stage
retains the stage inert beneath it, and the stage gives up its Back
registration until it is on top again, so Back pops the route rather than
closing the stage underneath.

Where nothing provides a layer (outside the stack, a test without a viewport)
an overlay is never covered. `Popover`'s "press in a higher overlay" check
compares slots, since each direct child of the host is now one overlay's slot.
`admin/test/overlay-layer.test.ts` pins the predicate and the slot;
`pnpm --filter @nessie/admin test:e2e:overlay-layer` walks the real stack on
`split` and `single` and through a nested stage.

**A conversation's Details is a sheet the route opens.** On `split` the three
`/info` routes render inside the conversation's own page (`splitInline`), and
`ConversationDetails` is a right-hand `Sheet` whose `open` is the route. It
registers its Back as any sheet does, and every way out of it — its header's
Back, Escape, the scrim, a swipe — is the route's own Back:
`performRouteBack` on the navigation controller pops the `/info` entry without
asking the Back owners, since the sheet is one of them and would answer with
itself. A screen pushed from inside it covers it by the rule above, and Back
brings it back as it was. On `single` it is not an overlay at all: the page
renders the same panel as the pushed `/info` screen. At the sheet's width its
section strip folds into a menu, which takes `menuLayer="modal"` so it opens
above the sheet (60) rather than beneath it on the popover layer (50). The
overlay-layer suite walks it on both layouts.

**`useOverlay({ id, kind, label, open, onClose, … })`**
(`components/overlays/useOverlay.ts`) is the shared work every overlay does
once: it registers `overlay:<id>` with the Back registry while open (so
hardware Back, the header Back, the edge swipe and Escape agree, and an open
overlay closes before any route change slides), composes the focus trap and
restore (modal, sheet, blocking) or Escape alone (popover), the drag-safe
scrim dismiss, the layer, and the open/close motion on the kind's token with
reduced motion at 0 ms through the same path. Dismissal is never gated on
the motion: state closes at once and the leaving element plays out inert
(`mounted` stays true while `closing`). `useModalA11y` and
`useOverlayDismiss` are its internals, and `admin/test/centred-modal-a11y.test.ts`
pins that nothing outside `useOverlay.ts` imports either one directly any
more. The fourteen bespoke centred dialogs from before this step (step 8)
split two ways, each pinned by `admin/test/dialog-adopters.test.ts`:

- **Onto `Dialog`/`ConfirmDialog`** — `CircleImageCropper` and
  `ExecutorRunLauncherDialog` fit an existing panel size outright;
  `DocumentStreamLeaveConfirm` became
  `Dialog blocking` rather than `ConfirmDialog` because its three actions
  (Cancel / Stop and discard / the mode's own "keep writing" verb) don't fit
  `ConfirmDialog`'s two-button cancel/confirm shape.
- **Kept a carve-out on `useOverlay` alone**, each with its reason recorded
  where it stands — `SessionDebugDialog` (phone-tuned chrome: safe-area insets, a 44px close
  target, a dvh scrolling flex column), `AttachmentViewer` (locks page
  scroll), `DocumentStreamDialog` (branches its scrim on phone layout),
  `ThoughtProcessDialog` (a fixed-header / scrolling-log / fixed-footer
  split), `AgentScreenPanel`'s full-screen takeover (full-bleed rather than a
  centred card — it is the whole viewport, so it has no scrim to dismiss),
  and `UoaBillingCancellationDialog` (its own `admin-card` panel family).
  `ChannelConversationComposePage` is the
  exception among exceptions: a Flow, not a modal — on `single` it is
  already a full screen in the phone-navigation stack, so it registers
  `useOverlay` only on `split`, where it visually is a centred dialog over
  the channel list.

The shared Help and chat sheet is the dialog-owned exception: a person can
open it from a dialog's own header, so `SiteAgentGlobalRail` gives its sheet
the modal-owned layer and Back priority. That keeps the doorway visible above
the dialog while preserving the shared rail and its current-page scope.
On wide screens, a docked rail over the ordinary page uses the card layer and
ordinary popover dismissal, below account/team menus. It takes modal ownership
only after the person opens Help from the current covering overlay. The existing
shared native-chrome suspension registry supplies an opaque overlay lifetime;
the host captures it at that Help request. An already-open background rail stays
beneath a newly opened dialog. A newer overlay cannot inherit the previous
overlay’s Help request, and closing it restores any outer owner. The lifetime
is client presentation state, never a permission or source-read grant. A permanently modal-owned desktop
rail would obscure the account dropdown and outrank its Escape handler.
Menus opened by the native account, team and toolbar controls use the shared
Popover's `native` layer, above the help drawer and below blocking dialogs.
Their trigger is outside the document, so the popover focuses its first control;
Escape closes that menu before the drawer and yields when focus belongs to a
blocking dialog. This applies to a docked rail and to a narrow tablet drawer.

`EditProjectDialog`, `ChannelSettingsDialog` and `MemberManagementPopup` were
three of the fourteen; they have since gone, replaced by a project's Settings
page and a conversation's Details rather than by other dialogs.

**`Dialog`** (`components/shared/Dialog.tsx`) is the Modal primitive on this
hook, unchanged in API plus `blocking` for the sanctioned nesting;
`ConfirmDialog` builds on it. **`Sheet`** (`components/overlays/Sheet.tsx`) is
the Sheet primitive on the same hook — `side`, a four-name `size` drawn from
the geometries the drawers actually ship, full width and height on the
`single` layout (the one sanctioned layout branch, never a breakpoint), and a
swipe-to-close that projects the phone back-swipe's own slop, commit ratio and
flick velocity onto the sheet's axis rather than restating them
(`components/overlays/sheet-swipe.ts`). It has replaced the hand-rolled scrim,
literal z-index pair and CSS slide in five drawers: the mobile nav drawer
(`MobileNavDrawer`), the knowledge `AttachmentsDrawer`, the agent quick view
(`AgentDetailDrawer`), and the channel agent and user info drawers — each of
which now gets Escape, a focus trap and restore, `role="dialog"` and a Back
registration it did not have. Two edge cases stay outside it deliberately: the
thread reply panel's 900–1279 px overlay mode, whose three presentations are
one element switched by CSS breakpoints that no `single`/`split` branch can
express, and the design-assistant panel, which is docked in flow rather than
edge-anchored over a scrim.

`Dialog.dismissDisabled` also disables and dims the close button and removes
it from keyboard navigation; the scrim, Escape and Back remain refused through
the same overlay gate. If a focused control becomes disabled or is removed,
the focus trap returns focus to its panel when the browser drops it onto the
page body. A newer overlay that already owns focus keeps it. `ConfirmDialog` can separately disable its confirm action
while keeping Cancel available, and can opt into stacked phone actions for long
translated labels. These options do not change ordinary confirmation layouts.

**`Popover`** (`components/overlays/Popover.tsx`) is the anchored primitive on
the same hook: `anchorRef` (or an `anchorRect`, for a text caret), `placement`,
`label`, `role` (`menu | listbox | dialog | tooltip`), outside press on
capture-phase `pointerdown`, Escape from the hook, and the popover layer — no CSS
transition of its own. It places itself through **one** `placePopover`
(`components/overlays/placePopover.ts`): given an anchor rect, the panel's
measured size, a preferred placement (`bottom-start | bottom-end | top-start |
top-end | right | left`) and the clipping bounds (`viewportBounds()`, or a
container rect), it flips to the opposite side when the preferred one does not
fit and clamps the panel inside the bounds, returning `{ left, top, placement,
maxHeight }`. It replaced the five private flip/clamp routines
(`TeamMenu`, `UserMenuPopover`, `CreateMenuTrigger`, `ReactionPills`,
`WikilinkSuggestionMenu`, plus `ResponsivePageHeader`'s CSS anchoring), three of
which had no flip at all. Adopted by the account, team, create, header and
overflow menus, the alerts bell, the reaction "who reacted" popover, the status
and composer emoji pickers, the assignee picker, the model combobox and the
wikilink suggestion list. Rail tooltips stay as they are: `RailTooltip` is a
hover hint, not a dismissible anchored surface.

An outside mouse, pen or touch press closes only the highest open popover and
consumes that gesture, including its release and compatibility click after the
menu unmounts. The first tap never opens a row, focuses a field or switches
menus underneath; a second tap performs that action. The trigger still toggles
its own menu, and choices inside it remain active. A higher dialog keeps its
controls; a menu inside a dialog dismisses before controls in that dialog can
act. Covered popovers own no outside-press listener. This applies to anchored
menus and pickers, including the inline top-bar search and recent-channel
menus through the same outside-press hook, not the persistent Help/Chat rail. Native select popups keep
the browser/OS dismissal behavior.

The rail's Create menu passes `anchorOrigin` to `Popover`. After the shared
placement step, the primitive passes the trigger's position relative to the
panel into the shared overlay motion. Its reveal grows from that point even
after a viewport flip or clamp, and opening, closing, and reduced-motion
behavior stay on the same timeline as other popovers. Its translucent surface
and blur are shared with the account menu and the knowledge detail action bar
through `.frosted-menu-panel`: a 70%-opaque theme panel, with text and icons
remaining fully opaque.

An anchored control inside a modal takes the modal-owned popover layer (75),
above its owner and below `blocking` (80). It also owns Back ahead of that
modal, but yields to blocking. Its focus behavior remains unchanged. Escape is
captured by a portalled Popover before the owning modal's focus trap, so it
closes the focused menu first.

**`Dialog` announces that ownership; the call site does not have to.** A
non-blocking `Dialog` wraps its children in the `OverlayOwnerProvider`
(`components/overlays/overlay-owner.ts`) and `Popover` reads it, so a popover
mounted anywhere inside a dialog is modal-owned by default. An explicit
`layer` still wins. The prop alone was not enough because a shared picker does
not know where it was mounted: `StatusEmojiPicker` is the same component on
the status detail page and inside the "New status" dialog, and in the dialog
its emoji grid opened underneath the dialog's own blurred scrim — the emoji
showing through only as smudges of colour. `PersonPicker` in `ShareDialog` and
`AssigneePicker` in `TaskDialog` were one open away from the same picture. A
`blocking` panel deliberately announces nothing: it sits at 80, above every
popover layer there is, so claiming an owner would promise a menu it still
could not rise above.

`Sheet` announces its own ownership through the same provider. Its menus use
the sheet-owned layer (65) and Back priority (85), above their drawer and below
a dialog. The shared `TabBar` leaves its menu layer unspecified unless explicitly
requested, so the same collapsed section selector works in a page, drawer or
dialog. Escape closes the focused menu before its owning sheet's focus trap.

**`OverlayCard`** (`components/overlays/OverlayCard.tsx`) is the ambient kind, and one
**`CardViewport`** per shell (mounted by `ToastProvider`) is the region it lives
in: top-right on `split`, above the tab bar on `single`, decided from
`useNavigationLayout()` — which is what replaced the toast viewport's own
`max-width: 639.98px` media query. A card composes `runOverlayTransition({ kind:
'card' })` directly rather than `useOverlay`, because the three things it must
not do are the point: it never owns Back, never traps focus, and keeps
`role="status"`. A card arriving during a stack transition waits on
`whenStackSettled()` before it appears, so two motions never run at once; the
auto-dismiss timer and tap-to-open are unchanged, and dismissal marks the card
leaving so its motion plays before the owner drops the row. The toast stack is
its first adopter. The in-conversation call banner stays in flow in its
conversation and the incoming-call ring stays a dialog — it asks for a decision
and needs focus, which is exactly what a card refuses to take.

### The reply thread panel on `split`

The right-hand thread panel (`/channels/:id/threads/:threadId/replies/:rootId`)
pushes the conversation aside at ≥1280px, overlays it at 900–1279px and is a
full screen below that; its drag-resized width persists, and `T` opens the
focused message's thread. Its close is choreographed so the route never
outruns the motion:

- **The panel leaves before the route does.** `closeThread` sets `isClosing`,
  holds the navigation for `THREAD_PANEL_CLOSE_MS`, and only then goes to the
  channel — the panel's queries are keyed on the open root, so navigating
  first would blank it mid-animation. Reduced motion navigates at once.
- **What animates is the footprint, not the width.** The panel is the
  conversation column's flex sibling, so a negative `margin-inline-end` hands
  its space back (the conversation expands into it) while the panel rides out
  on a `translateX`. Animating its width would rewrap the whole thread every
  frame and read as the panel being crushed rather than pushed. The row clips
  only while that runs.
- **Tapping back into the conversation closes it** — the desktop equivalent
  of the scrim the overlay band already has — through one `onClickCapture` on
  the conversation surface. Capture phase means a reply control inside the
  column still runs afterwards, and `openThread` cancels the close the same
  click started rather than racing it. A click that ended a text selection is
  reading, not leaving, and is ignored.

Still planned: the centred-panel rendering of a Flow on `split`. The row
field exists (`flowPresentation`, §1) and every Flow today declares
`screen`, so nothing reads the other value yet.
Pinned by `admin/test/navigation-overlay.test.ts`,
`admin/test/dialog-shell.test.ts`, `admin/test/sheet.test.ts`,
`admin/test/place-popover.test.ts`, `admin/test/popover.test.ts` and
`admin/test/card-viewport.test.ts`.


### Submenus

A submenu reuses `Popover` and its flip/clamp placement. Its anchor can be the
whole row while `returnFocusRef` names that row's disclosure button. The shared
`useOverlay` Escape handler selects the highest-layer, most recently opened
popover; one press closes that submenu and returns focus to its trigger,
leaving the menu beneath it open. An Escape is consumed only by an overlay
claim; a focused Finder row preventing the browser default cannot disable
menu dismissal. It does not install a second navigation or
positioning system. The avatar menu has no submenus since its Executors rows
left it for Admin › Computers and Your settings › Your computers; its
browser suite (`test:e2e:executor-menu`) went with them.

The shared Dialog accepts an optional `footer` for wizard actions. In that mode its header and footer remain fixed while the body scrolls within the viewport. Number acquisition uses this slot; form submit buttons retain their native form association when rendered there. Other dialogs retain their existing geometry.

The site-agent Help/Chat rail is a persistent `useOverlay` consumer in
`SiteAgentGlobalRail`, always inside `OverlayPortal`. Its frame must remain
mounted across page changes, drawer dismissal and viewport changes, so it
retains one panel DOM node while the shared overlay owner is dormant in docked
mode. The page contributes its existing help and remembered open state;
`useOverlay` still owns narrow-screen focus, Escape, Back and close motion.
The shared modal focus owner places focus guards at its DOM boundaries so
native Tab order remains contained after leaving a protected iframe. An opaque
shadow root that owns an iframe exposes one focusable host with delegated focus;
it does not introduce a second trap. Switching Chat to Help focuses the Help tab
as the iframe becomes unavailable to keyboard navigation.

### Finance route-owned compact tasks

Finance keeps its authored addresses and domain forms. `finance-task-routes.ts`
explicitly distinguishes compact tasks from full editors. `FinanceTaskPresentation`
passes originating page/query/control identity through the shared route opener;
`FinanceTaskDialog` uses the existing Dialog, Help and overlay owners. Steps replace
one task address. Dismissal runs the declared authored Cancel/Back command before
returning to the origin; cold links reconstruct the declared owning page. Origin
metadata expires with the Finance epoch and selected-team generation.
Saved-import-mapping, EUR import review and unsubmitted reconciliation setup
declare command-free dismissal: Cancel, Close, Escape and Back return through the
origin without applying a mapping, starting a new upload draft or changing the
selected account. Apply and confirmed financial actions keep their domain commands.

The [compact-task implementation report](../testing/finance-mock/completeness-20261107/implementation/compact-tasks.md)
records route dispositions, focused checks and the bounded verification scope.
