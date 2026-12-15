# Application notice localization audit

This audit follows the recurring-task and local-model failure report from
2026-10-12. The contract is that application-authored conversation notices carry
structured keys and values; the viewing client selects the language. Authored
messages, provider data and model instructions are not translated by matching
their text. See [localization](../standards/localization.md) and the
[conversation-actions regression](conversation-actions.md).

## Wider findings

The following independent surfaces still need work. This is a code audit,
not a claim that these unrelated screens were exercised in a browser.

| Surface | Source and visible path | Required change |
| --- | --- | --- |
| DeepWater conversation notices | `worker/src/control/deepwater-copy.ts` builds user notices; `postDeepWaterNotice` stores them in `deepwater-messages.ts`. `ChannelMessageBody` still displays that content above `ResearchNoticeActions`. | Extend the existing typed notice data with its interpolation values, then translate at display time. Keep model-facing kickoff instructions separate. Preserve report links, truncation warnings and the exact recovery condition. |
| Workflow completion notices | `WORKFLOW_RUN_CARD_COPY` in `worker/src/control/workflow-run-events.ts` stores English completion/failure sentences; `ChannelMessageBody` renders the text beside `WorkflowRunCard`. | Give the plain-text notice the same structured display contract as the card, including the authored workflow name. Cover copy and previews as well as the row. |
| Connected-account errors | `AiPlanAccountControls`, `ModelSubscriptionSection`, `ProjectToolConnections`, `TicketsAccountControls` and `CommsAccountSections` display exception messages directly. | Map structured server error codes to catalog copy. Use the localized operation-specific fallback for unknown exceptions; do not treat raw exception prose as translated text. |
| Settings mutations | `StatusesPage` and `appearance/ColoursPanel` use raw exception messages ahead of their localized fallback. | Use the shared error-code translation path and preserve diagnostic detail only in safe logs. |
| Executor review dialogs | `ExecutorReviewDialogs` displays mutation exception messages in its error state. | Resolve known codes to actionable catalog text and use localized fallback text for unknown failures. |
| Reaction push notifications | `worker/src/run/execute/completion-followup.ts` queues the fixed English sentence "An agent reacted to your message." as the push snippet. | Carry the reaction event as a structured push-copy key and resolve it through the existing per-recipient push catalog. Preserve the distinction between a reaction and a new reply. |
| Approval-card reasons and headings | `worker/src/run/execute/tool-approval-requests.ts` persists fixed English reasons for mailbox sends, customer replies and generic tool approval. The unavailable/unreliable reviewer reasons from `auto-review.ts` also remain English in that approval record. `ApprovalGate.tsx` displays `headline ?? reason` and passes the reason to the confirmation dialog. | Separate authored review reasons from application reason keys in the approval request contract. Translate the card and confirmation dialog, including structured headings and audience labels. Translating the conversation notice alone does not translate this separate card. |

The raw-UI-string audit passed on 2026-10-12, but that checker inspects literal
JSX and presentation attributes. The dynamic exception and server-message paths
above need a separate audit; passing the literal scan does not prove that all
displayed text is localized.

Message search now translates returned notice data, but its existing query
sanitizer in `packages/runtime/src/fts.ts` strips non-ASCII letters. This is a
separate multilingual search limitation: display translation does not make
matching locale-aware. The notice regression uses a searchable word already
present in the original authored text and does not change search ranking.

## Identity authority finding

`worker/src/run/deepcrm-mrtr.ts` currently persists `requesterName` in
`ApprovalRequest.context.deepCrm`; `DeepCrmApprovalContextSchema` requires it
and the approval card reads that stored name. For UOA-bound organisations, this
copies a human profile field into a second durable store. New confirmation
notices identify the requesting person by role and rely on the existing approval
reference, without adding another name copy.

The existing approval context needs a coordinated refactor and migration:

1. Keep the stable requester reference in stored approval data. Resolve the
   current profile through the UOA API on authorized reads, using only a bounded
   in-memory cache where needed. Do not introduce another credential or profile
   authority. Apply the same review to the stored UOA-owned team display name.
2. Separate the persisted approval contract from its hydrated display response;
   the card can show a name returned by the authorized read without requiring
   that name in the database. Preserve confirmation ownership and permission
   checks against stable references.
3. Migrate existing approval contexts to remove copied UOA-owned profile fields,
   and remove the old schema requirements in the same rollout. Verify pending
   and resolved approval reads, renamed identities, membership revocation and
   confirmation resumption. Do not retain the copied fields as a fallback.

This migration is a separate identity-authority repair; it has not been applied
by the conversation-notice change.

## Verification boundaries

For each conversion, test persisted metadata and live events, followed by the
actual message row, copy action, referenced-message preview, conversation list
and notification path. Notification delivery can reread the durable message
after an entitlement check, so an empty enqueue-time snippet alone does not
prove a raw key cannot reach a notification.

Mixed messages require separate authored content and application notice data.
Do not replace a partial model answer or an approval reviewer's explanation
with generic copy. Do not identify an old notice by matching English prose.
Every new catalog key must have all seven translations, and changed UI flows
must be verified headlessly at narrow and wide widths.
