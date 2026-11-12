# Durable delivery verification

Exact scheduled messages carry `AgentTrigger.scheduleRevision` in their payload
and the scheduler's claim token on first dispatch. Revision zero preserves the
pre-migration dedupe key, so a delivered message whose cadence settlement was
interrupted cannot post twice after upgrading. Later revisions append their
revision to that key. Under the trigger
row lock, dispatch checks the current enabled state, revision, destination and
claim before creating the delivery, message and push/publishing jobs. Delivery
retries retain the occurrence revision and recheck their failed receipt under
that lock. Normal cadence settlement does not increment the revision; an ended
recurring schedule can still finish an authorized delivery retry.

Pause, resume and schedule edits increment the revision and clear the claim.
The forward migration also fences direct config, enabled, agent and destination
updates, including off/on changes. Pre-migration exact-message retries have no
revision proof and are refused rather than replayed under newer settings.
An authority failure that disables the trigger also clears its scheduler claim.
The invalidated worker cannot advance its retained cadence. After access is
repaired, Resume rechecks admission and computes a fresh next occurrence.

APNs collects byte chunks through response completion and settles decoder errors
inside the request promise. Connection, absolute request and close deadlines are
10 seconds, 15 seconds and 1 second. Stalled sessions are destroyed. Per-job abort
signals flow from `push.dispatch` through native/browser push delivery, FCM token
requests, pinned HTTP fetches and retry delays. Native dispatch checks cancellation
again after asynchronous recipient preparation, before invoking either provider;
parallel recipient preparation cannot start another send after a drain. APNs timeout/status-zero failures
still receive no immediate retry; existing best-effort push claims and unknown
outbound email/SMS semantics are unchanged.

Run on an isolated migrated Maxis database with `DATABASE_URL`, `TZ=UTC` and the
test encryption ring exported, through Turbo with at most two compilers:

- `test --filter=@nessie/push`: real loopback HTTP/2 error bodies and empty success;
  silent connect/response, stalled close and cancellation transport cases.
- `test:unit --filter=@nessie/worker`: push retry and cancellation fan-out.
- `test:outbox --filter=@nessie/worker` and `test:outreach --filter=@nessie/worker`:
  delayed sender versus stale recovery using actual email reservations and a
  captured SMTP handover. Run the team-admin gates for both areas as well.
- `test:scheduled-messages --filter=@nessie/worker`, then the same task filtered
  to `@nessie/api`: atomic message/outbox persistence and service mutations that
  invalidate claimed occurrences and old failed deliveries.
- `test:crm-record-watch --filter=@nessie/api`: includes the worker gate for
  slow judgements, fresh receipt consumption, retry timing and revoked authority.

Also run scoped lint, generated Prisma typechecks/builds, migration validation
and upgrade-path checks. Rebuild the worker before exercising its embedded API
flow. Resolve native input scope from the final integrated diff; no native app
was built or installed during candidate preparation on Minis.

Real-flow acceptance remains separate: use Clients → Outbox's review and send
buttons after interrupted-send recovery; the outreach batch's existing controls;
an agent's Triggers → Pause, Resume and Edit while delivery is held; and a CRM
record's eye → custom watch, including temporary-check recovery without Save.
Existing headless journeys are `test:e2e:outbox`, `test:e2e:outreach`,
`test:e2e:crm-record-watch` and `test:e2e:crm-watch-recovery`. Exercise the changed
English guide paragraphs at desktop/phone widths too. These browser checks are
local only. A worker subscription drain with a stalled HTTP/2 peer, followed by
a successful job, must confirm the actual queue slot is released.

The CRM watch and recovery journeys capture no images by default, including
failures. Pass `--capture` only when collecting approved screenshot evidence;
the complete watch journey exceeds a single PR's default image allowance.
Their person fixture also serves the current DeepCRM customer summary used
while a cold record recovers, rather than falling through to the HubSpot fixture.

No new keyboard-only controls or UI surfaces are introduced. Candidate source
and regression additions are not evidence that these runtime checks passed.
