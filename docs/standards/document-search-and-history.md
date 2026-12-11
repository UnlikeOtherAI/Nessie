# Document search, listing and history for paired agents

A connected program finds documents and reads their history with four
Documents tools. Each runs the function the Documents screens call, for the
same person in the selected team. All four use `documents_read` and the
`read` runner. The tool list and scopes are in
[paired agents](paired-agents.md#the-tools).

## The tools

| Tool | Inputs | Answer |
| --- | --- | --- |
| `nessie_doc_search` | `query`, optional `spaceId`, `limit` (1–50, default 20) | `hits`: `id`, `title`, `kind`, `spaceId`, `snippet`, `updatedAt`, best first |
| `nessie_doc_list` | `spaceId`, optional `cursor`, `limit` (1–200, default 100) | `pages`: `id`, `title`, `kind`, `updatedAt`, `parentPageId` unless at the root, `childPageIds` unless empty, and `nextCursor` |
| `nessie_doc_versions` | `pageId`, optional `cursor` | `versions`, newest first, 50 per call, and `nextCursor` |
| `nessie_doc_get` | `pageId`, optional `versionId` | The page and its `editingTools`; with `versionId`, the page's `id`, `title`, `kind`, `spaceId`, `latestVersionId`, `publishedVersionId`, and that `version` with its `body` |

A version in the list has `id`, `versionNumber`, `createdAt`, `authorType`,
`authorId`, `changeComment`, and `latest` and `published` flags. Neither list
carries page bodies or version objects; `nessie_doc_get` reads one page and
`versionId` reads one earlier version.

## One search, one admission

- **Search.** `nessie_doc_search` and `POST /api/knowledge-base/search` both
  call `searchKnowledgePages` (`api/src/services/knowledge-page-search.ts`)
  after the `knowledge_page` `search` policy. With query text and a provider
  that supports it, the search is hybrid; otherwise it is the keyword search.
  The provider filters to the spaces this viewer may read in the selected
  team, then keeps only pages whose history, or published version, the viewer
  may read. A published-only reader gets the published version's caption and
  words, never a draft's passages. A `spaceId` in another team, or one the
  person cannot read, returns no hits, as an unknown space does. No hits
  means nothing readable matched, not that nothing exists.
- **Space list.** `nessie_doc_list` reads the space's summaries through
  `provider.listPageSummaries` — the projection behind
  `GET /api/knowledge-base/spaces/:spaceId/page-summaries` — after the `view`
  policy, the space check and the live viewer. Unreadable pages are filtered
  out before the list is sliced, so a hidden page changes no row, order or
  cursor target and is never counted. With `includeRowFacts: false`, no
  Finder-only size, MIME, share or indexing queries run.
- **Published-only page read.** `nessie_doc_get` without a `versionId` admits
  the page as `GET /api/knowledge-base/pages/:pageId` does, with the published
  projection enabled. A reader who may see only a page's published version
  gets that projection (`publishedReadOnly: true`, its published caption and
  words, `editingTools: []`). History, older-version and write calls keep the
  whole-history admission and refuse that reader as a missing page does.
- **Version list.** `nessie_doc_versions` admits the page as
  `GET /api/knowledge-base/pages/:pageId/versions` does: the `read` policy,
  the page's space or a share, then every retained version's source
  boundary. It then keeps each version the viewer may read, through
  `readableKnowledgePageVersions` (`api/src/routes/knowledge-base-file-access.ts`),
  the function the route calls. A reader of the published version only, a
  former share holder and a page in another team get the same answer as a
  missing page.
- **Sealed cursors.** `nessie_doc_list` and `nessie_doc_versions` seal their
  `nextCursor` with the deployment's cursor secret, the person, the agent
  credential, the organization, the exact space or page, and the page size
  (`limit` for `nessie_doc_list`). A cursor is valid for ten minutes; one
  replayed by another credential, against another space, page or limit, or
  altered, answers `CURSOR_INVALID`. Without a cursor secret or an agent
  credential, both tools refuse before reading.
- **One older version.** `nessie_doc_get` with a `versionId` admits the page
  the same way, then reads that version through `readableKnowledgePageVersion`,
  as the version download, preview and contents routes do. A version of
  another page, or an unknown one, answers
  `Version not found, or not one this account can use.`

The search's query embedding is a billed model call. It happens only after
the scope, policy and team checks pass.

## Verification

`pnpm --filter @nessie/api test:mcp-doc-search` runs, with a migrated
`DATABASE_URL`:

- `api/test/mcp-doc-search-versions-postgres.test.ts`, which asks the route
  and the tool the same question for a member, a published-only reader, a
  share-only reader, the organisation owner with team A and with team B
  selected, and a team B member. It checks search parity, page-read parity
  (including the published-only projection), version parity and paging to the
  end of a 53-version page. It then checks the same parity after a share is
  revoked and granted again, after a restricted draft is published, and after
  the reader joins the restricted project. Hidden twins in another team, in a
  private space and behind a source the reader lacks outscore the admitted
  hits. They change no hit, order or cursor with team A or team B selected.
  Each refusal (scope, policy, missing or hidden page, foreign version,
  replayed or cross-page version cursor) has a matched allow, and no refused
  call embeds a query or writes a row. One journey drives the real MCP server
  and runners in process: schema discovery, the wrong-runner refusal, a
  search, the version list, an older version, and a foreign cursor refused as
  `CURSOR_INVALID`.
- `api/test/mcp-doc-list-postgres.test.ts` (`api/test/mcp-doc-list-fixture.ts`),
  on a 1,000-page space and an 80-page space with folders, files,
  spreadsheets and packages. It checks route parity of the summaries, the
  1,000-page walk with no page twice, the 80-page answer under 20,000
  characters, hidden twins in both teams (MC-H1, MC-H3), uniform missing,
  private and sibling-team refusals (MC-H2), and cursor replay across
  credentials, secrets, spaces and limits.
- `mcp-skills` (D1–D11), `mcp-document-formats`, `mcp-tool-scopes`,
  `mcp-tool-sections` and `mcp-oauth-rules`, which hold every tool to its
  scope, its section, its skill and its declared `read` effect.
