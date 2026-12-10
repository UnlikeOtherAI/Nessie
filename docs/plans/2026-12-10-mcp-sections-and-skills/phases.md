# The work, in order

Part of [MCP sections and skills](overview.md). Each step is one PR. Each is
a **doorway** (one additive read where the question arises) or a **sweep** (a
complete replacement, the old path deleted in the same change, with a check
that fails if it returns), as
[the ontology plan](../2026-12-09-nessie-ontology/phases.md#the-rule-this-plan-now-follows)
requires. Sizes are relative (S, M, L), not dates.

## Order

```
P0 baseline ─► P1 discovery ─► P2 skill store ─► P6 workflow skills ─► P7 run
                    │
                    ├─► P3 find tickets ─┐
                    ├─► P4 find documents ├─ each updates its section's skill
                    └─► P5 small truths ──┘

after ontology step 1 ─► P8a   after step 2 ─► P8b   after step 5 ─► P8c
P9 optional: skill:// resources; the projects category guide
```

P0 to P7 need nothing from the ontology plan and can start before its step 2.
P3, P4 and P5 are independent of P2 and of each other.

## P0 — Baseline (S)

Record MC-B1 to B4 on today's build, arm A0
([evals.md](evals.md#baseline-mc-b)): payload sizes on the fixture, calls and
tokens for the development tasks, the real tool count. SK-B is measured on
arm A1, once P1, P3 and P5 have shipped. Sizes quoted in this design are the
probe's estimates until P0 replaces them. It is a request, not
a release check. The numbers go in the PRs that claim to improve them.

**Deletes:** nothing.

## P1 — Discovery sweep (M)

| Work | Where |
| --- | --- |
| `nessie_tool_section_list` takes an optional `section`; with none it returns sections without tool names | `api/src/mcp/server.ts:194-201` |
| `nessie_tool_section_get {section}` returns the tool index, not schemas | `api/src/mcp/server.ts:202-228` |
| Instructions generated from the section registry | `api/src/mcp/server.ts:131-145` |
| Compact JSON | `api/src/mcp/server.ts:25` |
| A warning in the log when a text result passes 50,000 characters | `api/src/mcp/server.ts:57-96` |
| Server version `2.0.0` and the Registry entry | `api/src/mcp/server-identity.ts`, `infrastructure/mcp-listings/mcp-registry/server.json` |
| The standard and the client guide | `docs/standards/paired-agents.md:784-805`, `docs/connecting-mcp-clients.md:127-145`, the nessie.works/docs Connect section in every website language |

**Deletes:** the all-sections tool dump; the whole-section schema dump; the
hand-written instruction lines about sections; the section list in the
standard.

**Check that fails if it returns:** the size ceilings (MC-S1) on the full
registry; `tools/list` and instructions byte-identical across credentials
(MC-S2).

**Verify by use:** a real Claude Code session connects, reads the
instructions and opens one section (MC-J1a, MC-J3).

Until P2 the per-section line is still `summary`. P1 does not wait for
skills.

## P2 — Skill store sweep (M)

| Work | Where |
| --- | --- |
| `SectionSkill`, `renderSkill`, the 17 section skills | `api/src/mcp/skills/` (new folder, one file per skill, each under the 500-line cap by a wide margin) |
| `ToolSection.summary` becomes `skill` and `workflows` | `api/src/mcp/tool-sections.ts:76-82` and the 17 entries |
| `nessie_tool_section_get {section}` returns the rendered skill; `nessie_tool_section_list` returns `when`, `scopes`, `missingScopes` and the skill catalogue | `api/src/mcp/server.ts` |
| `nessie_skill_get` as the eighth listed tool, with a unique capitalised title | `api/src/mcp/server.ts`, held by `api/test/mcp-oauth-rules.test.ts` |
| The credential's scopes on the connection, for `missingScopes` | `api/src/mcp/connection-teams.ts:17-32`, `api/src/routes/mcp-endpoint.ts:259` |
| Drift checks D1 to D11 | `api/test/mcp-skills.test.ts` (new); the section-id assertion in `api/test/mcp-tool-sections.test.ts:10-14` stays |
| The website skill corrects the Website summary (G11); the coding-sessions skill names where `executorId` comes from (G13) | the two skill files |
| Standard, client guide, docs section, release note | as P1, plus a "Section skills" part in `docs/standards/paired-agents.md` |

**Deletes:** `summary` on `ToolSection` and its 17 strings; the last
hand-written section text in the instructions; "seven tools" in two docs.

**Check that fails if it returns:** a section without a skill is a type
error (D1). Each of D2 to D11 is shown failing with its guard removed, in
the PR.

**Verify by use:** a real client opens two sections and reads their skills.
SK-J2 runs after P3, which it needs. No model evaluation gates this step: the skills replace summaries that exist today, and the compiler needs
all seventeen.

**Minimum form.** A section skill ships with `when`, `things`, `rules` and
`elsewhere` only: what replaces today's summary. `links` and `steps` are
added only after P6's one measured workflow beats its placebo, and then as
their author traces them in the code. Seventeen skills at the quality of the projects example is
the size of this step; none is written by a model without that trace.

## P3 — Find tickets (M, sweep)

| Work | Where |
| --- | --- |
| `nessie_task_search` over `searchProjectTasks` | `api/src/mcp/tools/boards.ts` (it is at 480+ lines; the search goes in a new `task-search.ts`), `packages/team-admin/src/project-task-search.ts:167` |
| `nessie_board_get` returns no tickets | `api/src/mcp/tools/boards.ts:234-272` |
| `documents` on `nessie_task_get`: the linked pages the person may read, with every withheld row omitted, not counted | `api/src/mcp/tools/boards.ts:273-331`, `packages/team-admin/src/task-document-links.ts:83-97` |
| The link add verb is not here: ticket `4070f23d` owns it ([contract owners](overview.md#one-owner-per-contract)) | — |
| The projects skill, and its `toolSetHash` | `api/src/mcp/skills/projects.ts` |
| Standard and docs | `docs/standards/paired-agents.md` ("The tools"), `docs/standards/ticket-activity.md` if the link tools change its list of callers |

**Deletes:** the ticket list in the board answer.

**Order inside P3:** `nessie_task_search` ships first. The ticket list leaves
`nessie_board_get` only after MC-F2 to F4 pass: filter parity, stable
admission with hidden candidates in the scan budget, and a credential-bound
cursor. Typo matching is not P3's; it is step 2's.

**Check that fails if it returns:** the board answer has no `tasks` key and
stays under its ceiling on the 400-ticket fixture; the filter parity test
against `TicketSearchFilters`; hidden-row fixtures (MC-H1 to H3).

**Verify by use:** MC-J1b, then SK-J2.

## P4 — Find documents (M)

| Work | Kind | Where |
| --- | --- | --- |
| `nessie_doc_search` | Doorway | `api/src/mcp/tools/documents.ts`, the search behind `api/src/routes/knowledge-page-reads.ts:72` |
| `nessie_doc_list` returns summaries | Sweep | `api/src/mcp/tools/documents.ts:158-183`, the projection behind `knowledge-page-reads.ts:70` |
| `nessie_doc_versions`; `versionId` on `nessie_doc_get` | Doorway | `knowledge-page-reads.ts:180-192` |
| Paging limits: list 100 per page (at most 200), versions 50 per page newest first; a 1,000-page fixture space; MC-J2 | — | [refactor.md](refactor.md#g4-g5-g6--find-documents-and-their-history-p4) |
| The documents skill; `documents.history` drafted for P6 | — | `api/src/mcp/skills/` |

**Deletes:** the full-page objects in the list answer.

**Check that fails if it returns:** the list ceiling on the 80-page fixture;
version visibility for Pam and Sam equal to the route (MC-F6); MC-H1.

## P5 — Small truths (S)

| Work | Where |
| --- | --- |
| `effectForInput` on the two table write tools | `api/src/mcp/tools/tables.ts:105`, `:125` |
| Distinct descriptions for the two CRM pairs; the uniqueness test | `api/src/mcp/tools/clients-crm.ts:150-156`, `:226-232` |
| Runner input errors as structured results | `api/src/mcp/server.ts:256-260`, `api/test/mcp-error-mapping.test.ts` |

**Deletes:** the blanket `delete` on table writes; the shared descriptions;
the protocol-error path for bad arguments.

**Check:** MC-V1 to V4.

## P6 — Workflow skills (M, one pilot)

One pilot, then a decision. The other twelve in
[the catalogue](skills.md#granularity-and-the-catalogue) are candidates, not
commitments. Each author traces the sequence in the code first; report 3's
sequences are leads.

**One measured workflow first:** `projects.ticket-context`, against its
length-matched placebo (arm A2) on both lanes. It sits on the find-and-read
path the ontology evals already have fixtures for. Nothing else in P6 starts
until its result is recorded. If it passes, `clients-people.contact-import`
and `finance.invoice` follow, one at a time, each with its own placebo. If
it fails, P6 stops and the section skills stay in their minimum form.

**Gate, per skill:** [evals.md](evals.md#gates), P6 row. A skill that fails
does not ship.

**Deletes:** nothing. A workflow skill is additive; that is why it is gated
and capped at three per section.

## P7 — The recorded run (request)

A0, A1, A2, A3 on both lanes, per [evals.md](evals.md). Reported as a Nessie
document linked from the epic, with fixed and broken lists first.

## P8 — Steps that wait for the ontology plan

| Step | Waits for | Work | Kind |
| --- | --- | --- | --- |
| P8a | Step 1 (linked tickets on a document) | `tickets` on `nessie_doc_get`, from step 1's reverse read, in step 1's PR or the next | Doorway |
| P8b | Step 2 (search sweep) | `nessie_channels_search` over the new service. `things[].kind` typed as `ObjectKind`; labels and "Connections" lines for those kinds generated from the kind record and link types; D12. `nessie_task_search` and `nessie_doc_search` are re-pointed inside step 2 itself, as callers of the functions it changes | Sweep of the hand-written lines the record can now generate |
| P8c | Step 5 (verb sweep), per area | Skill parameter names follow the area's alias table; the MCP tool gains a declared scope checked before `run` | Part of that area's sweep |
| — | Step 4 (agent reads) | Nothing to build. Step 4's candidates are `related` and `open`; `find` stays cut, so the MCP searches are never its targets. If `related` or `open` ships to MCP, it deletes the named reads it replaces (comment list, attachment list, ticket and page reads) in that PR, and the skills change with it |

Only about five of seventeen sections have kinds in step 2's union
(projects, documents, channels-inbox, mail, clients-people for CRM records).
The other skills keep written "Things" lines. No kind is added to
`ObjectKind` to feed a skill.

## P9 — Not part of this decision

Listed so they are not lost. Each is decided after P7, on its own evidence.

| Step | Trigger | Work |
| --- | --- | --- |
| `skill://` resources and `skills/list` (SEP-2640) | SK-Q1 and Q3 passed, and SK-J3 works in a current Claude Code | The same `renderSkill` output with `name` and `description` frontmatter; declare the extension. No new text |
| The `projects` category guide for built-in agents | SK results positive, and the ticket verb sweep has given both surfaces' names for the steps | Move the skill type to `packages/schemas`; render the category's guide from the skill; delete that `operatingGuide`; a test fails if a category has both. A real conversation with an affected agent recorded in the PR |

## Changes to the ontology plan

This design fits the plan's rule and cut list. It changes or adds five
things, each small.

| # | Change | Why |
| --- | --- | --- |
| 1 | **Named MCP reads before step 2.** `nessie_task_search`, `nessie_doc_search`, `nessie_doc_versions` | Step 4's rule is about a *generic* read beside per-kind reads. These are per-kind reads at parity with built-ins and routes that exist, over the same functions. The plan itself records the parity gaps "running both ways". Waiting for an L-sized sweep would leave a paired agent unable to find a ticket meanwhile |
| 2 | **One more caller in step 2's list.** The MCP searches call the functions step 2 re-points | So the sweep's "one search" check counts them |
| 3 | **The version list comes forward** from step 4 to P4, for MCP only | The route exists; the plan already ships it "whatever the outcome" |
| 4 | **Skills are a new step family**, not in the plan's seven | They are on demand and replace the summaries, so they are neither the cut "always-loaded registry map" nor a registry. They do not add kinds, a property vocabulary or action discovery by object: a "Things" line is hand-written text that a test checks, about one section |
| 5 | **Two new evaluation areas**, `MC` and `SK`, with two new type letters | [evals.md](evals.md) |

Where the plan is right and this design defers to it: no generic `find`,
`open` or `related` on MCP; no kinds added for skills; message search waits
for the sweep; the declared scope gate goes area by area in step 5; a
built-in guide is swept whole or not touched.

One place to argue. The plan's line "names and descriptions stay … a public
tool contract" protects saved clients. M3 and M4 break two result shapes on
purpose. A 1.24 MB answer and a 73 KB index are contracts nobody can use
inline, the names stay, old arguments keep parsing, and each changed answer
says where the data moved. If Ondřej would rather not break them, the
fallback is new arguments with the old defaults, which is the side-by-side
shape the plan warns against.

## Risks

| Risk | Mitigation |
| --- | --- |
| A saved client depends on a changed shape | The breaking list in [refactor.md](refactor.md#breaking-changes-in-one-place); version `2.0.0`; MC-J3 |
| Skills are right by name and wrong in substance | P6's gate per skill; SK-J sessions in real clients; D9 forces a re-read on change |
| A skill's hash is bumped without reading | Accepted and stated. SK-Q5 is the backstop |
| Seventeen skills written in a hurry | The minimum form in P2; no model-written skill without a code trace |
| Skills hurt a small model | SK-S2, SK-S3 and the placebo arm; one skill at a time; the fall-back in [evals.md](evals.md#gates) |
| The skill set grows into a second documentation site | Caps in D8: 2,600 characters, three workflows per section, forty in all |
| An extra discovery call per task | `section_get {section}` already was that call; the skill rides in it. `nessie_skill_get` returns schemas with the skill, so a workflow costs one read, not two |
| Two guides for one area once built-ins are involved | M6: a category is swept whole, with a test that it cannot have both |
| Prompt-cache churn | `tools/list` changes once; skills are tool results, not prefix |

## Open questions

1. How ChatGPT and Codex present server instructions to the model. Not
   documented. The design does not depend on it: `nessie_skill_get` in
   `tools/list` and the skill inside `section_get` are both reachable from
   tools alone.
2. Whether the page diff can be shared without moving code (P4).
3. The source of `environmentId` for coding-session operations (G13).
4. The real tool count per section (MC-B4). Sizes in this plan use the
   probe's figures.
