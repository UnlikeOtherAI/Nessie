# Reading UOA's live answer

Part of [the team model](../team-model.md). These are the reads that consult
UOA's live `GET /org/me` answer or a team's live roster, and what each may take
from it.

## Live entitlement readers

Disclosure, memory recall and agent-edit checks resolve one fresh `GET /org/me`
response through `@nessie/runtime` at their boundary. The response's exact
`org_id`, active `teams` and role are translated to existing local IDs only for
that decision; `team_directory`, retained membership rows and session context
are not authority. A UOA-bound read without a current request identity fails
closed, except for an intentional background recheck of the same user's linked
subject and epoch. The result is bound to that local user and organisation and
is never a reusable authorization token or a roster/profile write.

## The team directory read

`GET /api/v1/identity/teams` (`listTeamsForOrganization`) runs on every shell boot, so a
bound organisation's list costs one `/org/me` answer, shared with the
request's admission through its read scope (`requestUoaReadOf`). Which teams
are listed comes from that answer's live `teams`, as above. Their names come
from the same answer's `team_directory` rows for this organisation: a label,
never authority, so a row cannot add a team, and a listed team without one is
named by its own `GET /org/organisations/:org/teams/:team` read.

`memberCount` is `null` unless the caller asks with `?memberCounts=true`.
Counting the selected bound team is a roster read, and only Admin › Teams
shows the count; it reads the counts on its own (`useTeamMemberCounts`,
nested under the roster query family so a roster write recounts) and keeps
the shell's list for everything else. Other bound teams' counts stay `null`,
and an unbound team's count is its `TeamMember` rows.

## Finding a person

The person kind of the shared search (`GET /api/v1/messaging/search`) and the assistant's
`people_search` read one roster, `readTeamRoster` (`@nessie/team-admin`): the
selected team's people from the authority that holds them, never the
organisation's. A bound team is UOA's `ACTIVE` `/members` roster of exactly
that team, every page of it (`listActiveTeamMembers`, at most fifty pages of a
hundred; past that the read is incomplete and says so), relayed with the
asker's own subject assertion; the API reuses the identity directory's
bounded cache of that read, the worker reads it once per call. An unbound
organisation's roster is the team's active local accounts. The match runs over
that roster in memory, by name and email without case or diacritics; a member
Nessie has never referenced gets a principal reference, never a profile copy.
A failed UOA read leaves people unsearched, and the assistant says so; it is
never answered from local rows.

## Coalesced-read source guard

The runtime `test:identity-ci-correction` gate checks callers of the exact
`/org/me` endpoint, including query strings. Child routes have separate request
semantics: `POST /org/me/kelpie/session` issues a scoped credential and must not
be converted into a coalesced directory read. The source guard distinguishes
those paths and keeps the existing reader allow-list unchanged.
