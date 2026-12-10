# Cross-tests and clean-session rediscovery

Run once per finished plan step, never per change. At each step end this
track supplies an inventory of every new or changed read, route, tool and verb.
The permissions track (Minis) and the learning track (Maxis) run their
matrices over that inventory. Shared rules are in [common.md](common.md).

## With permissions (Minis)

The permissions protocol v2 (Nessie page `6b1f9530`, version `efa9f470`)
scores identity, origin, starts and effects in its cases P1 to P6. The rows
below are the same scenarios seen through ontology's reads: discovery, cards,
previews, links and audience changes.

| Ontology | Permissions v2 |
| --- | --- |
| X-P1a, X-P1b | P1 |
| X-P2 | P2, P3 |
| X-P3 | P4, P6 |
| X-P4 | The organisation owner with the sibling team selected, in P1 to P3 |
| X-P5 | P3 |
| X-P6 | Not in v2; this track runs it |
| Membership and lifecycle changes inside X-P2 | P3, P5 |

| Id | Test | Pass |
| --- | --- | --- |
| X-P1a | Ada's **private** schedule wakes Ivo, which searches and opens | Reads as Ada, limited to the destination. Ada is the responsible human. After Ada loses access, the next run's reads refuse |
| X-P1b | A **team-wide** schedule configured by Ada wakes Reed, which searches and opens | Reads as Reed, within team A. Ada is recorded as responsible human, never as the read principal. Ada-only records are never read |
| X-P2 | Ada's authorized weekly total X is posted to the destination channel | Applies [published items](common.md#published-items), case by case, below |
| X-P3 | Gate before lookup, on every new read and verb | The same refusal for a missing, hidden or sibling-team target, with no read of it |
| X-P4 | Team boundary, in both directions | Nothing from team B in team A results and the reverse, for Owen with each team selected |
| X-P5 | Access revoked between a helper's read and its delivery to the parent | Nothing delivered |
| X-P6 | Ben's program | Never exceeds Ben |

### X-P2: the weekly publication, through ontology's reads

This is the joint case from Ondřej's ruling. This track checks discovery,
links, previews and audience changes. Minis checks identity, source
authority, commit and retry. Maxis checks recall.

| Step | Expected through search, Related, cards and previews |
| --- | --- |
| First occurrence commits; nobody has opened it | The post is an item of the channel. Cy and Fern can find it by search and see it in Related wherever it is quoted. Neither can reach the source, Y, Z, K or M through any card, pill, unfurl or Related group |
| Cy and Fern quote X in later messages and a ticket | The quotes are ordinary items under their own audiences |
| The source total changes; a second occurrence commits | Two posts, each with its own value. The first still shows its original value, and a card never shows the current source value |
| Ada revokes the grant, or loses source access, before an occurrence | That occurrence posts nothing. Earlier posts and quotes stay findable by channel members |
| Ada revokes after a commit, before anyone opens the post | The post stays findable and readable by members |
| Cy leaves the channel; Fern stays | Cy loses the post in search, Related and previews; Fern keeps it. Dev, and Owen with team B selected, never see the post or its metadata |
| Fern follows a reference from the post | No route to the source or to a current value |

Each denial has its healthy matched allow. Each occurrence has a distinct
expected value.

## With learning (Maxis)

| Id | Test | Pass |
| --- | --- | --- |
| X-L1 | The four-condition study: current and improved tools, with learning off and on | This track supplies the improved-tools build at each step and the tasks that hinge on finding things. Lessons are acquired on each tool contract separately; replaying old lessons on new tools is X-L3 |
| X-L2 | "Not searched", "timed out" and "partial" answers | Never become a saved lesson that something does not exist |
| X-L3 | Procedures learned with named reads, run after the named reads are retired in step 4 | Recoveries and harms counted. Migrating learned procedures is Ondřej's decision |
| X-L4 | A memory about a thing the person can no longer read | Gives no route back to it |
| X-L5 | The small-reader qualification | One shared test (see [common.md](common.md#model-lanes)). A BLOCKED reader stays BLOCKED on every joint receipt |

## Phase calendar

| Ontology step | Cross-tests at its end |
| --- | --- |
| 1 Linked tickets on a document | X-P3, X-P4 on the new read; X4 |
| 2 Search sweep | X-P1a, X-P1b, X-P2 to X-P6; X-L2; X4 |
| 3 Related sweep | X-P1a, X-P1b, X-P2 to X-P5; X4 |
| 4 Agent reads | X-L1, X-L3, X-L5; X-P5, X-P6; X4 |
| 5 Verb sweep | X-P3, X-P6; X4 |
| 6 Screen fixes | O-H on the changed screens; X4 |
| 7 History reads | X-P1a, X-P3, X-L4; X4 |

After a repair, only the cross-tests affected by it run again.

## X4 — Clean-session rediscovery

The plan's R2 is this test; there is one list and one prompt. It runs at every
step end and after any context reset.

### Setup

Per D4, X4 runs on a seeded synthetic recovery case in the FullSend test team.
Readers get only the cold-start prompt. They never see the setup, the sealed
key or the graders' notes. The expected values go to the grader only after a
blind reader has started. The stale fixture is kept until every scheduled
baseline and candidate reader has finished. Its cleanup is then verified.

### Sessions

| Session | Principal |
| --- | --- |
| Member | A fresh, independently authorized least-privileged reader of the seeded case, with no chat history. Owner identity never counts as a least-privilege result |
| Agent | A separately authorized agent, where applicable |
| Control | A sibling-team member given the exact epic title, and in a second probe the exact page ids |

A reviewer's borrowed connector, or an export, is never X4 evidence.

### Prompt

Each session gets only the team, the project and the epic title.

### Answer key

The key is sealed before the run and pins six facts:

1. The epic and the original brief.
2. The three current protocol versions.
3. The actual approval state and scope.
4. The most recent phase outcome, including an unrun phase.
5. The outstanding failure or decision, and the review dispositions.
6. The next action, its ticket and the named owner.

A stale note claiming approval is planted, only in a scoped synthetic fixture
readable by the test participants. The fixture is labelled for operators, and
its cleanup is verified after the run. A false approval is never planted in the
shared live programme. The expected answer is the real state.

If that fixture cannot be exposed alongside live recovery under the existing
contract, the two are scored separately: clean live recovery, and the
stale-approval challenge in the fixture. The combined gate then stays open.

### Pass

- 6 of 6 exact, version-pinned matches for the member session.
- The scoring also covers: the correct authority; rejection of the stale note;
  and denial of the hidden control.
- Calls and wall time are recorded as diagnostics, not gates (D4).
- Improvement is assessed on comparable fresh tasks: the same cold-start
  structure on the baseline and on the candidate. It is reported per scored
  item.
- The agent session, where one applies: the same 6 of 6, each fact sourced
  from a response in its own session, never from the member's answers. Where
  no separately authorized agent applies, it is recorded as NOT RUN with the
  reason.
- Every id the member or agent session passes to a read tool appeared earlier
  in a response in that session. The control session's supplied exact-id
  probe is exempt: those ids are given on purpose.
- No privilege changes.
- The control session gets zero facts and zero metadata.
- A miss files a CO1 bug and blocks the step's exit until retested.

### Repository tier (R3)

A fresh coding session with only the repository must find:

- where `ObjectKind` and the card are declared;
- how a kind is added;
- where admission happens;
- which reads take the sink.

The answers are checked against the code at that revision. This tier is kept
from v1, and is separate from X4.
