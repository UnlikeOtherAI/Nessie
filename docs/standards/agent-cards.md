# Agent chat cards

**Scope:** `AgentCard` lifecycle, `card_post`, closed block vocabulary, presentational pointers, `href` doorways, executor/standing-policy review cards, prepared buttons, typed answers, `wait: true`, 5 secret destinations, expiry, model replacement, direct mail-form audit.
**Gate:** `api/test/agent-card-executor-review.test.ts`, `api/test/executor-workspace-promotion-confirm.test.ts`, `worker/test/db/executor-review-card.test.ts`, `worker/test/db/standing-policy-prepare-tool.test.ts`, `worker/test/db/browser-login-card.test.ts`, `worker/test/browser-login-request.test.ts`, `packages/team-admin/test/standing-policy-db.test.ts`, `packages/team-admin/test/standing-policy-card.test.ts`, `worker/test-harness/settled-card-history.mjs`.

## Invariants

- **One authority, conditional claim:** `AgentCard` row is authoritative; assistant message carries only `metadata.agentCard = { cardId, schemaVersion }`. Press, typed reply, expiry sweep, and cancel all claim via conditional `UPDATE … WHERE status = 'open'`. `card_post` is default-on (`safe: false`, no `personalAssistantOnly`/`requiresExplicitGrant`).
- **One write door (`postAgentCard`, `worker/src/run/pa-tools/agent-card-post.ts`):** sole writer for `card_post`, executor review cards, `browser_login_request` (transactional `browserLogin` step), and `browser_secret_request`. Post-commit bookkeeping, realtime, and respondent bell are best-effort (never throw after commit).
- **Forgiving parse w/ path errors:** `readCardPostInput` (`packages/schemas/src/agent-card-post-input.ts`) + `forgiving-arguments.ts` parse JSON-stringified cards/lists; invalid shapes throw `ToolArgumentsError` naming exact path/reason (no circuit-breaker count).
- **Closed block vocabulary (`AgentCardSpec`, `AgentCardMessage`/`AgentCardBlocks`):** `text`, `fields`, `image` (reachable attachment ID, never URL), `link`, `input` (default 500 chars; text/textarea `maxLength` ≤100,000, checked by `validateAgentCardSubmission`), `choice`, `secret`, `chips`, `details`, `diagram` (top-level inert nodes/edges, no Mermaid/URLs/callbacks; [agent-design-proposals.md](agent-design-proposals.md)), server-only `portrait` ([agent-portraits.md](agent-portraits.md#portraits-in-conversations)); ≤4 actions. Never add a `kind` per integration.
- **`choice` block (`agent-card-choice.ts`):** 2–12 options (`single | multiple`), `allowOwnAnswer` default `true`; never inside `details` or with `prepared` buttons; requires a submitting action. Option values go in `values[key]` (`AgentCard.resolutionValues`), free text in `ownAnswers[key]` (`AgentCard.resolutionOwnAnswers` → presenter `resolution.ownAnswers`). Invalid own answer/non-choice list → `422 CARD_INVALID_VALUES` naming field label.
- **Covering note & silence:** `AgentCardSpec.message` renders above header inside same bubble and leads `renderAgentCardPlainText`. `ToolExecutionResult.deliveredToConversation` (`card_post`) excuses empty final text (`delivery.kind: 'silent'`) from empty-output recovery.
- **Shared visual shell ≠ shared authority:** historical read-only Gmail-draft preview shares `ChatCardShell` without gaining `AgentCard` lifecycle/presses. Structured email cards are presentational ([connected-mailboxes.md](connected-mailboxes.md)).
- **Press is a message:** writes real `user` turn stamped `metadata.agentCardResponse` (`AgentCard.responseMessageId`). `resolveCardResponseDecisions` (`worker/src/run/orchestrate.ts`) routes directly to card's agent before judgements/engagement/policy.
- Realtime uses `buildChannelRealtimeScopes` (channel-only in delegated system DM, else channel + org) and inherits all source card disclosure-basis scopes (content-free notice if non-empty). `updateMessage` refuses edits with `409 MESSAGE_IMMUTABLE_CARD_RESPONSE` (`isAgentCardResponseMessage`; delete allowed). Resolved state renders via `message-cards.ts` / `withMessageNotes`.
- **Settled cards in model history:** when `message_history` is available, worker may replace settled card text with service, subtitle, and message ref (state note holds decision/fields/outcome). Native History reopens only when message has **zero** persisted disclosure-basis scopes; long cards return `nextCardRef` after redaction. Regression: `worker/test-harness/settled-card-history.mjs` (`cl100k_base`).
- **Committed press = 200:** claim, secret placement, response msg, and resume commit in 1 tx; `agent-card-response-announce.ts` logs/never throws audit, `message.updated`, `card.updated`, `message.reply`. `useRespondToAgentCard` refreshes card + thread on settle regardless of error.
- **Direct `allow_access` action:** server-authored binding to exact `agent_executor_access` continuation; claims card, confirms grant, writes response, queues wake in 1 tx (stale rev/wrong user/replay no-op; never activates machine rev or standing policy).
- **Waiting (`wait: true`):** `pendingInput` parks run in `waiting_input` (non-terminal, holds `(agent, thread)` slot like `waiting_approval`) via shared `run-suspend.ts` + `run-resume-core.ts` (reused by approvals).
- **Typed reply to waiting card:** in `isOneOnOneAgentRoom` (`@nessie/runtime`), `answerWaitingCardInChat` commits top-level message + conditional claim (`agent-card-claim.ts`: `claimOpenAgentCard`, `resumeRunWaitingOnCard`); `responseMessageId` set + `resolvedActionKey` null (`isAgentCardChatAnswer`).
- Plain choices/inputs → `resolved` (no values); `secret`/sign-in/executor review → `cancelled` (presenter returns `chatAnswer`, no `resolution`). `deliverCreatedMessage` stops at `answeredCard`; editable ordinary msg; `loadConversation` (`worker/src/run/execute/prompt-conversation.ts`) includes reply-thread exchange. Skips ticket-work threads, disclosed cards, in-thread replies, multi-person/agent rooms; savepoint rollback if resume fails.
- **Required fields & errors:** attempted submit marks missing fields Required (linked for a11y, focuses first); `0` and `false` count as answered; server `CARD_INVALID_VALUES` field keys bind inline. Cancel/non-submitting remain enabled. Card reads never borrow another card's presenter while loading.
- **Icon, respondents, expiry:** slug resolves server-side to `/api/v1/integrations/apps/:id/icon` (`AppIcon size="badge"`). Respondents: `requester` (default), `thread`, or `userIds` (must see channel; bell/push). Expiry swept beside `sweepExpiredApprovals`; expired waiting card runs `endRunWaitingOnExpiredCard` (`api/src/services/agent-card-expiry.ts`, fails run/task, frees slot, leaves checkpoint unconsumed, drains pending); cancel runs `cancelAgentCardsForRun` + `announceClosedAgentCards` (`card.updated`).
- **Scrubbing & plain inputs:** plain `input` & choice `ownAnswer` run `SECRET_INTERCEPTED` (never credentials). `redactMessageId` (`.strict()`, server-computed replacement, floored at 12 chars) rewrites `messages.content`, sets `editedAt`, emits `message.updated`, deletes captured rows via `forgetMessageThoughts`, audits `secret.created` & `message.redacted` (no values). `secretOutcomes[key]` stores destination kind + safe ID/placement only.
- **Contracts split:** viewer-specific presenter & browser sign-in schemas live in `packages/schemas/src/agent-card-presenter.ts` (avoids cycle, preserves exports).

## Presentational pointers (non-`AgentCard`)

| Pointer | Writer / Schema | Live read & rules |
| --- | --- | --- |
| Search card (`present: true`) | `web_search` | Static metadata ([web-search.md](web-search.md)). |
| `metadata.conversationRef` | `agent_conversation_start`, `conversation_reference` (`packages/schemas/src/conversation-ref.ts`: `{ schemaVersion, threadId, channelId, agentId }`) | `GET /api/v1/agents/threads/:threadId/conversation` ([reply-threads.md](reply-threads.md)). |
| `metadata.researchRunRef` | Server only (`packages/schemas/src/deep-water-message-metadata.ts`: `ResearchRunRefMessageMetadataSchema`, `{ schemaVersion: 1, runId }`) | `ResearchRunCard` + `ResearchArtifactActions` → `GET /api/v1/integrations/products/deep-water/research-runs/:runId` + `integration.run.updated`. Edit refused `409 MESSAGE_IMMUTABLE_RESEARCH_CARD` (`isResearchRunRefMessage`; delete allowed; [deepwater.md](deepwater.md)). |
| `metadata.taskListPresentation` | `ticket_list`/`ticket_search` `present: true` (`worker/src/run/pa-tools/ticket-list-card.ts` `postTicketListCard`, `packages/schemas/src/task-list-presentation.ts`, ≤200 unique `taskIds`) | `GET /api/v1/tasks?ids=` (≤50/req, hides unreadable w/ count); `TaskLineButton` (`lines` view, shared with `taskPresentation`) → `TaskDialog` via `TicketDialogOverChat`. |
| `metadata.ticketWorkStarted` | `ticket-work.started-ack` (`packages/schemas/src/ticket-work-thread.ts`: `TicketWorkStartedSchema`, `{ schemaVersion: 1, workId, taskId }` or chat-only `{ schemaVersion: 2, taskId }`, assistant only, quiet) | `TicketWorkStartedCard` → `GET /api/v1/tasks?ids=` + `GET /api/v1/tasks/:taskId/work` for bound work + `/activity?timeline=1` on expansion ([ticket-work.md](ticket-work.md)). |

## Action doorways (`href`)

- Plain link (`submits: false`, no `collectsValues`): navigates only; API refuses submission before writes (used by permission review).
- `submits: true`: claims card + validates full form.
- `collectsValues: true` + `submits: false`: claims card + stores partial non-secret values (passed via in-memory router state + opaque card ID for reload refetch; no copy in URL/metadata).

## Executor & standing-policy review cards

- Prepare tools (`executor_agent_grant_prepare`, `executor_workspace_promotion_prepare` in `worker/src/run/pa-tools/executors.ts`; `executor_standing_policy_prepare` in `worker/src/run/pa-tools/provisioning-standing-policy.ts`) post server-authored card with `EXECUTOR_REVIEW_CARD_ACTION_KEY` (`review`), `respondentUserIds` = preparer, storing only `AgentCard.executorAccessChangeId` or `executorWorkspacePromotionId` (no `#confirmationToken=` in tool output).
- **Press (`api/src/services/agent-card-executor-review.ts`):** keeps card `open`, writes no msg, wakes nobody; mints fresh token (`@nessie/executor-manage` `executor-review-cards.ts`) in `AgentCardRespondResult` only (opens `ExecutorAccessChangeDialog`/`ExecutorPromotionDialog` in component state).
- **Fresh verification (both kinds, web/iOS/Android):** the record's `verificationMethod` says which check the person has: `password` (always, when the account has one), `sso_code` (`POST …/executor-access-changes/:id/verification` or `…/executor-workspace-promotions/:id/verification` emails a UOA code, confirmed as `ssoVerification`), or `unavailable`. The code is bound to that one change by `executorVerificationBinding`; each kind signs under its own name, so neither can stand in for the other.
- **Close:** confirm/reject closes open cards in same tx via `closeExecutorReviewCards` + post-commit `announceClosedAgentCards` (`card.updated`). Stale/expired/wrong-user press closes stale card & returns `409 EXECUTOR_ACCESS_CHANGE_STALE`.
- **Standing policy (`buildStandingPolicyCard`, `packages/team-admin/src/standing-policy-card.ts`):** one `standing_policy` change (`executorChangePresentation`); escaped closed fold (no code fence; refuses if too long); trigger author's own interactive Designer/PA DM only.

## Prepared buttons (`AgentCard.preparedActions`)

- `card_post` `prepared: { [actionKey]: { tool, arguments } }` stored outside spec (≤16 KB); refused at post on `href`, input/secret blocks, `wait: true`, or nested `card_post`.
- Trigger run claims once on `AgentCard.preparedExecution` (`claimPreparedCardCall`, `worker/src/run/execute/prepared-card-call.ts`); `preparedToolCalls` (`worker/src/run/agentic-loop.ts`) enters loop as crashed batch; `PREPARED_TOOL_CALL_ID_PREFIX` (`tool-effect-ledger.ts`) forces effect-ledger dedupe even for workspace tools.
- Model skipped only when every call returned & Jev `judgePreparedOutcome` (`packages/runtime/src/run-decisions.ts`) ≥ `0.9` (`preparedCompleted` → `markedDone`); else loop continues. Approval suspension keeps claim open for `Run.continuationOfRunId`. Later runs read `buildAgentCardStateNote`.
- **Typed offer answer (1:1 room, `orchestrate-card-answer.ts`):** open, unexpired, non-waiting card with prepared buttons & zero disclosure basis; Jev ≥ `OFFER_ANSWER_MINIMUM_PROBABILITY` (`0.95`) claims via same conditional UPDATE and triggers prepared call.

## Secret destinations (`assertCardSecretDestinations`)

| Kind | Service / route | Key constraints |
| --- | --- | --- |
| `connector_credential` | `storeInstanceSecret` / `POST /api/v1/integrations/mcp/instances/:id/secret` | Runs in press tx; value absent from row/msg/audit/realtime/model. |
| `dashboard_source_credential` | `setSourceCredential` | Runs in press tx; matches dashboard-source route authz. |
| `vault_secret` | `putSecretInVault` + `canManageSecretScope` (`secret-vault-write.ts`) / `POST /api/v1/workflows/secrets` | External HTTP call rolled back if press tx fails; `personal` = presser, wider = owner-only. Optional `redactMessageId`. |
| `browserbase_connection` | Settings probe-and-persist seam | `user` binds presser; `team`/`organization` owner+tenant gated; never implicit per-agent browser grant. |
| `browser_field` | `browser_secret_request` only (`card_post` refused) | `{ agentBrowserId, origin }`, `<input type="password">` same-origin `https:` frame, 15 min TTL, `agent-card-browser-field.ts`, `409 CARD_SECRET_REFUSED` if reset store. Seals AES-256-GCM (`browser.secret-fill`) in `browser_secret_fills`; `secretOutcomes[key]` = `{ kind: 'browser_field', fillId, origin }`; presenter `delivery: 'page'` + `destinationLabel` (others `'store'`). Opened ONLY by claim & scrub in `@nessie/browser-cloud` `secure-entry.ts` (outside rotation inventory). Deleted on release/expiry/gone session. |

## Unavailable personal models

- Server-authored `postAgentCard` with server-only `AgentCard.modelReplacement` binding (ordinary select, options ≤200; subscription owner only — others see no personal options).
- Press claims card + changes model under edit lock checking expected old model, account, and credential generation; queues isolated `"Are you alive?"` probe (no convo/tools/chat msg/checkpoint/memory/goal). Metadata refresh keeps provider-refusal records.

## Direct mail-form audit

- Canonical mail compose cards ([connected-mailboxes.md](connected-mailboxes.md)): Send rejects agent actors and paired/delegated agent creds before reserving card or contacting provider.
- Audit actions (IDs + provider source only — never recipients/subject/body/creds/values): `agent_card.dismissed` (Cancel tx, no msg/wake), `agent_card.email_send_requested` (freeze tx before I/O), `agent_card.email_sent` (settlement tx; Gmail undo window still owned by durable send record).
