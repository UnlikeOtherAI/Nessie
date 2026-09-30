# Conversational connection recovery

App connection cards belong in every agent conversation. Only the intended
person can read actionable card state, and fresh organisation membership,
conversation access and agent binding are checked at offer and click time.
The Apps page remains the owning connection surface; conversation cards are
its in-context doorway and call the same connect/reconnect services.

## Implementation contract

- Offer tools are available to all agent kinds on a live human turn, subject to
  the agent's tool policy. Offers confer no authority and never collect keys in
  model arguments or message content.
- Record the exact instance and opaque credential reference a saved routine
  actually calls. Do not infer dependencies from natural language or from all
  the tools an agent holds. Existing routines acquire dependencies on their
  first call after upgrade; previously unused integrations cannot be inferred.
- Capture use through the genuine original human session or configured
  `run.execute` claim. The private receipt pins the permanent credential mint,
  bytes epoch, actual selection and canonical execution parents. The runtime
  carries an opaque branded receipt; caller identity, a copied projection and
  the refresh lease cannot authorize rejection or recovery writes.
- A personal override remains owner-private on a shared installation. A shared
  API key requires its actual approved instance placement in the same Team.
  An unproved historical reference cannot produce a failure or recovery card.
- A typed HTTP 401 stops active dependent routines through the canonical
  trigger-health transition. Timeouts, 5xx, 403 operation refusals and text
  returned by tools do not prove revoked credentials. A failure affects the
  selected credential, never all users of a shared installation.
- Persist one credential failure and one private recovery card per affected
  conversation. Card metadata contains only its opaque request pointer. Safe
  details, failure time and affected routine counts come from a viewer-scoped
  presenter. No raw provider errors or secrets enter cards.
- A failure retains its first immutable use receipt per instance/reference/
  bytes epoch. A later routine must prove its own original use of the same
  mint, epoch and audience; it cannot borrow or replace that first source.
  Dependencies retain separate immutable epochs, and card deduplication pins
  the actual originating run as well as the instance and bytes epoch.
- Prepare the exact terminal health revision in the original configured-job
  transaction. Persist the failure, canonical card, dependency revision,
  ticket teardown and fixed alert child before the final pause. The pause is
  the last operation. Its private backend/xid permit admits only that precise
  active-to-disabled rejection through commit; every later transaction
  requires ordinary live authority and refuses the retired source.
- Reconnect reuses the existing account. OAuth and masked secret submission
  reuse the existing connection services; completion does not resume routines.
- Explicit Resume and catch up rechecks connection health, live authority,
  agent binding and each routine's failure revision. It rearms future cadence
  from now and queues one idempotent catch-up per affected routine. Other
  failures and deliberate operator pauses stay stopped.

## Verification

Exercise all-agent offers, wrong-user and revoked-access reads/clicks, typed
rejection and transient failures, exact-credential isolation, concurrent
failure/card creation, explicit recovery, pause races, and catch-up dedupe.
Run database-backed service checks and a headless desktop/phone card journey.
Keep screenshots and logs outside the disposable worktree.
