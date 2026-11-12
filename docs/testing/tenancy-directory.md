# Selected-team directories and live roster references

Product directories (`/api/users` and individual person reads) scope channel
joins with `channelInTeamWhere(selectedTeamId)`, including for organisation
administrators. Ordinary members receive only channels shared with them in that
team. Local directories also require membership of that team. Organisation
membership administration remains a separate, explicitly organisation-scoped
surface. New local accounts can join only standard rooms inside the selected
team; an explicit channel from another team rejects creation before any write.

`listTeamMembersWithLocalReferences` and
`listOrganisationMembersWithLocalReferences` fetch one live UOA roster page under
the original caller's custody before joining its subjects to `User.uoaSub`.
Their raw subject-to-principal join is private. They require no copied local
membership, never persist profile fields and preserve UOA's pagination and
permissions. Team Members, Organisation Members, People and Linear source-owner
reads use these readers. A reference does not grant access; mutations still use
their own fresh admission. The membership snapshot prepare/consume contract is
unchanged.

Sharing, space membership and mailbox-signature selectors share
`readFullTeamRoster`: at most fifty pages of one hundred people. Missing metadata,
repeated cursors or subjects, later-page errors and the page limit fail the read
instead of returning a partial success. Subject-keyed avatars use
`fetchUoaTeamPersonAvatar`, which asks UOA's exact team/person endpoint with the
original caller assertion. No first-page roster cache authorises image reads.
The existing private browser image cache lifetime remains unchanged.

Organisation rename uses the exact organisation binding and
`withUoaOrgRosterSubjectAssertion`. Its request admission intentionally removes
the selected product team and project. UOA retains the name; Nessie does not copy
it into the bound organisation row. Check access's default authorizer receives
`RouteDeps.uoaAssuranceResolver` and rechecks UOA system-admin authority on both
the capability and diagnostic requests. Local elevated roles remain insufficient.

## Automated checks on Maxis

Export a dedicated migrated `DATABASE_URL` and `TZ=UTC`, then run:

```text
pnpm exec turbo run test:tenancy-identity --filter=@nessie/api --filter=@nessie/admin --concurrency=2
```

The API gate includes two-team relational fixtures with overlapping people,
private rooms and DMs; a principal with no copied membership rows; paginated
Linear readers; cross-team initial-channel refusal; real organisation request
admission followed by rename and reload; the default Check access authorizer;
and later-page avatar, revocation, foreign-custody and recovery cases. The admin
gate covers complete selectors and malformed or interrupted pagination. The
proof-bearing fixtures use real encrypted custody in PostgreSQL and stub only
the UOA HTTP boundary. They do not establish production UOA behaviour.

The project equal-rights route fixture seeds bound principals without copied
organisation, team or anchor-project memberships and prepares real original
actor receipts, preserving the original identity and assurance credential.
The integrated route accepts the optional third argument
`Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>` to `registerProjectRoutes`
and passes it into `prepareProjectRecipientAdmission`. The canonical fixture
supplies its transport there, its admission authority for request preparation,
its assurance resolver and its person display resolver. The existing bounded
custody fixture sets and restores UOA configuration. No transport is intercepted
globally, and production keeps its default pinned transport and actor-derived
resolver. This fixture change leaves the production snapshot checks unchanged.

Also run scoped API, team-admin, admin and web lint/typecheck/build checks,
`pnpm lint:translations`, and the local-only rendered facade test:

```text
pnpm --filter @nessie/admin test:ui test/knowledge-team-members.test.ts
pnpm --filter @nessie/admin test:e2e:member-management
pnpm --filter @nessie/admin test:e2e:team-organization-profile
```

Follow the [member-management fixture build instructions](member-management-e2e.md)
and [profile fixture setup](team-organization-profile.md). Browser tests stay out
of CI. Native source and build inputs do not change; no native build is needed.

## Manual doorways

Use a local/demo UOA fixture with more than one hundred members, two teams and
overlapping people. Record the exercised revision, host and outcomes.

1. In team A, open the DM **+** picker and a mention picker. Inspect their
   `/api/users` response as both an admin and an ordinary member: no channel IDs
   or people exclusive to team B may appear.
2. Open **Documents → Share**, space membership settings and the mailbox
   signature picker. Select a later-page member with a stable principal and no
   local membership copy. A failed later page must not appear as a complete list.
3. Open the next **People** page and inspect its avatars. Revoke a member in the
   fixture, reload after the existing private image cache expires, and confirm
   the server refuses the image. Repeat with a sibling-team subject.
4. Open **Organisation → Profile**, rename, then reload. Exercise UOA refusal
   and retry after an outage. Use the Save button and also check blur/Enter;
   clicking Save while leaving the input must issue one rename, not two.
5. As a UOA system administrator, use **Check access** from an account or the
   agent's Access tab. Revoke that authority in the fixture: the next capability
   read hides the control and the direct diagnostic request is refused.
6. On an unbound local fixture, create a member in team A with team B's room
   older than A's rooms. Confirm default placement stays in A. Submit B's room
   explicitly and inspect that neither a user nor channel grant was created.

## Project creation and selected-team avatars

Project creation regressions use a UOA-bound organisation with no copied
organisation, team or anchor-project memberships. The API and chat service
consume the creator's original receipt in the creation transaction. The API
gate covers successful creation and member management, missing or serialized
authority, another human's receipt, and revocation between preparation and
creation. Avatar requests must reject a sibling-team original before egress;
the separate organisation People administration surface can still request
another team's live roster.

Run `test:tenancy-identity` through Turbo with `--filter=@nessie/team-admin`
and the same isolated database to cover local project creation, its default
board/channel, refused placement and cross-team operations as well.

## Worker people search

The personal assistant uses the same original-custody scoped roster reader as
the directory, joins only admitted stable subjects and completes bounded
pagination before filtering. Each request refreshes the roster; a bound
organisation cannot fall back to local records when configuration is missing.
Local installs search active members of the selected team.

Run `pnpm exec turbo run test:tenancy-identity --filter=@nessie/worker --concurrency=1`
with `DATABASE_URL` exported. The controlled transport regressions cover later
pages, cursor loops, original assurance forwarding and refusal after a prior
success. They do not establish live UOA acceptance.
