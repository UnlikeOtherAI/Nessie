# Run and conversation authority

Run lists and lifecycle controls share `prepareRunReaderWhere`. For UOA-bound
organisations it consumes the original request actor's live admission using the
runtime carrier, with the same expiry refresh as the agent list. A subject id,
serialized actor, or caller-supplied Boolean cannot prove admission. Local
private-owner access keeps the existing active local-membership predicate.

Both active and restartable queries compose the disclosure-aware conversation
predicate before their limits. DMs remain participant-only even if their stored
visibility is public. Dashboard and client conversations use the existing
resource reader before the query; retained channel participation grants nothing.
Dashboard rendered-result sharing follows that resource's policy and does not
grant access to its underlying sources.

`createConnectionAuthorization` is shared by live WS/user SSE, initial replay,
LISTEN recovery and pending-buffer flushes. Thread SSE uses its connection's
original viewer through the same channel gate; registrations without a viewer
are refused. Buffered user events retain their
original scopes. UOA delivery has no extra positive TTL outside the authority
factory's absolute deadline. Local decisions retain the existing five-second
bound. A failed replay cannot flush buffered content without asking again.

Computer session, bell and push changes from the original candidate are excluded
from this integration at the user’s request. The pre-existing live Computer status
check is retained; no new session evaluator or Computer resource gate is added.

Schedule Resume re-admits the saved launch owner through the resumer's existing
application factory, without transferring the resumer's identity or grants.
Target and binding checks, cadence reset, revision fencing and stale-delivery
cleanup remain in the trigger lifecycle. Add member uses the live selected-team
directory for bound organisations and active organisation/team membership for
local installations. Only the product-owned channel grant is written.

Immediate cancellation locks the run and commits the terminal state, approval
expiry and notice, open-card closure, task state and task event in one transaction.
Concurrent retries serialize on that run; a previously cancelled run can settle
missing cleanup without another notice. Card announcements and the existing
recoverable pending-message drain run after commit.

## Focused checks

Use a migrated disposable database on Maxis, `DATABASE_URL`, `TZ=UTC` and the
test encryption key ring from the testing standard. Run:

```sh
pnpm exec turbo run test:run-conversation-authority --filter=@nessie/api --concurrency=2
pnpm exec turbo run lint typecheck build --filter=@nessie/api --filter=@nessie/worker --concurrency=2
pnpm lint:translations
```

The focused gate covers original UOA private-owner lifecycle actions without
membership mirrors; copied/revoked/wrong-user/wrong-team originals; hidden rows
exceeding both list limits; dashboard grant revocation; current-team recipient
selection; saved schedule owner admission; rollback at four cancellation writes
and concurrent repair retries; live/replay/buffer revocation, authority errors,
and anonymous conversation registrations. Existing local lifecycle,
approval, card, channel-member and schedule recovery suites remain in the gate,
alongside LISTEN recovery, replay watermarks, thread routing and socket drain.
Rebuild the worker before using the integrated dev API, which loads its built
output. Minis syntax checks do not establish this integration.

## Real flows still required

On the integrated revision, record the host, revision and actual outcomes:

1. Open a UOA-owned private agent through the menu. Start work, open its thought
   process and use Pause, Stop, Restart, Continue and the thought-process Send
   control. Repeat a refusal with a second user and selected team.
2. Compare both run lists for a room participant, an unrelated member and an
   administrator. Revoke a dashboard conversation grant and refresh the list.
3. Keep a private conversation open, revoke membership and recover its LISTEN
   connection. Inspect the browser's stream for fresh and buffered content; also
   reconnect with its last event id. Repeat with UOA revocation/outage and a
   conversation grant removal.
4. Open the agent's Triggers tab. Pause/Resume a UOA schedule as its owner and an
   administrator. Repair a missing binding; refuse a revoked saved owner.
5. Open channel Members and use Add/Remove for a current UOA teammate. Refuse a
   removed or other-team person. No local identity/profile/membership copy should
   appear on the server.
6. Stop while waiting on an approval and a non-expiring card. Retry after an
   injected persistence failure and inspect the run, card, approval, task and
   single cancellation notice.

These server changes introduce no UI controls. Existing clickable doors are the
run bubble/status buttons, thought-process Send, trigger Pause/Resume and channel
Members Add/Remove. Their clickability still needs the real-flow check above;
source inspection is not a browser pass. No native inputs changed.
