# Knowledge Base Requirements (Deterministic + Ephemeral Retrieval)

> Status: target-state design.

> **Superseded in part (2026-07-06):** the retrieval/RAG pipeline, agent tool
> contract (§3), and external-source facade (§2.1) are redesigned by
> [plans/2026-07-06-documents-rag-redesign.md](plans/2026-07-06-documents-rag-redesign.md)
> (hybrid RAG over `KnowledgePageChunk`, `knowledge-base` tool family,
> Librarian agent, ticket-bound docs). Read those sections through that plan.

> Phase B note: this document now describes the future external facade/source tier.
> The first-party authoring envelope is implemented as `KnowledgeSpace`,
> hierarchical `KnowledgePage`, append-only `KnowledgePageVersion`, and `PageLabel`
> behind the `KnowledgeProvider` interface.

## 1) Decision on terminology

This is a **knowledge retrieval + summarization system** with optional RAG-like generation.

It does not need to be full end-to-end RAG in the first phase. The practical model is:

- persist sources and deterministic metadata
- query compact summaries first
- fetch full content only when explicitly requested
- generate synthesized answers only in a bounded, explicit `search.summary` or task-specific path

This avoids context pollution while still allowing sub-agents to discover what exists and retrieve only the needed material.

## 2) Functional requirements

1. The system must ingest external knowledge sources without requiring code changes.
2. Supported source kinds:
   - local folder
   - local file path
   - local MCP documentation endpoint
   - remote URL
3. Ingestion should capture short structured summaries at source level.
4. Every source must expose a canonical metadata record before use:
   - `sourceUri`
   - `kind`
   - `mimeType`
   - `title`
   - `summary`
   - `language`
   - `tags`
   - `updatedAt`
   - `checksum`
5. Search should be available in two modes:
   - deterministic index search (tag/keyword/path/project scoped, stable ordering)
   - semantic search option (optional, if vector index exists)
6. Search should be bounded and compact by default:
   - small `k` with short snippets
   - no automatic full-document injection
   - explicit `read` required to get full body
   - project-aware **opt-in** scope using `projectId` — the default scope is the
     organization, narrowed per space by visibility (see §5)
7. Full content access should support read-level policy checks.
   - cross-project reads require explicit sharing/allow policy.
8. Thread-local ephemeral retrieval must be supported:
   - short-lived shortlist by thread
   - query-derived narrowing, TTL-limited
   - private per-thread cache by actor/channel context
9. Search endpoints must support deterministic pagination and tie-breakers.
10. Tool calls need explainable provenance for UI and audit:
    - whether content is from summary or full read
    - result source IDs
    - team/channel-level visibility reason
    - project-level visibility reason must be explicit in every response

## 2.1) Data model

### Prisma models

```prisma
model KnowledgeSource {
  id              String   @id @default(uuid())
  organizationId  String   @map("organization_id")
  projectId       String   @map("project_id")
  sourceUri       String   @map("source_uri")
  kind            String   // 'file' | 'folder' | 'url' | 'mcp'
  mimeType        String?  @map("mime_type")
  title           String
  summary         String?
  language        String?  // BCP-47
  tags            String[]
  checksum        String?
  status          String   @default("active") // 'active' | 'indexing' | 'error' | 'removed'
  createdBy       String   @map("created_by")
  createdAt       DateTime @default(now()) @map("created_at")
  updatedAt       DateTime @updatedAt @map("updated_at")

  organization    Organization @relation(fields: [organizationId], references: [id])
  documents       KnowledgeDocument[]
  shareGrants     KnowledgeShareGrant[]

  @@index([organizationId, projectId])
  @@index([tags], type: Gin)
  @@index([updatedAt])
}

model KnowledgeDocument {
  id              String   @id @default(uuid())
  sourceId        String   @map("source_id")
  title           String
  summary         String?
  body            String?  // full content, nullable for large docs stored externally
  bodyRef         String?  @map("body_ref") // object storage reference for large docs
  language        String?
  checksum        String?
  chunkIndex      Int?     @map("chunk_index") // for chunked documents
  createdAt       DateTime @default(now()) @map("created_at")
  updatedAt       DateTime @updatedAt @map("updated_at")

  source          KnowledgeSource @relation(fields: [sourceId], references: [id], onDelete: Cascade)

  @@index([sourceId])
  @@index([updatedAt])
}

model KnowledgeShareGrant {
  id                String   @id @default(uuid())
  sourceId          String   @map("source_id")
  targetProjectId   String   @map("target_project_id")
  actions           String[] // ['search', 'read']
  grantedBy         String   @map("granted_by")
  grantedAt         DateTime @default(now()) @map("granted_at")
  expiresAt         DateTime? @map("expires_at")

  source            KnowledgeSource @relation(fields: [sourceId], references: [id], onDelete: Cascade)

  @@unique([sourceId, targetProjectId])
}
```

### Response types (for `packages/schemas`)

```ts
type KnowledgeSourceId = string & { readonly __brand: 'KnowledgeSourceId' };
type KnowledgeDocId = string & { readonly __brand: 'KnowledgeDocId' };

type KnowledgeSourceRecord = {
  id: KnowledgeSourceId;
  projectId: string;
  sourceUri: string;
  kind: 'file' | 'folder' | 'url' | 'mcp';
  mimeType?: string;
  title: string;
  summary?: string;
  language?: string;
  tags: string[];
  checksum?: string;
  status: 'active' | 'indexing' | 'error' | 'removed';
  createdAt: string;
  updatedAt: string;
};

type KnowledgeSearchHit = {
  docId: KnowledgeDocId;
  sourceId: KnowledgeSourceId;
  title: string;
  snippet: string;
  score?: number;
  visibilityReason: string;
  policyChainTrace?: string[];
};

type KnowledgeReadPayload = {
  docId: KnowledgeDocId;
  sourceId: KnowledgeSourceId;
  title: string;
  body: string;
  language?: string;
  summary?: string;
  visibilityReason: string;
  policyChainTrace?: string[];
};

type KnowledgeSearchSummary = {
  answer: string;
  citations: Array<{
    docId: KnowledgeDocId;
    spans: string[];
    score: number;
  }>;
  visibilityReason: string;
  policyChainTrace?: string[];
};
```

