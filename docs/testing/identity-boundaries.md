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

Paired MCP credentials and native voice credentials recheck the original UOA
subject and exact selected-team standing on each request. Voice provisioning
captures that tuple, and native rotation preserves it. An older bound voice
credential without provenance must be reprovisioned from the signed-in WebView;
an account link's newest team or epoch cannot supply the missing proof. Password
changes revoke all paired MCP credentials in the password transaction while
preserving the current browser sign-in.

WebSocket, user SSE and thread SSE delivery repeat live membership admission
under a five-second in-memory gate. Backlog and LISTEN recovery use the same
gate as live delivery. A failed authority read closes the transport for fresh
admission without consuming undelivered durable replay rows. Existing client
EOF retry restores user-event replay; every thread reconnect bootstraps
ephemeral thinking and document state. Recovery needs no later live event.
Legacy replay rows without recipient/channel provenance never imply org-wide
payload visibility. After live original-subject/selected-team admission, one
existing `realtime.gap` frame per hydration asks the client to bootstrap over
REST, with no replay id or historical payload. Backlog and pending/live batches
share that signal. Denial or outage closes the transport and retains recovery
position. Unrelated explicitly scoped rows may advance normally.
The gap is emitted after backlog and late pending rows drain, at the atomic
boundary that reopens live delivery. Typed frames after a missing-scope row are
held until that bootstrap can be authorized; a final outage preserves the
earlier cursor. LISTEN read-failure recovery uses the same pending admission
and accurate `replay_unavailable` gap reason, without forwarding unclassified
payloads. Client semantics continue to depend only on `realtime.gap`.
Voice reply polling forwards the selected team and original
UOA assertion into both ordinary message-read lanes.

Presence uses `UserTeamPresence` keyed by person and selected team. Statuses
created in a team remain in that team. Legacy statuses and schedules remain
owner-private until explicitly activated in a team; activation does not erase
another team's status or schedule. Activation revalidates saved rule targets in
the selected team and conditionally claims a legacy template, so two competing
team sessions cannot rehome it. Invalid targets leave the saved template intact.
Activation and rule creation, editing and deletion lock the same parent row;
activation reloads and validates the saved rules after acquiring that lock.
The focused database regression races target editing against activation.
Manual-active uniqueness is scoped by organization/person/team, with a separate
constraint for owner-private legacy NULL templates. Activation and clear take
the same selected-team advisory transaction lock, so different templates in
one team serialize without interfering with a sibling team's active status.
Moving an active legacy template first claims it inactive inside the transaction
before clearing and activating the selected team's choice. The index migration
preserves all templates, rules and schedules.
The old presence table remains during the
rolling-deployment overlap. Overview provider-health counts are selected-team
scoped. Voice clones retain voice name and speaking style while consent remains
nontransferable.

Browser cookie-import offers and poll/upload/cancel reads use their selected
team and recheck their original private-home thread; denied access leaves the
offer intact. Worker people search and DM recipients use the run's owning team
and live UOA roster. Bound tenants never fall back to a stale local roster.
MCP credential override principals are limited to live selected-team people,
agents, channels and projects, checked before any secret-store write.

The focused N-11 principal-target gate is `pnpm exec turbo run
test:mcp-credential-targets --filter=@nessie/api --concurrency=1`, with an
exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted CI test encryption
ring exported. It selects only the registered credential-route PostgreSQL
fixture, using normal `^build` prerequisites and no cached test result. An
organization owner belonging to both teams stands in one selected team and
manages an org-shared API-key instance: list/PUT/DELETE must retain own-user,
same-team user/team/project/channel/agent and own-org configuration, while
sibling targets are refused before vault/override/delete/audit effects. All
resource predicates run against PostgreSQL; the secret vault and rate-limit
counter backend alone are fakes. The fixture cleans up only on success, logs
all preallocated IDs on failure and always disconnects. No UOA/runtime or
production typecheck proof is implied by authoring this test; its execution
status is recorded in the evidence ledger.

