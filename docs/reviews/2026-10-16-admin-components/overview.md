# Admin component reuse and bundle audit

The admin already shares most of its important UI mechanics. The strongest
bundle opportunities concern when optional features load: all seven language
catalogs load at startup, and ticket editors and dashboard grids have several
eager entry points. Finishing popup, icon and form adoption can improve
consistency, but this review does not establish that those migrations will
materially reduce downloaded JavaScript.

This is an audit and implementation backlog. It changes no product UI or
runtime behavior. Nine Luna review passes cover the common component families,
feature owners, loading paths and an independent coverage challenge.

## Scope and baseline

The source baseline is `9f9e25f798b0694c87484664c2351924b73e2168`, with
`admin/src` tree `5824a508b5d558d3ee01c83061d74b94058d7df2`. The inventory's
`lastAdminSourceCommit` records the last commit touching that subtree, rather
than the audit branch's documentation commits.

| Inventory | Scope and meaning |
| --- | --- |
| 2,286 TypeScript modules | Every `.ts` and `.tsx` file under `admin/src` |
| 1,815 component candidates in 1,250 modules | Named PascalCase functions/variables containing JSX; includes local components and excludes JSX-free wrappers and classes |
| 43 feature domains | Every top-level directory under `components/features`, with shared tags and outside importers mapped |
| 381 popup discovery modules | Union of popup-shaped paths, shared overlay calls, direct overlay hooks and relevant literal roles; includes helpers and is not a count of visible popups |
| 1,194 static reachable modules | Conservative relative-import closure from `main.tsx`, before tree shaking; not a compiled bundle count |
| 119 dynamic relative-import edges | Literal `import()` calls within the source inventory; external dynamic packages are listed separately |

The source census is complete for those definitions. Semantic walkthroughs
focus on shared families and concrete product seams; they do not certify every
component, permission decision or UI state. First-party UI outside `admin/src`,
especially `sign-in-surface` and `screen-bar`, is covered explicitly in the
product and coverage reviews.

## Production size snapshot

The public admin HTML and its static script imports were measured on
2026-10-16 at 16:13 UTC. The HTML was unchanged when checked again after the
assets were fetched.

| Asset | Decoded bytes | Local gzip level 9 comparison |
| --- | ---: | ---: |
| `index-Cap7j-XV.js` | 9,657,929 | 2,919,610 |
| `boot-theme.js` | 3,016 | 1,408 |
| Static JavaScript total | 9,660,945 | 2,921,018 |
| `index-BW0hzhzM.css` | 295,942 | See the snapshot |

The main script has no static ESM imports and 123 literal dynamic imports.
The gzip numbers are reproducible local comparisons, not observed HTTP
transfer sizes. Dynamic requests, fonts, images, PDF workers and runtime data
are outside the JavaScript total. The deployment's Git SHA was not exposed, so
this snapshot cannot attribute bytes to the audited source or establish a
before/after saving. Hashes and exact URLs are in
[production-snapshot.json](production-snapshot.json).

## Priorities for reducing startup payload

| Priority | Concrete change to investigate | Why it is a candidate | Preservation and proof |
| --- | --- | --- | --- |
| 1 | Load the selected language and required fallback resources, then consider feature namespaces | `main.tsx` awaits localization; `i18n/catalogs.ts` statically imports all seven catalogs, each with 51 JSON files. Those JSON sources total 6,534,179 bytes including formatting. | Preserve every locale, typed catalogs, initial language choice, fallback behavior and language switching. Compare exact-build startup requests and translated first paint. Source JSON bytes are not predicted savings. |
| 2 | Give the shared ticket/editor feature a deferred boundary covering every startup entry point | Closed sidebar dialogs reach `TaskDialog` and Tiptap. Chat ticket cards reach the same editor through `TicketDialogOverChat`. | Preserve the one ticket implementation, drafts/autosave, create and existing-ticket flows, nested dialogs, Back and focus. Cutting only the sidebar path leaves the editor reachable. |
| 3 | Defer optional dashboard rendering across both the workspace panel and message embeds | The eager Channels route reaches `DashboardGrid`/`react-grid-layout` through `DashboardWorkspacePanel` and through `DashboardPresentation`/`ScaledDashboard`. | Preserve real dashboard thumbnails and message cards, permissions, resizing and opening a full dashboard. A visible embed needs its renderer; the useful exclusion is when no such surface is needed. |
| 4 | Inspect the sign-in package's entry-level styles and conditional error-reporting dependency | Main imports sign-in styles and story styles globally; the error reporter statically imports Sentry before its DSN/runtime guard. | Measure emitted CSS and vendor code. Preserve login first paint, early error capture and the reporting redaction boundary. These are conditional candidates, not established cuts. |
| 5 | Benchmark icon-path consolidation after the larger boundaries | 40 source files reference Lucide and 65 Font Awesome, with 103 unique files. The semantic registry is an eager runtime map. | Reuse `Icon` for matching action/navigation marks; preserve identity, provider and file marks. One registry is an existing design rule. A broad icon rewrite has no demonstrated byte payoff yet. |

The alternate paths matter:

```mermaid
flowchart LR
  Shell[Shell create menu] --> Create[CreateTicketDialog]
  Create --> Ticket[TaskDialog]
  Messages[Channel message body] --> TicketCard[TicketDialogOverChat]
  TicketCard --> Ticket
  Ticket --> Editor[MarkdownEditor and Tiptap]
  Channel[Channel overlays] --> Panel[DashboardWorkspacePanel]
  Panel --> Canvas[DashboardCanvas and grid]
  Messages --> Embed[DashboardPresentation and ScaledDashboard]
  Embed --> Canvas
```

