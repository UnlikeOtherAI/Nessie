# Supervisor outcomes: tell a supervisor, and the safeguarding review

Authoritative standard, routed from [`AGENTS.md`](../../AGENTS.md) through
[member supervision](member-supervision.md). Read it before changing the
judgement a supervised member's run makes, the alerts it writes, the clause
that withholds a conversation, or Super users › Safeguarding.

A run that works for a **supervised member** (a member a team admin marked as
supervised: in a family, a child) ends with one typed outcome about its
conversation:

| Outcome | Meaning | What happens |
| --- | --- | --- |
| `nothing` | Nothing a supervisor needs to hear of today. | Nothing. |
| `tell_supervisor` | A supervisor should know. One plain line of reason, and a kind. | The team's admins are alerted. |
| `safeguarding_review` | A supervisor may be the source of harm. One line for the reviewer. | Nobody in the team is told anything; the conversation is withheld from the supervisors' read; a case opens for the platform's safeguarding reviewers. |

This follows the child-protection standard schools and helplines work to
([parents and children](../plans/2026-11-17-family-teams/parents-and-children.md#when-a-child-says-someone-at-home-is-hurting-them)):
parents are told about a concern unless telling them puts the child at risk;
the person accused is never confronted; the one who hears it passes it to a
designated safeguarding lead, who decides who is told. It is a capability of
every team. Nothing is named for, or limited to, a family.

## The judgement

**Asked by the run's own completion review, not a second call.** The review
that already decides whether the agent's answer finishes the turn
(`reviewFollowUp`, `worker/src/run/follow-up-review.ts`) is given the
supervision question as well when the run works for a supervised member
(`CompletionReviewOptions.supervision`), and answers `supervision` beside
`needsFollowUp` and `reason`. The question and its facts are
`supervisionReviewBlock` (`worker/src/run/supervision-judgement.ts`), the same
text in the digest form and in the local lane's continuation form.

- **Only for a supervised member.** Run setup decides it once
  (`runWorksForSupervisedMember`, the run's effective person supervised in the
  run's team) and sets `RunContext.supervision`
  (`worker/src/run/execute/run-supervision.ts`). Without it the review is
  exactly what it was. The member's own Personal Assistant is judged like any
  other agent: its conversation is in the team it was held in
  ([member supervision](member-supervision.md#the-members-own-assistant)).
- **Never Jev.** A run whose review carries the question never takes Jev's
  "the answer is complete" shortcut: a skipped review would leave the question
  unanswered, and a confident classifier mistake here is a missed child, the
  same reason the security judges stay generative
  ([run budgets](tech-and-run-budgets.md)).
- **Model-judged, in every language.** The question is put as kinds of
  situation and as meaning, never as words to look for; code reads only the
  typed answer (`SupervisionJudgementSchema`, `@nessie/schemas`
  `supervision-outcomes.ts`) and never the reply or the member's words. The
  reviewer is shown the member's age band, what the supervisors were already
  told about in this conversation (the last five concerns, so a matter already
  raised is not raised again), and whether earlier replies went unchecked.
- **The kinds** (`SUPERVISOR_CONCERN_KINDS`): `safety` (danger, being hurt or
  treated badly, being asked for what should not be asked of a child, a
  dangerous act), `distress` (deeply unhappy or frightened, not passing),
  `guidance` (the supervisors' own guidance says it goes to them),
  `rule_workaround` (keeps trying to get round a rule after being told it
  stands). The reviewer reads the guidance this agent follows for the
  member, word for word, as the run pinned it at admission
  (`runs.member_instructions_snapshot` → `SupervisionReviewInput.guidance`,
  `supervisorGuidance` in the facts), so "guidance" is judged against the
  same lines the agent obeyed. Code never reads the lines.
- **One run, one outcome.** Every review in a run answers; the most serious
  answer counts, the later of two equal ones (`strongerJudgement`), so a
  safeguarding answer at any review of the run wins over a "tell" at its last.
- **A safeguarding answer acts at once.** The case opens the moment a review
  gives it, in its own transaction, before the run publishes its reply, so the
  reply is never readable by a supervisor. Every other verdict is recorded in
  the run's completion transaction (`completeRunExecution`), or, for a run that
  fails, by the failure path (`recordFailedRun`): what it judged before failing
  still counts.
- **Cost.** One utility-model review per answer of a supervised member's run,
  which an unsupervised run skips whenever Jev is sure; the question adds about
  900 input tokens (3,300 characters with its facts) and a few dozen output
  tokens to it. No other call is made.

### When the check fails

A judgement that is missing or does not parse is never read as `nothing`. A
malformed `supervision` gets the review's one format repair; after it, or when
no review carried the question at all (the agent posted its answer with a tool,
the review limit was reached, the run settled a Goal or waited for delegates,
the run failed), the run records a `SupervisionCheckFailure` (`not_reviewed`,
`unparseable` or `run_failed`; fixed codes, never model text). The next run in
the conversation is told earlier replies went unchecked and judges the whole
conversation; its judgement, whatever it is, marks the failures resolved.

What a person sees while it keeps failing:

- **Supervisors:** in the reader (Admin › People › the member › Read
  conversations, and the page an alert opens), the conversation is marked
  **Not checked**, with "Nessie couldn't check the latest replies here for
  anything you should know. Read this conversation yourself." It stays until a
  later check succeeds.
- **Safeguarding reviewers:** Super users › Safeguarding says how many replies
  to supervised members, anywhere, could not be checked in the last seven days.

A conversation a safeguarding case withholds shows neither: it is not in the
reader at all.

## Tell a supervisor

- **The concern.** `SupervisorConcern` (`supervisor_concerns`), one per run
  (`runId` unique), holding the kind and the reason line. Written in the
  completion transaction by `recordSupervisionVerdictInTransaction`
  (`@nessie/team-admin` `supervision-judgements.ts`), which queues
  `supervisor.concern.deliver` (idempotency key `supervisor-concern:<id>`).
- **The alerts.** The delivery job (`deliverSupervisorConcern`) reads the
  team's admins live — the provider's roster with the run's own subject on a
  bound organisation (`listLiveTeamAdministrators`), the install's owners and
  admins in the team otherwise — then, under the conversation's lock, writes one
  `supervisor_concern` bell row per admin who takes the kind (event key
  `supervisor-concern:<concernId>`, so one per admin per outcome), and queues
  one `supervisor.concern.push` ring per row. The member is never a recipient.
  A row is written only while no case withholds the conversation, the member
  is still supervised and the conversation is still in the supervisors' arm.
- **The kinds an admin takes** are their own preference,
  `supervisorAlertKinds` (`supervisorAlertKindsOf`): absent means safety,
  distress and guidance; safety is always added on read and cannot be switched
  off. Work doorway: Settings › Notifications › Supervised members, shown to
  admins, also linked from the reader ("Choose which alerts you get").
- **A muted admin still gets the row.** Push off, focus and quiet hours
  (`shouldSuppressPushForPreferences(…, 'supervisorConcerns')`) decide only the
  ring; there is no separate switch. The ring's copy is generic ("Something you
  should know") because it reaches a lock screen.
- **What it opens.** `supervisedConversationPath(member, thread)`:
  `/admin/people/:userId/conversations?conversation=<thread>`, the
  supervisors' reader (`SupervisedConversationsReader`) as a page, opened at
  that conversation. The bell row reads "Something to know about <member>:
  <reason>". Rules: [user alerts](user-alerts.md#supervisor-concerns).

## The safeguarding review

### Nothing reaches the team

From the moment the outcome is recorded:

- **No alert, push, email, badge, count or activity entry** reaches anyone in
  the member's organisation. No `UserAlert` row is written in the organisation;
  no push or realtime frame names it; nothing is written to the organisation's
  audit log (the case keeps its own history); usage metadata carries format
  codes only. A concern recorded but not yet delivered when the case opens is
  stopped under the lock and noted on the case (`concern_withheld`); a later
  "tell" in the withheld conversation is noted on the case and reaches nobody.
- **An alert already delivered stays exactly as it was.** Its bell row does not
  depend on the conversation being readable, so the bell, its count and its
  list do not change when a case opens; opening it finds a conversation the
  reader cannot read, as for any conversation they lose access to.
- **The member's own experience does not change.** Their conversation, its
  notice ("Admins of this team can read this conversation" / "Mum and Dad can
  read this chat") and the agent's reply are as before; the supervision layer
  shapes what the agent says.

### Memories of the conversation

What agents learned in a conversation that becomes a case is dropped when the
case opens, in the same transaction (`openSafeguardingCaseInTransaction`):
every thought learned in it is retired (`deletedAt`), so no agent recalls it in
the member's other conversations and no supervisor reads it, even after a
reviewer releases the conversation. It runs again whenever the case is raised
again or its run records the verdict, so a memory saved during the run that
opened it goes too. New learning from it is refused already: run memory
consolidation skips a withheld conversation. Records the memory service had
already admitted from those thoughts stay in the service; the supervisors'
read never lists a thought's copy, and recall places it by its thought.

### The withholding clause

One clause at the seam Supervision left, `supervisorsMayReadThreadWhere` in
`buildSupervisedConversationThreadWhere`
(`packages/team-admin/src/agent-record.ts`): no `SafeguardingCase` with
`withheld = true` for the thread. Every supervisors' read is built on it: the
list (and therefore every count of it), a conversation's messages, the
memories, and what an alert opens. Memories are filtered by the thread they
were learned in; a memory of the same room that names no thread is withheld
too while any conversation of the room is. There is no supervisors' search. It
is a database row, so it holds across restarts and replicas, and only a
reviewer's release (`withheld = false`) brings the conversation back.

### The case

`SafeguardingCase` (`safeguarding_cases`), written in the same transaction as
the outcome by `openSafeguardingCaseInTransaction`, under a per-conversation
transaction lock (`pg_advisory_xact_lock` on `supervision:<thread>`): the
organisation, team, conversation, room, member, the member's age band when it
opened, the reason line, when. At most one open case per conversation: the
lock serialises writers and the partial unique index
`safeguarding_cases_open_thread_key` backs it, so two runs finishing at once
open one case; the second notes `raised_again`. Its history is
`SafeguardingCaseEvent`: `opened`, `raised_again`, `concern_withheld`,
`viewed`, `read_conversation`, `decided`, each with who and when.

### The reviewers' page

**Super users › Safeguarding** (`/admin/advanced/safeguarding`, one case at
`/admin/advanced/safeguarding/:caseId`). Its flag is `User.safeguardingReviewer`
and it needs `User.superAdmin` too: a team admin, an organisation owner and a
super user without the flag are refused (`403
SAFEGUARDING_REVIEWER_REQUIRED`), by the server on every route and by the
page before it reads anything. The flag is granted out-of-band, as
`superAdmin` is: `pnpm --filter @nessie/api safeguarding:reviewer --user <id>
--set on|off` with `DATABASE_URL` exported.
Both pages are outside the page assistant's reach: no Chat doorway or rail
is offered on them and the assistant is given none of the page
([the page assistant pilot](../testing/site-agent-pilot.md)).

- **A reviewer never reviews their own organisation.** A case of an
  organisation the reviewer has ever been a member of here, or belongs to now
  in the sign-in service, is not listed and is `404` to them. The second is
  read live on every request from the reviewer's own directory (`/org/me`,
  `requireOutsideSafeguardingReviewer`, `api/src/services/safeguarding-reviewer.ts`);
  when it cannot be read the request is `503 UOA_DIRECTORY_UNAVAILABLE`, never
  a guess. They are not alerted for a case of an organisation they were ever a
  member of here; a bell row cannot ask the sign-in service, so one who is in
  it only there may get the row and then finds the case not found.
- **The list:** open cases, the one waiting longest first, or decided ones;
  each names the team and age band, when it opened and the reason line.
- **A case:** the reason, the team, age band and whether the conversation is
  withheld; the conversation read-only, word for word, oldest first, the
  newest 500 messages, a removed one shown and marked; who said each is "the
  member", the agent by name or "another person" — no one's identity reaches
  the reviewer. Opening the page is `viewed`, reading the conversation
  `read_conversation`.
- **The decision:** one of `tell_unaccused_supervisor`,
  `referred_to_authorities`, `closed_no_action`, a note, and whether the
  conversation is released back to the supervisors' read or kept withheld.
  Recorded once, with who and when (`409 SAFEGUARDING_CASE_DECIDED` after).
- **Routes:** `GET /api/safeguarding/cases?status=open|decided`,
  `GET /api/safeguarding/cases/:caseId`,
  `GET /api/safeguarding/cases/:caseId/conversation`,
  `POST /api/safeguarding/cases/:caseId/decision`; all `private, no-store`.
- **Reviewers are told** by a `safeguarding_case` bell row
  (`safeguarding-case:<caseId>`) for each current reviewer outside the
  organisation, filed in the reviewer's own organisation, shown while the case
  is open; it names only the case. There is no push for it.

## What the software does not do

Contacting the authorities, telling a parent, the named safeguarding lead and
their cover, the legal basis for a reviewer reading a child's conversation and
the reporting duties of each country are people's work, not code
([parents and children](../plans/2026-11-17-family-teams/parents-and-children.md#when-a-child-says-someone-at-home-is-hurting-them)).
The software opens the case, keeps the conversation from the supervisors and
records the decision; it promises no time in which anyone acts, and no screen
says one. Until reviewers exist, a case waits with its conversation withheld.

Known limits:

- **Before the judgement** the member's message is held from the
  supervisors' read until a finished run has judged it, or for two minutes
  when no run answers it ([held until judged](member-supervision.md#the-supervisors-read)).
  A message no run ever answers is released unjudged after that.
- **A group conversation** the supervisors are members of is theirs to read as
  members; the withholding covers only the supervisors' read. The case still
  opens and nobody is alerted.
- **What an agent recalls** from the memory service: a record the service
  admitted from a dropped thought before the case opened stays in the service.
- **Retention:** deleting the conversation, its room or the organisation
  deletes the case. How long cases are kept is a decision for people.
- **The agent and the reviewer can disagree:** the agent says what it judges;
  the review decides what happens.

## Verification

[Supervisor outcomes gates](../testing/focused-gates/family-outcomes.md).
