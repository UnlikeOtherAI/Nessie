# Supervised members

The mark, the supervisors' read, the notice and what a supervised member may
not do ([member supervision](../../standards/member-supervision.md)). Run from
the repository root with a migrated database:

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export TZ=UTC
pnpm exec turbo run test:member-supervision --filter=@nessie/team-admin --filter=@nessie/api \
  --filter=@nessie/worker --filter=@nessie/admin --concurrency=1
pnpm exec turbo run test:scoped-settings --filter=@nessie/api
```

- `@nessie/team-admin` (database): the mark is one team's; two teams marking
  the same person at once keep both entries; unmarking one leaves the other;
  a malformed value reads as not supervised; the arm reaches a room only with
  the member and an agent, in the selected team, and the ordinary predicate
  is unchanged.
- `@nessie/api` (database): an admin marks an ordinary member and the audit
  row names who and when; nobody marks themselves, an admin, or anyone while
  not an admin; the admin reads the member's conversations with agents and no
  people-only room; a room that gained an agent is readable only from then;
  and every refusal the contract names — an admin of another team in the same
  organisation, an admin of another organisation, an ordinary member, a
  supervised member reading another, a people-only conversation, an
  unsupervised member, writing, reacting, answering a card and recall through
  the reader's own gates, reading after the mark is removed, and a member
  promoted to admin after being marked. The refusal hook: every registry entry
  is a declared route; a supervised member is refused each capability, in
  their supervising team only; a choice card is theirs to press, a prepared
  call or a mail Send is not.
- `@nessie/worker`: the withheld set is exactly the declared categories and
  the agent-design flag; a run for a supervised member is refused per call
  and builds no connector toolset; supervision is one team's.
- `@nessie/admin` (unit): `familyViewer.supervised` follows `/me`, a
  supervised member never sees Safe or Parents, an older `/me` parses as not
  supervised, every key names its team.

Local only, never in CI:

```sh
pnpm --filter @nessie/admin test:ui:member-supervision
export MEMBER_SUPERVISION_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:member-supervision
```

- `test:ui:member-supervision`: the notice's work words, and its family words
  in English and Czech naming the parents, or "Parents" with nobody to name.
- `test:e2e:member-supervision`: at 1280 and 390 px, Admin › People › the
  member › Supervision, the switch and the age, Read conversations, the
  reader's list (no people-only room), one conversation read-only with no
  composer, what the agent remembered; the notice in a group and in the
  member's own conversation, none in a people-only room. It unmarks the
  member at the end.

## Each refusal fails when its guard is removed

Recorded on Maxis, 17 November 2026: each guard was removed in turn, the
package rebuilt where the API imports it, and the suite rerun; every one
failed the tests named, and all passed again once it was restored.

| Guard removed | Tests that then fail |
| --- | --- |
| The reader is a team admin (`isAdminActor` in `resolveSupervisionStanding`) | an ordinary member is refused; a supervised member reading another; nobody marks while not an admin; memories read on the same terms |
| The member is in the selected team (organisation and team rows) | an admin of another organisation is refused; nobody marks an admin |
| Nobody supervises themselves | nobody marks themselves (the panel's refusal is `self`) |
| Owners and admins are never supervised | a member promoted to admin is read by nobody; nobody marks an admin |
| The member is supervised in this team (`supervisedScope`) | an admin of another team in the same organisation; an unsupervised member; reading after the mark is removed |
| Nothing before the room held an agent (`after: readableFrom`) | a room that gained an agent is readable only from that moment |
| The arm is the selected team first (`channelInTeamWhere`) | the admin reads the conversations with agents, and not the member's room in another team |
| The arm needs an agent in the room (`agentBindings`) | a people-only room says nothing (and is not listed) |
| The arm is never OR-ed into `buildAccessibleChannelWhere` (mutation adds it) | the read grants no write, reaction, card answer or recall; a people-only room says nothing |
| Memories only from readable rooms | what agents remembered is read on the same terms |
| The hook refuses a supervised member | a supervised member is refused what is theirs to ask for |
| The registry names real routes (one entry renamed) | every refused route is a route the API declares |
| A supervised member's run holds no browser (category removed) | the withheld set by declaration; a run for a supervised member is refused |
