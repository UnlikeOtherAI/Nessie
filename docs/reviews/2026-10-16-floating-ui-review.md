# Floating UI: popup and modal review

Reviewed source at `9f9e25f79` on 16 October 2026. This is a research record;
it changes no production UI or dependency. The screenshots use real product
components in existing repository fixtures, with synthetic fixture accounts.

The strongest demonstrated problem is the shared `HoverHint`: on a 390 px
phone, an Apps connection explanation extends beyond the left edge, hiding
its title, and a Featured explanation extends beyond the right edge. The
desktop control fits. Existing header popovers remain correctly anchored
after scrolling at both widths. These results support fixing tooltip
positioning; they do not establish that a new dependency is required.

## Screenshot evidence and reproduction

Run a Vite source server for this checkout with fixed, free ports. This pass
used admin `5495`, API `5494` (no API process), and the existing
`NESSIE_AGENT_EMAIL_E2E_FIXTURE=1` source aliases in `admin/vite.config.ts`.
Those aliases let the fixtures use workspace source without production
builds. HTTP 200 and `@vite/client` in the served HTML confirmed the dev server.
Dependency setup was `pnpm install --frozen-lockfile --ignore-scripts`;
Chromium was headless Microsoft Edge, controlled with local `playwright-core`.

| Example | Exact steps | Observed geometry | Picture |
| --- | --- | --- | --- |
| Phone, before opening | At 390 × 844, open `/e2e/agent-store/index.html?scenario=apps`; scroll the green Connected dot on **Chatter 2** into view | Trigger left 33 px, top 410 px | [Before tap](floating-ui-20261016/app-status-390-before.png) |
| Phone, left clipping | Tap that dot using Playwright `locator.tap()` in a touch-enabled context | Tooltip left **−68.484 px**, width 226.969 px, top 350 px. Its title and sentence start are outside the viewport | [Current clipped hint](floating-ui-20261016/app-status-390-open.png) |
| Phone, right clipping | On the same page, scroll back to Featured, reveal **Forge 1**'s green two-account dot, tap it | Tooltip right **417.820 px** in a 390 px viewport. The horizontal shelf also clips its descendant | [Current clipped Featured hint](floating-ui-20261016/app-featured-390-clipped.png) |
| Desktop control, correct | At 1280 × 844, open the same fixture, hover Chatter 2's Connected dot | Tooltip left 298.703 px, right 525.672 px; title and sentence visible | [Current desktop hint](floating-ui-20261016/app-status-1280-open.png) |
| Phone header control, correct | At 390 × 844, open `/e2e/page-header/index.html`; press Sandstone's **More page actions**; scroll the document down 80 px | Menu left 79.250 px, right 374 px. Top changes from 106.125 to 26.125 px, following the trigger | [Open](floating-ui-20261016/header-390-open.png), [after scrolling](floating-ui-20261016/header-390-scroll.png) |
| Desktop header control, correct | At 1280 × 844, same header fixture; press Sandstone's **Configure**; scroll down 80 px | Menu left 772.125 px, right 1066.875 px. Top changes from 94.125 to 14.125 px | [After scrolling](floating-ui-20261016/header-1280-scroll.png) |

The phone examples are ordinary taps on existing controls, with no injected
geometry or changed styles. Desktop uses hover, matching the component's
pointer behavior. Both Apps captures reported zero page errors. The fixture
is a source-only preview of the existing AppCard and AppsCatalogue; these are
not screenshots of a production account. All PNGs were visually inspected.

[Isolated Floating UI comparison](floating-ui-20261016/app-status-390-floating-diagnostic.png)
is explicitly labelled **DIAGNOSTIC ONLY — not shipped**. In the same synthetic
fixture, a copy of the existing tooltip was portalled to the document body and
positioned with the installed `@floating-ui/dom`'s `computePosition`, `offset(8)`,
`flip({ padding: 8 })` and `shift({ padding: 8 })`, using `strategy: 'fixed'`
and `placement: 'top'`. Its measured left becomes 8 px and right 234.969 px,
making the whole explanation visible. This comparison changes no production
code and proves no exclusive need for a new dependency: Nessie's existing
portal and collision arithmetic can address the same defect.

The immediate cause is `HoverHint.tsx:86`: `bottom-full`, `left-1/2` and
`-translate-x-1/2` place a fixed-width explanation above a mark without
viewport collision handling. `AppCard.tsx:106` uses it for connection status.
`AppFeaturedStrip.tsx:28` gives Featured a horizontal overflow container,
which can clip an unportalled descendant. This is a reusable tooltip problem,
not a reason to redesign the catalogue.

## Surface inventory

The scan covered all `admin/src` call sites of overlay primitives,
`useOverlay`, `createPortal`, fixed/absolute popup markup and measured
placement. Counts below are source-file incidence, including shared owners,
not a count of individually reachable screens.