## 3) Suggested tool contract

Single logical tool family: `knowledge-base` with action enum.

Required actions:

- `link`: register a new source or a source container
- `reindex`: refresh existing source metadata/index chunks
- `summarize`: compute/refresh source summary at ingestion time
- `search`: return compact hit list and provenance
- `read`: fetch specific document content by `docId`
- `search.summary`: return a compact synthetic answer with citations (`docId`, sentence spans, score)

Recommended action payload shape:

```ts
// accessContext uses the canonical AccessContext from shared-type-contracts-spec.md section 9.
// Do not duplicate the shape here — import from packages/schemas.
interface KnowledgeBaseToolInput {
  action: "link" | "reindex" | "summarize" | "search" | "read" | "search.summary";
  accessContext: AccessContext;
  projectId?: string;
  sourceUri?: string;
  sourceType?: "file" | "folder" | "url" | "mcp";
  docId?: string;
  query?: string;
  topK?: number;
  limit?: number;
  cursor?: string;
  sort?: "updatedAtDesc" | "scoreDesc" | "titleAsc";
  tags?: string[];
  ephemeral?: boolean;
  // Visibility is enforced by the policy engine (see policy-enforcement-spec.md §6.7), not by a filter param.
  // Callers cannot bypass policy by requesting a specific scope.
  ttlMs?: number;
}
```

## 3.1) HTTP contracts

Preferred interface is per-action endpoints. A shared action body schema is acceptable when client transport is constrained.

- `POST /api/knowledge-base/link`
- `POST /api/knowledge-base/reindex`
- `POST /api/knowledge-base/summarize`
- `POST /api/knowledge-base/search`
  - accepts `query`, `labels`, `projectId`, `spaceId`, `limit`, `cursor`, and
    `mode: 'keyword' | 'hybrid'` (defaults to `hybrid` when query text is
    present, `keyword` otherwise).
  - **keyword** mode: case-insensitive substring (`ILIKE '%q%'`) over page
    **title**, **summary**, and **label** names, backed by `pg_trgm` GIN
    trigram indexes (`native-search.ts`). Page `metadata` is not searched.
  - **hybrid** mode (implemented): the shared search's document generator
    (`document-search-generator.ts` over `native-search-hybrid.ts`; the same
    one `GET /api/search`, `nessie_doc_search` and `kb_search` use). RRF
    fusion of a lexical channel over the chunks' stored `english` vector,
    queried with every word in any script as a required prefix
    (`buildLexicalTsQuery`, no `OR` or quoted phrases), and a semantic pgvector
    cosine channel (HNSW, cosine ≥ 0.3) over `knowledge_page_chunks`, held to
    the version this viewer reads: the latest when every version is readable,
    otherwise an authorised published one. A pasted page id is an exact
    match under the same admission. Hits carry matched `passages` (content +
    plain-text offsets + score) and a match-windowed `snippet`; a restricted
    page is found but has no snippet or passages. Degrades to lexical-only
    when no query embedding is available. Query embeddings come from the org
    model client, cached 15 min per normalized query and billed to the token
    ledger.
  - Both modes enforce viewer access inside SQL: the readable-spaces filter
    (`readableSpaceIdsSql`, mirrors `canReadSpace`), page privacy and the
    readable version are admitted before any rank or limit, and the hits are
    read again under the same admission — no post-filtering.
- `GET /api/knowledge-base/recent-pages` (implemented,
  `api/src/routes/knowledge-recent-pages.ts`)
  - query: `projectId` (**required**, UUID), `limit` (optional; defaults to 5,
    clamped server-side to 20 — an over-large ask is capped, not rejected).
  - answers "what was last written down in this project", across **every space
    of that project the caller may read**. It is a recency read, not a search:
    no query text, no snippets, no scoring.
  - response `data`: `[{ id, spaceId, spaceName, title, kind, status,
    updatedAt }]`, ordered `updatedAt DESC, id DESC`, served by the
    `(organization_id, project_id, updated_at DESC, id DESC)` index on
    `knowledge_pages`. Deliberately no `summary` and no version envelope — the
    contract is exactly what a capped list renders.
  - excludes soft-deleted pages, pages in soft-deleted spaces, and pages with
    `status = 'archived'`.
  - access: the `knowledge_page:view` policy gate, then the project-reach gate
    the project/board/iteration reads use (a project the caller cannot reach
    404s as `PROJECT_NOT_FOUND` rather than returning an empty list), then the
    same in-SQL readable-spaces pre-filter as search
    (`readableSpaceIdsSqlForViewer`, mirrors `canReadSpace`) — one access rule,
    not a second one. Provider seam:
    `KnowledgeProvider.listRecentPages` (`packages/knowledge/src/native-recent-pages.ts`).
  - why server-side: the client alternative is `GET /spaces?projectId=` plus one
    `GET /spaces/:id/pages` per space (1 + N, N unbounded), each returning full
    page lists only to keep five rows, re-deriving access filtering the server
    already owns.
- `POST /api/knowledge-base/read`
  - accepts `docId`, `projectId`, `accessContext`
- `POST /api/knowledge-base/search-summary` (or `search.summary`)
  - returns compact cited summary
- `POST /api/knowledge-base/projects/{projectId}/share`
  - source-level grant: `{ accessContext, targetProjectId, sourceId, actions: ['search','read'], expiresAt }`
  - shares an entire knowledge source to the target project; document-level sharing is not supported in Phase 3
- `POST /api/knowledge-base/projects/{projectId}/preflight`
  - evaluates cross-project visibility and returns actionable deny reasons.

## 4) Deterministic behavior contract

- Default order: `updatedAt DESC, score DESC, title ASC, docId ASC`.
- Full deterministic mode: cursor derived from `(updatedAt, id)` per shared-type-contracts-spec.md section 3. When a non-default sort is active (e.g. `scoreDesc`), the cursor includes `(sortValue, updatedAt, id)` for stable tie-breaking.
- Search results should not include full docs unless `read` is requested.
- Every response should include pagination and cache metadata to keep clients resumable.
- Thread-level `ephemeral` search must include `ttlMs` and source cap metadata.
- Every search/read response must include `visibilityReason` and `policyChainTrace` for explainability.

