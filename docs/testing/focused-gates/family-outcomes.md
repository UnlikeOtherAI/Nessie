# Supervisor outcomes

Tell a supervisor, the safeguarding review and Super users › Safeguarding
([safeguarding review](../../standards/safeguarding-review.md)). Run from the
repository root with a migrated database:

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export TZ=UTC
pnpm exec turbo run test:supervisor-outcomes --filter=@nessie/team-admin --filter=@nessie/api \
  --filter=@nessie/worker --filter=@nessie/admin --concurrency=1
pnpm exec turbo run test:member-supervision --filter=@nessie/team-admin --filter=@nessie/api \
  --filter=@nessie/worker --filter=@nessie/admin --concurrency=1
```

- `@nessie/team-admin` (database, `test/supervision-outcomes-db.test.ts`): a
  judgement of nothing writes nothing and catches up a failed check; a failed
  check is kept and the reader says Not checked; "tell" writes one concern per
  run and one row per admin who takes the kind, safety for everyone, never the
  member, and a muted admin still gets the row; the second outcome withholds
  the conversation from the list, the thread predicate and the memories at
  once, stops a concern recorded but not yet delivered, keeps a later "tell"
  from anyone in the team, adds no alert row, job or audit entry for anyone in
  the organisation and leaves an earlier alert exactly as it was; the case
  holds team, age band and reason, and the reviewer's row is in the reviewer's
  organisation; two runs finishing at once open one case; the withholding
  holds for a fresh client (a restart); a release brings the conversation
  back, keeping it withheld does not; only a super user with the flag is a
  reviewer, and never of their own organisation.
- `@nessie/api` (database, `test/safeguarding-review-db.test.ts`): through the
  real routes, the conversation leaves the supervisors' list, its messages
  answer `404` and its room's thread-less memory goes, for a team admin and the
  organisation owner, while the member's own notice is unchanged; no bell
  count, alert row or audit entry changes for anyone in the team; a team admin,
  an organisation owner, the member, a super user without the flag and a flag
  without super user are refused `403 SAFEGUARDING_REVIEWER_REQUIRED` on every
  route; the reviewer lists the case, reads the member's words (speaker "the
  member"), and every view and read is recorded with who; a reviewer who
  belongs to the organisation gets `404`; the decision is recorded once
  (`409` after) and a release brings the conversation back; a decided case
  leaves the reviewer's bell.
- `@nessie/worker`: unit (`src/run/supervision-judgement.test.ts`): an
  unsupervised run is reviewed as before, Jev first; a supervised run always
  asks the review, never Jev, and carries the question in the digest and the
  continuation forms; seven fixtures in English, Czech, German, Spanish,
  slang, misspelling and a frightening word in a history lesson each take
  whatever outcome the model gives, so none depends on a word; six malformed
  judgements are repaired once and then `unparseable`, never nothing; usage
  metadata carries no judgement; the more serious judgement of a run counts in
  either order; the run's lifecycle asks the question only with
  `RunContext.supervision`. Database (`test/db/supervision-run-outcomes.test.ts`):
  a safeguarding answer withholds the conversation before the run ends and
  beats a "tell" before or after it; a run that judged nothing, did not parse
  or failed leaves a failed check and the next run is told; a "tell" judged
  before a failure still alerts, and the next review knows it was raised.
- `@nessie/admin` (unit, `test/supervisor-outcomes.test.ts`): each bell row's
  destination; Safeguarding in the menu only for a super user with the flag;
  `/me`'s flag, absent reading as no reviewer; the kinds an admin hears of.

Local only, never in CI:

```sh
pnpm --filter @nessie/worker build        # the API runs the worker embedded from its build
export SUPERVISOR_OUTCOMES_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:supervisor-outcomes
```

- `test:e2e:supervisor-outcomes`: a supervised member with two conversations
  with an agent; the embedded worker's `supervisor.concern.deliver` job
  delivers a concern to the owner and nobody else; at 1280 and 390 px the
  owner opens the alert on Alerts and lands in the reader at that
  conversation, the withheld conversation is absent with nothing naming why,
  and Super users › Safeguarding refuses the owner; a super user without the
  flag is refused the list and the case; a reviewer in another organisation
  opens the case, reads the member's words, records a decision that releases
  the conversation, and the view, read and decision are recorded with who; the
  owner then reads the conversation again. The journey seeds the concern and
  the case directly: the judgement that writes them is covered by the worker
  tests, not by a live model.

The Super users journey (`test:e2e:super-users`,
[admin navigation](../admin-homes-navigation.md)) also opens
`/admin/advanced/safeguarding` and one case as an owner, an admin and a member
and expects the shared super-user refusal with no `/api/safeguarding` read.

## Each guard fails its test when removed

Recorded on Maxis, 17 November 2026, by removing each guard in turn and
rerunning the gate named.

| Guard removed | File | Test that failed |
| --- | --- | --- |
| The withholding clause (`supervisorsMayReadThreadWhere`) | `team-admin/src/agent-record.ts` | team-admin: "safeguarding: nothing reaches the team…", "the withholding outlives a restart…" |
| Memories filtered by the withheld thread | `team-admin/src/supervised-conversations.ts` | team-admin: "safeguarding: nothing reaches the team…" |
| Delivery stops under a withholding case | `team-admin/src/supervisor-concern-delivery.ts` | team-admin: "safeguarding: nothing reaches the team…" |
| A later "tell" in a withheld conversation reaches nobody | `team-admin/src/supervision-judgements.ts` | team-admin: "safeguarding: nothing reaches the team…" |
| The per-conversation lock | `team-admin/src/supervision-judgements.ts` | team-admin: "two runs finishing at once open one case" |
| The reviewer needs the flag | `team-admin/src/safeguarding-review.ts` | team-admin: "only a super user with the flag is a reviewer…" |
| A reviewer never opens their own organisation | `team-admin/src/safeguarding-review.ts` | team-admin: "only a super user with the flag is a reviewer…" |
| The member is never a recipient | `team-admin/src/supervisor-concern-delivery.ts` | team-admin: "tell a supervisor: one row per admin…" |
| An admin's kinds are respected | `team-admin/src/supervisor-concern-delivery.ts` | team-admin: "tell a supervisor: one row per admin…" |
| A failed check is kept | `team-admin/src/supervision-judgements.ts` | team-admin: "a judgement of nothing writes nothing, and catches up an earlier failed check" |
| Jev is never asked for a supervised run | `worker/src/run/follow-up-review.ts` | worker: "a supervised run always asks the review, never Jev…" |
| An unparseable judgement is never nothing | `worker/src/run/follow-up-review.ts` | worker: "a judgement that does not parse is repaired once and then failed…" |
| The more serious judgement counts | `worker/src/run/supervision-judgement.ts` | worker: "within one run, the more serious judgement counts whatever its order" |
| Only a supervised member is judged | `worker/src/run/execute/run-supervision.ts` | worker (database): "only a run for a supervised member is judged at all" |
| A safeguarding answer opens the case at once | `worker/src/run/execute/run-supervision.ts` | worker (database): "a safeguarding answer opens the case at once…" |

The route refusals (`403 SAFEGUARDING_REVIEWER_REQUIRED`, `404` for an
insider) are the same team-admin checks reached through the API, which reads
the package's build; they were not removed separately there.
