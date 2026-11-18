# Member agent rules

Guidance, the supervised members' guidance, agent hours, the agents a member
may use, calendar reading for a supervised member's agents and the Personal
Assistant's `member_guidance_add`
([member agent rules](../../standards/member-agent-rules.md)). Run from the
repository root with a migrated database:

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export TZ=UTC
export MEMBER_RULES_EVIDENCE_DIR=/absolute/folder/outside/the/checkout   # optional
pnpm exec turbo run test:family-rules --filter=@nessie/schemas --filter=@nessie/team-admin \
  --filter=@nessie/api --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:member-supervision --filter=@nessie/team-admin --filter=@nessie/api \
  --filter=@nessie/worker --filter=@nessie/admin --concurrency=1
```

- `@nessie/schemas` (unit): hours open from the start minute and closed from
  the end minute; a day not chosen names the next chosen one; a single day
  reopens a week later; a window past midnight belongs to the day it started
  on; the clock is the hours' own zone; equal times, no days and an unknown
  zone are refused; the away line in every admin language; guidance applies to
  every agent or the one it names and comes back exactly as written (Czech
  and English lines).
- `@nessie/team-admin`: the supervision layer in its file's order, with the
  age and each line once; no age and no guidance use the fixed texts; anyone
  else gets only the admins' marked guidance; a supervised owner's family
  assistant takes the child addendum. Database: lines written at once in two
  teams and twice in one are all kept in one row; the allowed list applies
  only while supervised, in that team, never to their own assistant; a
  malformed value reads as none.
- `@nessie/api` (database): an admin adds Czech and English guidance kept as
  written and audited without its text; the member reads none of it and the
  room tells them only that it exists; refusals for an ordinary member, a
  supervised member, another team's admin, another organisation's admin, an
  admin for themselves and for another admin, for guidance, hours and the
  allowed list; rules are one team's; lines change and are removed by id; an
  agent of another team is refused; the supervised members' list is the
  admins' alone; hours set, refused when empty, cleared and audited; the
  allowed list only for a supervised member, narrowing the agent list and the
  conversation doorway, never their own assistant, nobody else's, and
  following supervision off and on. The generic settings route and writer
  refuse both keys.
- `@nessie/worker` (database, mock model): a supervised member's run is given
  the supervision layer with their age band and each applicable line once,
  above the agent's own instructions, on every turn, without a line for
  another agent; the admin's own run carries none of it; the instructions are
  pinned on the run; outside hours the member's message gets one Czech line,
  the model is never asked and nothing is charged; a mention, a scheduled wake
  and a trigger are not started either, the last two posting nothing; an agent
  not on the list does not answer; `member_guidance_add` adds a line and
  refuses a non-admin, the admin for themselves and another admin. Unit: the
  withheld set is the categories minus `calendarRead`, plus agent design;
  `calendar_events_list` and `calendar_list` are kept and mail,
  `calendar_freebusy` and calendar writes are withheld.

With `MEMBER_RULES_EVIDENCE_DIR` set, the worker test writes the admitted
system prompt of the supervised member's run to
`admitted-system-prompt-supervised-member.txt` there.

Local only, never in CI:

```sh
export MEMBER_RULES_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:member-rules
```

- `test:e2e:member-rules`: at 1280 and 390 px, Admin › People › the member:
  Supervision on, Guidance (add a Czech line for every agent and one for an
  agent, edit, remove), the lines for every supervised member, Hours (on, a
  day off, times across midnight, the zone), Agents they may use (tick one,
  untick it); then, as the member, the guidance notice in their conversation
  with the agent and no text of it anywhere on the page. It removes what it
  added.

## Each refusal fails when its guard is removed

Recorded on Maxis, 17 November 2026: each guard was removed in turn, the
package rebuilt where the API or worker imports it, and the suite rerun; every
one failed the tests named, and all passed again once it was restored.

| Guard removed | Tests that then fail |
| --- | --- |
| The reader is one of the team's admins (`isAdminActor` in `resolveSupervisionStanding`) | the member never reads the text; the assistant adds guidance and refuses as the doorway does |
| Nobody sets rules for themselves (`resolveSupervisionStanding`) | nobody but one of the team's admins writes it; the assistant refuses as the doorway does |
| Nobody sets rules for an owner or admin (`resolveSupervisionStanding`) | nobody but one of the team's admins writes it; the assistant refuses as the doorway does |
| A reader of a member's rules is an admin (`readableRulesTarget`) | the member never reads the text |
| A writer is an admin, for an ordinary member (`requireRulesTarget`) | nobody but one of the team's admins writes it |
| The supervised members' list is the admins' (`adminTeam`) | the lines for every supervised member are the team admins' alone |
| A named agent is the team's (`assertTeamAgents`) | a line is changed and removed by id, and an agent outside the team is refused |
| The allowed list needs a supervised member (the route) | the allowed list: only for a supervised member… |
| The list applies only while supervised (`readMemberAllowedAgentIds`) | the allowed list applies only while supervised, and never to their own assistant |
| The agent list narrows to the list (`buildAgentEntitlementWhere`) | the allowed list: … narrows what they can pick and open |
| Opening a conversation with an agent not chosen (`refuseAgentsNotAllowedForMember`) | the allowed list: … narrows what they can pick and open |
| The generic settings read refuses both keys | the generic route refuses to read or write `member.agentRules` / `supervision.teamGuidance` |
| Concurrent writes lock the row (`FOR UPDATE`) | lines written at once in two teams and twice in one are all kept |
| A line for another agent is left out (`applicableGuidance`) | guidance applies to every agent or to the one it names |
| The layer is in the prompt (`buildModelPrompt`) | a supervised member's agent is given the supervision layer … once |
| An agent not chosen does not answer (`admitMemberRules`) | an agent the supervised member may not use does not answer them |
| Outside hours the run is not started (`admitMemberRules`) | outside hours the member's own message gets one line…; a mention, a wake and a trigger do not start either |
| Only the member's own message gets the line (`answerOutsideAgentHours`) | a mention, a scheduled wake and a trigger do not start either |
| The assistant tool refuses a non-admin (`runMemberGuidanceAddTool`) | the assistant adds guidance and refuses as the doorway does |
| Only `calendarRead` tools of the category are kept | the withheld set by declaration; calendar reading is kept and the rest withheld |
