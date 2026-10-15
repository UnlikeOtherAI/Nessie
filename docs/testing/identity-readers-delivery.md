# Identity reader delivery

This backend slice is assembled on `4a0120f0c5ccda2ea14af5c93e08dace60846a9f`.
It includes invitation display, announcement confirmation display and selected-team
MCP reach/credential principals. No U3 self/account/avatar or historical readers,
moderation, background writers/invalidation, data migration or audit retirement
snapshot is included.

## Contracts and reachability

- The bell's existing invitation row consumes nullable `metadata.teamName`,
  `orgName` and `invitedBy`. Stable invitation/org/team ids and expiry survive
  absent labels. The registered alerts GET performs a side-effect-free admitted
  original-recipient `/org/me` projection; see [alerts](../standards/user-alerts.md).
  A slice-local `InvitationAlertDisplayError` preserves the established
  `UOA_DIRECTORY_ACCESS_REVOKED`/`UOA_DIRECTORY_UNAVAILABLE` response codes
  without importing the held directory refresh/cache machinery.
- The inline `AnnouncementConfirmationControl` opens the existing status panel.
  Its person DTO must accept `displayName: string | null`; stable identity and
  receipt/reminder fields are unchanged. The existing current ACTIVE roster and
  frozen receipt intersection remain the membership authority.
- Existing Apps detail/instance credential routes use one selected-team reach
  predicate. Owning an organisation or belonging to both teams does not expose
  a sibling team's credential principals. Invalid sibling mutations return 404
  before vault or audit writes; see [MCP connectors](../standards/mcp-connectors.md).

The shared schema and backend response changes are the prerequisite for the
Admin owner to update the two existing nullable-label consumers. This source
checkpoint alone is not a completed UI delivery; the parent coordinates the
consumer integration and headless rendered journeys.

## Focused verification

With an exclusive migrated `DATABASE_URL`, UTC, the hosted test encryption ring
and bounded build concurrency exported, run through the normal Turbo path:

```sh
pnpm exec turbo run test:identity-readers-delivery --filter=@nessie/api --filter=@nessie/mcp-manage --concurrency=1
```

The API gate includes eight pinned fake-HTTP invitation cases (including the
registered GET), three announcement producer/parser cases with scoped Prisma
fakes, one real-Postgres registered GET/PUT/DELETE credential regression, and
the existing actual PostgreSQL app-connection recovery consumer case plus its
typed-401 classification test.
The credential-principal case selects team A while its owner belongs to A and B, checks all seven
allowed and five sibling principal targets, retained rows, secret-reference
nondisclosure, exact audit writes and zero vault writes on denied mutations.
The MCP gate covers selected-team role/reach, credential selection, app
connection consumers and active autonomous channel scope. Its bound-caller
regression refuses to consult a local owner row when current delegated role
authority is missing. `lead` retains its established admitted admin mapping;
worker provisioning passes the selected team and normalized live role through
OAuth admission. A missing role in a bound organisation denies even personal
and organisation/system scope; an autonomous agent needs an active exact-team
channel rather than a synthesized human role. Fakes are not live UOA or
Postgres evidence.

No runtime, compiler, database or browser checks have run on this assembled
delivery tree. Earlier audit evidence belongs to its original frozen trees
and does not validate this assembly. Parent review and resource allocation
precede those checks; preserve the existing exclusive database and fixtures.
The worker connector context also changes to pass its admitted live role and
selected team into this shared predicate; its required rebuild remains pending
the parent's allocation, so no running embedded worker has been updated here.

Source self-review checked that the full principal guard and product predicates
accompany the Postgres case, all additions preserve stable action/receipt keys,
the invitation projector has no writes/cache/reconciliation, and no held U3
directory refresh or unrelated OAuth public-origin refactor was imported.
The follow-up correction includes the complete scoped `5769e9a0a` guard
dependencies. The credential roster helper returns only stable `userId`
references: no unused display-name/role projection or local profile selection.
Its existing ACTIVE pagination, original signed proof and local membership
conditions remain unchanged. The no-local-owner and missing-active-channel
regressions and their app fixture update are included in the focused task.
Two preserved recovery consumers also pass selected team/current role to OAuth
admission; masked recovery credential submission supplies complete resolved
access to the secret writer. The focused API task includes the existing
`app-connection-recovery.test.ts` unchanged to exercise presenter/state and
credential submission together. Typed-401 classification and failed fixture
retention semantics stay intact. No recovery fixtures or behavior were replaced
at this checkpoint.
Changed code files remain under 500 lines. `git diff --check` is the only
verification performed at this checkpoint; it is not a behavioral pass.

## Deferred call-start dependency

The reviewed call-start profile-join removal cannot land independently here:
base `api/src/services/calls.ts` `mapCallRecord` reads `startedBy.displayName`,
`participant.user.displayName` and `invite.user.displayName`; the calls POST
maps the returned row directly. Removing those joins needs the held U3 neutral
mapper and post-commit display projector first. The removal and its producer
test are omitted together; no replacement mapper or fallback is introduced.
