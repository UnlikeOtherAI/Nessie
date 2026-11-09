# Team names

Back to the [executor protocol overview](overview.md). The product contract is
[Nessie Computer](../../executor/docs/plans/2026-11-08-nessie-computer.md), §13.

A team's name never depends on a person. Nessie Computer shows each team by
its organisation and team names; Nessie answers them without anybody's
session, subject assertion or stored copy.

## `POST /api/executor-daemon/teams`

The computer asks for all of its teams on one Nessie server in one batch
(`ExecutorDaemonTeamsRequestSchema`, at most 32 entries, each executor once).
Each entry is `{ executorId, observedAt, signature }`, signed by that
executor's own machine key under `nessie.executor.daemon.teams.v1` over
`{ executorId, observedAt }`. No daemon connection is needed, so the apps and
the command line can ask while a team is stopped or paused.

Nessie keeps an entry only when its executor is paired and not revoked, the
signature verifies and `observedAt` is within the daemon freshness window
(60 seconds). An entry that does not verify, or names an executor Nessie no
longer knows, is left out of the answer rather than refused, so one stale
team never hides the others. Nothing is written — not even `lastSeenAt`.

The answer is `{ teams: [{ executorId, organizationName, teamName }] }`
(`ExecutorDaemonTeamsResponseSchema`); `teamName` is null for a pairing made
for the whole organisation of an install with no UOA. The computer keeps it as
a display-only label: it never grants, narrows or proves access.

The route is rate-limited with the other daemon session routes
(`executorDaemonSessionIp` in `api/src/routes/auth-rate-limit.ts`).

## Where the names come from

`resolveExecutorTeamNames` (`api/src/services/executor-team-names.ts`):

- **UOA-bound organisation:** one call to UOA's public team lookup
  (`POST /public/teams/lookup { teamIds }` →
  `{ teams: [{ teamId, teamName, orgId, orgName, … }] }`, client in
  `api/src/services/uoa-public-team-lookup.ts`) with the batch's
  `pairingTeamId`s. It carries no product key and no subject assertion: a team
  ID → name is not a secret. A team UOA omits, or places in another
  organisation than the computer's, is not named. A UOA-bound pairing with no
  team cannot be named, since the lookup is by team.
- **No UOA:** the install's own organisation name and the local team the
  computer was paired to.

Names are response-only; nothing about them is retained. When UOA does not
answer, the route says `503 EXECUTOR_TEAM_NAMES_UNAVAILABLE` with
`Retry-After: 60` — nobody could look, which is not "no such team" — and the
computer keeps the label it has.

## Pairing claims

A pairing claim (`pairing/poll`, `confirm`, and `pairing/connection`, which
older computers still read for names) resolves its names the same way, through
`executorPairingNames`. Older computers require both names on a claim, so a
computer that cannot be named is refused (`SCOPE_ENTITLEMENT_DENIED`) rather
than answered without them, and a UOA outage answers `503` as above. The
pairing owner's captured UOA identity (`Executor.pairingUoaIdentity`) is no
longer replayed for names; it remains only for authority paths such as
[personal custody](personal-inference-auth.md) and owner confirmation.

The person's authority is decided when they claim the code in Nessie, live
(`pairingAuthorityForActor`); names on the claims that follow are display only.

## Verification

`api/test/executor-team-names.test.ts` covers the UOA client (one call, only
asked IDs, outage), the resolver (UOA-bound, unbound, foreign organisation,
omitted team) and, with `DATABASE_URL` exported, the route (two teams in one
call, a bad signature, a stale entry and a revoked executor left out, no
writes) and the person-free `pairing/connection` claim. The focused gate,
with the pairing, owner-confirmation and rate-limit suites beside it, is
`pnpm exec turbo run test:executor-team-names --filter=@nessie/api` with an
exclusive migrated `DATABASE_URL` exported.
