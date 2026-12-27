# UI source catalog

Use the existing component before adding another implementation. This catalog
indexes production sources; it does not introduce a customer-facing page or
change the visual design. The [design standard](../standards/design-system.md)
remains authoritative. The [app map](app-map.md) lists route declarations and
all TSX sources so a consolidation review can account for the whole application.

## Ownership and boundaries

Admin colours, type, geometry and control classes belong to
`admin/src/styles.css`. `ThemeProvider` selects the palette; component props select
semantic variants. Reusing `.admin-button`, `.admin-input` or `.admin-card` is
already reuse of a CSS contract. Repeated classes alone are not proof of a
second implementation. Repeated interaction, accessibility or layout logic is
stronger evidence for extracting a component.

The public website owns `web/src/styles.css`, `web/src/pages/registry.ts` and
`PageShell`. Its marketing composition is a legitimate separate surface.
The iOS and Android apps draw every screen natively with `packages/mobile-ui`;
`mobile/src/core` decides what is open and `NativeShellFrame` owns the safe edges
and the tabs.
`packages/screen-bar/src` owns the shared descriptor and parser; native and web
renderers must retain their platform behavior. Desktop's Tauri shell and the
Swift app under `macos/` are not interchangeable React components. Do not turn
shared semantic contracts into forced cross-platform markup.

## Production families

Paths below are relative to `admin/src/components/`. Import directly from the
named source; there is no new barrel or duplicate implementation. The source map
lists feature-specific implementations and their exact locations.

| Family | Canonical source | Variants and review states | Usage and exceptions |
| --- | --- | --- | --- |
| Page chrome | `shared/ScreenHeader.tsx`, `ResponsivePageHeader.tsx`, `PageBody.tsx`, `AdminContentFrame.tsx` | Back, identity, actions, overflow; wide and narrow; loading | Route pages and Admin frame. Native bars consume the shared descriptor. |
| Containers | `shared/Card.tsx`, `SettingsPanel.tsx`, `SettingsRows.tsx` | Plain sections, object cards, stacked/media/link settings rows | Settings and entity detail. Card nesting suppression is behavior, not just a radius. |
| Data lists | `shared/DataTable.tsx`, `ExpandableTable.tsx`, `RowList.tsx` | Empty, loading, selectable, sortable, expandable, trailing actions | Lists of records. Markdown tables are document content, not management tables. |
| List actions | `shared/ListToolbar.tsx`, `PaginationFooter.tsx`, `ActionToolbar.tsx` | Search/filter, zero/one/multiple pages, disabled actions | List pages; pagination belongs in the page footer. |
| Fields | `shared/FormControls.tsx`, `FormField.tsx`, `FormFieldError.tsx` | Input/select/textarea; compact/default; mono; disabled, invalid and described | Production fields inherit field context for labels/errors. Native HTML semantics remain intact. |
| Actions | `.admin-button` in `styles.css`, `shared/FormActions.tsx` | Primary, secondary, destructive, disabled, pending | Shared CSS is canonical even without a Button component. Do not extract merely to rename a class. |
| Selection | `primitives/Checkbox.tsx`, `Switch.tsx`, `TabBar.tsx`, `shared/ChoiceGroup.tsx` | Checkbox checked/unchecked/disabled; Switch also mixed; tabs/radio; overflow collapse; selected scope | Tabs persist through `useTabParam`; scopes and tabs have different semantics. |
| Identity | `primitives/IdentityTile.tsx`, `shared/UserAvatar.tsx`, `AgentAvatar.tsx`, `ProjectAvatar.tsx`, `TeamAvatar.tsx` | Image, initials, emoji; sizes, presence, unread | Domain adapters share geometry. Brand and OS marks are legitimate identities. |
| Team entry | `primitives/EntryCard.tsx`, `TeamOpeningCard.tsx`, `overlays/EntryStageSurface.tsx`, `providers/EntryStageProvider.tsx` | Wait with nothing known, wait with the team's name and picture and its words, wait with its late way out; tenant door; organisation team list; refusal with its ways on | One centered card for every way into a team. Only the entry stage draws the waiting card; gates hold it with `EntryHold` and leave through `useEntryDeparture`. The primitives make no request or navigation. |
| Status | `primitives/Pill.tsx`, `LabelPill.tsx`, `Notice.tsx`, `PresenceBadge.tsx`, `UnreadBadge.tsx` | Semantic tone, count, icon, absent/zero state | Domain pills supply meanings. Do not replace distinct statuses with one generic label. |
| Feedback | `shared/QueryState.tsx`, `EmptyState.tsx`, `SaveStatus.tsx`, `primitives/Skeleton.tsx` | Loading, empty, error/retry, saving/saved | Skeleton variants follow route composition. Empty states require a next action when available. |
| Overlays | `shared/Dialog.tsx`, `ConfirmDialog.tsx`, `SidePanel.tsx`, `SidePanelShell.tsx`, `overlays/` | Focus, Escape, close, pending confirm, overflow, nested layer | Document streams and composers can retain specialized panels using the shared frame. |
| People and tokens | `shared/RecipientBar.tsx`, `PersonPicker.tsx`, `IdentitySelect.tsx`, `TokenInput.tsx`, `MentionInput.tsx` | Search, empty results, selected chip, remove, keyboard, async results | Addressing and assigning have different data contracts; reuse interaction without widening visibility. |
| Navigation | `shared/sidebar-menu/`, `shared/column-browser/`, `navigation/` outside components | Selected, collapsed, reorder, phone root, drawer, Back | One route framework; sidebar model/controller separates content from presentation. |
| Help and chat rail | `shared/HelpRail.tsx`, `SiteAgentChatSurface.tsx`, `SiteAgentGlobalRail.tsx` | Help/chat, chat-only, wide push rail, narrow overlay, recovery | Header owns entry; no second body help button. |
| Catalogues | `shared/catalogue/` | Shelf, search, category, highlights, empty/loading | App/tool/agent catalogues; these are product catalogues, not this developer catalog. |
| Files | `shared/AttachmentViewer.tsx`, `PdfPreview.tsx`, `TextFilePreview.tsx`, `MessageAttachments.tsx` | Image/PDF/text/archive; denied/loading/error; download | Chat and Documents share viewing. Byte export has native capability boundaries. |
| Rich text | `shared/markdown-editor/MarkdownEditor.tsx`, `RichTextToolbar.tsx` | Read/edit, selection, formatting, upload, empty content | Documents, mail and inline editors may have distinct content schemas. |
| Conversation | `shared/ComposerShell.tsx`, `primitives/VirtualTranscript.tsx`, `features/channels/` | Draft, attachment, send, stream, retry, reply thread, tool result | Chat is a composed feature family; virtualization and reply panes are behavior. |
| Diagrams | `shared/TeamDiagram.tsx`, `TeamDiagramList.tsx`, `SpecialistTeamDiagram.tsx` | Graph/list, identity, navigation, empty | Agent designer and saved chat references reuse authorized graph data. |
| Boards and dashboards | `features/projects/`, `features/dashboards/` | Board/backlog, filters, drag, detail, empty; dashboard edit/present | ProjectView owns route variants; a dashboard canvas is not a DataTable. |
| Workflow editor | `features/workflow-designer/`, `features/workflows/`, `features/workflow-tools/` | Canvas, node select/edit, connections, validation, test run | Preserve graph interactions; consolidate shared fields and panels underneath them. |
| CRM and mail | `features/deep-crm/`, `features/comms/`, `features/connected-mail/`, `features/mailbox/` | Directory/detail, sender/inbox, reader/reply/compose, permissions | Preserve selected-team boundaries and reader/composer continuity. |

