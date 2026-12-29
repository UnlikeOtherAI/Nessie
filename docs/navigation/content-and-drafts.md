# Arriving with content, and drafts

> Chapter of [Navigation](overview.md) §14–§15.

## Team content lifetime

- Authenticated shell and standalone document window own one React Query client per admitted `(apiOrigin, person, org, realTeam)`.
- Team switch retires the previous generation synchronously before rendering replacement session; returning to the first team creates a fresh generation.
- Requests, query/mutation callbacks, redirects, streams, and fetched image bytes retain their initiating generation. Retired generations cannot mutate the new cache, render late results, toast, or navigate.
- Realtime stream (`facades/realtime/event-stream.ts`) belongs to an admitted generation: never opened pre-admission or mid-switch; subscribers re-attach on generation swap.
- Session coordinator sits outside the keyed subtree to serialize auth/account switches. Client lifetimes never grant API/DB access.
- Gate: `pnpm --filter @nessie/admin test:e2e:team-content` (held HTTP in headless Chromium; proves browser retirement, not server auth/RLS).

## 14. Arriving with content — **built** (step 10)

### Saved reads and freshness

| Property | Contract |
| --- | --- |
| Snapshot key / version | `nessie.read-cache.v2`; startup deletes all v1 files (incl. unscoped/other teams). No legacy revival |
| Scope digest | SHA-256 of `(apiOrigin, person, team, entitlementFingerprint)`; transient fingerprint input never persisted |
| Bounds & TTL | ≤60 entries, ≤1,000,000 chars. 24 h expiry except computer navigation (IDs, names, last-known presence/updatedAt kept until successful inventory read, even empty; prioritized inside bounds) |
| Persistence | Throttled write only on changed eligible projections. Unchanged successful read renews timestamp after half max age. Pending mutations never block independent reads or page-hide flush (persist last confirmed projection; live fetch updates it, optimistic edits wait for settlement) |
| Storage failure | Quota/private-mode errors delete old file, keep in-memory reads |
| Unused memory TTL | 30 min (independent of freshness) |
| Reconnect / retry | WS reconnect, focus, native foreground, online reconcile mounted Channels/Documents & stale inactive reads (rows stay mounted). No delta cursor/replay; startup & gap recovery use full entitled reads. Directory events patch exact row; transient failures retry w/ exp backoff capped 30 s (team retirement cancels). Expanded Channels summary branch & initial Documents read retry every 30 s until success |

- **Allowlist (`providers/read-cache-policy.ts`, `lib/read-query-cache.ts`, `saved-product-reads.ts`):**
  - Projects, paged project directory metadata, board defs, favourites, agent menu records, channel nav, scoped people display records, computer nav, document nav.
  - First page of Channels conversation summaries; board-card metadata (titles, placement, labels, product-assignment refs; epic titles from matching card titles only, else skeleton).
  - Narrow Documents display projections (root, space, project docs address, page-summary tree, first Latest/Shared page).
