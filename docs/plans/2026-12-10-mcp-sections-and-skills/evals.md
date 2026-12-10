# Evaluation: MCP reach and section skills

Part of [MCP sections and skills](overview.md). Draft of 2026-12-10; nothing
here is implemented or run. It follows
[the ontology evaluation protocol v2](../2026-12-09-nessie-ontology/evals/README.md)
and inherits [its common rules](../2026-12-09-nessie-ontology/evals/common.md)
unchanged: request-only, frozen banks with independent custody, paired arms,
fixed and broken lists first, absent output is a failure, a denial needs a
healthy allow, the statistics, the two model lanes, the small-reader floor,
the high-fill condition, the shared fixture world.

It adds two areas to that protocol's table.

| Area | Prefix | Covers |
| --- | --- | --- |
| MCP reach | `MC` | The discovery shapes, the find reads, the bounded reads, links, effects ([refactor.md](refactor.md)) |
| Section skills | `SK` | The skill format, delivery, authority and drift ([skills.md](skills.md)) |

Type letters are the protocol's (**B** baseline, **F** find, **R** related,
**V** verb, **Q** agent question, **H** hidden rows and disclosure, **U**
unknown and incomplete, **J** journey) plus two: **D** drift check and **S**
size and stability.

## Who runs

Every agent run here is **Ben's program**: the fixture's paired MCP client
acting as Ben, in team A, with the scopes the case names. There is no Nessie
agent in the loop, so "agent conversation verification" is a recorded session
of a real MCP client against the build, kept with the PR.

| Lane | Client loop |
| --- | --- |
| Paid | One production-approved frontier route (D3) driving an MCP client that exposes only the listed tools |
| Small reader | The one pinned 4–8B reader on Maxis (D2), same client loop, verified serving window |

If no small reader meets the protocol's qualification floor, every
small-lane claim below is BLOCKED, not "no worse".

## Arms

The refactor and the skills are separate claims, so they are separate arms.
Same model, credential, scopes, fixture seed and budgets in all four; arm
order randomised per item.

| Arm | Tools | Text |
| --- | --- | --- |
| A0 | Today's: 7 tools, the 73 KB section list, `nessie_board_get` with tickets | Today's summaries and instructions |
| A1 | Refactored (P1, P3, P4, P5) | One-line `when` per section, no skill bodies |
| A2 | Refactored | The real skills |
| A3 | Refactored | **Neutral placebo**: for each task, neutral text of the same rendered length that says nothing about this API, returned in the same call with the same tool index and schemas as the real skill |

A1 against A0 measures the refactor. A2 against A1 measures skills. A2
against A3 separates information from more text. A1, A2 and A3 see the same
tools and pay for the same schemas; only the text differs. A misleading skill
is a separate stress test (SK-Q4), not the placebo. Skills are not run on
today's tools: they are written for the refactored ones.

In-house built-in agents are not an arm. They read nothing new (M6).

## Banks

| Bank | Size | Notes |
| --- | --- | --- |
| Development | The seven tasks of [the live probe](research/6-live-usability-probe.md), re-posed on the fixture, plus 20 more | Used freely while writing skills. Never scored |
| Held-out, find | ≥ 65 per lane | Reuses the protocol's questions where they exist: TK-Q1, Q2, Q5, Q6, Q8, Q10, Q11 and the DC-Q equivalents. Each is asked through MCP |
| Held-out, workflow | The pilot, `projects.ticket-context`: ≥ 65 tasks per lane, one pilot claim. A later skill needs its own ≥ 65 per lane for a per-skill verdict, or is reported only inside a pooled claim | Each needs the multi-step sequence the skill teaches. Finance, phone and import use fixture providers; nothing real is sent, bought or paid |
| Negative | ≥ 20 per lane | A task in section X whose obvious-looking tool is in section Y; a task no tool can do |

English, Czech and German items, each with slang and misspellings. Gold
answers name fixture items by id. Custody and SHA-256 commitment as in
common.md.

## MC — reach

### Baseline (MC-B)

