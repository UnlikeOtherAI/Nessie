# The member's own assistant under supervision

A supervised member's conversations with their own Personal Assistant, and
the supervisors' read starting at the team's mark
([member supervision → the member's own assistant](../../standards/member-supervision.md#the-members-own-assistant)).
Run from the repository root with a migrated database:

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export TZ=UTC TSX_DISABLE_CACHE=1
pnpm exec turbo run test:family-assistant-supervision --filter=@nessie/team-admin --filter=@nessie/worker \
  --filter=@nessie/api --concurrency=1
```

- `@nessie/team-admin` `member-supervision-db.test.ts`: a new mark records
  when it was made; a new age band keeps it; another team's mark has its own;
  unmarking and marking again starts it afresh; an entry whose time is not one
  is still a mark and reads as nothing readable.
- `@nessie/api` `assistant-supervision-db.test.ts`, over assistant
  conversations made by `ensurePersonalAssistantHome`: each is in the team
  selected when it was made (its root's `Project.teamId` and its key), never
  `Channel.teamId`; the list holds the member's own, flagged
  `personalAssistant`, and not another team's, another member's or an
  unsupervised member's; nothing said before the mark — message, file,
  download or memory — and the memory service is not asked about a room older
  than the mark; supervised in team one, read from team two is refused, and
  supervised in both, each team reads only its own; an admin who supervises
  nobody here, an ordinary member and another organisation read
  nothing; the notice in the member's own assistant conversation, and in no
  other team; no write path, membership or recall reaches it; a safeguarding
  case withholds it, its memories go, and the reviewer reads it.
- `@nessie/api` `member-supervision-since-migration-db.test.ts`: the
  migration's own statement, narrowed to the seed's organisation, dates an
  entry from its team's latest mark in the audit log, else the row's last
  write, keeps one that has a time, and changes nothing the second time.
- `@nessie/api` `member-supervision-db.test.ts`: a mark made through the
  route opens nothing the member said before it.
- `@nessie/worker` `assistant-supervision-run.test.ts`, the real assistant
  through `executeRunJob` against the mock model, the member writing in Czech
  and misspelt English: its catalogue holds no withheld operation while the
  calendar reads stay, and a call it names anyway does not run; it is told the
  supervision layer, the age band, both kinds of guidance and a family child's
  addendum; every reply is reviewed with the supervision question, a "tell"
  queues the alert, a safeguarding answer opens a case and withholds the
  conversation at once; outside the member's hours it posts the away line and
  asks no model; in a team that does not supervise the member it holds the
  withheld operations, takes no layer and is asked no supervision question.

The existing supervision, rules, outcomes and Parents gates
([supervision](family-supervision.md), [rules](family-rules.md),
[outcomes](family-outcomes.md), [Parents](family-parents.md)) still pass;
their fixtures now mark the member before their conversations.

Local only, never in CI, each on a freshly migrated database:

```sh
export MEMBER_SUPERVISION_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:member-supervision
export FAMILY_PARENTS_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-parents
```

- `member-supervision` (work): just after the switch marks Tom, Read
  conversations lists nothing; Tom opens his own assistant, sees "Admins of
  this team can read this conversation." before writing, and writes; the
  reader holds it as "With Personal Assistant" at 1280 and 390 px, without the
  exchange from before the mark.
- `family-parents` (family): Tom sees the notice in his own Nessie chat before
  writing, and writes; in Parents › Tom the parent opens that chat, named
  Nessie, without the earlier exchange, at 1280 and 390 px and in Czech.

## Each guard fails when it is removed

Recorded on Maxis, 18 November 2026, by removing each guard in the source,
rebuilding `@nessie/team-admin` where the API and worker read it, and
rerunning its test file (every one failed; restored after):

| Guard removed | Failing test |
| --- | --- |
| `channelInTeamWhere` in the supervised arm | list: …in this team… and nobody else's; team: supervised in team one, read from team two refused… |
| `laterOf(from, since)` in the rooms read | list: …; cut: nothing said before the mark… |
| `laterOf(from, since)` in one conversation | cut: nothing said before the mark… |
| `supervisorsMayReadThreadWhere` in the thread arm | withheld: a case on an assistant conversation… (API); withheld: a safeguarding answer… (worker) |
| "supervised in this team" in the supervisors' route | team: …read from team two refused…; readers: an admin who is not a supervisor here… |
| `readableSinceItBegan` in the memory service read | cut: the memory service… is asked only about rooms begun after the mark |
| the latest audit mark in the migration (`max`) | existing supervision entries get the time their team marked the person |
| the kept `since` in the writer | supervision is one team's, read and written… |
| `context.supervision` for the run | judged: the review asks the supervision question… (and the cases that follow) |
| the withheld tool set | restricted: nothing that reaches outside the team…; team: in a team that does not supervise them… |
| `buildMemberInstructionsLayer` at admission | told: the supervision layer, the age, the guidance… |
| the child addendum for a supervised member's assistant | told: …and the child addendum… |
| the agent hours check | hours: outside them the assistant does not answer… |
