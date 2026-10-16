# List pagination and remembered display sizes

An owning list closes with `PaginationFooter`, pinned below its scrolling rows.
Its 10/25/50/100 selection persists in this browser independently per named list,
within the admitted server, human, organisation and selected team. The stored
value contains only the display size. Cursors and server rows retain their
existing contracts; resizing starts at the first page. A valid URL limit takes
precedence for that visit and does not silently change the saved preference.
Unavailable storage leaves the control usable for the current visit.

`usePagedList({ preferenceKey: 'stable-owning-list' })` supplies the shared
footer contract and durable default. A client-side list uses
`usePageSizePreference` with the same stable naming rule. Keys name surfaces,
not transient cursors, search text, filter values or record identifiers.
Separate CRM object lists and Contacts lifecycle stages have distinct keys.
The API and hook remain bounded at 100; Skills and their history retain their
existing maximum of 50. A remembered value outside a surface's supported size
options is ignored.

`labelMode: 'page'` reports only the current page's row count when a bounded
candidate page can lose rows to live source checks. This does not change how
Previous works: Task Sets retain server reverse reads and existing backward
URLs. Forward-only providers still use `backward: 'trail'`.

Channel Automations pages installations for that channel and takes each displayed
name from its owning template's live read-time join. Its footer is outside the
one body scroller in both conversation tabs and Details. Designer test-run
looks up the saved template's installations live, following bounded pages
before deciding that another installation is needed. Trigger setup explicitly
reads a complete option inventory; it never treats the first 100 as complete.

Saved Replies' page and composer share one paged space selector and remembered
size. Space eligibility is selected-team/readability scoped on the server;
the client does not drain all spaces or count a locally filtered page. Knowledge
retains its existing provider limit of 200 and envelope adapter.

`GET /api/knowledge-base/spaces?teamOwnedOnly=true` is the selector's explicit
ownership filter. Its spaces-specific query schema accepts only `true` or
`false`; it is optional and false preserves ordinary discovery. The provider
intersects the readable-space predicate with `KnowledgeSpace.teamId` equal to
the admitted viewer's selected team, before count and either cursor direction.
A readable project, personal or agent home with another owning scope is not
silently made a team-owned reply source. A viewer without a selected team gets
no matches. The flag accepts no arbitrary team UUID and cannot widen a grant.
Existing `projectId`, `includePersonal`, internal agent filters, opaque cursor
format, backward traversal and the 200-row provider ceiling remain intact.

Intentional whole-inventory readers (Saved Reply import, workflow setup and
skill category/bundle reads) require pagination metadata. A missing continuation
or repeated cursor is an incomplete read, not successful completion. An empty
page with a valid continuation still advances. Imports finish this read before
writing any replies. Cursor state belongs to one read, so a refetch begins a
fresh walk. Provider tokens, message history and collection deltas retain their
own protocols.

Focused regressions and measurement limitations are recorded in
[bounded selectors](bounded-selector-pagination.md).

The preference adoption covers Agents, Computers and their sessions, Projects,
Triggers, Alerts, Policy rules, Task sets and items and document/prerequisite
pickers, each Workflow column, Pricing, Feedback, Search tasks, Documents,
Research, AI models, People, Invitations and targets, Contacts and lifecycle
stages, Customer records, CRM directories/related-record lists/reference pickers,
Audit log, Agent to-dos and activity messages, Skills/categories/history, News, Tools,
Connections, Statuses, Teams, personal/organisation programs, Access keys,
Security sessions, import receipts, merge suggestions and system tool feedback.
Connected Mail's provider-cursor list, the owning Threads Inbox and HubSpot
sync review also use the shared footer and saved sizing. HubSpot review reads
at most the selected page plus one continuation row, retaining its default of
10 for new viewers and its viewer/team/run authorization. Its review rows scroll
inside a bounded pane above the footer; names and company context identify
counterparts without adding provider IDs to every row.

Intentional exclusions are bounded Dashboard previews (five rows with View all),
agent-authored ticket previews in chat (ten rows), catalogue shelves, Finder
columns and continuous conversation/comment feeds. These retain their existing
preview or continuous-scroll behavior rather than pretending to be full-page
tables. Full activity/history lists have their own owning pagers.

Run focused pure preference, cursor and read-projection regressions through
`pnpm exec turbo run test:index-pagination --filter=@nessie/admin` with
`DATABASE_URL` exported. The ordinary admin unit suite also includes them. Run local-only headless browser proof:

```sh
NESSIE_PAGINATION_ARTIFACTS_DIR=/absolute/evidence/path \
  pnpm --filter @nessie/admin test:e2e:pagination-preferences
```

The harness starts hot-reload Vite on the worktree's resolved port and exercises
the actual Agents, Computers, Teams, Threads Inbox and HubSpot review surfaces over bounded fixture reads.
At 1280 and 390 px it proves 100 survives a reload and a fresh navigation,
Computers retain an independent choice, client-side Teams retain their size,
another viewer gets the default, and the first viewer's choice is restored.
Screenshots belong outside disposable worktrees. The journey also opens the real Mail route over the existing provider fixture,
proves a bounded request of 100 after selection and reload, and checks that its
footer stays visible. Provider mailbox and HubSpot browser journeys retain
responsibility for their own operational actions.
Browser/component rendering tests remain local and outside CI.
