# Document triggers

**Scope:** `document_changed` trigger config, version hooks, quiet-window coalescing, loop guard, routing (ticket work vs review thread), `kb_page_diff`, health stops, and Finder/Triggers UI.
**Gate:** `pnpm exec turbo run test:document-triggers --filter=@nessie/team-admin` (migrated `DATABASE_URL`); `test:e2e:agent-triggers`, `test:e2e:agent-conversations`.

A saved/published project document wakes the trigger's agent after a quiet window, carrying **metadata only** (never document text). A draft predating a save trigger retains its exact baseline when first edited in place (trigger creation and every draft save/fork share a project lock + DB clock). Related ticket work contract: [ticket-work.md](ticket-work.md).

## Configuration and server resolution

- **Schema (`DocumentChangedTriggerConfigSchema`, `packages/schemas/src/trigger-configs.ts`):** Strict union arm alongside `targetChannelId`. `UNRELEASED_TRIGGER_TYPES` is empty.

| Field | Default / range | Notes |
| --- | --- | --- |
| `spaceId?` | Project's Documents space (`metadata.projectDocuments`) | Or space of named folder/pages; always stored by ID. |
| `folderPageId?` | `null` | Folder inside resolved space. |
| `pageIds?` | `null` (1–50) | Pages of watched kind inside resolved space. |
| `labels?` | `null` (1–20) | Case-insensitive match-any. |
| `kinds` | `document`, `file` | Never `spreadsheet`. |
| `fireOn` | `save` (`save` \| `publish`) | |
| `quietSeconds` | `180` (10–3600) | Queue delay window. |
| `includeAgentEdits` | `false` | Still excludes fellow reviewers & review-run saves. |
| `instructions.general` | required | Workflow prose. |

