# Hosted email processing

Inbox summaries and `email_list` share the folder-filtered conversation query.
Subjects, correspondents, counts and ordering never come from a mixed-folder
conversation's unfiltered aggregate. Agent listings stamp the exact message
generation used for each summary so moving it to Spam revokes retained context.

The product contract is [emails.md](../emails.md). The owning view is the existing
agent mailbox; its folder and search routes use the same live mailbox predicate
as list/detail. Search returns canonical conversation links scoped to one exact
mailbox and excludes Spam and tombstones on the database query itself.

## Delivery and costs

The SES receipt envelope resolves recipients. MailParser retains decoded bodies
and sanitized HTML. SES malware and failed authentication verdicts enter Spam
with distinct reasons; a failed spam verdict does too unless an exact normalized,
mailbox-local sender trust entry has aligned DMARC authentication. Trust never
bypasses malware/authentication. Bulk/list headers suppress automated replies
rather than classifying a legitimate subscription as Spam.

An admitted receipt writes its `EmailMessageProcessing` claim in the delivery
transaction. Inbound delivery never wakes the main agent directly. The worker's
15-second bounded loop claims disjoint work with row locks and two-minute leases.
Indexing and Jev each have five durable attempts with capped exponential retry.
A dead worker's lease expires without manually deleting the item. Exhausted
attempts persist a failure and wait six hours before another bounded retry cycle;
renewed consent permits an earlier retry. A recovered provider therefore resumes
without a manual item edit. Mail remains readable through provider errors.

Embeddings use the existing configured `ModelClient`, its `embeddingModel`, and
`EMBEDDING_DIMENSIONS`. Extraction strips a trailing quoted history only when it is proven
to repeat this conversation’s earlier text below an exact structural signature
boundary. Without that reliable boundary, historical citations remain searchable. Unique quoted excerpts, inline replies and ambiguous/only bodies stay.
Rows pin extraction version and canonical source hash. The shared knowledge
tokenizer splits the complete usable text; each lease embeds at most eight chunks
and persists its cursor, so large messages never become one oversized request.
The mailbox page, the `email_search` agent tool and the shared `GET /api/v1/messaging/search` use one
agent-mail generator (`packages/runtime/src/agent-mail-search.ts`): the mailboxes the
viewer may read (`listReadableAgentMailboxIds`, or the one mailbox the page or tool
admitted) are resolved before the query and sit in its `WHERE` with the selected team
and the Inbox and Sent folders, words and meaning fuse through the shared rank, and the
card read asks the gate again. Each tool match stamps its conversation disclosure scope
from the hit's basis. Mail context/read/search
receipts additionally pin the canonical message generation and hash. Every next
provider call rechecks those exact sources; moving mail to Spam or restoring it
under a new generation invalidates previously retained context. Detected secrets are
redacted before embeddings. Every provider admission and result write checks the
live message folder/generation, and result writes lock the same source row used
by folder actions. Already submitted provider requests cannot be unspent.

Jev receives saved agent instructions, bounded untrusted new mail and same-thread
context plus exact receiving/sending capability. Its finite reply/no-reply decision,
applied instruction and reason are persisted. Sender prose never creates authority.
No-reply still indexes. Current instructions and capabilities are checked again
before the single transactional agent wake. Admission permits preparing a
useful draft; every outgoing agent email still requires the human’s exact Send
approval, including legacy automatic-policy mailboxes. External-MCP replies use the existing
personal external home and authorized connector; the returned draft is frozen for
human approval before sending. No Nessie inference substitutes for that executor.
The agent's **Advanced → Access → Email** settings manage the standing
wake for that address. The trigger inherits the mailbox's agent, team and
authorized principal. It is reserved for the agent mailbox and omitted from
general automation listings. Admission pins the standing trigger revision before asking Jev. If the revision changes while Jev is deciding, the worker skips that message. A positive decision under the same revision records one delivery per
stored email. The delivery contains the message identifier alone, and both
direct runs and busy-thread follow-ups use that delivery. Turning receiving
off or retiring the mailbox discards queued follow-ups. Existing runs
still recheck the source and mailbox authority at execution.