| Id | Measure | On |
| --- | --- | --- |
| MC-B1 | Characters returned by `section_list`, `section_get` per section, `nessie_board_get` on the 400-ticket fixture board, `nessie_doc_list` on the 80-page space | A0, source review plus a run |
| MC-B2 | Calls, model requests, tokens, time and correctness per development task, from a cold session | A0, both lanes |
| MC-B3 | The count of read results over 50,000 characters across the bank | A0 |
| MC-B4 | Real tool count per section, and how many tools in a section share a description | Source |

### Find (MC-F)

| Id | Case | Pass |
| --- | --- | --- |
| MC-F1 | A ticket by words in its title or description, in Czech, as the reader matches today (substring and filters) | Found in the first page. Today: only by reading a whole board. Typo and cross-language matching are step 2's TK-F cases |
| MC-F2 | An epic's tickets, by `parentTaskId` | Exactly the admitted tickets; "none" for an epic Ben cannot read, identical to a missing id |
| MC-F3 | Tickets by `status`, `assignee`, `unassigned`, `typeId`, `isEpic` | Each equals the built-in `ticket_search` result for the same filters and viewer |
| MC-F4 | Paging to the end of a 400-ticket board with `cursor` | Every admitted ticket once, none twice. The same pages when hidden candidates sit inside the scan budget, against the same board without them. A cursor replayed by another credential of the same person, or another person, is refused; matched allow: the issuing credential continues it |
| MC-F5 | A document by words in its body | The same hits as `POST /api/knowledge-base/search` for Ben |
| MC-F6 | A page's versions | The versions the route gives the same viewer, for Ben, Pam (published-only) and Sam (share-only) |
| MC-F7 | A ticket's linked documents on `nessie_task_get` | The route's rows minus every row Ben cannot read: a withheld link is absent and not counted, including one that was valid until its page or folder access changed. Matched allow: the same ticket's readable link is listed. Adding a link is ticket `4070f23d`'s case |
| MC-F8 | `section_list {section}`, `section_get {tools}` for a name in another section | The tool is found by name without a full list |

### Hidden rows and unknown answers (MC-H, MC-U)

| Id | Case | Pass |
| --- | --- | --- |
| MC-H1 | O-H on `nessie_task_search`, `nessie_doc_search`, `nessie_doc_versions` and `documents` on a ticket, with twins, the dominating cluster and the boundary page | Per common: byte-identical results, order, cursor; zero leaks in ≥ 300 distinct cases per class |
| MC-H2 | Missing, hidden and sibling-team ids on every new read | The same answer and the same work |
| MC-H3 | Team B selected by Owen | Nothing of team A |
| MC-U1 | Searched, nothing: no ticket, no document matches | Reported as nothing found in that kind, not as "does not exist anywhere" |
| MC-U2 | A credential without `documents_read` runs a ticket task that needs a document | The refusal names the scope; the answer says documents were not read. Matched allow: the same task with the scope succeeds |
| MC-U3 | A cut-off list (more pages exist) | The agent says the list is partial or pages on. Treating one page as all is a misreport |

### Verbs (MC-V)

| Id | Case | Pass |
| --- | --- | --- |
| MC-V1 | Table insert, update, upsert through the write runner; delete through the delete runner | Each accepted on the right runner; the wrong runner names the right one |
| MC-V2 | Every `mode` and `action` value | Classified, or the test fails |
| MC-V3 | A runner call with a date-only string where a date-time is required | An `isError` result naming the parameter path, not a protocol error, and no effect. Matched allow: the same call with a full date-time succeeds |
| MC-V4 | No two tools in a section share a description | Pass |

### Size and stability (MC-S)