## 5) Security and policy constraints

- Per-team/channel/project per-action roles for search/read/summarize/reindex.
- Source allowlist/denylist for remote URLs and MCP hosts.
- Audit events use the canonical `AuditAction` names from [audit-trail-spec.md](./audit-trail-spec.md): `kb.source.linked`, `kb.search.executed`, `kb.document.read`, `kb.search.summary`, `kb.source.reindexed`, `kb.source.removed`, `kb.share.granted`, `kb.share.revoked`.
- **Default policy rules.** The RBAC engine is deny-by-default, and the original
  default rule set seeded nothing for `knowledge_space` / `knowledge_page`, so
  every knowledge action returned `POLICY_DENIED` (the feature was unusable).
  `seedDefaultPolicies` now calls `ensureKnowledgeDefaultPolicies`, which grants
  org members (`*`) allow rules for `knowledge_space` view/create/edit and
  `knowledge_page` view/create/edit/read/search, and owners `knowledge_page`
  approve. It is idempotent and runs on every API start, so it backfills existing
  organizations. This is the coarse gate only — fine-grained per-space privacy
  is enforced separately in the knowledge provider (below).
- **Per-space access (fine-grained).** Each space has an access mode enforced in
  `packages/knowledge` (`access.ts`) and applied by every route handler:
  - **Public** — `visibility = organization`: any org member reads and writes.
  - **Public read-only** — `visibility = organization` + `writeRestricted`: any
    org member reads; only members + creator write.
  - **Project** — `visibility = project`: members of the space's `projectId`
    (via `ProjectMember`) read and write.
  - **Private** — ordinary `visibility = private` spaces admit only listed
    `KnowledgeSpaceMember`s plus their human creator. An agent-owned private
    home (`ownerAgentId` set) instead admits human viewers who can see its
    owning agent, plus explicit members; its agent proprietor, subtask children,
    and explicitly granted agents follow the agent access rules. It never falls
    through to ordinary private-space creator access.
  Ordinary-space creators always have full access. **Visibility is the only
  scope for ordinary spaces; an agent-owned space derives its audience from its
  owning agent.** A user grant must name an active member of the same
  organization; it may deliberately grant a private or write-restricted space
  to a person whose project membership is elsewhere, which is the explicit
  cross-project sharing path. A project-visible space remains visible only to
  members of its own project. Space access changes (visibility, sensitivity,
  write restriction, and members) are owner/creator actions; agents cannot
  initiate a widening or a membership change. The
  space list (`GET /api/knowledge-base/spaces`), search, and summarize are
  organization-wide and narrow only when the caller passes an explicit
  `projectId`; they never fall back to the session's `proj` claim, which is just
  the caller's oldest `ProjectMember` row (`session-issuers.ts`) and has nothing
  to do with entitlement. Scoping the list to it hid spaces the caller was
  entitled to read — org-visibility spaces filed in a sibling project, their own
  personal "My Docs" when it was provisioned under a different project — and,
  because the admin treats an empty list as a first visit, made it seed a second
  "General" space beside the real one.
  `listSpaces` applies the readable-space predicate in SQL before pagination;
  its cursor supports both forward and backward traversal, so every entitled
  space remains reachable from the shared pager rather than only the first
  page. Ticket-document routes require the ticket itself to have a project;
  an unassigned ticket returns `TASK_PROJECT_REQUIRED` and never falls back to
  the session's ambient project. A page bound to a ticket must name one in the
  destination space's project, whether it was created by a route or a tool.
  `getSpace`/page reads return 403 to non-readers; create/edit/delete/publish/
  move/restore return 403 to non-writers; search drops unreadable hits. The space
  record exposes the caller's effective `canWrite`. A new space must target a
  project in the active organization that its creator can reach. Pages inherit
  that space project and can move only within their own space; callers cannot
  forge a different project id on page create. A move increments the page
  revision and honours `If-Match` just like an edit. (Schema:
  `KnowledgeSpace.writeRestricted` + `KnowledgeSpaceMember`.)

## 6) Fit with existing docs

- `knowledge-base` tool family in [04-interactive-tools.md](./agent-tool-capabilities/04-interactive-tools.md)
- `functionality.md` tool discovery and context-control sections
- `agent-communication-spec.md` search requirements

## 7) Release safety scenario

