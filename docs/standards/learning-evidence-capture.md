# Human message learning evidence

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

Worker learning and browser evaluation use `createMemoryUtilityInference` from
`@nessie/worker`. It resolves the deployment utility model, retains the captured
authorizing context and the learner's system attribution, and meters each
provider invocation before parsing its response. Personal source-run model
subscriptions do not become background learning credentials or billing routes.

## Verification

With an exclusively owned migrated database exported as `DATABASE_URL`, run
`pnpm exec turbo run test:learning --filter=@nessie/api --concurrency=1`.
The focused suite covers multilingual messages, replies and broadcast copies,
replay, missing historical authority, complete transaction rollback, private and
shared cohort selection, and a cutover while legacy inference is in flight.

Source retrieval and processor permission use the [signed source callback](remember-source-authority.md).
