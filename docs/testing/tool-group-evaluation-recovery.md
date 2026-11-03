# Campaign response loss and replica recovery

This focused gate verifies the campaign services against real PostgreSQL. Two
independent Prisma clients stand in for API replicas; the second and a newly
constructed third client read the same persisted claims. The fixture provides
SCRIPTED external authority and synthetic provider responses. It uses the production
campaign, execution, usage writer, evidence classifier and audit writer.
Campaign creation pins a synthetic explicit `100` CREDIT intent and the actual
immutable origin rows. The typed funding hooks use the shared policy receipt
fixture. Every dependency object pairs its own injected synthetic inference
factory and nondefault synthetic budget client with
`fixtureScriptedCampaignExposureAuthority`. Its decision binds the exact plan,
cap, origin, root, policy, stage and per-turn context. These positive trajectories
are SCRIPTED; they never contact a billing authority or prove production exposure.

The installed production protocol supplies no positive exposure authority.
The separate PostgreSQL negative removes the SCRIPTED authority while leaving
the synthetic policy hooks configured. Preparation stays `held` with
`EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE`, and no attempt, usage event or
provider dispatch occurs. The fixture does not weaken that guard.

Run on Maxis with an exclusive disposable database migrated through the campaign
schema. Export `DATABASE_URL`, `TZ=UTC` and the deterministic hosted test ring
from the CI test environment, then run:

```sh
pnpm exec turbo run test:tool-group-recovery --filter=@nessie/api --concurrency=1
```

The API script must list both
`test/tool-group-evaluation-recovery-postgres.test.ts` and
`test/tool-group-evaluation-recovery-evidence-postgres.test.ts`, with
`--test-concurrency=1`. Turbo builds their workspace dependencies first. Without
`DATABASE_URL`, these database cases report skips; a skipped run is unverified.
No native, browser or paid provider work is needed for this gate.

## Scenarios and assertions

| Scenario | Required persisted result |
| --- | --- |
| SCRIPTED authority is absent while policy hooks remain configured | Campaign metadata stays held; no paid claim or dispatch occurs |
| Two services rendezvous immediately before the actual claim insert | Both reach the barrier, one attempt row wins, one provider dispatch occurs, and both calls refer to the same attempt |
| Winning transport stays open while another instance reads and retries | The held attempt reads `running_or_unknown`; neither readback nor replay dispatches |
| Claim insert commits but its acknowledgment is lost | A fresh client reads the original permanent attempt; no dispatch occurs |
| Admission or dispatch journal commits but its acknowledgment is lost | The claim stays fenced, the persisted boundary remains available, and no provider call occurs after the failed acknowledgment |
| `usage_recorded` or `usage_unknown` journal acknowledgment is lost | One canonical local usage row exists; the attempt remains permanent and a fresh client does not dispatch |
| Terminal write commits but its acknowledgment is lost | The completed result survives the failed recovery write and returns unchanged after restart |
| Provider answer is lost after dispatch starts | One dispatch is recorded locally, usage remains unknown, and even an epoch-dated claim cannot be reclaimed |
| Canonical usage writer commits but its acknowledgment is lost | The real usage event remains present; its presence alone does not settle the evaluation or authorize redispatch |
| Funding preparation or expenditure readiness refuses before claim or immediately before dispatch | A failed preparation retains unknown metadata with no paid attempt; another campaign identity and explicit lineage do not bypass readiness |
| Freshly authorized sibling creator or selected team addresses an existing campaign | Campaign, attempt, run and usage reconciliation remain private to the original human and team |
| 936 synthetic legacy receipts are read and a new campaign funding preparation is refused | The entire ordered database snapshot remains unchanged; the unknown new campaign cannot dispatch |
| Two authoritative evidence readers overlap on one incomplete-usage attempt | One immutable sidecar and one audit row append; the original unknown attempt and local usage row remain unchanged |

The race barrier is an observer around real Prisma operations. It releases only
after both independent services have passed their preflight checks and reached
the actual insert. Lost acknowledgments are injected only after the real write
returns. These hooks do not fabricate SQL responses, delete a claim or give a
test process permission to dispatch again.

The legacy fixture uses the compiled bank's 936 selectors and isolated synthetic
rows. It does not read or mutate the historical FullSend receipts. Their durable
export and hash remain separate campaign acceptance evidence.

The readiness tests prove that creation, claim and final dispatch invoke the
configured expenditure gate. They do not prove a live Ledger receipt reader,
production uncertainty policy or settled cost. The evidence reader in this gate
returns a fixed synthetic operational fact with exact request correlation.
It identifies the complete invocation and dispatch set and contains an actual
cost receipt. Local journal events say `usage_recorded` or `usage_unknown`;
local token persistence alone never emits a settlement event.
Live authoritative reconciliation remains a separate coordinator acceptance.

## Fixture lifetime and limits

Every case removes only its own organization and stable UOA user references.
Immutable evidence carries scalar scope references and remains after its content
parent is deleted. The production append transaction locks the still-owned parent
and refuses new reconciliation after deletion; the focused retention gate covers
that race separately. Remove the disposable database after retaining the report;
do not disable triggers or delete evidence to make teardown pass.

These are deterministic service and database checks. They do not start two HTTP
servers, kill a process, contact UOA or Ledger, or prove a deployed restart. The
shared two-process smoke and the exact deployed revision/readiness checks remain
separate. No live claim is canceled or reclaimed to perform this test.