- Each project can bind an isolated knowledge corpus for release workflows.
- Isolation comes from `visibility = project` on the space (readable only by
  that project's `ProjectMember`s), not from an ambient list/search filter — a
  space marked `organization` is org-wide by definition and is listed as such.
- Project-specific document links can be promoted/denied to other projects through explicit grants only.

## 8) Additional enterprise scenarios

- Regulated industries:
  - evidence-safe knowledge boundaries for legal/finance/health projects, with visibility reasons on every search/read result.
- Vendor operations:
  - customer-specific document namespaces with no cross-client leakage.
- MLOps and research:
  - model behavior docs and runbooks in project-local namespaces with strict read/share policy.
- Incident response:
  - playbook retrieval from channel-scoped sources and temporary escalation to protected project sources.
- Corporate knowledge curation:
  - onboarding packages can be imported once, then shared across teams only through explicit project grants.

## 9) Implementation note for current code

- No deterministic index/ephemeral cache exists yet.
- Current implementation has no `knowledge-base` runtime family or shared retrieval pipeline; this is target-state only.

## 9.1) Admin presentation (column UX)

The admin renders Knowledge in its own section, not inside the channels column.
On `/knowledge-base` the shell swaps the channels/DMs second column for a
dedicated `KnowledgeSidebarNav` (mirrors how the `/admin` routes swap
that column):

- The second column starts with the Spaces list — styled like the channels list
  (a collapsible "Spaces" header with a `+` that opens a centered
  `CreateSpaceDialog` modal). The selected space expands in place into its
  page/sub-page tree; the current page is highlighted and its ancestor branch
  remains visible, so the sidebar and the page breadcrumbs name the same
  location. The dialog's agent membership checklist uses the shared
  `Team` / lock-bearing `Private` identity marker, as does Space settings, so
  same-named agents remain distinguishable at the access decision.
- The main area uses `KnowledgePane` with the shared `ResponsivePageHeader`: a
  50px leading title/back region and a declarative, right-aligned action list.
  It measures the actual action widths with `ResizeObserver`, keeps the primary
  action visible, and moves low-priority actions into an accessible **More**
  menu rather than allowing a narrow project Documents tab to overlap controls.
  The view choice is a radio menu (**Full page**, **Column**, **Tree**), and
  remains available from **More** when constrained. **Column** is the default
  and the selected view persists in a cookie. This same header is used by page,
  file, and product-document views. Organization storage usage lives in the
  global Knowledge sidebar rather than the per-space action row. The root
  browsing state is a filesystem-style view with folders first, then files, and
  every row starts with a folder/file icon:
  - **Folders** sort first and carry a right chevron to signal they drill in. A
    folder is any page flagged `metadata.folder` (an empty folder created via
    **New folder**) **or** any page that already has children — so folders never
    disappear when emptied. **New folder** (a folder-plus icon in the pane
    actions) switches to **Column** view and drops a Finder-style inline name
    field into the active column; Enter creates the folder under the current
    parent, Escape cancels.
  - **Full page** shows one full-width folder at a time with breadcrumbs.
  - **Column** (`KnowledgeColumns`) renders each level as its own `admin-card`
    column laid left-to-right with horizontal scroll (not edge-to-edge sliding
    panes). The leftmost (space root) column is rendered a little wider than the
    rest. A draggable divider between columns sets a **single shared** column
    width applied to **all** columns at once — drag widens/narrows every column
    together (min 300px), persisted in the `nessie.admin.knowledgeColumnWidth`
    cookie.
  - **Tree** is the documentation-oriented, two-pane view. Its left pane shows
    the expandable/collapsible hierarchy with the same outline icon language
    and soft active-row treatment as Channels; opening Agents keeps this view
    selected and uses the right pane for the agent directory. Opening a
    document, spreadsheet, or uploaded file keeps the hierarchy visible and
    renders its detail in the right pane. Column and Full page/List retain
    their existing full-surface document detail.
  - **Page preview** (`PagePreview`) is a read-only document view (status, title,
    labels, rendered body, backlinks, comments, and document actions) rendered on a
    centered white "sheet" (`.kb-reader`) so content reads like paper — the sheet
    stays white with dark text under **any** theme. Selecting a document opens
    this document state in Tree's right pane or as the existing full-surface
    detail in the other browsing views; **Back** returns to its containing
    folder or the browser root outside Tree, while Tree uses the adjacent
    hierarchy without a duplicate Back. A document is a leaf: it never offers creation
    or renders children. Existing attachments are visible on the document itself
    with list/grid presentation; the section is absent when there are none.
    Add attachment stays available in the floating detail action bar.
    Document and uploaded-file detail keep attachments and comments inline below
    the content or file preview, so reading and discussion form one scrollable
    page. The top header carries only navigation and title. Per-item actions
    (labelled primary Edit where available, Add attachment, history, publishing,
    uploading a new version, downloading, and More) live in a floating, frosted
    bottom bar inside the detail pane, with
    enough scroll clearance that the final comment is never covered.
  - **Editor** (`PageEditor`) and **version History** are full-width. The editor
    fills the whole main area as a borderless writing canvas: the title and body
    are edited in place with descriptive placeholders, labels sit below the
    body, and there is no separate Summary field.
    While editing, its header shows a non-interactive, truncated location trail
    from the space through ancestor folders to the current draft title, after
    the **Edit document** heading, and the one save status line beside it.
    An existing document saves as it is typed: the body after a pause, the
    title and labels when the person leaves them or presses Enter, each with
    the page revision as `If-Match`; a save somebody else beat reloads the page
    and the status line says "Updated by someone else just now". The floating
    bottom action bar holds **Done**, **Publish** for a page not yet
    published, and a More menu with **Name this version…**, which asks for a
    comment; there is no Save or Cancel. A version is minted when the person
    publishes, names one, leaves the editor or stops for ten minutes, never per
    save. On creation, the same bar holds **Cancel**, **Save as draft**, and
    **Publish**, with the optional change comment below the labels.
    Typing a comma or space commits a label into a removable chip beside the
    input, matching its saved appearance, and leaving the field commits an
    unfinished one; previously saved labels containing spaces remain intact.
    On creation its Location picker chooses the space root or an existing folder
    as the parent. **New document** is available at the space root and inside
    folders, never on an open document. Creation offers **Publish** as its
    primary action and **Save as draft** as the secondary choice. While the
    document owner edits an already published document it stays published and
    readers keep the published text; leaving the editor, or naming a version,
    publishes what the sitting wrote. An agent or a recipient with edit access
    saves a draft for the owner to publish.
    title is visually distinct from body copy through a
    larger serif treatment; formatting controls use the same restrained icon
    language as the channel composer. Page previews show clickable
    breadcrumbs from the space through every ancestor to the current page. A
    published page shows no redundant `Published` control or status chip;
    History and Archive document live in its always-visible three-dot action
    menu. History compares the selected version with the current rich document
    as a readable semantic diff: removed content is red, additions green, and
    formatting-only changes blue; raw stored HTML is never the comparison UI.
  - **Settings** are contextual. At a managed space root the gear opens Space
    settings. Inside a folder it opens Folder settings for that folder, including
    its real name; it never substitutes the space name for the selected folder.
    Clicking an agent row or its checkbox toggles membership once without a
    query refresh resetting the first selection.

Shared state lives in `KnowledgeProvider`
(`admin/src/components/features/knowledge/`), which wraps the sidebar and the
route outlet on the Knowledge route.

On a phone, `/knowledge-base` owns the Spaces/product-views list as the first
screen. Selecting a row pushes the same team into view at the addressable
`/knowledge-base/spaces/:spaceId` or `/knowledge-base/views/:productView`
route, with a deterministic Back action to the list. The returned phone list
does not mark the previously viewed space as active: it is a picker rather than
an open team. Tablet and desktop keep the sidebar and team side by
side; they update the shared provider state without changing to the phone child
route.

**Two surfaces, one team.** `KnowledgeProvider` takes an optional
`projectId`, which puts it in *project scope* — the **Docs** tab of a project
(`/projects/:projectId/docs`, `ProjectDocsTab`). In that scope the space list is
fetched with `?projectId=`, the caller's personal "My Docs" space is neither
ensured nor listed (it belongs to the person, not the project, even though it is
filed under whichever project provisioned it). The paged shared-space endpoint
excludes only the caller's own personal space before it counts or keys results:
that space has a stable Knowledge-sidebar pin, while a different person's
explicitly granted personal space remains discoverable. Location pickers
explicitly opt in when they need the caller's own personal space. First-visit
seeding is off (an
empty project means "nothing filed here", never "no knowledge base"), a new
space is created in the project being viewed rather than the session's project,
and the org-wide storage meter is hidden. Everything else is the same code: the
space rows are the shared `KnowledgeSpaceList` and the document area is the same
`KnowledgeWorkspace` the Knowledge section renders. The page hierarchy is derived client-side
from the flat `GET /spaces/:id/pages` list via `parentPageId` and `childPageIds`.
That list **omits each page's latest-version body** (it can be large and the
tree/column/preview-header views never need it); the body is fetched on demand
via `GET /pages/:id` (`useKnowledgePage`) only when a document is opened, edited,
or its history is viewed. The editor is gated on that fetch, so it never
initialises from — and cannot save over — an empty body.

