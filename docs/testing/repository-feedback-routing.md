# Verify repository feedback routing

Run the focused worker checks on a dedicated, migrated Postgres database, with
`DATABASE_URL` and the fixture encryption settings exported. Run worker database
checks before API database checks when sharing the test database.

For an open GitHub PR, compare the machine-only
`dev_thread_read({ sessionId, pullRequest: true })` fields with the host.
`baseSha` comes from the PR. `baseHead` reads the configured target branch
on demand. Test a PR whose reported base differs from the branch tip.
The agent should use the writer’s evidence to check ancestry before drawing
a conclusion. Neither field authorizes a merge. A missing branch, a failed
lookup or a Forgejo PR must leave `baseHead` null (unverified).

The session reconciliation suite checks the project timeline after a PR
notice. A direct start on a visible turn shows the reply. A private source,
a different project, a queued follow-up, a lost response or a hold during
the send must keep it hidden. Verify the delivery count stays at one.

```sh
pnpm --dir worker exec node --test --test-concurrency=1 --import tsx \
  test/repository-feedback.test.ts test/repository-feedback-outbox.test.ts test/db/repository-feedback-routing.test.ts \
  test/db/repository-feedback-watch.test.ts \
  test/db/ticket-work-session-reconciliation.test.ts \
  test/db/trigger-repository.test.ts test/db/trigger-webhook-dispatch.test.ts \
  test/db/board-issue-triage.test.ts
```

The adapter fixture exercises the host-specific pages and binds every read to
the existing PR owner. The database fixture uses the production intake, claim,
ticket wake and send-receipt code with simulated host and T3 responses. It checks
both signatures, wrong repository IDs, replay, a missed edit while disconnected,
an external merge with an unavailable or archived writer, marked follow-up PRs,
base ancestry, a conflict while waiting for a person, a busy writer, an edit and trigger revision change during an uncertain send in
a long conversation, definitive send refusals, in-flight revocation, concurrent
ticket wakes, unchanged checks, a terminal observation for a retired writer, and
open-PR CI tracking for a retired writer on active unitless ticket work (refreshing
`snapshot`, `status` and `lastChecks` without touching `notified` or queuing turns so
new failures, reruns, new heads and failed reads tighten blocked backoff inside 60m).

For the PR watch case, keep T3's watch active on the writer's only open PR.
Check that the current recorded turn finished and the matching watch is the
only task it awaits. Change the PR head with an actionable change (such as a
failing check). The existing delivery record should show one ticket wake and
one writer notice, even after a lost response. Clean head pushes without
actionable changes stay quiet, and snoozed sessions park automatic delivery.
Check that the watch stays active and that the session remains unsettled.
Repeat with another task, a thread wait, a pending request, a held queue
entry, a silent run or an uncertain turn or PR identity. Check recent runs
even when T3 reports idle. Each blocker must stop automatic delivery. Only the
repository monitor uses this exception. It adds no user action.

Run the feedback access and migration contract checks with the same database.

```sh
pnpm --dir api exec node --test --test-concurrency=1 --import tsx \
  test/dev-work-routes.test.ts test/ticket-history-route.test.ts test/mcp-skills.test.ts \
  test/ticket-work-contracts-migration.test.ts test/ticket-work-contracts-postgres.test.ts
```

For live acceptance, disable T3 PR integrations and connect a test project with
its server publisher. Repeat on Forgejo and GitHub. Post a human review, edit
it while the writer is disconnected, replay an automated review and omit one
callback. Restart the worker before reconnecting the same thread. Check the
latest update in that thread and its single delivery in Triggers, the ticket's
Activity and Dev Work. Repeat with the writer busy, parked and stopped. Verify
that a callback with an invalid signature or mismatched repository fails and
that comment text never grants merge authority. Close the PR and land its code
through a different PR. Check that each PR retains its own result.

## Outbox transitions

A notice has one request key, one verified observation and one ticket wake.
"Current" means the observation and its repository and work revisions still
match. Receipt reads use the original thread and credential, including when
the writer is parked, stopped, read-only or no longer authorised.

| Stored phase | Event or current conditions | Next action |
| --- | --- | --- |
| Armed | Current, authorised and thread ready | Store Dispatching before sending the keyed request. |
| Armed | Thread blocked or current evidence unavailable | Release the unsent reservation as Absent. |
| Armed, Absent or Refused | Candidate replaced, authority revoked or thread retired | Mark Superseded and release any reservation. |
| Dispatching | Receipt unknown or read incomplete | Read the existing thread only. Keep the reservation while the result remains uncertain. |
| Dispatching | Receipt proves acceptance | Store Accepted and release the reservation. Recheck authority even during recovery. Withdraw and interrupt the accepted turn if authority cannot be confirmed. |
| Dispatching | Complete read proves absence | Release the reservation. Keep the key for the same current notice, or mark Superseded when the candidate has changed. |
| Dispatching | T3 definitively refuses | Release the reservation. Keep identical feedback eligible for another attempt. |
| Absent or Refused | Current, authorised and thread ready | Rearm without another ticket wake. After a definitive refusal the new attempt has a new key. |
| Absent or Refused | Thread blocked or current evidence unavailable | Keep the notice due and leave the thread available. |
| Accepted or Superseded | Any | Keep the durable receipt or history outcome. Never send that notice again. |
