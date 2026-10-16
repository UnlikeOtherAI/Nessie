# Authority in batched and realtime reads

The [team boundary](../team-model.md#the-team-is-the-data-boundary) and
[disclosure rules](../disclosure-boundaries.md) govern these optimized readers.

## Collection reads

Collection readers use the request-owned `createRunDerivedRecordReader`:
distinct runs and trigger bases load in batches of at most 256, with one
viewer/grant resolution per team in each batch. The source run itself must
be in the selected team even when its ticket is in a readable project.
Cards, parents and progress children reuse only that request's decisions;
a new request rechecks grants and the granter's live source access. Native
tickets do not read run or identity data. The canonical grant batch separates
its correlation `key` from actual nullable `messageId`: a run ledger cannot
receive a per-message grant, even if its key equals a real message UUID.

## Realtime reads

The shared live-entitlement resolver applies the same exact non-system binding
when translating a UOA roster for realtime and disclosure readers. Hidden home
teams are never added to a human's selectable memberships; their channels remain
inside the admitted real team through `Project.teamId`. Explicit background
stored-link rechecks and autonomous-agent product authority keep their existing
entry points, and neither grants a human a team absent from the fresh roster.

Explicit realtime recipients restrict addressing; they do not bypass an
original channel, dashboard or selected-team scope. Delivery checks those
resource scopes before recipient success on live, replay and pending drains.
Existing user-only and organization-plus-user hints keep their recipient
audience; no resource ownership is inferred from payload text. Executor
custody remains a direct authority check on every status event, independently
of the selected-team gate's five-second bound.