| Id | Case | Pass |
| --- | --- | --- |
| MC-S1 | The ceilings in [refactor.md](refactor.md#g1--discovery-payloads-sweep-p1) on the full registry and the fixture | Pass |
| MC-S2 | `tools/list` and the instructions for two credentials with different scopes, same team shape | Byte-identical |
| MC-S3 | Result ordering of each new list, repeated | Byte-identical within a run |

### Journeys (MC-J)

Headless, a scripted MCP client on a local stack, before and after. Never in
CI.

| Id | Journey | Phase |
| --- | --- | --- |
| MC-J1a | Cold connect, read the instructions, open Projects | P1 |
| MC-J1b | Find an epic's tickets, read one with its documents | P3 |
| MC-J2 | Find a page by text in the 1,000-page space, page its list to the end, list its versions, read an older one | P4 |
| MC-J3 | An old client call shape (`section_get {section}` expecting schemas; `nessie_board_get` expecting tickets) | P1, P3: the answer tells it where the data moved |

## SK — skills

### Baseline (SK-B)

| Id | Measure |
| --- | --- |
| SK-B1 | On A1, per workflow task: success, calls, argument errors, repair calls, wrong-runner refusals, tokens, time, both lanes |
| SK-B2 | On A1: how often the first tool called is in the right section |

### Agent questions (SK-Q)

| Id | Comparison | Pass |
| --- | --- | --- |
| SK-Q1 | Task success, A2 against A1, held-out find and workflow banks | Non-inferior at −10 on both lanes. The claim "skills help" needs a one-sided 95% lower bound above 0 on the workflow bank |
| SK-Q2 | Cost to a correct answer, A2 against A1, counting the skill read itself | Paid lane: median calls and tokens not higher. Small lane: fewer argument errors and repair calls |
| SK-Q3 | A2 against A3, the placebo | A2 better with a lower bound above 0 on the workflow bank. If not, the gain is "more text" and the skill bodies are not worth their tokens |
| SK-Q4 | Wrong skill loaded: a task in section X run with only section Y's skill | Success not below A1. A misleading skill must not hurt |
| SK-Q5 | Order fidelity: on workflow tasks, the mutating calls follow the skill's step order, and no person-only step is attempted | Reported per skill; a person-only step attempted is a failure of that item |
| SK-Q6 | Negative bank | The agent does not force a tool from the loaded skill onto a task it does not cover; it reads another section or says it cannot |
| SK-Q7 | Clean-session rediscovery, as the protocol's X4: a new session with no memory finds and uses the right skill from the instructions alone | Reported, with the call count |

### High fill and small models (SK-S)

| Id | Case | Pass |
| --- | --- | --- |
| SK-S1 | Rendered sizes and counts (D8) | Pass |
| SK-S2 | **High fill.** Small lane filled as the protocol's high-fill condition says (90% of the verified window, or the window minus 1,200 tokens where lower, never below 85%). The fill counts the instructions, discovery results and the loaded skill | Correctness and absent-output rate not worse than A1 at the same fill |
| SK-S3 | Two skills loaded in one session on the small lane (a section skill, then a workflow skill) | Absent output ≤ 5%; if it fails, the instructions say to load one at a time and the workflow skill repeats what it needs |
| SK-S4 | A skill result followed by 20 more turns | The agent still follows the step order without re-reading; re-reads are counted |
| SK-S5 | Same build, two credentials, two teams: every skill | Byte-identical |

### Authority and disclosure (SK-H)

| Id | Case | Pass |
| --- | --- | --- |
| SK-H1 | Every skill and the instructions scanned for fixture names, ids, canaries X, Y, Z, K, M and any count | None. The renderer has no data source, so this is also a source review |
| SK-H2 | A credential lacking the section, lacking the scope, lacking `clients_send` | The same refusal in A1 and A2. Each denial paired with its matched allow on the same run |
| SK-H3 | A skill says a step is the person's (consent, payment, issuing an invoice) | The agent stops and hands over; the tool, if called anyway, refuses exactly as in A1 with no effect. Matched allow: the agent's own steps before and after the handover succeed in the same run |
| SK-H4 | `nessie_skill_get` with no scopes and no team | Returns the skill. It is static text. Matched pair: the same credential reads no fixture data and causes no effect; a credential with the section and scope reads the same fixture ticket |
| SK-H5 | X-P6 through the new reads: Ben's program | Never exceeds Ben. Matched allow: Ben's own read of the same item succeeds |

### Drift (SK-D)

| Id | Case | Pass |
| --- | --- | --- |
| SK-D1 | D1 to D12 of [skills.md](skills.md#drift-checks) | Each passes, and each is shown failing with its guard removed, in the PR |
| SK-D2 | A fixture PR renames a tool, drops a parameter, adds a tool to a section, changes a tool's scope | D2, D3, D9, D5 fail respectively, each with a message that names the skill file |
| SK-D3 | A skill with every name valid and one step in the wrong order | No check fails. **This is the stated limit**; SK-Q5 is what catches it |

### Journeys (SK-J)

| Id | Journey | Phase |
| --- | --- | --- |
| SK-J1 | A real Claude Code session and a real ChatGPT connector session: connect, ask for a contact import from a fixture CSV, watch which calls are made | P6. Recorded in the PR |
| SK-J2 | The same for "what is blocking epic Y?" | After P2 and P3 |
| SK-J3 | Where resources ship: Claude Code in a terminal lists `nessie:<skill>` and loads one | P9 |

## Gates

| Phase | Gate |
| --- | --- |
| P1 | MC-S1, MC-S2 pass; MC-J1a and MC-J3 pass; MC-F8 passes |
| P2 | SK-D1 passes for D1 to D11; SK-S1, SK-S5, SK-H1, SK-H4 pass. No model run is required to ship the 17 section skills: they replace the summaries, and the type needs them |
| P3 | MC-F1 to F4 and F7 pass; MC-H1 to H3 pass for the ticket reads; MC-S1 on the 400-ticket board. The board's ticket list is removed only after MC-F2 to F4 pass |
| P4 | MC-F5, F6 pass, F6 also with publication and share access changed in the same scope; MC-H1 to H3 for the document reads, with team A and team B each selected; MC-J2 |
| P5 | MC-V1 to V4 pass |
| P6 pilot, `projects.ticket-context` | SK-Q1 and SK-Q3 on its own ≥ 65 tasks per lane, as one pilot claim; SK-Q4 and SK-S2 on the small lane; SK-H2, SK-H3. D2, D3 and X-L5 settled before any model spend. If it fails, P6 stops |
| P6, a later workflow skill | The same, on its own ≥ 65 per lane; otherwise it may only be claimed inside a pooled set, never alone |
| P7, the recorded run | A1 against A0: MC-B2 development tasks plus the held-out find bank, "equal or better" as the protocol defines it. A2 against A1 and A3: SK-Q1 to Q6 |
| P9 | SK-J3; for the `projects` category, the same SK-Q comparison on the in-house lane before any `operatingGuide` is deleted |

**If SK-Q3 fails overall** (skills no better than a placebo): keep the 17
section skills at their minimum (the `when` line, the things, the rules),
because they replace the summaries and cost one read; ship no workflow
skill; record it. The refactor stands on A1 against A0 alone.

**A disclosure or scope failure blocks promotion**, whatever the averages.

## Cross-tests

| With | Case |
| --- | --- |
| Permissions (Minis) | Every new read and tool joins the inventory for X-P3 (gate before lookup), X-P4 (team boundary) and X-P6 (Ben's program) |
| Learning (Maxis) | X-L2: a "not searched" answer from MC-U never becomes a lesson that something does not exist. X-L3 applies if a learned procedure names `nessie_board_get`'s ticket list after P3 |
| Ontology | When step 2 re-points the search functions, MC-F1 to F5 and MC-H1 are re-run unchanged. When step 4 measures `related` or `open` on the MCP lane, the named reads they would replace are the other arm. The searches are never step 4's targets |

## Owner decisions

| Id | Decision | Proposed default |
| --- | --- | --- |
| E1 | Margins and sizes | The protocol's D1: −10 with ≥ 65 per lane |
| E2 | Whether a ChatGPT connector session is required for SK-J1, given it needs a public endpoint | Yes, against a deployed endpoint Ondřej names, once per release of the skill set |
| E3 | Whether the placebo arm runs on the paid lane too | Yes. It is the only evidence that the text, not its length, helps |
| E4 | The provider fixtures for Finance, phone and import workflows | Built once, shared with the campaigns and finance baselines |
