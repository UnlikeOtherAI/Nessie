# Admin data and feedback components

Audit of the `admin/src/pages` and `admin/src/components/features` surfaces at
`9f9e25f798b0694c87484664c2351924b73e2168` (2026-10-16). This is a source
review; it does not change runtime code and does not estimate emitted bundle
bytes.

## Owners and current reach

The shared owner depends on the decision a person is making:

| Job | Owner | Current adoption in pages + feature components |
|---|---|---:|
| Scan columns and act on a record | `DataTable` (`admin/src/components/shared/DataTable.tsx:150`) | 47 JSX calls in 43 files |
| Browse non-tabular records | `RowList` + `Row` (`admin/src/components/shared/RowList.tsx:48`, `:198`) | 68 calls in 56 files |
| Read loading, failure and empty query states | `QueryState` (`admin/src/components/shared/QueryState.tsx:70`) | 201 calls in 164 files |
| Explain a successful empty result | `EmptyState` (`admin/src/components/shared/EmptyState.tsx:44`) | 117 calls in 84 files |
| Finish a paged list | `PaginationFooter` (`admin/src/components/shared/PaginationFooter.tsx:36`) with `usePagedList` (`admin/src/facades/pagination/usePagedList.ts:142`) | 56 calls in 55 files |
| Search or narrow a body list | `ListToolbar` (`admin/src/components/shared/ListToolbar.tsx:40`) | 9 calls in 8 files |
| Show named facts about one record | `KeyValueList` (`admin/src/components/shared/KeyValueList.tsx:43`) | 13 calls in 10 files |
| Show a labelled metric | `StatTile` (`admin/src/components/shared/StatTile.tsx:36`) | 27 calls in 5 files |
| Announce inline information or an action result | `Notice` (`admin/src/components/primitives/Notice.tsx:89`) | 165 calls in 108 files |

The row owners are not interchangeable: `admin/src/components/shared/SettingsRows.tsx`
owns preference controls that a person changes in place, `RowList` owns records, and
`DataTable` owns columnar data. `RowList` also has a Finder mode for selectable
file-browser rows. The separation is supported by real interaction contracts,
not just styling.

Counts above come from the pinned worktree and are reproducible with
`rg -l '<Component\b' admin/src/pages admin/src/components/features` for
distinct consumer files and `rg -o '<Component\b' ...` for JSX call tags. The scope is
1,042 `.tsx` files under those two roots; this is a file census, not a measure
of routes, visible screens, or JavaScript size. The component tag matcher also
counts calls in leaf components that may not be mounted by a route.

## Remaining work with a clear payoff