### First-visit seeding

When the spaces list loads empty, `KnowledgeProvider` seeds a **"General"** space
with one example page (`useSeedKnowledgeBase`, fired once via a ref guard) —
org-scope only, and only because the list is now genuinely org-wide: while it
was filtered to the session's project this seeded a duplicate "General" beside
spaces the caller already had (see §5). The
example page (`example-page.ts`) is authored as HTML and demonstrates the editor.

### Page bodies are rich HTML (TipTap)

Page bodies are stored as HTML. Editing uses a **TipTap** (ProseMirror) WYSIWYG —
`RichTextEditor` (StarterKit + Placeholder; toolbar for bold/italic/headings/
lists/quote/code/link). The document toolbar stays at the top of the editor's
scrolling viewport while the body scrolls, with an opaque themed background;
its controls wrap on narrow screens. This applies to the shared document editor
opened from Documents or a project's Docs tab. Rendering uses `RichTextContent`, a **read-only** TipTap
instance: parsing through the ProseMirror schema drops scripts, event handlers and
unknown tags, so stored HTML cannot execute as markup — the content never reaches
the DOM as a raw HTML string, so no separate sanitizer is needed. Editor and
reader share the `.kb-prose` token-themed styles in `admin/src/styles.css`; the
reader additionally wraps `.kb-prose` in the `.kb-reader` white sheet, which
redeclares the light token palette so prose stays legible on white regardless of
theme. Older plain-text bodies still render (as a paragraph).

### Annotations: comments + notes

Every page carries two kinds of annotation, backed by one model
(`KnowledgePageAnnotation`, table `knowledge_page_annotations`) discriminated by
`kind` + an optional text anchor:

- **Comments** (`kind: comment`, no anchor) — a page-level discussion
  (`CommentsSection`) available inline below attachments on every node: in
  `PagePreview` and `FileNodeViewer`, so
  uploaded file nodes carry the same thread + reactions as documents (the
  annotation API is page-kind-agnostic). Newest first.
- **Notes** (`kind: note`, with anchor) — anchored to a quoted passage of the
  body. In the reader the passage is highlighted (a ProseMirror decoration via
  `notes/note-highlight-extension.ts`); **selecting text** shows a small, non-
  focus-stealing **"Add note"** button under the selection (`notes/PageNotesLayer
  .tsx`) — the selection stays intact so it can be copied, and only clicking the
  button opens the (autofocusing) composer. **Hovering or keyboard-focusing** an
  existing highlight opens a floating card on the right with the note, its author,
  and replies.

Comments and notes are rendered in the **channel-chat style** (`CommentThread`
+ `CommentRow`): avatar, author, timestamp, body, and a hover action bar
(`CommentActions`) that reuses the channel chrome (`admin-msg-row` /
`admin-msg-actions` / `reaction-pill` / `EmojiPickerPanel`). Both kinds support
one level of **replies**, a **resolve/reopen** state, **emoji reactions**, and
edit/delete by the author. Author is a user or an **agent** (a delegating
personal assistant authors as its owner with `delegatedByAgentId` recorded).
Reactions live in `knowledge_page_annotation_reactions` (toggled via
`POST /annotations/:id/reactions`), mirroring `MessageReaction`.

**Anchoring** is a W3C/Hypothesis-style **text-quote selector**
(`{ quote, prefix, suffix, startOffset }`) computed by the pure, shared
`@nessie/knowledge` `anchor` module (`htmlToPlainText` / `computeAnchor` /
`relocateAnchor`). Anchors are **re-located on every render** by matching the
quote (plus context) against the current body, so notes survive edits above them;
when the quoted text is gone the note is **orphaned** (still listed, no
highlight). The admin imports the anchor logic through the browser-safe
`@nessie/knowledge/anchor` subpath (no Prisma in the bundle).

**Access** inherits the page's space: anyone who can read the page can read, post,
and reply (`canReadSpace`); resolve/reopen needs write (`canWriteSpace`);
edit/delete is author-only. The same access-checked **annotations service**
(`packages/knowledge/src/annotations/`) backs both the REST routes
(`api/src/routes/knowledge-comments.ts`) and the agent tools, so enforcement
cannot drift. Mutations emit `kb.annotation.*` audit events. v1 has no realtime
push; the admin refetches via react-query invalidation on each mutation.

**Agent tools** (registered as builtins, so they appear in the tool grant matrix
automatically): `kb_comments_list`, `kb_comment_add`, `kb_comment_reply`,
`kb_comment_resolve`, `kb_note_add` (the agent supplies the exact quote; the
worker computes the anchor from the page body).

## 9b) File nodes & attachments (implemented)

Two file concepts live in the knowledge base alongside rich-text pages:

- **File nodes** — a `KnowledgePage` with `kind = file`, shown in the filesystem
  browser at the same level as documents and folders. Folders are not a `kind`:
  a folder is any page flagged `metadata.folder` (an empty folder from **New
  folder**) or any page that already has children. Each version is backed by an
  `Attachment`
  (`KnowledgePageVersion.attachmentId`); the admin shows a per-MIME FontAwesome
  icon, an inline viewer (image/PDF/text/CSV) or a typed download card, and an
  **Upload new version** action (a drag-drop / tap popup).
  Version history opens in the same centred dialog shell and lets the reader
  download an older file version or restore it as a new version when permitted.
