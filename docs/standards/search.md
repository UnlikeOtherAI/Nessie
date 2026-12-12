# Search

One server search answers every search box and the agent's own search tools
(`docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md`).

- **Contract:** `packages/schemas/src/entity-ref.ts` (`OBJECT_KINDS`,
  `EntityRef`, `EntityCard`, the exhaustive `KINDS` record and its inverse
  `parseEntityPath`) and `packages/schemas/src/entity-search.ts`
  (`GET /api/v1/messaging/search`, `EntitySearchResponse`, `SearchCoverageEntry`,
  `SEARCH_KIND_CAPABILITIES`).
- **Service:** `packages/retrieval/src/entity-search.ts` (`searchEntities`).
  It normalises the text (NFC), takes out exact references (`<kind>:<id>`, a
  bare UUID, or a pasted Nessie link), builds one Unicode-aware `simple`
  prefix query with `buildLexicalTsQuery(text, 'any')` (no stopword list, no
  language detection), fetches at most one query vector outside any
  transaction, and runs each offered kind's generator in parallel. A remote
  authority has a 4 s deadline; local results never wait for it.
- **Mode rule:** an agent- or program-facing text search matches **any** query
  word and ranks by how many distinct words matched (coverage), so one absent
  word never hides an otherwise matching row. A picker the person types into
  to narrow a list keeps **all** words required through an explicit option.

  | Surface / caller | Entry point | Mode |
  | --- | --- | --- |
  | Assistant `ticket_search` | `worker/src/run/pa-tools/ticket-search.ts` → `searchProjectTasks({ textMode: 'any' })` → `listTicketTextMatches` | `any`, coverage leads the keyset order |
  | MCP `nessie_task_search` | `api/src/mcp/tools/task-search.ts` → `searchTasksForUser(…, 'any')` → `searchProjectTasks` | `any`, coverage leads the keyset order |
  | Ticket pickers and epic list | `GET /api/v1/tasks/search` (`api/src/routes/tasks.ts`) → `searchTasksForUser(…, 'all')` → `TicketSearchPicker`, `useEpicTickets` | `all`, keyset order |
  | Shared search and `agent_list` agents | `agent-list.ts` (`searchEntitledAgents` → `matchNamedRows`) | `any`, coverage before field-weighted score |
  | Shared search and `people_search` people | `team-people-search.ts` (`searchTeamPeople` → `matchNamedRows`) | `any`, coverage before field-weighted score |
  | Shared search projects | `project-directory.ts` (`searchAdmittedProjects` → `matchNamedRows`) | `any`, coverage before field-weighted score |
  | Project directory lookup box | `GET /api/v1/tasks/projects/search` → `listProjectDirectory` → `searchAdmittedProjects({ mode: 'all' })` | `all` |
  | App Store search box and shared-search `app` kind | `packages/mcp-manage/src/apps/app-search.ts` (`searchStoreApps`) | `any` (`buildLexicalTsQuery`), `simple \|\| english`, coverage before `ts_rank_cd` |
  | Agent Store search box | `packages/team-admin/src/agent-store/catalogue/search.ts` (`searchAgentListings`) | `any` (`buildLexicalTsQuery`), `simple \|\| english`, coverage before `ts_rank_cd` |

  For `ticket_search` and `nessie_task_search`, the sealed keyset cursor binds
  the coverage anchor and the text mode alongside the viewer, credential and
  filters, so a cursor cannot be replayed across modes or by another caller.
  Every arm keeps its admission inside its own `WHERE`, before `ORDER BY` and
  `LIMIT`, so a hidden row never takes a visible row's place or enters a count.
- **Admission:** every generator puts the selected team and its owner's read
  rule inside every candidate `WHERE`, before any ranking or limit. Exact ids
  take the same admitted path as any other hit, and cards are admitted again
  at materialisation. Restricted passages are omitted rather than quoted.
- **Browser:** `admin/src/facades/search/hooks.ts` (`useEntitySearch`). One
  `GET /api/v1/messaging/search` per settled query (250 ms debounce). The top bar asks
  local kinds only, four per kind; `/search` asks every offered kind, with a
  "More" button per kind that pages one kind through its sealed continuation.
  Cards render through `KINDS` (`SearchKindSection`, `EntityCardRow`).
- **Agent tools:** `message_search` and `ticket_search` call the same service
  with their own reach and stamp only the returned hits' `basis`.

## Per-kind coverage

The table below is generated from `SEARCH_KIND_CAPABILITIES` in
`packages/schemas/src/entity-search.ts` and checked against every generator's
passage fields by `admin/test/search-sweep-guard.test.ts`. Kinds whose sweep
has not landed yet report `outside_search` until their owner wires them into
`api/src/services/entity-search-generators.ts`.

| Kind | Authority | Arms | Passage fields |
| --- | --- | --- | --- |
| `ticket` | `local` | words, meaning, exact | `title`, `body`, `comment`, `custom_field`, `external_key` |
| `message` | `local` | words, meaning, exact | `body` |
| `document` | `local` | words, meaning, exact | `title`, `body` |
| `channel` | `local` | words, exact | `name`, `description` |
| `project` | `local` | words, exact | `name`, `description` |
| `person` | `local` | words, exact | `name`, `email` |
| `agent` | `local` | words, exact | `name`, `role` |
| `app` | `local` | words, exact | `name`, `description` |
| `memory` | `local` | words, meaning, exact | `body` |
| `mail_message` | `local` | words, meaning, exact | `subject`, `body` |
| `mail_thread` | `remote` | words, exact | `body` |
| `crm_record` | `remote` | words, exact | `name` |

## What coverage tells the person

Every response carries one entry per `ObjectKind`, in order:

- `searched`: the kind was searched to completion (`more` says whether a
  further admitted row exists; there are no counts).
- `partial`: hits are shown, but the authority cannot promise completeness
  (`remote_admission`, or `some_sources` when a named account failed).
- `timed_out` / `unavailable`: a remote authority missed the 4 s deadline or
  failed; no hits from it are shown.
- `not_connected`: the viewer has no account of that kind connected.
- `not_offered`: `outside_search`, `section_disabled` (named to the viewer)
  or `not_requested` (never named as a gap).

## Focused checks

- `pnpm test:admin:component knowledge-projects` runs the sweep guard
  (`admin/test/search-sweep-guard.test.ts`), the one-key facade and grouping.
- `node admin/scripts/run-tests.mjs ui test/search-one-read.test.tsx test/topbar-search-on-demand.test.ts`
  covers one read per settled query, per-kind "More" and coverage states.
- `pnpm --filter @nessie/retrieval test` covers pasted Nessie links
  (`parseEntityPath`); `pnpm --filter @nessie/admin test:e2e:search` runs the
  local headless desktop and phone journey against a fresh stack.
- `pnpm lint:translations`, `pnpm lint:navigation-surfaces` and
  `pnpm lint:admin-first-load` gate the UI.