- **Never saved:** full Agent/Channel/PA/board-task DTOs, full human profiles, org/team admin, memberships, permission fields (even nested), arbitrary fields/excerpts, messages/run state, rich DM browser, doc bodies/versions/grants, linked accounts, mail, credentials, authority. Restore revalidates & strips prohibited fields immediately.
- **Read-only until live:** saved channel nav disables posting/management; saved project rows gate membership chips/people; saved board cards allow detail-open by ID (drag/edit/unknown filters wait for live); saved docs disable create/upload/rename/share (loading state, never "read-only" claim). All privileged actions require live responses.
- **Startup restore:** live `/me` or exact bearer/account-slot/API-origin startup display snapshot restores before children mount; live session check runs immediately. Changed live authority digest cancels reads & clears prior query client before exposing replacement session.
- **Refusal & rollback scoping:**
  - `401`: clears all saved data.
  - `403`/`404`: clears refused query family + its menu projection.
  - Agent availability refusal: clears availability read only (keeps conversation list). Only `agentKeys.detail` refusal marks agent missing (clears that agent's reads, leaves list/menu). Sub-read refusals (skills, status, docs, triggers, to-dos) clear only themselves & stale the record so open page re-reads `detail`. Model options & phone voice clear only themselves.
  - Board refusal (`404` can mean lost project access): retires that project's task reads + cross-project task arrays (aggregate list, listed IDs, ticket searches); preserves other projects.
  - Channel-detail `403`/`404`: retires that room + its bound summaries (not other channels/agent menus, even mid-mutation). Channel search refusal does not revoke room; canonical list refusal retires family.
  - Transient errors preserve last successful display + original timestamp (Projects directory shows Retry; derived display queries inherit canonical timestamp). Live agent reads override snapshots; empty successful list replaces scope.
  - Task-transition rollback owns only its patched arrays + exact query/data receipt; refusal, replacement, or newer read blocks stale rollback (untouched board envelopes excluded).
- Gates: Turbo `test:menu-loading`, `test:ui:menu-loading`, local headless `test:e2e:read-cache`. Ref: [menu-saved-reads.md](../testing/menu-saved-reads.md).

### Prewarming and placeholder surfaces

- **Code prewarm:** rail/sidebar warm route chunks on hover/focus/press via `navigation/screen-code.ts` (matched against router defs; clears on new router). Never prefetches private data.
- **Channels summary read:** lightweight tree separate from rich DM browser; keeps New conversation available on pending/error and existing rows during refresh; shares auth/ordering/cursor/grouping rules. Ref: [channel-menu-loading.md](../testing/channel-menu-loading.md).
- **Data prewarm (`admin/src/navigation/prewarm.ts`):** `usePrewarm()` + `prewarmRowHandlers(prewarm, to)` on `pointerdown`/`touchstart`/`focus`, `PREWARM_TTL_MS = 10 s`, honours `staleTime`.
  - Calls destination hook's exact `fetch*` + `keys.ts` (no `/api/` literal).
  - 6 entries: `/channels/:id` (first msgs page via cached thread id), `/projects/:id` + sections/board settings (boards list; board route also `?board=` cards), `/admin/agents/:id` (status), `/dashboards/:id`, `/knowledge-base/spaces/:id` (space + pages), `/admin/apps/:slug`.
  - Wired to sidebar channel/DM/project/starred rows, knowledge spaces, agents table, app cards, dashboards list.
- **`keepPreviousData` rules** (pinned by `admin/test/skeleton.test.ts`): allowed for compatible entity-id list filters; **forbidden** (must clear on identity swap) for:
  - Channel histories/replies, project boards/cards (own key only).
  - Exemptions: billing, connected mail/Gmail drafts, Comms conversation/endpoint/CRM customer, task checklists, project membership, phone numbers (`admin/src/facades/sms`).
  - Inline opt-outs (`placeholderData: undefined`): approval private email, machine consent, executor conversation lease (`admin/src/facades/executors/leases.ts`), custom app saved connection (`facades/apps/transport-hooks.ts`), goal view (`facades/outcome-jobs/goal-hooks.ts`), executor sharing & project inventory, knowledge backlinks (`facades/knowledge/backlinks-hooks.ts`).
  - Knowledge provider caches prior space's pages/detail but treats as loading until ID matches selected space.
  - Because `isSuccess` can be true on placeholder data, consumers guard on entity ID (e.g. `isConversationReadReady`'s `messagesArePlaceholder`; dashboard editor checks `dashboard.id === dashboardId`).
- **Pending ≠ empty:** knowledge space list (sidebar + project Documents tab), triggers column, workflows column, and Board host show skeleton while loading or on prior-project placeholder (disabled queries are not "loading"). Board/Documents route initial errors to `QueryState` + Retry; empty state only after settle.
- **Skeletons (`admin/src/components/primitives/Skeleton.tsx`):** variants `list`, `detail`, `feed`, `board`, plus `SkeletonBlock`. `QueryState` defaults to `list` (`loadingVariant` overrides). No other `animate-pulse` allowed in `admin/src` except 2 live-status pulses (`admin/test/skeleton.test.ts`).
- **Single arrival (`admin/src/components/shared/PageArrival.tsx`):** inside `PageBody`, `SettingsPanel`, Computers, AI models, and Agent Store homes. Header partitions actions before first paint (`useResponsivePageHeaderOverflow`).
  - Body renders frame 1 (starts all reads together), stays unpainted while initial reads fly + 80 ms settle window, then fades in over 160 ms (frame 1 without fade if cached or from `useSavedProductRead` citing `meta.savedReadSource`).
  - Hold caps at 2 s. `detail` skeleton appears at 450 ms — or immediately if replacing a route/arrival placeholder shown ≥100 ms (decided in layout effects of same commit). Background refreshes and post-arrival tabs/filters/pages load inline. Pass `pending` while scope resolves (Organisation pages). Ref: [loading-stability.md](../testing/loading-stability.md).
- **Blob cache (`admin/src/lib/blob-cache.ts`):** `useAuthedObjectUrl` / `useAuthedObjectUrlFromPath`. Ref-counted LRU (96 entries) keyed by `requestPath + pinnedMime` (never token, surviving 30-min rotation). Evicts only zero-ref entries and revokes object URL. Synchronous `peekBlobUrl` reads during render; result carries key so path change misses immediately. Cleared with query cache on sign-out.

## 15. Drafts — **built** (step 12)

- Only primitive: `useDraft<T>(key, { initial, local: { debounceMs = 300 }, server: { debounceMs = 2000, save }, isEmpty, revive })` (`admin/src/hooks/useDraft.ts`).
- Returns `{ draft, setDraft, flush, clear, restored, revision, saveError, isSaving }`.
- Namespace: `draftKey(surface, entityId)` scopes every key inside admitted `(apiOrigin, person, org, realTeam)`; null entity or unadmitted context stays in-memory only. Legacy unowned drafts never imported; retired mount can finish local buffer but never runs server save against replacement team.

| Surface | Key |
| --- | --- |
| Channel / DM composers + person drawer | `draft:composer:<channelId>` (a named conversation uses its thread ID) |
| Agent drawer on the web | `draft:agent-panel:<threadId>:<agentId>`. Keep each addressed draft and pending send separate from the room and other agents. |
| Reply-thread composer (panel + Threads inbox) | `draft:reply:<rootMessageId>` |
| Message inline edit | `draft:message-edit:<messageId>` |
| New-task dialog | `draft:task:new:global`, `draft:task:new:<projectId>[:<boardId>]` or `draft:task:new-in:<epicId>`. Create → Ticket remembers its project and board separately for each person and selected team. Ignore legacy preferences without a team and resolve both IDs against current writable destinations. In a draft with a destination picker, restore labels, type and epic only on their recorded board. Keep text and staged attachments across board changes. |
| Ticket checklist first title & next step | `draft:task-checklist:<taskId>` |
| New agent | `draft:agent-designer:new` |
| Agent Store install choices (team-scoped, reopened by `?install=<slug>`; `?add=true` consumed first) | `draft:agent-store-install:<listingSlug>` |
| Agent Designer conversation + unsent prompt | `draft:agent-designer-chat:<agentId \| new>` |
| Knowledge page editor | `draft:kb-page:<pageId \| new>` |
| Trigger editor | `draft:trigger:<triggerId \| new>` (or `agent:<id>`, `workflow:<id>`, `board:<id>:<column>`, `document:<pageId>`) |
| Dashboard edit mode | `draft:dashboard-layout:<dashboardId>` |
| Workflow designer (new sequential workflow, shared buffer) | `nessie.admin.workflow-designer.draft.new` |

- **Two lanes, no retry loop:** signature diff skips unchanged writes. Server rejections are remembered and never auto-retried (only explicit `flush()`); surfaced as `saveError` (never blocking dialog). Storage errors degrade to memory.
- **Key swap ordering:** persists outgoing draft under old key synchronously before reading new key. `revision` increments only on hook replacement (swap, restore, `clear()`).
- **Attachments & secrets:** composer drafts store metadata only (`status === 'done'` + `attachmentId`, never bytes). Text triggering `detectSecrets` counts as empty and deletes stored draft (`components/features/channels/composer-draft.ts`).
- **Shortening a message:** For a long paste, Insert first uses the space left after the existing text. For an overlong submission, it replaces the editor and saved draft with a single shortened copy. Neither action posts anything or creates a conversation.
- **Long pastes on the web:** Send as file posts the paste separately. During upload, closing the dialog, choosing a shorter version or switching drafts cancels the send. Discard the unclaimed upload when it finishes. Once posting begins, the usual delivery and retry rules apply. The local attempt records `preserveDraftText` so success, retry and history reconciliation keep the unsent editor text and drop the delivered attachments. When the entire editor value is sent as a file, the draft clears on delivery.
- **Existing ticket editor:** keyed by live task ID before focus/blur so closed create dialog draft never validates against newly opened ticket.
- **Save vs autosave:**
  - Create forms (task, new agent, new page) and new triggers keep local drafts; new knowledge doc primary action publishes in submit flow (**Save as draft** secondary).
  - Existing knowledge pages, Markdown files & dashboard layouts autosave; sitting collapses to 1 version on Publish, "Name this version…", exit, or 10 quiet min.
    Paths: `packages/knowledge/src/version-collapse.ts`, `packages/dashboard/src/services/dashboard-layout-versions.ts`.
  - Existing trigger Edit uses `useTriggerEditAutosave` (`useAutosave` on select/switch/blur/Enter/typing pause; no Save/Cancel; `SaveStatus` + Close flushes & calls `clear()`).
  - Existing agent Instructions/Settings save as they change; Skills tab keeps `AgentLeaveGuard`. New agent leaves without discard confirm (connect-account round-trip preserves form + conversation; Start over / create clears).
  - Agent Store install stores editable choices only (re-resolved against live install plan/model options); close keeps, install clears.
- **Never write baseline on mount:** `useAgentDesigner` skips mirroring untouched form by comparing against baseline (not a ref flag, which StrictMode bypasses); starts on edit or restore (`admin/test/agent-designer-draft-restore.test.ts`).
- **Inline message edit:** Escape closes without discarding; clears only on save success.
- **Only remaining confirm:** `useLeaveGuard` for an agent-authored document still streaming into a thread.
- **Documents completion fencing:** save completion binds exact mounted, uncovered editor + submitted snapshot (preserves newer edits/replacement editors). Native new-doc drafts persist operation UUID + request before send; retries resolve immutable receipt before using revision/version. Current menu publication stays pinned to reviewed version. Platform Skills shares editor with provider's acknowledged ID/revision. Ref: [documents-recovery-consumers.md](../testing/documents-recovery-consumers.md).

### The API is safe to auto-save against

| Endpoint / mechanism | Contract |
| --- | --- |
| `POST /api/v1/messaging/threads/:threadId/messages` | `clientMessageId` (body, wins) or `Idempotency-Key` header → `Message.clientMessageId` (unique/thread `messages_thread_id_client_message_id_key`; NULLs distinct). Dup → **200** w/ existing msg + re-derived pending invites (no bind/wake/attachment/alert/push replay). Unique index settles races. Composer retries same key only on uncertain/restored unresolved attempt |
| `PUT /api/v1/integrations/dashboards/:id/layout` | `If-Match` vs `Dashboard.revision` → **409 `DASHBOARD_REVISION_CONFLICT`** |
| `PUT /api/v1/workflows/:workflowTemplateId` | `If-Match` vs `WorkflowTemplate.version` → **409 `WORKFLOW_TEMPLATE_VERSION_CONFLICT`** |
| `PATCH /api/v1/knowledge/pages/:pageId` | `If-Match` vs `KnowledgePage.revision` (migration `20260902130000_knowledge_page_revision`) → **409 `KNOWLEDGE_PAGE_REVISION_CONFLICT`** |

- **`If-Match` parser (`api/src/lib/if-match.ts`):** accepts bare, quoted, or weak revisions; unparseable → **400 `INVALID_IF_MATCH`**; missing or `*` saves unconditionally. Conflicts include `details.currentRevision`.
- **Conflict UX:** inline bar (dashboard) or header slot (workflow designer) offering **Keep mine** (unconditional save) and **Take theirs** (drop draft & rehydrate); draft survives either way.
- Tests: `use-draft.test.ts`, `draft-surfaces.test.ts`, `message-idempotency.test.ts`, `if-match-conditional-writes.test.ts`, `packages/knowledge/test/page-revision-db.test.ts`.