| Family | Owner and current policy | Floating UI relevance |
| --- | --- | --- |
| Centered dialogs and confirms, 191 files referencing Dialog/ConfirmDialog | `components/shared/Dialog.tsx:33` limits panel height with `dvh` and visible-height variables; `ConfirmDialog` composes it. `useOverlay.ts:127–130` owns focus, Escape, Back, and focused-control visibility | No demonstrated need for anchor positioning. Preserve these owners |
| Sheets, 11 files referencing Sheet | `components/overlays/Sheet.tsx`; layout-selected edges, swipe dismissal, focus and shared overlay ownership | No demonstrated geometry benefit from Floating UI |
| Viewport popovers, 34 consumer files | `components/overlays/Popover.tsx:133–208`, `placePopover.ts`; body portal, viewport flip/clamp, dynamic content measurement, width matching | Main possible integration seam, if a shared geometry dependency is justified |
| Context menus and submenus | `components/overlays/ContextMenu.tsx:414` renders Sheet on phone and Popover on split layout; desktop supports virtual pointer rects; submenu rows replace the menu's contents | Reuse existing interaction and phone-sheet behavior; geometry only on anchored path |
| Header, account, team and sidebar overflow | `PageHeaderActionMenu`, `TabBar`, `SidebarRowMenu`, `UserMenuPopover`, `TeamMenu`, `CreateMenuTrigger`, `AlertsBell`, `WindowLayoutPopover` use Popover | Scroll control passed. No current failure reproduced |
| Typeahead, people, model and token pickers | `AssigneePicker`, `PersonPicker`, `TokenInput`, `ModelCombobox`, `TicketSearchPicker`, `BoardAssigneeFilter` use Popover; model and assignee lists match anchor width | Potential shared update/measurement simplification; preserve keyboard selection and async loading |
| Mention suggestions | `components/shared/MentionSuggestionList.tsx:21` uses absolute `bottom-full` positioning, max-height 220 px, width 320 px | Candidate for portal/collision reuse. No failing journey captured in this pass |
| Wikilink suggestions | `features/knowledge/wikilink/WikilinkSuggestionMenu.tsx:113` uses Popover with caret rectangle | Library virtual element support could fit; caret invalidation remains the editor's responsibility |
| Saved replies | `features/comms/SavedReplyPicker.tsx:107` uses Popover | Already shares viewport positioning; no separate engine to replace |
| Knowledge note and unresolved-link panels | `PageNotesLayer.tsx:93` and `WikilinkCreateConfirm.tsx:26` use `lib/popover-placement-hook.ts:123`, with captured rectangle anchors | Separate boundary/containing-block policy must be preserved; see caveat below |
| Spreadsheet menus | `FilterPopover` and `FindReplacePopover` use Popover; grid pointer/cell coordinate owners remain in spreadsheet code | Reuse shared positioning without replacing cell hit-testing |
| Hover explanations | `HoverHint.tsx:86`; used by AppIconBadge, AppCard status, ListingTrustMark, ConversationsCard and VoiceCallMessage | **Reproduced phone clipping**. First repair candidate |
| Rail and group-DM hints | `RailTooltip.tsx:60–71` portals to body, positions right/center and updates on window resize; `GroupDmSidebarLabel.tsx:28–67` manually positions above, horizontally clamps, updates on resize | Candidate collision/observer consolidation; no failing screenshot captured |
| Status hints | `primitives/UserStatusEmoji.tsx:16` and `styles.css:2639` use an absolute, single-line CSS hover tooltip | Candidate for shared tooltip policy; no failing journey captured |
| Document save destination picker | `features/channels/DocumentTargetBar.tsx:111` uses absolute `bottom-full` and a max-height | Candidate for shared portal/collision behavior; no failing journey captured |
| Search results | `layouts/admin-shell/TopBarSearch.tsx:174`, `styles.css:2273` use absolute results under search, max-height 60dvh (overlay variant bounded separately) | Inspect collision policy only if a failing search journey is reproduced |
| Native search modal exception | `layouts/admin-shell/NativeSearchOverlay.tsx:71` is the only `BESPOKE_DIALOG_ALLOWLIST` entry (`navigation-gates.test.ts:105`) | Modal/navigation exception, not an anchor-placement justification |
| Native selects, 54 files containing `<select` | `FormControls.Select`, ScopeSelect, CatalogueCategorySelect and feature forms rely on browser/OS choice UI | Keep native; replacing them adds interactions and accessibility obligations without evidence of a benefit |
| Third-party-owned floating UI | Emoji picker contents, Recharts chart tooltip, TipTap/editor internals and IronCalc workbook UI retain their existing owners | Inventory boundary, not permission for a whole-library migration |

All remaining direct `useOverlay` modal carve-outs were inspected:
AttachmentViewer, SessionDebugDialog, DocumentStreamDialog,
ThoughtProcessDialog, AgentScreenPanel, UoaBillingCancellationDialog and
ChannelConversationComposePage's split presentation. Their full-screen,
scroll-lock or flow policies are unrelated to anchor positioning. Toast cards,
thread reply panels and docked assistant panels likewise need their current
navigation/layout owners, not a tooltip engine.

