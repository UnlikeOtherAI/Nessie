# Site Agent capability verification

The Site Agent index describes current-page functions. It is separate from
published procedural learning: inspecting a tool does not publish its schema,
labels, arguments or results. The owning product contract is
[Site Agent Toolbox](../site-agent-toolbox.md).

## Functions that read nothing from the page

A page redraw retires every observed reference, because changed sibling content
may now identify a different record. An owner may mark a function
`pageIndependent` when it returns written content that reads nothing from the
page. Marked and read-only, its reference survives redraws and can be used once
per observation. Navigation, a change to any registered function, a different
observed version, invalid arguments and its owner leaving the visible page still
refuse it. Finance's `finance_page_help` needs this: live Finance re-reads its
private records every 25 seconds, and a model turn that overlapped a re-read
answered `stale_capability`. Test it with
`node --test --import tsx test/capability-standing.test.ts` in
`packages/site-agent-browser`; never mark a function whose answer depends on
page state.

`nessie_help` is marked the same way. `HelpPageTools` publishes it and
`nessie_open_page` as functions of the content area on every screen outside a
family team, so both are part of every page's capability fingerprint
([help and navigation](../standards/help-and-navigation.md#on-the-page-webmcp)).

## Evidence boundaries

Route totality proves that declared authenticated routes have generic procedure
identities. It does not prove that a canvas, editor or custom control can be
operated. Verify each changed shared control owner through its rendered UI and
ordinary state/mutation callback. An observed or dispatched result alone does
not prove business persistence.

Canvas journeys activate menu items by their complete observed names, including
visible explanatory detail, through the ordinary observed-reference dispatcher.

Native `page_fill` is one field and one input event; it leaves focus in place and
does not dispatch change or blur. The model reinspects before another field or
before requesting `page_blur`. The observer advertises `blur` only on a visible,
supported field/editor that currently owns focus; the action requires the same
live ref and never moves focus. Registered editors use their existing fill
callback. Native `page_select` retains its input-to-change safety fence and also
leaves focus in place. Verify these event and catalog rules in the local native
capability journey; dispatch receipts do not establish persistence.

The Finance shared-help journey also exercises the real touch `Checkbox`
through native WebMCP and its human label. Its input paints above its own
stretched label inside an isolated row, so hit testing reaches the checkbox
without bypassing the SDK's covered-target refusal. The Finance inventory
compares every ordinary visible control with its advertised reference; native
file inputs remain an explicit human-picker boundary.

Card choices had the same fault: `ChoiceGroup`'s `card` variant, New
campaign's starting points and an agent's level cards drew a label around a
visually hidden (`sr-only`) radio, a clipped 1 px box that hit-tests as its
label, so `page_click` on the radio answered `covered`. The shared `CardRadio`
(`components/shared/ChoiceGroup.tsx`) lays the real radio, drawn as nothing,
over its whole card inside the card's isolated stacking context; the card
still draws the look and the focus ring, and the radio is still the one
arrow-key stop and announced value. `test:e2e:site-agent-newsletter-designs`
presses a layout card and a signup form's Look card through `page_inspect` and
`page_click` at both widths, and picks the campaign already shown in New
campaign's past-campaign select with `page_select`, which chooses it.

Page tools register under the index's own limits: one schema over 8,000
bytes, a description over 500 characters, more than 64 tools or 32,000 bytes
in all empties the whole screen's index. `siteAgentCapabilitiesFit` exports
that measure; an owner tests its screen's declared tools with it (the
newsletter builder, design store and brand panel do, in
`newsletter-builder-settings.test.ts`).

Charts draw their numbers in an SVG whose values a hover shows. A chart that
carries numbers a person reads also renders them as `ChartDataTable`
(`components/shared/ChartDataTable.tsx`): a visually hidden table, named by the
chart's title, that a screen reader and `page_inspect`'s page text both read.
The newsletter report's first 24 hours and the Performance trend use it;
`test:e2e:newsletter` reads both tables.

| Surface owner | Additional current-page functions |
| --- | --- |
| Shared Markdown, Knowledge, mention and posted-message editors | Observed draft replacement through the existing editor callback; current draft text stays out of snapshots |
| Workflow designer | Inspect/select/move steps, validate connections, open Add and removal confirmation through existing owners |
| Dashboard grid | Inspect widgets, move/resize within kind and breakpoint constraints, one existing layout commit |
| Ticket evals | Inspect the open ticket's evals (title, tick, description, links, progress), tick or untick an inspected eval and add one, through the Evals section's own tick and add handlers and its save queue |
| Kanban board | Open inspected cards through their normal details owner, scroll each visible column independently (including read-only boards), inspect visible tickets/columns/groups, validated reorder/group/column moves through the shared drop owner; use `after` for column append, `inside` for grouping, and epic group refs only for within-column reorder |
| Workbook host | Bounded visible-cell inspection, worksheet/range selection, explicit observed-range writes and formatting through the live journal |
| Uploaded document | Original source chunks and browser-local staging followed by a version-fenced ordinary file upload, regardless of format |
| Wireframe preview | Package file inspection and atomic revision-fenced edits through the existing package owner |
| Newsletter builder | Settings of the preview blocks shown in full (or, taller than the preview, filling it) and an outline of every block's kind and place; selecting an outlined block scrolls it in to be read; edits (list items by handle, Text markup with underline and struck words, and alignment), ordering, insertion, removal, Duplicate and styles (`null` restores the heading font, email colour and button corners) through Puck and its existing autosave |
| Newsletter design store | Bounded design inventory with each design's kind and summary, kind/search filter through the search box's state, whose pictures, open (with the design's colour schemes, font pairs and picture places), colour scheme, font pair, preview width, back and Use this design through the store's own state and `onUse` |
| Newsletter brand panel | Trade, pages-elsewhere list, clearing one place's own picture and opening the existing picture picker, through the settings write the controls make; choosing a picture stays with the picker |
| Team calendar | Inspect the rows, linked meetings, calendars kept in Nessie and free times the grid draws; choose view, day, people, meeting length and one calendar to show alone in one address change; open the meeting dialog on a free time. References only, nothing sent: see [the team calendar](../standards/team-calendar.md#tools-for-programs-the-page-webmcp-and-the-server-mcp) |
| Calendar: Mine and Shifts | Inspect everything drawn on the reader's days or the team's shifts, with who is on each, what it still needs and its warnings; choose view, day and rows in one address change; open one thing's page; open the dialog filled in, also for a ticket waiting for time. References only, nothing saved: see [Nessie calendars](../standards/nessie-calendars.md#tools-for-programs) |
| Code review page (security project, or a project's Architecture) | `code_review_findings_read` returns 40 findings at a time as the page has them filtered, `code_review_finding_open` opens one; for whoever may change the project also `code_review_findings_ignore` (or takes it back) and `code_review_tickets_open`, which opens the tickets dialog filled in and leaves creating them to its button. None on the example report. Unit-tested in `deep-test-page-tools.test.ts` |
| Mail, crop, mailbox order and separators | Explicit rendered-owner readers and existing mutation callbacks; see [reader boundaries](site-agent-readers.md) |
| Email account **Edit**, on the account page and on a Clients email channel | `email_account_settings_read` returns what Edit opens on and what this person may change; `email_account_settings_save` saves the name, username, ports and transport security through the form's own mutation, so it is proved and refused as a pressed Save is. No password and no mail server is an argument: those are typed by the person. Unit-tested in `mailbox-onboarding.test.ts` |
| Settings › Notifications › **Live progress** | `live_progress_list` returns the pieces of work on the person's phones and how far each is; `live_progress_stop` takes one off, through the request its Stop button sends. The switch stays with the person |
| Finder, pickers and message actions | Declared gestures/modifiers, actual selection owners and context reveal; see [gestures](site-agent-gestures.md) |
| Native coding-session page | Authored current-page recent reads, request fields, native actions and receipt recovery; qualification and T3/source/resource gaps remain open in [session WebMCP](session-webmcp.md) |
| T3 source directory | Shared canonical active/older/archive/family reads, exact Watch mappings and source fences; [catalog page tools](t3-catalog-webmcp.md) records pending qualification |

Canvas references are ephemeral and opaque. Previously observed same-page
objects may be used after ordinary scrolling while their owner and version
remain current; navigation, mutations, read-only changes and scope retirement
invalidate them. The workbook additionally rechecks selection, viewport, cell
versions and pending in-cell edits. Hidden worksheets/rows/columns are excluded.
Local workbook application is not a server-save receipt.

The local browser SDK capability fixture also checks foreground-root ownership:
the route, a native dialog, a dialog, a menu and a positioned listbox each get a
fresh index, while covered controls, disabled controls and file inputs are
reported in separate buckets. `assert-advertised-coverage.mjs` maps every
supported visible enabled fixture control to a distinct observed WebMCP ref and
checks its advertised operations. Its inventory callback is injectable for
rendered product journeys; the SDK fixture captures the inventory in the same
page evaluation as the completed inspection so a separate browser round trip
cannot race a menu or other foreground-root transition. The fixture additionally opens an assistant panel
above the page and verifies that Help neither becomes the inspected root nor
stales business-page references.

The local `@nessie/admin test:e2e:site-agent-frame` journey runs the actual
protected frame, shared browser SDK and Help/Chat rail at 1280 and 390 px. Its
model and upstream authentication responses are controlled. It checks speech
bubbles, multiline entry, pending and error states, manual history scrolling,
recovery, composer reachability and persistent drawer preferences. Its list and
editor journey mounts the real Site agents pages, facades, shared DataTable and
navigation controller: open a row, change its name, submit once, observe the
save result and return through Back to the updated list. It checks that
human-supplied context and structural route/action receipts cross navigation,
while old assistant prose, tool results and refs do not. The same frame journey
keeps Chat visible on desktop and phone through Projects, Admin and the actual
People roster, opens Invite people, switches to the email form, accepts a later
address in the same conversation and submits one fixture invitation. A later
unrelated request after navigation receives no completed-invitation context and
cannot submit a second fixture invitation. The scripted model actions establish
control and state continuity, not autonomous model decisions.
The same fixture opens the actual New message composer at both widths, opens
Help from its header, operates the Chat tab above the composer, and verifies the
draft remains intact. The wide rail must leave focus free to return to the
composer; the phone sheet remains a focus-trapping dialog.

The rendered pilot also opens the real standalone document-window route with an
authenticated selected-team session and team-scoped space/page responses. It
checks the shared Help and Chat doorway on the reader, editor and version-history
dialog, confirms the window has no admin navigation sidebar, and retires the
selected-team content context to verify the old document and doorway disappear.
These controlled fixture callbacks establish the rendered host integration, not
live authentication or production data isolation. Browser capability inspection
waits for foreground overlay animations to finish (within a bounded timeout),
then re-resolves the foreground root until it stays stable. This handles menus
that begin at zero opacity as page content and become the inspected root after
their entrance animation, instead of returning a page-transition failure for a
successful open. The completed control-scan revision is also checked after
asynchronous capability indexing so a DOM update during fingerprinting cannot
be returned as a complete stale snapshot. The rendered fixture delays
fingerprinting, adds a visible control, requires a structured stale result, and
confirms the next inspection includes the new control.

Browser journeys run locally and headless, never in CI. Evidence lives outside
disposable worktrees. The native-required journey refuses a missing browser API
and exercises the installed Chrome implementation with its WebMCP testing flag.
Its receipts record the browser version and native availability. The separate
native-absent journey uses a synthetic producer to verify the draft contract;
that fixture cannot establish installed-browser conformance. Neither establishes
support in every browser or unflagged release.
The newsletter semantic-capability journey inspects and dispatches a fresh
capability in one browser evaluation, avoiding an artificial Playwright/CDP gap
between its ref and execution; its callback still checks the supplied
newsletter observation against current selected block and document state.
The preview is a frame with its own scroller, which the generic `page_scroll`
does not reach (it scrolls the host page): the journey shows a scroll leaves the
inspected blocks as they were, then selects a far heading from
`newsletter_inspect`'s outline, which scrolls it into the preview to be read and
edited, and edits a Text block taller than the preview while it fills it. It
also keeps a Text block's alignment through a markup edit, duplicates a block
as its Duplicate button does and resets style settings with `null`. The
outline names kinds and places only; settings are read only for blocks a
person can see.
`test:e2e:site-agent-newsletter-designs` renders the actual `DesignStore` in a
dialog and `BrandSettings` over a schema-checked settings endpoint at 1280 and
390 px: it filters, searches in Czech, names a trade (asserting the settings
write), opens a design, picks a colour scheme and font pair, switches width
(refused on a phone, where none is offered), uses the design, then sets the
trade and pages, clears a picture and opens the picker, behind which the
panel's tools are withdrawn. Screenshots go to `SITE_AGENT_PILOT_EVIDENCE_DIR`.
Live model navigation and real reviewed publication require normal sign-in and
separate finite receipts. Customer billing proof still requires UOA customer
credit readback; Ledger attribution is a different observation.

## Index freshness and privacy cases

The SDK unit gate must cover registration/removal and definition changes,
canonical schema order, unrelated record values, stale native references,
unannounced definition replacement, unavailable/oversized discovery, argument
validation, cancellation, cross-document exclusion and disposal. A failed or
partial discovery may not be recorded as a complete page scan.

Foreground business overlays are selected from browser hit-test order, not by
adding numeric `z-index` values across stacking contexts. With a modal dialog,
Chrome's `:modal` state and hit testing establish the foremost modal first; only
that modal and overlays contained in its subtree remain eligible. If the
browser cannot identify the modal owner or visible interactive overlays do not
produce one evidence-backed foremost root, inspection fails closed. The native
Chrome capability journey covers both open orders for actual `showModal()`
dialogs with hit-test and screenshot-pixel assertions; nested stacking
contexts; a popover inside a modal dialog; a sibling popover outside the modal
subtree; each valid order of a native dialog and popover; and non-overlapping
ambiguous dialogs. Covered overlay and route text must never appear in the scan.

Control refs bind the observed target markup, page context, foreground root and
interaction generation. Any business DOM mutation inside the foreground root
retires all its target refs, since an unchanged button can be reused for a
different record whose label or surrounding context changed. Explicitly ignored
assistant-shell mutations remain outside this fence. A fresh inspection creates
new refs; changed, disabled, private, covered, re-scoped or human-interacted
targets are refused. The native journey uses the default body host root and
checks same-root clock updates, unmarked nested-record labels, table-row labels,
row reparenting, ancestor privacy, disabled, root, page-context,
human-interaction and new-inspection retirement. Same-root benign UI updates
also retire refs; security takes precedence over keeping a lease across them.
Within one mutation delivery, repeated changes to the same attribute are
coalesced. A batch whose first old value equals the target's final attribute
value is a net no-op and does not retire refs; any net attribute change still
does.
The click, fill and select drivers drain pending mutation records after
focusing and before dispatch, so a synchronous focus handler that reuses an
action or field for another record is refused even before the browser delivers
its mutation callback. Fill also checks inside the queued semantic-owner
callback before invoking the editor. Native text fill waits one microtask after
the input event for framework validation, then performs a local value check; it
does not automatically dispatch change or blur.
Select revalidates its observed option identities and properties before setting
the selection, then fences between its input and change events. If selection's
input event changes page context, the change event stops and the result reports
an uncertain outcome after the first side effect. Explicit `page_blur` is a
separate fresh-ref action and its final blur event cannot retroactively change a
completed dispatch result.
Click dispatch checks a bounded grid inside the clipped target rectangle and
uses only a point that Chrome hit-tests to the target or a non-actionable
descendant. The selected point is also attached to the dispatched mouse event,
so a row with a gap at its center and a partially covered control can use an
exposed point. A fully covered control remains refused.
Compound gestures stop if an earlier dispatched event changes the foreground
business root; the result is `outcome_unknown`, and the caller must inspect the
new page before deciding whether to continue. The browser journey verifies a
Finder row opens on the second click exactly once before the changed root stops
the remaining double-click sequence.
Leases also compare live checkbox/radio state,
textarea/input values and native select selection so property-only updates
without DOM mutations or input events cannot reuse stale refs. These form-state
signatures stay private to the in-memory lease and are never added to snapshots
or tool metadata. The browser journey changes checkbox checked/indeterminate,
input value and select selection without dispatching events and confirms each
old ref is refused, while fresh refs work after clock updates. It also checks a
table row with a center gap, partial and full overlays over a button, and safe
point coordinates for the dispatched click. A row that is hit-testable only
through its nested button is refused as well.
Known `page_changed`, `stale_capabilities` and
`cancelled` scan races are returned as structured tool failures; unexpected
inspection errors still surface.

The focused API `test:site-agents` gate uses a dedicated migrated PostgreSQL
database. Versioned procedure tests establish exact route/fingerprint lookup,
exclusion of legacy and obsolete guidance, incomplete-index refusal, native
reference validation, retirement during review and absence of raw definitions
from observations and procedures. Jev and anonymizer responses in this gate are
synthetic; keep real-provider classification evidence separate.

Use the changed-component gates in [focused gates](focused-gates.md). A green
route inventory or source assertion does not replace a rendered function test.
