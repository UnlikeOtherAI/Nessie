# Identity and selected-team boundaries

`test:identity-boundaries` is a focused Turbo task on API, runtime, team-admin,
MCP management and worker. Export an exclusive migrated `DATABASE_URL` and
`TZ=UTC`; run with bounded concurrency. It contains no browser UI tests.

`/auth/me` and signed-in accounts expose selected-team project memberships.
Their separate `selectableTeams` directory contains only organization and team
identifiers, names and organization-wide audience flags. It preserves team
switcher doorways without making another team's project metadata readable.
Ordinary SSO teams use the UOA directory; supplemental organization-wide team
names are fetched from UOA under the original subject assertion, never from a
durable name mirror.

`switch-context` accepts a team without a project. The server chooses an
accessible project inside that team. An explicit project still has to belong
to the target team and be accessible. Bound tenants recheck the original UOA
subject's live role and selected-team membership before minting a token. An
upstream outage is retryable, and a definitive refusal grants no access.

The wider identity migration is incomplete: existing UOA profile mirrors,
membership projections, hierarchy labels and background consumers still need
API-backed adapters and a data migration. The boundary fixes do not make those
copies an identity authority. In particular, retiring a mirror requires live
self-profile and historical-author display APIs and background standing with
the original subject's provenance, rather than an operator credential or a
stored-role fallback.