The admin unit suite compares the bodies of named JSX-rendering functions in this index. An exact copy fails `component-ownership.test.ts` and reports both owners. Similar interactions written differently still need review against the families below.

## Complex component ownership

| Interaction | Owner | Where the caller differs |
| --- | --- | --- |
| Move between pages | `shared/PageNavigation.tsx` | List footers add range and page size. Dashboard cards use icons and convert one-based server pages at the boundary. Chat search supplies the current page label because the provider reports only whether another page exists. |
| Append the next cursor page | `shared/LoadMoreButton.tsx` | The caller owns its authorised query, copy and placement. A conversation spanning two histories must advance each cursor independently. Scroll-driven virtual lists retain their viewport anchor. |
| Read a calendar day | `FamHours` and `FamDayStrip` in [`packages/family-ui`](../../packages/family-ui/README.md) | A family's day is drawn against the clock; a wide screen shows seven beside each other, a phone one with a strip to choose from. The team's `features/team-calendar/AvailabilityGrid.tsx` lays people out against clock time to compare free slots. It preserves hidden and unavailable lanes. |
| Compare text revisions | `shared/LineDiffView.tsx` | Publishing and template review supply their line changes and control the height and unchanged state. |
| Explain a contact match | `features/comms/contacts/EvidenceChips.tsx` | The suggestion row and review summary use the same ranked chips. The summary adds the model's explanation. |
| Set rolling trigger status | `features/triggers/RollingStatusField.tsx` | Both interval and repeating schedules edit the same field and show the same help. |

## Consolidation order

1. Compare existing canonical components with their consumers. Record the
   repeated behavior, the proposed owner and the legitimate exceptions.
2. Consolidate a coherent family at a time. Fields, tables and feedback can
   share foundations while boards, chat and editors retain feature composition.
3. Preserve CSS classes, tokens, semantics and initial appearance. A visual
   change needs an identified inconsistency and matched before/after evidence.
4. Verify each affected route and material state at desktop and phone widths.
   The app map is coverage input; it is not proof those journeys were tested.