[startup-paths.json](startup-paths.json) reproduces a shortest static path to
each heavy feature and an alternative after excluding both initially proposed
entry modules. It is evidence against treating either single edit as a
complete exclusion.

## Reuse work with a clear existing owner

| Follow-up | Existing owner and boundary | Expected value |
| --- | --- | --- |
| Native search modal | Adopt shared dialog/overlay mechanics while preserving native event delivery and placement; it is the sole bespoke-dialog gate exception | Consistent Back, focus and dismissal; no measured size win |
| Mobile HelpRail | Compare its overlay branch with `Sheet`; keep the wide docked/push rail behavior | Potential removal of repeated drawer mechanics, subject to interaction fit |
| Remaining field wiring | Use `FormControls` inside matching `FormField` boundaries; keep file/color/editor/native special controls distinct | Consistent ids, errors and accessibility |
| Query recovery | `AgentRunFailuresPanel` and app capability review hand-spell failure states without Retry; `QueryState` already owns that behavior | Recovery and feedback consistency |
| Dashboard table widget | Compare its compact/sticky/local-sort presentation with the shared table contract | Small visual seam; retain its bounded widget behavior rather than adding a generic table mode speculatively |
| Hint and icon adoption | Match trigger/semantics before reusing `HoverHint` or `Icon` | Consistency where the existing contract fits; hover-only hints and interactive buttons differ |

The data census shows extensive current adoption: `QueryState` appears at 201
JSX call sites in 164 page/feature files, `RowList` at 68 in 56, and `DataTable`
at 47 in 43. The older content-system proposal's counts are historical.
Avoid planning a wholesale table/list/loading-state rewrite from those old
numbers.

Keep the established common renderers: `Dialog`/`ConfirmDialog`, `Sheet`,
`Popover`/`ContextMenu`, `IdentityTile` and its identity adapters, `TabBar`,
`SidebarMenu`, `ScreenHeader`, `ComposerShell`, `MessageMarkdown`, attachment
viewers and team diagrams. HTML knowledge documents and Markdown messages have
different storage and rendering contracts. Spreadsheet, workflow, board,
dashboard and browser surfaces also have different models and interactions.
Their resemblance does not justify a universal editor or canvas.

## Table of Contents

- [Popups and overlay families](popups.md)
- [Controls, identity, icons, tabs, headers and layout](foundations.md)
- [Tables, lists, pagination and feedback](data-feedback.md)
- [Chat, rich content, editors, previews and canvases](rich-content.md)
- [Startup dependencies and existing lazy boundaries](bundle-loading.md)
- [Independent coverage and recommendation review](coverage-review.md)
- [Agents, computers, models and work tools](product-work-tools.md)
- [Accounts, administration, billing and settings](product-account-ops.md)
- [Clients, integrations, mail and product surfaces](product-client-tools.md)

## Complete source inventory

| File | Use |
| --- | --- |
| [modules.tsv](modules.tsv) | Every source module, size, candidate declarations, static importers, JSX tags and conservative startup reachability |
| [components.tsv](components.tsv) | Every detected component declaration with path and line |
| [jsx-usage.tsv](jsx-usage.tsv) | JSX tag uses with path and line, including native elements |
| [imports.tsv](imports.tsv) | Relative import/export edges, type/static/dynamic kind and source line |
| [external-imports.tsv](external-imports.tsv) | Package references by import kind and consuming files, including first-party packages |
| [popup-map.tsv](popup-map.tsv) | Broad popup candidates, actual shared-shell tags, direct overlay calls and roles |
| [feature-map.tsv](feature-map.tsv) | All 43 feature domains, shared tags, direct outside importers and runtime package references |
| [summary.json](summary.json) | Counts, source tree identity and precise inventory definitions |

Reproduce from the repository root, with its existing dependencies installed:

```powershell
node docs/reviews/2026-10-16-admin-components/inventory.mjs
node docs/reviews/2026-10-16-admin-components/measure-production.mjs
```

The second command reads public static assets and replaces the production
snapshot with a new measurement; it does not execute downloaded code. The
inventory is a point-in-time source map and should be regenerated rather than
hand-edited.

## Verification and implementation follow-ups

This audit ran its source inventory, the production static-asset measurement,
JavaScript syntax checks, whitespace checks and the translation gate on Minis.
It changes documentation and audit tooling only. No production build,
application test suite, browser journey or native build ran for this change.

Before claiming savings from a follow-up, compare production builds of the
same source baseline and candidate with the same build settings. Record module
contributions, decoded/compressed asset sizes, initial-route requests, total
assets and first-open timing. Run headless journeys for login, Channels,
ticket creation, a chat ticket, dashboard message embeds and the full dashboard
as appropriate. Confirm drafts, Back, focus, permissions and all translations
survive. Preserve existing lazy routes, emoji, PDF, Mermaid, spreadsheet and
project-chart boundaries.

Moving code to a shared chunk does not alone reduce total bytes. Vite also
preloads common dependencies when a dynamic import runs, so the requested
route set matters as well as the entry filename. See the official
[Vite loading guide](https://vite.dev/guide/features.html#async-chunk-loading-optimization)
and [Rollup manual chunk documentation](https://rollupjs.org/configuration-options/#output-manualchunks).
Change output grouping only after the emitted graph identifies a concrete
problem.
