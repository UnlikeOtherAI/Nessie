# Ordinary-work learning evidence and recall

Typed human messages enter learning at `createThreadMessage`, inside the same
transaction as their source message. This includes conversation openings,
replies, and ticket or document work threads using that service. Evidence stores
source references and the exact current message revision hash, plus the captured
human UOA authority; it does not copy message content or judge salience. The
review model decides meaning and relevance later, in any language.

Only `PERSON_MESSAGE_AUTHORSHIP` admits human evidence. Model-authored voice
handoffs, mixed-speaker assistant transcripts, system messages and broadcast
copies are not separate human admissions. Idempotent message replay does not
append evidence again. A failure in evidence, cursor or queue creation rolls back
the message too. Remember cohorts without captured human authority fail closed;
a later viewer's identity must never substitute for the original author.

A dedicated agent conversation uses its owning agent. Other rooms use their
structurally bound agents, excluding another person's Personal Assistant
presence. Unrelated accessible agents do not affect capture. Personal cohort
selection remains fixed to the author; a shared cohort applies only to an
explicitly public source channel and the current channel's actual team.

The message-delivery Thought capture is the legacy writer. It checks the same
cohort selection before inference and again in its final short database
transaction. `remember` and `disabled` modes prohibit that write. The final guard
holds a shared lock on `learning_cohorts`, serializing with configuration changes
including first-time inserts; it never holds that lock during model inference.
The guard also covers disclosure updates to a deduplicated existing Thought.

This is machine-only plumbing behind the existing message composer. Remember's
Knowledge projection is the owning surface for reviewing learned material.

The scoped storage correction gives every active learning row one exact Team.
Personal streams, events, reviews and run pins retain their original person;
shared configuration does not publish private assistant evidence. Native
source events must belong to their original thread, and parent/source fields
are immutable. Historical rows without verified original authority stay sealed.
Opaque browser evaluation IDs are fixture identifiers, not native run/thread
references. Callback replay is fixed broker metadata with no runtime table CRUD.
The callback continuation and remote SQL admission remain separate release
gates; see [the integration gate](../plans/2026-09-30-remember-team-isolation.md).

Worker learning and browser evaluation use `createMemoryUtilityInference` from
`@nessie/worker`. It resolves the deployment utility model, retains the captured
authorizing context and the learner's system attribution, and meters each
provider invocation before parsing its response. Personal source-run model
subscriptions do not become background learning credentials or billing routes.

## Worker review and terminal capture

Completed, failed, cancelled and parked runs append reference-only evidence in
the transaction that records their status. Conditional executor writes that lose
their fence append nothing. Original run admission is read from its unique
retained `run.execute` payload; missing or ambiguous admission produces an
explicit blocker. Current ownership is never a replacement for that admission.
The packet includes its source message, a bounded set of ended tool-call
observations and a terminal event. Ordinary tool previews and run status are
not independent evidence that a browser task succeeded.

`memory.learning.review` validates the exact append window, manifest, original
principal, current cohort and live authority. A metered model proposes a concise
distilled lesson, preference or experience, with source references rather than a
copied conversation. A procedure contains the shortest complete execution unit.
A separate metered verification checks cited support.
Only an exact canonical receipt advances the local processing cursor. Retries
first recover any already acknowledged receipt before repeating model inference
or reading source bodies that may since have been withdrawn. Failed review attempts retain their structured
outcome and error code; queue completion
does not imply a learned document was committed. Semantic processor consent or
ranker setup refusal remains a durable blocker rather than silently using legacy
memories. Supported procedures remain candidates or provisional guidance until
Remember admits independent execution verification. Explicit supported personal
preferences and constraints can become effective for that same person.
Independently supported descriptive knowledge and experience can also become
available for ordinary recall. This does not exempt templates, examples or
procedures from their applicable verification requirements. The independent
verifier checks the declared role against the full body and rejects executable
workflows or recovery recipes mislabeled as descriptive experience or knowledge.
Complete procedure admission requires a separate semantic judgment of ordered
operations, intermediate observations, conditional recovery and stopping
conditions; seven populated headings alone are not sufficient. A suggested
revision to an existing document is saved as a new candidate, with source links
to its base, rather than replacing a human's current version.

Both the human legacy writer and the old run consolidator check the cohort
before inference and lock it again before their final write. Old queued jobs
therefore cannot revive the Thought writer after a Remember or disabled cutover.

## Complete version loading

Remember cohorts discover compact authorised descriptors. The existing metered
Jev client chooses which descriptors are useful for the current task; an uncertain
choice falls back to deployment utility inference. Choosing none is valid. Only
selected exact versions are materialised; neither judge receives full memory
bodies. Classifier batches are byte-bounded and refuse oversized units rather
than silently shortening their meaning.
Private conversations can retrieve entitled shared lessons alongside personal
ones only when both corresponding read cohorts are Remember. Shared destinations
exclude personal lessons. Each scope is queried separately; capture retains its
originating scope. A read-mode cutover withdraws previously injected guidance
before further inference or browser effects.

Materialisation has a 4,000-token
initial ceiling for whole execution units. Historical proof ancestors and source
graphs supply provenance, not instruction text. Source graphs resolve original
native source leaves and propagate their disclosure basis to the run's reply.
Private evidence is never converted into shared instructions by removing names.

Nessie persists only exact revision IDs, bundle hashes and use metadata in
`learning_run_memories`; canonical Markdown stays in Remember. Main inference
reintroduces the complete pinned units after context compaction. Resumed runs and
checkpoints materialise those exact pins again; a withdrawn, inaccessible or
oversized predecessor refuses continuation rather than injecting a summary.
Eligibility is checked before subsequent inference, decision calls and tool
authorization. Remember and disabled cohorts have no automatic Thought or old
conversation-history recall fallback.
The complete units are reserved in model context and run/output admission even
though their canonical bytes are injected at the provider boundary. A small run
budget cannot hide that input cost or spend more on compaction when the fixed
units alone exceed its remaining allowance.

Retrieval and injection are separate use events. Neither proves that an agent
applied a step or achieved its requested outcome. Trusted browser evaluation
requires independently checked application state through the evaluation path.
Execution and evaluation share one validated renderer and executing-unit
resolver. Injection spans pin only those exact units; historical proof bodies
never become instructions or injection claims. Canonical body and dependency
hashes are checked before rendering.

## Verification

With an exclusively owned migrated database exported as `DATABASE_URL`, run
`pnpm exec turbo run test:learning --filter=@nessie/api --concurrency=1`.
The focused suite covers multilingual messages, replies and broadcast copies,
replay, missing historical authority, complete transaction rollback, private and
shared cohort selection, and a cutover while legacy inference is in flight.

Source retrieval and processor permission use the [signed source callback](remember-source-authority.md).
Run `pnpm exec turbo run test:learning --filter=@nessie/worker --concurrency=1`
for private correction receipts, failed-run atomic capture, executor fencing,
whole-version recall, compaction, withdrawal and queued legacy-job cutover.
These tests use an isolated real PostgreSQL database and scripted canonical
client/model fixtures; they do not certify a live provider or a live website.
