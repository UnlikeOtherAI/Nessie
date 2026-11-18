# A family is an organisation nobody sees

Part of [the team model](../team-model.md).

The one exception to "a person sees the organisation": a family. A person
creates a family and that is all they see. Behind it is one UOA organisation
with exactly one team, because UOA needs both, and the team's interface is
`family` ([build contract](../../plans/2026-11-17-family-teams/build.md)). The
organisation is never shown, named or managed, and it has no address
([family addresses](../team-hosts.md#a-family-has-no-address-of-its-own)).

It is created through the same door as any organisation,
`POST /api/teams/organizations`, from a session of the family app: a new
team's interface is the creating session's app (`request.sessionApp`), never
anything the request says, so the work app makes no family and the family app
makes nothing else ([two apps](../two-apps.md)). Nothing in an endpoint, table,
column or setting is named for families. The local rows are still born only in
materialization: the creation's audit row records the interface, and
`materializeTeamTargetInTransaction` writes it with `writeTeamInterface` inside
the transaction that creates the team, read from the creator's own record
(`provisioned-team-interface.ts`, which also reads a team made inside an
organisation, `team.external_created`), so no client can make a team a family
by asking. Parents are the organisation's admins, its
first one the owner; children and other grown-ups are ordinary members. There
is no new role.

## What a family starts with

A team's interface chooses what it starts with; this is the one more place
that reads the interface (the build contract allows it). A work team starts
with exactly what every team gets from `createTeamEnvironmentInTransaction`:
its own project (`Team.projectId`), that project's default board and its
`#general`. A family starts with that same team in a family shape:

| Item | What it is | Found by (`@nessie/schemas`, `team-starting-set.ts`) |
| --- | --- | --- |
| The family chat | The team's `#general`, its `topic` set to the family's name | `findTeamMainChat(channels)`: the oldest live public standard room with no system type. Team entry joins every person to that same room (`resolveTeamTarget`), so everyone is in it |
| To do | The project's default board, renamed, columns "To do" (todo) and "Done" (done) | `findTeamLists(boards).toDo`: the default board. Tickets written by anything that knows no boards land here |
| Shopping | A second board, columns "To get" (todo) and "Got" (done) | `findTeamLists(boards).shopping`: the oldest live board that is not the default |
| The parents' project | A `protected` project, its members the team's owners and admins, with no `#general` of its own | `findTeamAdminProject(projects, homeProjectId)`: the oldest live protected project other than the team's own |
| The family notes | The documents space of the team's own project (`metadata.projectDocuments`) | `findTeamNotesSpace(spaces, homeProjectId)` |

Each person's own notes are the personal space every person already has.
The team's own project is `Team.projectId` on the server; a screen reads it
as the family chat's `projectId`. Owners and admins read every project of
their team in full, protected ones included, so a parent who joins later
reads the parents' project without a membership row; anyone else sees only
its name, description and members.

**Names.** In the creator's language, English or Czech (any other language
gets English): "To do"/"Úkoly", "Shopping"/"Nákup", "Parents"/"Rodiče",
"Family notes"/"Rodinné poznámky" (`team-starting-set-words.ts`). The
creation request carries the language (`language` on
`POST /api/teams/organizations`, recorded on the ledger row beside the
name). They are ordinary names: nothing finds an item by its name, and a
family renames any of them. A chat's free-text name is its room's `topic`;
the room's `label` stays the lowercase address every room has.

**Where it is made.** `applyTeamInterface` (`@nessie/team-admin`) writes the
interface and calls `ensureTeamStartingSetInTransaction`, inside the
transaction that creates the team (`applyProvisionedTeamInterface`), so an
interrupted first attempt leaves nothing behind and the next entry makes the
team afresh. The same function backs `team:interface --set family`, and is
idempotent: it makes only what its find rule does not find, reshapes the
default board only while it is exactly as seeded and holds no ticket, and
never renames anything that already exists. `readTeamStartingSet(db, teamId)`
answers the same questions on the server.

**New tables or columns:** none. Every item is found by a structural fact the
existing rows already carry.

## A family is only ever seen in the family app

A family and a work team are never in one list, one switch or one session
([two apps](../two-apps.md)). A person in both sees their families only in
Nessie Family and their work teams only in Nessie; with several families,
Me offers "Your families". The organisation behind a family stays unseen in
both.