A developer-only fixture should import these production components, show
variants/states with deterministic data, and use the existing `admin/e2e/`
Vite fixture convention. It must be opt-in, absent from ordinary bundles and
navigation, and reusable for headless screenshots. Start with fields, lists,
identity, feedback and overlays; complex feature fixtures remain beside their
features rather than copying their business logic into a giant gallery.

## Runnable preview

Run the admin dev server with `NESSIE_UI_CATALOG_E2E_FIXTURE=1`, then open
`/e2e/ui-catalog/index.html`. Search the directory by component name or source path. The index lists top-level named JSX-rendering functions, wrapped components and classes in production admin TSX, with a GitHub link to each definition. Lazy route aliases and re-exports lead back to their implementation.

Use `?family=calendar`, `?family=pagination`, `?family=diff`, or `?family=controls` (or selection, status,
identity, containers, lists, feedback, navigation, overlays). Overlay state
`&state=open` starts the real Dialog open. The fixture imports production
components and CSS; its plain HTML heading/navigation only indexes examples.
It is not linked from product navigation and is excluded from ordinary builds.

For automated checks stop the preview server, then run
`pnpm --filter @nessie/admin test:e2e:ui-catalog` with
`NESSIE_ADMIN_PORT` and `UI_CATALOG_SCREENSHOTS` set. The screenshot directory
must be outside the worktree. The runner starts its own dev server and refuses
to adopt an occupied port. The headless runner captures every family at
1280 and 390 pixels, plus open dialog/menu states, and checks validation wiring
and basic interactions. These are new preview screens with no prior equivalent.

Complex journeys remain in `admin/e2e/`: `workflow-designer`, `board-list`,
`attachment-viewer`, `sidebar-menus`, `screen-bar`, and `newsletter`. Their own
runners exercise feature logic; the catalog does not duplicate that logic.

Refresh the full source map after adding or removing a route or TSX source with
`node scripts/ui-source-inventory.mjs`. `--check` verifies freshness and checks
that canonical source paths in this catalog exist. This lightweight inventory
check is not a visual or accessibility test.

The preview matrix covers representative supported states rather than every
combination of props. The generated map also indexes package TSX (including
sign-in surfaces) and native Swift/Rust/Java/Kotlin sources separately. Native
source counts include bridge and service code and do not imply extra screens.

## Preview evidence matrix

The runner captures each row at 1280×900 and 390×900. Files are named
`new-<family>-<width>.png`; open overlays have their own names below. These
previews have no base-revision equivalent. Product changes still require
matching base/final captures from their feature journeys.

| Family | Visible examples |
| --- | --- |
| directory | Search by definition or source path, page through matches and follow the source link |
| calendar | Seven days on desktop. On a phone, select Tuesday to see an empty day, then Today to return to Monday's choir practice. Both sizes use the family's hour grid. |
| pagination | A 64-record list with page navigation, range, page size changes and disabled boundaries |
| diff | Added, removed and unchanged lines using the publisher and agent template renderer |
| controls | Primary/secondary/danger/disabled buttons; normal, compact/mono, invalid and disabled fields; select; textarea |
| selection | Default/row/touch checkboxes and disabled checked checkbox; off/on/mixed/disabled switches |
| status | Seven pill tones; small sentence-case chip; section label; ordinary/external/removable project labels; five notice tones |
| identity | Initials at 24/32/48/56 px; glyph fallback; muted bordered tile |
| containers | Row/section/attention cards; facts inside a card, standalone rows and grid |
| lists | Populated/empty/loading record tables; populated/empty embedded tables; record list |
| feedback | Empty state; failed query with retry; idle/saving/saved/failed save status; detail skeleton |
| navigation | Tablist and full-width radio group, selected and disabled choices |
| overlays | Closed dialog/menu controls; `new-dialog-open-<width>.png`; `new-menu-open-<width>.png` |

The screenshot runner also asserts field error association, checkbox selection,
Escape dismissal, and absence of page exceptions. Reviewing the generated
images remains required: a screenshot file is not proof its layout is correct.

## Audit and delivery status

The [surfaces audit](surfaces-audit.md) records table, list, container and layout
findings and their delivery status. The [controls audit](controls-audit.md)
records form, selection and feedback findings. The [navigation audit](navigation-audit.md)
tracks route actions, Back, tabs and arrival state. The
[header actions audit](header-actions-audit.md) tracks shared screen-bar slots
and action ordering. Those ledgers distinguish a
confirmed duplication from a candidate that still needs behavior and visual
comparison.

The app map covers source declarations across admin, public web, reusable
packages and native boundaries. It is not a claim that every screen has been
visually exercised. The catalog preview was rendered headlessly on Windows
Maxis at desktop 1280 and touch-enabled phone 390 pixels with the Classic
palette: all 22 family/overlay captures were inspected. Field error association,
checkbox selection and overlay dismissal passed without page exceptions.
Product before/after verification belongs to the actual-consumer journeys in
the audit ledgers; native application behavior was not tested by this preview.