- **Attachments** — any node (document or file node) can carry extra files,
  linked via `Attachment.knowledgePageId` and surfaced below the detail content,
  with list/grid display when files exist. Add attachment remains available in
  the detail action bar when the list is empty.
  Drag-and-drop onto the attachment panel adds an attachment; drag-and-drop
  onto the filesystem creates a file node; both show a dashed-square overlay with
  live upload progress.

All bytes flow through the single `@nessie/runtime` `FileService` (storage +
`Attachment` row + the `storage_usage_events` ledger). Uploads stream (5 GiB
cap), are gated by `Budget.storageLimitBytes` (per org/project/team), and every
store/delete keeps per-scope usage accurate. REST surface
(`api/src/routes/knowledge-base-files.ts`):

- `POST /api/knowledge-base/spaces/:spaceId/files` — create a file node
- `POST /api/knowledge-base/pages/:pageId/file-version` — upload a new version
- `GET /api/knowledge-base/pages/:pageId/versions/:versionId/download`
- `GET|POST /api/knowledge-base/pages/:pageId/attachments`
- `GET /api/knowledge-base/attachments/:id/download`, `DELETE …/attachments/:id`
- `POST /api/knowledge-base/pages/:pageId/convert-to-document` — turn a markdown
  file node into a document (see below)
- `GET /api/knowledge-base/pages/:pageId/versions/:versionId/zip` — list a zip's
  entries from its central directory (no extraction to disk), and
  `…/zip/entry?path=` to peek a single text entry (see below)

**Markdown is the native document format.** A Markdown file node retains its
attachment as the authoritative byte source. On create, replacement, restore,
and backfill, the native writer reads those bytes through `FileService`, writes
the exact UTF-8 body projection plus `sourceContentHash` onto the append-only
version, then indexes that same body in the enclosing transaction. The reader
uses the hash to recognize canonical Markdown even if the display title is
renamed without a `.md` suffix. Its Edit action downloads the pinned version
and saves as it is typed: each upload is a new attachment using the version it
edited as the CAS base, so a second writer cannot overwrite an editor's opened
bytes silently, and the server collapses a sitting's uploads into one version
(deleting the replaced bytes through `FileService`), sealed when the dialog
closes or after ten quiet minutes. An upload somebody else beat reloads the
newest version and the dialog's status line says so; the dialog has **Done**,
not Save or Cancel. The attachment remains the download source for every
version, while the body is the searchable/renderable projection rather than a
second source of truth. The Markdown file editor uses the shared inset
full-size dialog: a visible viewport margin remains on desktop and phone,
the source field fills the space between the fixed header and action row,
and long source text scrolls inside the field. Done and save feedback remain
visible without scrolling the document.

**Verification.** `admin/e2e/knowledge-markdown/run.mjs` starts the local API
and Vite admin, checks their real readiness, then uses an authenticated browser
to upload, edit, download, rename, reopen, and concurrently edit a Markdown
file. It asserts byte/hash/projection equality, that a sitting's autosaves are
one version, and that the stale editor reloads the newest version after the
server rejects its pinned base. The run captures the conflict at
`e2e/screenshots/knowledge-markdown/canonical-flow.png`.
The focused `test:e2e:knowledge-markdown-layout` browser journey checks the
inset editor's desktop and phone geometry, scrolling, reachable actions,
loading/refusal/save/conflict states, and save/reopen behavior using synthetic
file responses. It runs locally and headless, outside CI; it does not replace
the real API byte/version journey above.