| Surface | Finding | Kind of payoff and constraints |
|---|---|---|
| Dashboard table widget, `admin/src/components/features/dashboards/WidgetPanels.tsx:101-163` | This is the only raw product-data `<table>` in the audited roots. It already shares `ExpandableTable`, but draws its own compact, sticky-header table, truncates cells, sorts a bounded dataset locally, and caps rows with a “more rows” note. It also omits the zebra treatment supplied by `DataTable`. The two other raw `<table>` tags in scope render Markdown-authored tables (`channels/MessageMarkdown.tsx:161-164`, `deep-water/ResearchReportReader.tsx:80-82`) and are legitimate rich-text output. | The widget is a narrow visual consistency seam and about 30 lines of table markup; no bundle saving has been measured. A migration must retain compact spacing, sticky headings, truncation, its bounded local sort and `ExpandableTable` ownership. `DataTable` currently has no caller frame/viewport class or compact density prop, so do not nest it in the current `ExpandableTable` or add a generic client-sort mode to solve this one surface. Decide whether to add the smallest widget-compatible table presentation or leave this intentional exception. |
| Agent activity failures, `admin/src/components/features/agents/AgentRunFailuresPanel.tsx:18-35` | The panel spells loading/error/empty separately. Its fetch error is rendered in the muted text colour and offers no retry; `QueryState` distinguishes failure from empty and wires Retry. Its raw divided list is timestamp + message, not a table. | Clear recovery and feedback consistency benefit; no credible bundle estimate. Use `QueryState` for the query triad and keep the domain-specific failure rows unless a `RowList` conversion preserves their current unframed section treatment. |
| App capability review, `admin/src/components/features/apps/AppManageTab.tsx:37-43` | `ReviewCapabilities` has distinct checking, failure and empty lines, but the failure branch offers no retry although it has the query result needed to refetch. The empty branch is meaningful after filtering to the current app's connections. | Clear recovery benefit. Wrap the query states with `QueryState` while keeping the owner gate before the fetch and retaining the app-specific filtered empty message. This is a focused consistency/behavior fix, not a bundle target. |
| Full-page saved replies, `admin/src/pages/comms/CommsSavedRepliesPage.tsx:35-44,107-110,157-168` | The page uses the shared `DataTable`, `QueryState` and `EmptyState`, but its owning list still appends pages behind a custom footer button. The same `useSavedReplies` hook also powers `SavedReplyPicker`, where “More” is appropriate inside a keyboard-driven popover. The search endpoint is POST, ranked results may omit total, and the current hook uses an infinite cursor query. | Possible list-navigation consistency improvement, with URL/search/back behavior as the deciding semantics. Do not convert the shared hook globally or replace picker continuation. If the full page moves to page navigation, give it a page-specific cursor facade that supports this POST search and the no-total result contract; avoid widening generic `usePagedList` solely for this consumer. Source churn is known; byte reduction is not. |

## Patterns that look like duplicates but need a semantic check

There are 43 literal `divide-y` matches across 39 files in the audited roots,
but this is only a candidate census. Examples include editable board-type rows
(`pages/project/settings/TypesSettingsSection.tsx:108-122`), mail and billing
records, publish-review lists, disclosure content and recent-run history. The
shared `RowList` draws a record-list frame when it stands alone and standard
row geometry; a bare divided list does not. Replacing all 39 would create
visible borders or flatten controls unless each row's job and enclosing
surface were checked. Keep settings-control rows in `SettingsRows`; consider
`RowList` for an entity list only when its record framing and interaction
contract match.

The audit found 16 literal `<dl>` tags across 14 files, beside 13 `KeyValueList`
calls in 10 files. Several are structured output, extensible CRM values,
SMS-document summaries or compact tool metadata rather than a fixed set of
label/value facts. `ToolDetailSection.tsx:67-82` is a compact two-column
metadata grid; `KeyValueList`'s grid mode stacks each label above its value,
so it is not a drop-in without a visible layout change. No source survey alone
justifies turning all `<dl>` output into `KeyValueList`.

`StatTile` is used in five files. `comms/dashboard/ConversationsCard.tsx:19-52`
keeps a local trend statistic because the headline number is paired with a
change badge and explanatory hint; `StatTile` has neither interaction. This is
a domain presentation, not an obvious fork. `ListToolbar` appears in eight
files and is concentrated on searchable/filterable directories; do not add it
to every short bounded list. Likewise, continuation controls in catalogue
shelves, pickers and conversation histories are intentionally different from
an owning page's `PaginationFooter` (see `docs/testing/list-pagination.md`).

## Documentation drift and checks for future changes

The “Content system (proposal)” paragraph in
`docs/standards/design-system.md:204-210` still says `QueryState` covers 12
files versus about 60 hand-written triads. The present source census finds 164
consumer files. Treat the older proposal's counts and uncovered-site estimates
as historical, not a current migration backlog; refresh the signpost when that
standard is next edited.

For code changes in these seams, existing focused coverage includes
`admin/test/admin-data-table-interactions.test.tsx`,
`admin/test/query-state-render.test.ts`,
`admin/test/pagination-footer-render.test.ts` and
`admin/test/notice-render.test.ts`. Pagination contract changes also use
`pnpm exec turbo run test:index-pagination --filter=@nessie/admin` with
`DATABASE_URL` exported, and the local headless `test:e2e:pagination-preferences`
journey described in `docs/testing/list-pagination.md`. None was run for this
source-only audit.
