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

The raw-UI-string audit passed on 2026-10-12, but that checker inspects literal
JSX and presentation attributes. The dynamic exception and server-message paths
above need a separate audit; passing the literal scan does not prove that all
displayed text is localized.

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