The 34 Popover consumers also include ColorSwatchPicker, DelegatedTicketIdentity,
EmojiField, EmojiReactionButton, RichTextToolbar, StatusEmojiPicker,
TaskTypeIconPicker, ProjectPictureField, ProjectComputersSection,
AppBoardSourceAction, LifecycleStageEditor, ComposerEmojiButton,
TaskTypeMenu, ShareDialog and ReactionPills. This closes the smaller picker and
tooltip cases that the family names above could otherwise hide.

## Geometry and update audit

`Popover` already has substantial defensive behavior. It measures natural
content height (`Popover.tsx:143`), flips/clamps to the window (`:149`), follows
window resize and captured ancestor scrolling (`:173–176`), observes the
panel, anchor and body, and observes direct children/mutations to catch later
content (`:184–201`). A dependency change should replace and simplify that
work, not add a second observer pipeline beside it.

The other arithmetic path, `lib/popover-placement.ts`, closely duplicates
`placePopover.ts`. Its hook can resolve a clipping ancestor and transformed
fixed containing block (`popover-placement-hook.ts:38–100`). That is an
intentional distinction from a body-portalled menu's viewport boundary.
However, its two current callers pass a captured rectangle: the rect branch
uses `windowClip()` (`:150`), not a live element's ancestor clipping rectangle.
It cannot reconstruct a selected passage's or clicked link's new position on
scroll from that frozen point. A library cannot repair that contract without
a live reference/range or refreshed editor geometry. No visual failure of
these readers was reproduced here.

Position-only layout changes are a plausible remaining shared-Popover gap:
an anchor can move while its own size, the panel and body size stay constant.
ResizeObserver is not a position observer. Neither engine currently installs
an IntersectionObserver for that case. This is a source-level risk, not a
demonstrated product bug. Existing scroll controls passed.

VisualViewport is read/listened to for modal focused-control visibility in
`hooks/useFocusedOverlayControl.ts:16,114–115`; popover viewport bounds still
use `innerWidth/innerHeight` (`placePopover.ts:178`). Phone screenshots here
do **not** emulate a soft keyboard, pinch zoom or WebView keyboard policy.
Desktop RTL, browser zoom, nested transformed clipping boxes, moving caret
ranges and asynchronous anchor-only layout shifts were inspected in source
but were not exhaustively exercised. No claim of a reproduced failure is
made for them. Start/end arithmetic currently uses physical left/right edges;
the repository's seven locales do not themselves establish an RTL journey.

## Recommendation and costs

1. **Repair HoverHint through a shared tooltip positioning surface.** A
   tooltip still owns no Back, modal focus trap or dismissible-overlay claim.
   Reusing Nessie's existing portal and flip/clamp geometry behind that
   surface can solve the demonstrated defect without a new dependency.
   Simply dropping a Popover into HoverHint would import interaction policy
   the hint intentionally lacks, so share geometry/portal policy deliberately.
2. **Consider Floating UI only as the shared positioning engine.** Its
   `offset`, `flip`, `shift`, `size` and `autoUpdate` can consolidate arithmetic
   and observer maintenance for tooltips and anchored popovers. Preserve
   explicit viewport versus local clipping boundaries, anchor width, virtual
   caret references and Nessie's natural-height/scroll behavior. Do not adopt
   the library's focus, portal, dismissal or transition owners alongside the
   existing navigation framework.
3. **Keep dialogs, sheets and native selects as they are unless a separate
   defect warrants work.** No screenshot here supports migrating those.

The official [React guide](https://floating-ui.com/docs/react) recommends
`@floating-ui/react-dom` for positioning alone. `@floating-ui/dom@1.8.0`
already appears transitively in this checkout's lockfile, but admin does not
declare it as its own positioning dependency. A production integration must
declare its direct dependency and measure the resulting bundle rather than
relying on a hoisted transitive import.

[autoUpdate](https://floating-ui.com/docs/autoupdate) covers ancestor scrolling,
element resizing and position shifts (IntersectionObserver). It adds work per
open reference: event listeners, observers, geometry reads and position writes.
It must start only for mounted/open surfaces and clean up at close; the
official documentation warns about severe degradation otherwise. Frame-by-frame
tracking is opt-in and should be reserved for measured moving-transform cases.
No frame-time, input-latency or bundle benchmark was performed in this review;
there is no basis to promise a speedup. The credible gain is fewer private
geometry policies and broader browser-edge coverage if it replaces existing
machinery. Native menu contents, navigation and focus behavior stay owned by
Nessie. A narrow implementation should be judged against the lower-dependency
reuse option using the clipping captures and existing correct scroll cases.

This review adds documentation/evidence only. It needs no string translations,
worker rebuild, API test database, native build or production admin bundle.
