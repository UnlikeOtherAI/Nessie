# A family is an organisation nobody sees

Part of [the team model](../team-model.md).

The one exception to "a person sees the organisation": a family. A person
creates a family and that is all they see. Behind it is one UOA organisation
with exactly one team, because UOA needs both, and the team's interface is
`family` ([build contract](../../plans/2026-11-17-family-teams/build.md)). The
organisation is never shown, named or managed, and it has no address
([family addresses](../team-hosts.md#a-family-has-no-address-of-its-own)).

It is created through the same door as any organisation,
`POST /api/teams/organizations`, with `interface: "family"`; nothing in an
endpoint, table, column or setting is named for families. The local rows are
still born only in materialization: the creation's audit row records the
interface, and `materializeTeamTargetInTransaction` writes it with
`writeTeamInterface` inside the transaction that creates the team, read from
the creator's own record (`provisioned-team-interface.ts`), so no client can
make a team a family by asking. Parents are the organisation's admins, its
first one the owner; children and other grown-ups are ordinary members. There
is no new role.