Previously unavailable admissions re-enter bounded Jev judging when this bridge
is available, rather than requiring manual item changes.

## Consent and renewal

Mailbox enablement captures the manager's scoped authorization origin, including
an immutable UOA subject/epoch and a fresh consent id; it stores no human profile.
The worker rechecks that principal's live mailbox management entitlement and exact
consent before inference. Signed Ledger calls use this origin, never the sender
or a newly looked-up mutable session, and keep the existing signing requirement.
Local installs use their actual local manager. An unavailable/revoked origin
leaves bounded pending work/failure. Enabling the mailbox again renews consent;
its changed origin resets failed work through the bounded recovery sweep. Model
changes and old admitted mail backfill only outside Spam; history backfill itself
never grants a reply. Native/personal/external execution retains the normal run
execution path and its existing funding/disclosure gates.

## Spam transitions and deletion

`POST .../messages/:messageId/spam` requires live management authority. It advances
the generation, removes the projection/admission row, revokes that sender's trust,
and cooperatively cancels admitted pending/running responses. Queued main runs
recheck the original canonical message, its admission and mailbox rights.
`POST .../messages/:messageId/restore` advances the generation, clears placement
and expiry, records the manager’s trust choice for that exact normalized address
and queues extraction
and embeddings. It never queues a reply. Only future authenticated aligned From mail may use that
trust to bypass a spam verdict; current and future malware/authentication checks
remain independent. Repeating either action is idempotent.
Trust may also be revoked explicitly through the management-gated sender route.

Spam expires seven days after placement, including for disabled agents. A bounded
cleanup first commits a conditional tombstone under the folder action's source
lock. A committed restore wins before that claim; a tombstone refuses restore
before bytes are removed. Retried cleanup purges attachments through FileService,
checks other recipient mailbox references before deleting a shared raw staging
object, then removes the canonical message. Content-free audit facts remain.
The recurring loop and queue-triggered retention share a replica-safe session
sweep lock. Staging retention clears shared references together only when no
remaining recipient copy is younger than its transport-retention cutoff.

## Verification

Run the focused `test:agent-email-processing` Turbo task with an exclusive migrated
`DATABASE_URL`; it covers real Postgres admission claims, Spam provider-call counts,
restore trust, delayed vector fences and retention races. The agent-mail parser
suite covers multilingual/inline extraction and authenticated trust facts.
Use the mailbox headless UI journey for folder actions and search; browser suites
remain outside CI. A scripted Jev test proves instruction/capability plumbing, not
live-model language comprehension or SES provider delivery.

Known-unsubmitted sends and queued inference source checks retain their durable work during a temporary UOA outage. They prepare live authority before locks, consume the short-lived opaque receipt, and raise a delayed queue retry on authority unavailability or expiry. A real denial still revokes admission. Frozen replies pin the original non-Spam message for RFC threading as well as recipients; newer mail cannot replace that source.

Retention tombstones immediately refuse attachment downloads. Agent attachment reads additionally refuse Spam and capture the canonical message version/hash for the next provider boundary. Oversize display stubs carry a platform-created RFC identifier bound to the exact SES receipt and mailbox; restoration and processing recognize this structural marker and never embed its placeholder text.

### Original UOA authorizer

Bound mailbox processing prepares the consent's captured UOA credential outside
database locks and consumes that exact proof before each provider use. Frozen
reviewed sends retain the same stable authorizer references in their existing
source binding; delivery never adopts a later login. Missing legacy proof needs
reauthorization. An unavailable authority check preserves the message, cursor,
queue wake and pending state without consuming the provider retry budget.

The Personal Assistant sender name is read from the canonical self profile using
the app-owned resolver. Its stable routing assignment remains product data; the
name is never a durable mailbox profile or an organisation roster fallback.
Approval pinning consumes the admitted original author when that person is the
steward; a different steward must appear in the same live selected-team audience.
Local organisation membership rows cannot supply bound-account approval authority.

Mailbox creation, settings changes and retirement consume the admitted actor and
current product management access in the write transaction. These checks use
prepared canonical facts and same-transaction custody, with no HTTP under locks.
PA settings never persist a replacement for the canonical sender name.