- **Resolution (`resolveDocumentChangedTrigger`, `packages/team-admin/src/trigger-document-config.ts`):** Derives project from target channel (`resolveTriggerTargetChannel`, `trigger-target-channel.ts`: live, ordinary, **public** project channel with agent bound). Stores `DocumentChangedStoredConfigSchema`, `scope_project_id` = project; `scope_board_id` and `target_thread_id` stay `null`.
- **Three space-read checks** (refused on `spaceId`):
  1. Whole channel may read it (`documentSpaceAudienceRefusal`): project- or org-wide only, never private/channel/team-only/restricted/agent-home (`subtractImpliedScopes`).
  2. Agent may read it (`canReadSpace` over agent's `SpaceViewer`; review runs have no effective user).
  3. Creator/editor/resumer may read it (`resolveLiveEntitlements` with UOA identity; missing person → `DOCUMENT_TRIGGER_NEEDS_A_PERSON` on `config`).
- **Leak-free refusals (`loadDocumentTriggerReaders`, `trigger-document-readers.ts`):** Person checked before agent. Unreadable space/folder/page returns `"no such …"` (identical to missing); no refusal ever quotes a page title or space name. Field-level via `TriggerConfigRefusalError` → 400 `TRIGGER_CONFIG_REFUSED`.
- **Fires, edits, resume:** Creator NOT rechecked at fire (agent reach + channel audience decide). Patch edits (`documentChangedConfigAsInput`, `mergeDocumentConfigPatch`; `null` clears narrowing; `instructions` merges 1 level) and resumes (`documentTriggerResumeRefusal`, `resumeAgentTrigger`) require a live person and re-resolve config. No hand fire: `POST /api/v1/workflows/triggers/:id/fire` → 409 `DOCUMENT_TRIGGER_NOT_FIREABLE`.

## Version hooks and enqueue

- **`onVersionCreated` (`KnowledgeVersionCreatedEvent`, `packages/knowledge/src/version-events.ts`):** Called via `announceVersionCreated` in save tx (after version, disclosure, and labels!) by `createPage`, `updatePage`, `addFileVersion`, `restoreVersion` (`native-version-writer.ts`). Skips `legacy_migration`, `transfer/copy.ts`, agent-core migration, and folders. `onVersionChunksReplaced` unchanged.
- **Consumer (`enqueueDocumentTriggerDispatch`, `packages/team-admin/src/document-trigger-enqueue.ts`):** Wired as `documentTriggerOnVersionCreated` (`save`) and `documentTriggerOnPagePublished` (`publish`, reusing `onPagePublished`). Queries enabled active triggers by `scope_project_id`, matches via `documentTriggerWatchesPage` (spreadsheets excluded). Enqueues agent edits too so dispatcher advances marker.
- **Wired writers:** `apiKnowledgeProviderOptions` (`api/src/services/knowledge-provider-options.ts`, API knowledge + transfer routes), `approval-effects.ts`, `createWorkerKnowledgeProvider` (both hooks), DeepWater report import. Not wired: spreadsheet provider, agent-core admission, task-set finalisation.

## Quiet window, delivery, and skips

- **Coalescing:** First save enqueues `trigger.document.dispatch` (`TriggerDocumentDispatchJobPayloadSchema`: org, page, trigger — no version) with `delayMs = quietSeconds` and idempotency key `doc:<triggerId>:<pageId>:pending` (`documentTriggerPendingKey`; `queue_jobs` keys are unique forever). Later saves hit key with `enqueueQueueJob` `onConflict: 'lock'` (holds row lock until save commits).
- **Release & re-read:** Handler's first statement nulls key (`releaseWindow`, `document-trigger-settle.ts`), waiting for all joined saves to commit so read sees them all. After deciding, `openNextWindowIfMoved` opens next window if a newer version arrived mid-flight.
- **Dispatch (`dispatchDocumentChange`, `worker/src/control/document-trigger-dispatch.ts`):** Pins exact draft revision under page lock (`save`) or reads immutable publication (`publish`). Save eligibility uses each save's journaled actor, version number, and draft revision (later agent edit cannot mask earlier human save).
- **Marker & baseline:** `loadMarker` = highest `(version, draftRevision)` of delivered rows or `agent_edits_only` skips (access/scope/stopped-ticket skips leave change owed). No marker → `loadBaseline` (page at trigger setup, or empty for newer page).
- **Delivery record:** Dedupe key `doc:<triggerId>:<pageId>:<toVersionId>` (`documentTriggerDeliveryKey`, `@@unique([triggerId, dedupeKey])`), `source: document`, metadata-only `DocumentTriggerDeliveryPayloadSchema` (no title/text). Retry poller calls `reattemptDocumentTriggerDelivery` (reuses row only if same change).
- **Skip reasons (`DocumentTriggerSkipReasonSchema`, `DOCUMENT_TRIGGER_SKIP_SENTENCES`):** `agent_edits_only`, `out_of_scope` (moved/label removed/archived), `page_gone`, `access_lost`, `page_not_readable`, `config_invalid`, `no_longer_applies` (legacy `wake_limit` retained for old rows only).

## Loop guard

Structural check (`countVersions`, `wakingVersions`, `document-trigger-loop-guard.ts`). Uncounted saves skipped `agent_edits_only` (moves marker past them):

- Trigger's own agent's saves, always.
- Any other agent's saves unless `includeAgentEdits: true`.
- Even with `includeAgentEdits`, any agent holding an enabled `document_changed` trigger **anywhere in the org**.
- Any version saved while a `document_changed`-triggered run was live for that agent (even after trigger turned off).

No wake-count ceiling exists; old 20/day limit removed ([run budgets](tech-and-run-budgets.md#advisory-targets-and-authoritative-receipts)).

## Routing and wake content

In order inside delivery tx (`routeDocumentChange`, `document-trigger-route.ts`):

- **1. Ticket work (`KnowledgePage.taskId`):** If ticket has live work for **same agent**, ticket trigger follows `document`, and a board editor saved part of change → `wakeTicketWork` (`document_changed`, ticket trigger's instructions/standing policy, updates `wakeCount`/`lastWakeAt`, **leaves open questions open**, ticket state exposes `documentsWatched`). Otherwise (or if seam refuses: offline machine, just ended) falls through to route 2 noting why.
- **2. Document review thread:** One per `(trigger, page)` in target channel (`ensureDocumentReviewThread`, `worker/src/control/document-trigger-run.ts`, metadata `{ pageId, triggerId }` via `DocumentTriggerThreadMetadataSchema`, never General). Titled `Review: <title>` or page ID; run acts as agent (no effective user, `interactive: false`, purpose `document_changed`, writes `document_woken` `TicketWorkThreadEventSchema`). Folds under **Documents** (`document: { pageId }`, `documentReviewThreadRefOf`, `agent-conversation-projection.ts`).

- **Kickoff (`describeDocumentChange`, `renderDocumentReviewKickoff`, `document-trigger-kickoff.ts`):** Metadata only + exact `kb_page_diff(pageId, fromVersionId, toVersionId)` (or `kb_page_read(pageId, versionId)`). Title shown only when `pageNameableInChannel` (channel-wide, non-restricted, non-agent-private, no narrower version basis); else ID only. Non-editor / other-agent edits framed as untrusted third-party info.

## Reading the change: `kb_page_diff`

- Safe builtin (`worker/src/run/pa-tools/knowledge-diff.ts`) sharing `knowledge-page-gate.ts` with `kb_page_read` for page AND both versions (records both in consumed-source sink before reading).
- Unified hunks via `computeLineDiff` / `renderLineDiffHunks` (`packages/schemas/src/line-diff.ts`; trims head/tail, Myers up to 2,000 differing lines, else middle replaced; clips lines >¼ bound with `[… n characters]`), capped at **12,000 chars** with note pointing to `kb_page_read`.

## Health stops and access loss

- `assertTargetChannel` runs first in `routeDocumentChange` (both routes): lost agent or non-public channel throws `agent_channel_access_lost`.
- Each fire rechecks `agentPageAccess` and `documentSpaceAudienceRefusal`: failure skips `access_lost` and pauses trigger via `recordTriggerHealthFailure` (`document_trigger_access_lost`, status `error`, 1 alert).
- Single page narrower than space (restricted / other agent's private) skips `page_not_readable` without pausing trigger. Unparseable config pauses with `document_trigger_config_invalid`.

## Surfaces

- **Finder read:** `GET /api/v1/knowledge/spaces/:spaceId/document-triggers?pageIds=…` (`api/src/routes/knowledge-document-triggers.ts`, `loadDocumentReviews`), behind space read + page disclosure. Returns newest delivered review per readable page to a visible agent (`DocumentReviewRecordSchema`: agent, version, `state`, `sentAt`, thread only if readable) + `viewerCanCreateTriggers`.
- **Triggers editor:** Agent targets only (`TriggerTypePicker agentTarget`). `DocumentTriggerFields` / `document-trigger-form.ts` (public project channels, disables `spaceNarrowerThanChannel`, field refusals via `groupDocumentRefusals`/`groupTriggerRefusals`, edit sends `null` for cleared narrowings, no **Run now** per `canRunTriggerNow`, `document-trigger-facts.ts`, `documentDeliveryLine`, `TRIGGER_HEALTH_COPY`).
- **Finder & Docs tab:** **Tell an agent when this changes…** (`FinderDocumentTrigger.tsx`, pattern `BoardStartWorkDialog`) shown only on folder/doc/file in channel-wide space when `viewerCanCreateTriggers`. `DocumentReviewBadge` (`useFolderDocumentReviews`, 1 read/folder, `FinderRow` beside title): `"Sent to <agent> for review · vN"` until completing run → `"Reviewed by <agent> · vN"` (`DocumentReviewRecord.state`; skips hidden agents; row menu offers "Open review thread").

## Tests that hold these rules

- `packages/schemas/src/__tests__/document-triggers.test.ts`, `trigger-configs.test.ts`, `line-diff.test.ts`
- `packages/knowledge/test/version-events-db.test.ts`
- `packages/team-admin/test/trigger-document-config-db.test.ts`, `trigger-type-availability.test.ts`
- `worker/test/db/{document-trigger,document-trigger-guards,document-trigger-naming,knowledge-diff}.test.ts`
- `api/test/knowledge-document-triggers-routes.test.ts`
- `admin/test/{document-trigger-form,finder-menu}.test.ts`, `admin/test/{document-review-badge,trigger-type-unreleased}.test.tsx`
- E2E: `pnpm --filter @nessie/admin test:e2e:agent-triggers`, `pnpm --filter @nessie/admin test:e2e:agent-conversations`
- The document form keeps spaces limited to added members visible and disabled, even after the server refuses another choice. The refusal identifies the field without repeating the space name.
