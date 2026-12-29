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

Agent Activity can receive a page with no visible messages and a cursor for
older ones. The agent page journey (`state=message-retry`) checks that Next
stays available and failures do not display empty-page counts. Retry repeats
the read. Restart from newest clears a cursor belonging to this agent, even
after Previous reaches page one with a backward cursor.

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
