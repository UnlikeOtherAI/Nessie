# Project kickoff

A new project starts with an interview. Its lead agent asks the person about the
product and, if they want it, the architecture, on prompt cards, a few questions
at a time. The answers become documents in the project's Docs: a brief, a
decision log and an architecture. The interview is the platform skill
[`grill-me`](../platform-skills/grill-me/SKILL.md); this chapter covers when it is
offered, to whom and how it starts.

For one feature inside an existing project, `grill-with-docs` does the same job.
`cto-onboarding` hands a new project to `grill-me`.

## When a project owes the interview

`projectOwesKickoff` (`packages/team-admin/src/project-kickoff.ts`) is the one
rule. It is true when all of these hold:

- the project is a real, live project in the selected team;
- it is younger than 30 days, or it has no tickets yet;
- it has no page titled `project-brief.md` that the project can read. A page
  private to one agent does not count;
- nobody pressed **Not needed** (`dismissCheckId: 'project_brief'` in the
  project's readiness preferences).

The brief is the record that the interview happened. There is no flag to keep in
step with it, and a brief somebody wrote by hand counts the same. Deleting the
brief from a young project makes it owe one again. A person can ask for the
interview at any time, in any project; the rule only decides whether Nessie
offers it.

## Who runs it

`projectLeadRank` orders the team's agents: the CTO first, then an agent with
Project operator access, then one that somebody gave the `grill-me` skill to.
An agent that only inherits the published skill catalogue leads nothing.

## The two doorways

**Overview.** `GET /api/v1/tasks/projects/:id/quality-readiness` returns
`kickoff`, and web, iOS and Android show it as a card on the project's Overview.
`readProjectKickoff` returns null whenever pressing the button could not work: the
skill has no published release, no lead agent holds it, the project has no public
channel the person can open, or the agent is in none of them and the person may
not add it. So the card has no disabled state and no explanation of one.

Pressing **Grill me** joins the channel if needed, places the agent if needed,
and posts the person's own opening message through
`POST /api/v1/agents/:agentId/conversations`, in their language. The client
message id is `project-kickoff:<project>:<language>:<channel>`
(`projectKickoffSendKey`), so pressing twice opens one conversation. The three
clients must build the same id. Once this person has started, the card says
**Continue** and opens that conversation. The card goes when the brief exists.

**The chat.** On a person's own turn in one of the project's rooms, the lead agent
is told that the project owes its interview (`projectLeadFacts` in
`worker/src/run/execute/project-lead-facts.ts`). Whether this is the moment to
offer it is the agent's judgement; the text says once, never after a refusal and
never over other work. It is not told in ticket work, schedules, triggers or
direct messages, because `card_post` needs a person who is there to answer.

## What it writes

The skill writes `project-brief.md`, `decisions.md` and, when asked,
`architecture.md` to Project Docs. It runs in a public project channel because a
document written from a private conversation carries that conversation's privacy.

A new project has no Docs space until somebody opens its Docs. `kb_list` makes it
when an agent answers a person in the project's room, and marks it as this
conversation's project (`worker/src/run/pa-tools/knowledge-space-catalogue.ts`).
Without it the agent finds only its own private documents, and a brief there is
one the project never has.

## Releasing the skill

A new platform skill is seeded as a draft. A superuser checks and publishes it in
**Admin → Advanced → Skills**; until then neither doorway offers the interview.
Later edits to the files under `docs/platform-skills/` do not change an
installation that already has the skill. Update it there.

## Verification

- `api/test/project-kickoff-db.test.ts`: who is offered it, when it is null, and
  the started conversation.
- `worker/test/db/project-lead-facts.test.ts`: which agents are told, and on which
  turns.
- `worker/test/db/knowledge-space-catalogue.test.ts`: the agent finds the new
  project's Docs.
- `admin/e2e/project-kickoff/documents.mjs` (a scripted model): the three
  documents land in the new project's Docs and the offer goes.
- `admin/e2e/project-kickoff/judgement.mjs` (a real model, on request): the whole
  interview, from the button to the documents.
- `mobile/test/android-pages`: the interview and the list on Android, at
  `/projects/press` ([device fixture](../testing/android-compose-pages.md#isolated-device-fixture)).
- `admin/e2e/projects-docs`: the card at 1280 and 390 px (`?kickoff=new` and
  `?kickoff=started`).