**Type-aware file viewer.** Non-markdown file nodes keep the file-node path, with
the viewer inferred from the filename (`previewKindForFilename`): **images** and
**PDFs** preview from an authed object URL in the same canvas-based `PdfPreview`
used by chat attachments. Its page, zoom and retry controls and its framed
surface are shared; Documents gives it a page-sized region, while chat gives it
the attachment dialog's available height. The PDF blob MIME is pinned to
`application/pdf`. **Video** (mp4/webm/mov/…) and **audio**
(mp3/wav/ogg/flac/…) play inline via `<video>`/`<audio>`; **text/config**
(yaml, json, csv, code extensions + common extension-less files like
`Dockerfile`/`README`) render as a themed `<pre>` of the fetched bytes, capped
at 512 KiB. **HTML** (`.html`/`.htm`) takes the whole pane as a workbench
(`components/features/knowledge/html/HtmlWorkbench.tsx`) with one bar and three
views kept in the address (`htmlView`): **Preview** draws the page, **Code**
shows its source in a code editor, and **Side by side** shows both, with the
page drawn again 350 ms after the typing stops and scrolled back to where it
was. The two panes stack when the workbench is narrower than 46rem. Preview
draws edge to edge at the pane's full width, or as a 390 px phone on a stage
(`htmlWidth`, an icon-only choice), and the header's eye action opens the same
preview in a full-size dialog. The file is worked on in the whole pane, so its
actions sit in the screen header, as a wireframe's do, rather than in the
floating bar other files use; **Comments** there scrolls to the comments below
the workbench. The bar is one row: **Chat**, the three views, the width and
the **Interactive** switch on the left; who is editing, the presence strip,
the version or the save line, and **Edit text** on the right. A note about the page itself, such as the Edit
text hint, is shown on the page. The editor is CodeMirror,
loaded when Code is first opened: line numbers, colours for HTML, CSS and
JavaScript taken from the palette in use, find and replace, undo, tag
completion, and Ctrl/Cmd+S to save at once. It draws only the lines on screen, so a file near
the 8 MiB limit opens like a small one. A reader without write access gets the
same views with a read-only editor.
A writer changes the file in the code or with **Edit text**, which makes the
page itself editable in Preview, and saves nothing by hand
(`html/useHtmlAutosave.ts`). A change is saved a second after the typing rests,
at once on Ctrl/Cmd+S, when the cursor leaves the code and when the person
turns to the chat; the bar says "Saving…" and "Saved", then shows the version
again. The saves of one sitting fold into one version through the
file-version route's `version` field, as the Markdown editor's do
(`version-collapse.ts`), and leaving the file seals it. A page edit replaces the inside of the
source's `<body>` and leaves every other byte as written, scripts and event
attributes included (`replaceHtmlBody`); a file whose body tags cannot be found
in its text is written whole from the parsed document. A version somebody else
saved, a colleague or the designer, arrives in place the moment it is saved
(`html/html-session.ts`): the editor keeps its cursor, scroll position and undo
history, and a page being typed on holds still. What the person typed since
their own last save goes on top of it. Each change is read as the stretch of
text it replaced; when the two stretches are apart both are kept
(`html/html-merge.ts`), and when they meet the person's own words stand and
the other version stays in the history. Everybody in the file is on its live
lane and in the bar's presence strip; a writer typing in the code or on the
page is named as editing in their presence colour, and so is the designer
while it saves ([collaboration presence](standards/collaboration-presence.md)).
A writer in a browser has the designer's chat on the left of the file
(`HtmlFileViewer.tsx`, `.html-studio`): the person's own conversation with the
Wireframe Designer, the same `DesignConversation` a wireframe package opens.
It has no header of its own: the file's screen already has the title and the
one Back. It is there whenever the pane is at least 800 px wide, unless the
person put it away with **Chat** in the bar, which is remembered on that
device. It starts 336 px wide and is dragged between 280 px and 560 px, never
past 45% of the pane (`ColumnEdgeResizer`), which is remembered too. In a
narrower pane **Chat** opens it over the file, which stays mounted
underneath, with a close button of its own.
The designer saves exact text edits as the file's next version, which arrives
in place like any other; the chat is not touched. What the person just typed
is saved the moment they put the cursor in the chat's message box, so the
designer starts from what they see
([document agent editing](standards/document-agent-editing.md#the-designers-conversation)).
Relative CSS, image, font and other file references resolve against the HTML
file's folder hierarchy, using only readable file nodes in the same space and
authenticated version downloads, fetched once per folder listing.
Linked files are bounded to 64 assets of 8 MiB each; unresolved references stay
unavailable. The rendered document has scripts, event handlers, forms and
embedded frames removed, and its iframe blocks scripts and external network
requests. **Interactive preview** is a switch that runs the draft's own scripts
in the sealed prototype frame instead; linked files do not load there. The
local headless `test:e2e:knowledge-html` journey uploads an HTML
file with a stylesheet in a subfolder, checks the rendered style and preview,
edits text on the page and replaces text in the code editor, both saved by
themselves into one version, and checks that it retains its stylesheet link,
scripts and edits and that the save did not reload the editor. Two colleagues
then type in one file at once: each sees the other and who is editing, and
both changes are kept. The
`test:e2e:knowledge-html-visual` fixture exercises the same workbench without
an API database: the three views, phone width, Edit text, the interactive
switch, autosave, Ctrl/Cmd+S, Undo, the seal on leaving, find, a read-only reader and the stacked phone layout. It
writes its screenshots to `~/.nessie/testing/knowledge-html`
(`KNOWLEDGE_HTML_SHOTS_DIR`) and launches the Chromium named by
`CHROMIUM_PATH`. **ZIP, RAR, TAR, TAR.GZ/TGZ, TAR.BZ2/TBZ/TBZ2, TAR.XZ/TXZ,
GZ and 7z** open a contents dialog from the Documents row. The dialog keeps
the archive distinct from a normal folder and offers Unarchive to editors;
the file menu offers the same action by right click or touch long press. The
dialog names the destination folder and explains read-only access. Text entries
show a Preview action. Unarchive retains the source and creates a sibling folder
named after the archive, with its file and folder hierarchy. The new folder
opens after extraction and the toast confirms its name. A conflicting sibling name
is refused with a message naming the existing folder. Archive reads are limited
to 64 MiB of compressed bytes, 1,000 entries, 64 MiB per member and 128 MiB expanded in
total. Links, special files, unsafe paths and duplicate paths are refused. The
server image includes `libarchive-tools` for the container formats; standalone
GZ uses Node's gzip decoder. Text entries may be previewed in the dialog.
Other binaries (including Office documents) show a typed **Download to view** card.
- `GET /api/knowledge-base/storage-usage?scopeType=&scopeId=`

Agent/MCP built-in tools for the new file surface are a follow-up (agent parity).

## 9c) Page version chunk index (implemented first slice)

Inline document page version bodies are now chunked at write time with Chonkie
(`@chonkiejs/core` `RecursiveChunker`) and persisted in
`knowledge_page_chunks`. Chunks are generated from the same canonical
`htmlToPlainText` projection used by note anchoring, so stored chunk offsets
refer to readable page text rather than raw TipTap HTML.

Each chunk stores `pageId`, `versionId`, `chunkIndex`, `content`,
`contentHash`, plain-text offsets, approximate token count, and the full
KnowledgePage scoping envelope (`organizationId`, project/team/channel/thread/
user, `visibility`, `sensitivityTier`, `privateToAgentId`). The table also
declares optional `embedding vector(1024)`, `embeddingModel`, `dims`, and a
generated `searchVector` with HNSW/GIN indexes.

Embeddings are now populated asynchronously: every version save enqueues a
`knowledge.embed` queue job (transactionally, idempotency key
`kb-embed:<pageId>:<versionId>`), and the worker fills NULL embeddings —
copying by `contentHash` within the org first (identical content never
re-embeds), then batching ≤64 chunks per provider call
(`worker/src/control/knowledge-embed.ts`, billed to the token ledger as a
system actor). Chunk rows are immutable per append-only version; superseded
versions' chunks are deleted after a newer version embeds. Retrieval is the
hybrid search described in §3 (TypeScript RRF fusion via `@nessie/retrieval`,
not PL/pgSQL `match_*` functions). Body-ref and file-backed versions still
need a streaming ingestion/extraction path (redesign plan Phase 5).

## 9e) Spreadsheet pages (implemented)

A third page kind beside `document` and `file`. Its canonical state is an
IronCalc workbook, not rows: `spreadsheet_heads.hot_snapshot` plus every
`spreadsheet_op_batches` row after `hot_snapshot_seq` rebuilds it identically
on any replica. `applySpreadsheetBatch` (`packages/knowledge/src/spreadsheet/`)
is the one write door — browsers, worker builtins and the MCP server all
arrive there — and it holds a per-page advisory lock, assigns `seq`, and is
idempotent on `(pageId, actorId, clientOpId)`.

Two things a reader of this file needs to know, because they differ from every
other kind here:

- **A spreadsheet's durable versions are xlsx renditions**, written through
  `FileService` and indexed by the same `indexVersionChunks` seam as every
  other version — the `body` is a text projection of the workbook. There is no
  retention policy on them: with no approval gate on agent writes, versions are
  the only thing that makes an edit reversible, so one is taken automatically
  before every destructive operation and at an agent run's first write.
- **The API process never parses a workbook.** `fromXlsx` on a foreign file
  can abort the process from inside Rust, so imports are staged by the route
  (format sniff, caps, loss list, page, upload) and parsed by the worker
  (`spreadsheet.import`); the route answers `202` and the page is reachable at
  once.

- **Search of a spreadsheet is as fresh as its last version, and no fresher.**
  The text projection is written when a version is, so retrieval can trail the
  live workbook by up to 200 batches or five idle minutes — the two compaction
  triggers `worker/src/control/spreadsheet-sweeps.ts` bounds. The pane's find
  and the agents' `sheet_find` read the live model instead, so a person never
  sees the stale projection.

The live lane is `GET /api/knowledge-base/pages/:pageId/live`, a hijacked SSE
route on the new `document` realtime kind. Nothing durable rides it: ops are
recoverable by `seq` from the catch-up route, and presence is not recoverable
and need not be.

People edit in the admin pane with the real IronCalc grid, including on a
phone; agents edit the same workbook through the twelve `sheet_*` builtins and
their `nessie_sheet_*` MCP mirror, with no approval gate and versioning as the
safety net. Sort, filter and find/replace are Nessie's own layer over the
engine, not IronCalc features; IronCalc 0.8 has no merged cells, data
validation or cell comments, and an imported workbook's merges survive a round
trip while remaining invisible to the API.

The invariants, the measurements behind them and the honest feature gaps:
[`docs/standards/spreadsheets.md`](standards/spreadsheets.md). Full design:
`docs/plans/2026-09-15-spreadsheets-ironcalc/`.

## 9d) Retrieval tools + Librarian agent (implemented, read path)

Agents get read-only, ACL-checked knowledge-base access via three builtin
tools (`packages/runtime/src/builtin-kb-tools.ts`,
`worker/src/run/pa-tools/knowledge.ts`), distinct from the §9 comment/note
tools:

- `kb_search` — hybrid retrieval (§9c/§3 fusion), args `query`, optional
  `spaceId`/`projectId`, `limit` (1-8, default 5). Returns compact hits
  (title, `pageId`, `spaceId`, match snippet) — never full bodies. Degrades to
  lexical-only when no model client is available or the query-embedding call
  fails.
- `kb_page_read` — full plain-text projection of one page (published version
  if present, else latest; capped at 20,000 characters with a truncation
  note). Denies an agent viewer not just when the page's *space* is
  unreadable, but also when the **page itself** is `sensitivityTier =
  restricted` or `privateToAgentId` names a different agent — a page can be
  more restrictive than its space.
- `kb_page_versions` — a page's saved versions newest first (versionId,
  number, time, author, change name), fifty a call with a version-number
  cursor; the version list route's reader, recorded as read.
- `kb_page_diff` — what changed in one page between two of its versions, as
  unified line-diff hunks capped at 12,000 characters; `kb_page_read`'s gates
  for the page and for each version, both recorded as read
  ([standards/document-triggers.md](standards/document-triggers.md)).
- `kb_list` — no `spaceId`: lists spaces the caller can read; with `spaceId`:
  an indented page-tree outline after an explicit `canReadSpace` check.

Every handler re-derives the caller's `SpaceViewer` per call (`loadSpaceViewer`
+ the same delegating-PA-vs-autonomous-agent principal resolution as the §9
comment tools) — there is no bypass for agents, matching
[plans/2026-07-06-documents-rag-redesign.md](plans/2026-07-06-documents-rag-redesign.md)
§3.3/§6.1.