The one-case local PostgreSQL principal-target gate passed on frozen
`1a154999d` (exact canonical `46e9b37e1` tree): 1/1 with zero skips, Turbo 36/36
tasks, 31 cached, 54.86s. No production change was required; no live UOA/IdP or
test-file static typing is claimed. Exact source, read-only 606-migration
compatibility, retained-state/side-effect checks, raw hash and slot release are
in [the evidence ledger](identity-boundaries-evidence-20261014.md#n-11-selected-team-credential-targets--registered-route-postgresql-proof).

The wider identity migration is incomplete: existing UOA profile mirrors,
membership projections, hierarchy labels and background consumers still need
API-backed adapters and a data migration. The boundary fixes do not make those
copies an identity authority. In particular, retiring a mirror requires live
self-profile and historical-author display APIs and background standing with
the original subject's provenance, rather than an operator credential or a
stored-role fallback.

Current-self hydration reads canonical U3 email, nullable name and pronouns under
the original subject's live proof. It omits mirrored/provider image URLs and local
avatar attachments for UOA profiles; the existing avatar BFF supplies authenticated
bytes from `/profile/me/avatar` or the exact-org `/display/avatar` endpoint.
Human image responses and misses are private/no-store. Refusal and outage do not
return stale profile fields. Local no-IdP profiles keep their existing behavior.
The signed-in account menu reads each held refresh family's own original self
proof. A refused profile is omitted without clearing its cookie or destroying
session history; an outage is retryable and never substitutes a mirrored name.
Run `test:uoa-profile-consumers` through Turbo with the exclusive migrated database
to verify these consumers. Original-self avatar PUT/DELETE cutover remains an
explicit upstream contract dependency; wider writer/migration retirement is open.

The team directory never reconstructs UOA hierarchy from local organization,
team or membership mirrors. A cold replica reads `/org/me` under the original
person's signed assertion, including entitled teams with no local row. Without
a verified cache or successful read it returns a retryable unavailable result.
A definitive upstream refusal discards cached hierarchy and requires sign-in;
an ordinary outage may retain a verified entry only within its bounded lifetime.
No refusal, outage or cooldown can turn local mirrors into a directory. Local
no-IdP membership lists remain product-owned and keep their existing behavior.
Cache entries, cooldowns and in-flight reads are scoped to the stable person and
original subject/org/team/epoch proof. Compatible cold followers join the pending
read before the leader's cooldown is tested. Incompatible proofs must perform
their own admission and cannot consume a sibling cache or clear its refusal.
Repeated refused reads remain 403 without upstream retry storms until that exact
proof has a verified login/rotation/read; a renewed proof has independent state.
Metadata invalidation cannot restore refused authority. All maps are bounded.

Historical author presentation belongs to the existing conversation feed,
reply detail and Threads inbox; author tiles retain the stable person doorway.
Their shared projector derives the original organization from the message's
thread, checks the original viewer subject and reads exact-org U3 historical
display. Repeated authors are deduplicated with at most four concurrent reads.
Canonical null, retired/deleted labels and an unknown target never select a
stored name or portrait. Viewer refusal is 403; UOA dependency failure is retryable
503, while target-only 404 retains an unresolved stable author reference.

The shared message query and pure wire mapper carry product facts and neutral
author references, without joining local user profiles. Committed UOA send/edit/
delete/conversation/handoff acknowledgements keep those neutral references and
do not perform external profile reads; the ordinary REST read supplies current
presentation. Local no-IdP reads and acknowledgements retain their local names
and images. `avatarAvailable: false` forbids stale image fallback independently
of a nullable name. No canonical author profile is added to durable realtime
events or product records. Existing message-query persistence exclusions must
continue to exclude these DTOs. Run `test:message-author-authority` through Turbo
with an exclusive migrated database and the hosted test encryption ring.
For fixture-only recovery, `test:message-author-recovery` runs just the two
PostgreSQL author cases and five handoff atomicity cases through the same Turbo
dependency chain; it supplements the broader gate rather than replacing it.
Optional post-commit display unavailability returns the committed product facts
with a neutral author reference; it cannot turn a saved send/run into an unknown
outcome. Original-organization mismatch remains forbidden, and read responses
keep their refusal/unavailability errors. Message edit/delete registration lives
in the cohesive `thread-message-mutations.ts` module, preserving the existing
URLs, gates and announcements while keeping source files within the size cap.

The existing channel list and admitted single-channel reader share transient
DM/PA participant presentation. Actual channel-member references determine human
DM participants; the channel's original organization and current original viewer
proof determine UOA display. A null or target-only 404 keeps stable person and
PA binding/agent/principal IDs. An unknown counterpart never becomes the viewer
or a stale roster/stored-label fallback. Own-PA presentation remains Personal
Assistant; its missing owner name cannot become a fabricated mention token.
Agent portraits and agent names remain product-owned.

Interactive bound DM labels derive from canonical human names and product-owned
group agents, with generic conversation labels when unresolved. Generic bound
human/group-DM mutation/tool acknowledgements carry neutral labels and omit
`directMessageParticipants`; the mapper uses organization-binding metadata and
does not perform external profile reads. Consumers preserve a fresher canonical
projection when merging such an acknowledgement. Omission never authorizes a
bound consumer to revive a roster/email/stored-label copy. Explicit arrays,
including empty arrays, null names and false image availability are authoritative
presentation. Local no-IdP labels and names remain local. Stored DM-label writers
and their eventual migration remain separately open.

Run `test:dm-participant-display` through Turbo on API and schemas with the
exclusive migrated database, `TZ=UTC` and hosted test encryption ring. The gate
passed 27 API and 2 schema cases with zero skips on aac330978. It includes canonical/
nullable/404/refusal/outage/local/group fixtures, real PostgreSQL retained labels
and history plus neutral generic ACK, existing channel visibility/PA and DM
flows, recency and the focused shared contracts. The new PostgreSQL fixture
cleans up only on success, retains stable IDs on failure and always disconnects.
Admin owns the existing sidebar/header/PA consumers and channel snapshot
exclusion/old-hydrate regressions; source alone does not establish rendered proof.
The channel list derives `isGroupDm` from the shared structural key reader, just
like the single-record mapper. Its focused regression calls the actual list
producer with a group key, proving canonical/null participant labels and stable
IDs without supplying a precomputed group flag to the display projector.
API typecheck subsequently passed 36/36 tasks on 363d99101 after a type-only
Set<string> correction; the passing runtime cases were not repeated. Exact
results and the initial compiler failure are retained in
[the evidence ledger](identity-boundaries-evidence-20261014.md). Admin's
consumer/cache merge and rendered-flow evidence remains separately scoped.
