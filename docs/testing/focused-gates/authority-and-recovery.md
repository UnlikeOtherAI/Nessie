# Authority and recovery verification

[Focused gates index](../focused-gates.md).

## Worker authority and tool replay

Run the worker package’s `test:execution-safety` and `test:task-sets` gates
sequentially with an isolated `DATABASE_URL`. The [verification guide](../worker-execution-safety.md)
covers original launch authority, specialist recovery and tool replay.
Computer/local-model fixes and their API gates are excluded.

## Sponsored serial board research

Use the [focused verification guide](../serial-board-research.md) for the database,
authority, serial-pickup, handoff and browser checks for sponsored board research.

## Identity operation and trigger credential recovery

With a dedicated migrated PostgreSQL DATABASE_URL, TZ=UTC and the hosted test
NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION / NESSIE_ENCRYPTION_KEY_RING, run
`pnpm exec turbo run test:data-lifecycle --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker --concurrency=2`.
This covers overlapping grant leases, audit replay, provisioning response/audit
failure, archive-safe cleanup, credential migration/rotation and signed intake.
See [the lifecycle recovery contract](../../standards/data-lifecycle-recovery.md)
for rollout prerequisites, including the UOA creation recovery contract that
must be deployed before Nessie enables registration-bound creation retries.
Also exercise automatic creation recovery, sign-in/reconciliation overlap, and a signed Sentry
event through the existing UI/intake to its ticket on the candidate revision.
No native build or new browser-only interaction is introduced.

Organisation/team creation recovery: [registration-bound retries and the existing Create doorway](../organisation-creation-recovery.md), including test:creation-recovery and the local-only test:e2e:creation-recovery journey.

## Comms connection boundaries

`test:comms-boundaries` runs through Turbo for `@nessie/api`, `@nessie/team-admin`,
`@nessie/worker` and `@nessie/admin`, with an exported `DATABASE_URL`. It covers
client-bound OAuth callbacks, team ownership, canonical mail readers, credential
generation races and authenticated webhook receipts. See the [flow and check
contract](../comms-connection-boundaries.md) for Maxis and native verification.

## Connector setup in chat

Exact connection cards, shared Apps forms and browser/native original-client completion follow [connector chat setup](../connector-chat-setup.md). The Maxis-only candidate commands and unrun manual flows are recorded there.

Board webhook admission uses the existing `test:board-source-authority` Turbo gate;
see [admission, fan-out and compatibility checks](../board-webhook-admission.md).

## Subscription credential lifecycle and billing composition

The [credential lifecycle guide](../subscription-credential-lifecycle.md) covers
original owner authority, immutable vault generations, device confirmation
and cleanup, assured model prices, and Xero attachment/batch idempotency.
It lists the focused Turbo gates and the existing on-screen recovery paths.

## Public web identity and consent

The public-web security candidate, isolated database regressions and browser journeys are listed in [public web security](../public-web-security-candidate.md). Package/runtime verification stays on Maxis; legacy newsletter rollout is held pending discussion.

Dashboard result privacy and original static-source authority use the existing
`test:dashboard-authority` gate. The retained-row deployment holds, complete
Maxis commands and desktop/phone flow checklist are in
[dashboard result separation](../dashboard-result-separation.md).

Admin HTML/Outreach draft lifetime, browser retirement and keyboard controls, Outbox read recovery and telephone facade checks follow [admin feature lifetimes](../admin-feature-lifetimes.md).
## Run and conversation authority

Run `pnpm exec turbo run test:run-conversation-authority --filter=@nessie/api --concurrency=2`
with a migrated isolated `DATABASE_URL`, `TZ=UTC` and the test encryption ring.
The [run and conversation guide](../run-conversation-authority.md) covers UOA run
ownership, conversation filtering before list limits, live/replay delivery,
schedule-owner recovery, channel members, atomic cancellation and the real
browser flows. Computer session, bell and push changes are excluded.

Cloud-provider hostname checks and expired release-claim recovery follow [cloud browser release safety](../cloud-browser-release-safety.md). Computer and local-cookie-import changes are excluded.
## Local launcher security

Run the `@nessie/cli` lint, typecheck and test tasks through Turbo. The
redaction, SDK transport and upload-copy fixtures and the separate legacy
activation/Maxis acceptance hold are in [local launcher security](../cli-local-security.md).
No native build is selected by these CLI-only source changes.

The worker people-search consumer is also covered by `test:tenancy-identity`
on `@nessie/worker`; see [directory verification](../tenancy-directory.md#worker-people-search).
Provider destination regressions use the runtime connector export, so worker
builds do not compile source files belonging to a sibling package.
