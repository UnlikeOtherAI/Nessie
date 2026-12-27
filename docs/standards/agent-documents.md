# Agent documents — required core & shared home

**Scope:** Agent Knowledge home provisioning, canonical `AGENTS.md` / `personality.md` lifecycle, draft reconciliation, worker admission/recovery, KB agent tools, and Finder navigation.
**Related:** [agent-memories.md](agent-memories.md) · [document-body-sharing.md](document-body-sharing.md) · [organise-documents skill](../platform-skills/organise-documents/SKILL.md) · [mcp-human-approvals.md](mcp-human-approvals.md) · [source-provenance.md](source-provenance.md).
**Gate:** `test:source-provenance` (exclusive migrated DB), `test:agent-document-home`, `test:knowledge-folders`.

## Durable home & canonical core

- **One private home per root agent (`packages/knowledge/src/provisioning.ts`):** Displayed as `<Agent> — Documents` (name always derived from live agent; renames keep IDs/versions/ACL). Storage envelope keeps existing project → creation project → invisible channel root (never caller's ambient project); `teamId` written explicitly from live agent (`knowledgeSpaceInTeamWhere`). Spawned children share parent's home. System-managed/blueprint agents stay read-only in code with no personal notebook.
- **Active core (`AgentCoreDocument`):** Exactly two top-level Markdown files — `identity` (`AGENTS.md`) and `working_rules` (`personality.md`). Typed mapping is authority (name alone never makes a core file); cannot be archived, moved, renamed, rescoped, or replaced with non-Markdown.
- **Idempotent provisioning (`ensureCanonicalAgentCore`):** Used by create, clone, Documents route, repair, and run admission. Creates both files in 1 tx, cleans staged bytes on race/failure, binds `Attachment.knowledgePageId` (same-org unbound or same-page only). Agent Store installs set origin `import`, trust `unverified_import`, installer author, empty basis.
- **Missing zero-byte repair & restore:** If a mapped published source is missing with immutable empty-bytes SHA-256, provisioner republishes empty bytes via CAS (retaining history/snapshots; never reconstructs nonempty text from HTML; never repairs while a draft is pending). Referenced version sources cannot be deleted by generic attachment/cleanup routes (shared attachment ownership lock). Archived mapped page surfaces `restore_required` → `POST /api/v1/agents/:id/core-documents/restore` (role, pageId, expectedPublishedVersion; rechecks human `assertAgentFieldAuthority` under locks; idempotent on same version; soft-deleted pages non-restorable).
- **Length is advisory:** Above `NESSIE_AGENT_CORE_TOKEN_BUDGET` (default 2,000 tok) reports `core.state: 'long'`; runs always admit complete files (never truncated).

## Editing, draft review & reconciliation

- On an existing agent, About queues the name and short description as the person types. A pause, blur, Enter or leaving the page flushes pending edits. A blank name cancels the pending rename. Focusing or leaving a Design Assistant suggestion never applies it.
- A suggestion previews the field over the person's latest edit, even while that edit is awaiting a save or retry. Retry sends the person's words. Discard returns to those words. Apply replaces any still-queued text for the accepted field without losing edits in other fields.
- An existing agent’s tool suggestions belong to Advanced → Access. Resolve `set_tool_selection` against the loaded ordinary catalogue, reject unknown keys as a unit, then apply later toggles to the preview. Keep suggestions through tab changes for that agent. Apply saves the reviewed changes together. Neither Discard nor changing tabs sends a grant. Protected, channel-controlled and inherited switches stay with their own controls.
- The Design Assistant may mount after About becomes editable. It focuses its composer only when the document has no focused control. Its arrival or the end of a reply must not blur the field being edited or trigger a premature save.
- **About tab vs Knowledge:** About saves changed fields as new immutable published versions via agent PUT (`assertAgentFieldAuthority`; unchanged fields write nothing). Documents/paired edits write to the active draft (separate from published instructions). Agents may read core files but can **never** revise, restore, or publish them.
- **Pending draft fencing:** Unpublished newer version sets `core.state: 'draft_pending'` (`PUT` returns `409 AGENT_CORE_DRAFT_PENDING` or `409 AGENT_CORE_STALE`; archive repair takes priority). History/draft details require access to every retained version (unreadable private version → `draft: null`).
- **Reconcile (`POST /api/v1/agents/:agentId/core-documents/reconcile`):** Takes `{ role, pageId, expectedPublishedVersionId, expectedLatestVersionId, expectedDraftRevision, action: 'publish_draft' | 'keep_published' }`. Allowed for signed-in human editor or paired MCP with `approvals_write` + `agents_write` (never worker/machine). Checks agent + source-policy + page locks, checks project/agent publication denies/approvals, preserves lineage (omits unpublished ID from audit when keeping published; idempotent via SHA-256 of draft ID + revision). `nessie_agent_get` exposes `coreState`, `pendingDrafts`, `aboutPath`.

## Worker admission, recovery & prompt order

- **Admission & snapshot (`RunCoreDocumentSnapshot`):** Pins exact published core versions at run start, validates both files, re-resolves live space + version-basis entitlement, and stamps `ConsumedSourceSink` before opening bytes. Resumed runs and delegated children inherit & reauthorize the exact pinned snapshot.
- **Prompt order:** (1) platform/security instructions → (2) `AGENTS.md` snapshot → (3) `personality.md` snapshot → (4) conversation/task context.
- **Missing-Markdown sweep recovery:** Unrecoverable nonempty source fails run visibly without calling a model. Progress sweep readmits at most once (deterministic recovery key) for that exact error only when run has no start/executor/admitted core/Stop/live starter (skips archived/deleted pages/homes; revalidates retained authority; never retries work with possible effects).

## Knowledge agent tools & version/publication contracts

| Tool / Surface | Contract |
|---|---|
| `kb_list`, `kb_search`, `kb_page_read` | Safe default-on builtins (prompt gives home ID). `kb_list()` marks conversation's project and auto-creates its Docs space on human turn (`knowledge-space-catalogue.ts`). `kb_page_read` pins `versionId` + `nextOffset` for continuation. Snippets/passages bind to exact immutable version (discarded if publication moved). |
| `kb_page_versions`, `kb_page_diff` | `kb_page_versions` returns <=50/call (`nextCursor`), excludes superseded exact-ref revisions, refuses published-only readers (must read all retained versions), stamps sink before returning (`readableKnowledgePageVersions`). `kb_page_diff` returns bounded line-diff hunks after same gates (`knowledge-page-gate.ts`). |
| `kb_document_compose` / `kb_draft_write` | `kb_document_compose` creates new Markdown file (missing/unknown fields return `requireDeclaredArguments` without tripping tool disable); `kb_draft_write` amends existing `kind=document` page in place. Both return canonical `buildEntityPath`; live recorder announces completion without content. |
| `kb_folder_create` | Creates/reuses exact named live `kind=folder` node (versionless, never indexed; no `metadata.folder` flag; never auto-created by tickets/docs). Serializes via exact-name admission lock → canonical tree lock (returns retry conflict if tree busy). Title must pass destination-audience source check under space lock (no private conversation lineage or unproven private sources; agent sources check canonical channel reach). |
| `publishedOnly` & explicit `baseVersionId` | `list`/`search`/`read`/publish-request accept `publishedOnly` (enforced on trusted unattended public email & confined auto-reply runs). Amendments passing `baseVersionId = publishedVersionId` verify current published pointer under page lock and create body-only draft without adopting unread private drafts. |
| Publication & Review | No amendment auto-publishes. Human HTTP publish requires `expectedVersionId` (Review & Finder pin displayed version under canonical page lock; stale version refused). Private-derived publication requests link to Review panel without copying private metadata into approval records. |
| Channel Agent card | Reads published `AGENTS.md` via `useAgentDocuments` (never retired inline prompt column; errors/denials never show empty/stale text). |

## Navigation

- Owning surfaces: Agent page → **Advanced → Documents** and Knowledge Finder (**Knowledge → Agents → `<agent>` → folder/file**; single **Agents** doorway in root, never one row per agent).
- Finder, Tree sidebar, and Move/Copy picker share the same root payload (agent homes are valid destinations, never duplicated among normal spaces). Downloads use the document authorization route, never generic attachment download.