`ensureLibrarianAgent` (`api/src/services/librarian.ts`,
`POST /api/knowledge-base/librarian`) idempotently seeds one shared,
system-managed **Librarian** agent per organization (mirrors
`ensurePersonalAssistantAgent`'s advisory-lock upsert-by-kind pattern) and
grants it `kb_search`/`kb_page_read`/`kb_list`/`send_message`. Like every
agent, the Librarian only sees spaces it has actually been tagged into
(`AgentBinding` reach or an explicit `KnowledgeSpaceMember.agentId` grant) —
untagged means invisible, not merely unlisted. It has no write tools yet;
`kb_draft_write`/`kb_file`/`kb_publish_request` (draft-only writes + publish
approval) are Phase 3 of the redesign plan.

## 10) Phase annotation

This spec targets **Phase 3**.

## 11) Cross-links

- [tool-registry-spec.md](./tool-registry-spec.md)
- [policy-enforcement-spec.md](./policy-enforcement-spec.md)
- [audit-trail-spec.md](./audit-trail-spec.md)
- [secret-management-spec.md](./secret-management-spec.md)
- [organization-governance-spec.md](./organization-governance-spec.md)
- [shared-type-contracts-spec.md](./shared-type-contracts-spec.md)
- [implementation-phases.md](./implementation-phases.md)
- [functionality.md](./functionality.md)

## Wireframe packages

The `package` page kind is a versioned logical collection of text files. Its
wireframe format stores YAML under `content/`, renders clickable pages with the
shared wireframes engine, and downloads as a normal lowercase `.wf.zip` archive.
The ZIP exists only during import/export. Documents and Project Docs share the
same New → Wireframe doorway, uploader, viewer and live presence strip.

Cards/Lines is package state shared by all viewers. One private editing
conversation per person and package uses the standard multi-turn runtime;
its explicitly authorized saved edits are shared with package readers.
See the [delivery and privacy contract](plans/2026-11-04-wireframe-packages.md).
