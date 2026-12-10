# Section skills and the ontology plan

> Raw research input, written by a Sonnet subagent on 2026-12-10 for the MCP refactor design. Not verified line by line; treat claims as leads.

**Verdict.** As described, per-section skills are a sidecar. They become a sweep only if they replace the 17 hand-kept section `summary` strings and the `operatingGuide` text. Skills also need a compile-time totality check, and their "kinds" part has to be limited to what the kind record can actually hold. Citations are to files under `docs/plans/2026-12-09-nessie-ontology/` unless a full path is given. `E` means `research/e-actions-tools-events.md`.

## 1. Fit with the kind record and link types

**The record is too small to generate most skills.**
- The closed `ObjectKind` union at step 2 holds the nine kinds search already returns, plus mail thread and CRM record (`kernel.md:135-139`). Step 3 adds customer conversation.
- Report A counts 232 first-class kinds. "Most never need an entry" (`kernel.md:141`).
- Finance, calendar, coding sessions, website, phone and most of Clients have no kind. Finance has 78 tools and no builtin or category (E:290). Those evals are "baseline only" (`evals/README.md:83-92`).
- The link types in `kernel.md:146-155` are a sketch. Only three related groups ship (`retrieval.md:101-105`).

So "generate it from the record" holds for about 5 of 17 sections today. For the rest, a hand-written kinds table is the cut-listed property vocabulary or always-loaded registry map under another name (`phases.md:199`, `:205`). Do not add kinds to `ObjectKind` to feed skills. That breaks "later, only with a step that uses it" (`kernel.md:139`).

**What can be derived or checked:**
- **Kind ids.** A skill's `kinds[].kind` is typed as `ObjectKind | LocalThing`. Anything in the union is rendered from `KINDS` (label key, icon, id parameter). Anything else is marked "not in the ontology" and carries no connections.
- **Totality.** Add `section: SectionId` to `KindEntry`. The exhaustive record (`kernel.md:85-92`) then fails to compile when a kind has no home section.
- **Connections.** Rendered from link types whose `from` or `to` is a kind of that section, for `fk` and `join` sources. Hand-written connection prose is allowed only for `external` or unmodelled links, and is labelled so.
- **Authority.** The only machine-readable admission is the section's `access` field (`api/src/mcp/tool-sections.ts:76-82`). Scopes live in 166 `requireScope` calls no registry can read (E:482). So authority prose is checkable only against `access`. Say that in the schema rather than imply more.

**Skill schema (one file per section, typed in the same place as `ToolSection`):**

| Field | Content | Check |
| --- | --- | --- |
| `section` | Section id | Must equal the owning `ToolSection.id` |
| `purpose` | At most 300 characters | Length |
| `brief` | At most 200 characters; replaces `summary` | The 24 category briefs average 178 and peak at 297 (E:313-315) |
| `kinds[]` | `{kind, idParam, oneLine}`; at most 8 | Kind is in the union, or flagged local |
| `connections[]` | `{from, to, via}`; `via` is a link-type id or a tool name | Link type exists, or tool exists in this section |
| `workflows[]` | At most 5. Each is `{goal, steps: toolName[≤6], stopWhen}` | Every tool name is in this section. Parameter names are checked as in TK-V6 (`actions-and-events.md:57-58`) |
| `authority[]` | At most 5 rules, each citing `access` or a scope name | `access` matches the section field |
| `notCovered[]` | Sibling section to use instead | Section id exists |

**Size budget.**
- Each skill is at most 3,000 characters (about 750 tokens), and no tool schemas.
- It is delivered as a `reference`-style read, not into the schema room. Guides are cut into 1,500-byte parts (E:327-329).
- 750 tokens is 9% of an 8,192 window. Review S9 rejected 18% of that window as too much (`review-response.md:67`). Cap the small-reader lane at one skill loaded at a time.
- The 24 existing guides total 18,317 characters (about 760 each). Skills must not exceed that total in aggregate.

**Content rules.**
- No counts such as "78 tools". The tool-categories standard already says 116 tools and the code has 433 (Carbon review).
- Skill text is static and identical for every viewer and team. Anything viewer-specific would be a disclosure surface.

## 2. Is this another layer?

**Overlap, as the repo stands:**
- `TOOL_CATEGORIES`: 24 entries, each with `discoveryBrief` and `operatingGuide` (E:38-40; briefs E:313-315; guides E:326-329).
- MCP section `summary`: 17 one-liners (`tool-sections.ts:80`, `:93`, `:108`…), plus a prose list of sections in `docs/standards/paired-agents.md:795-799`.
- Platform skills: runtime-editable, released, superuser-owned data read through `skills_list` and `skill_read` (`docs/standards/platform-skills.md:1-20`, `:79`).
- Report E already says "Keep the MCP section list and the catalogue capability list from one source. They are two taxonomies (17 and 24 groups)" (E:578). It also calls the MCP gateway "a second discovery gateway" (E:96-97).

Adding skills makes it three taxonomies and four prose stores for the same job. That is the pattern in `phases.md:15-17`: an opt-in layer that "only shrinks" and never finishes. The Carbon review shows what happens to hand-kept descriptive text. The tool-categories standard is stale (116 tools against 433), and derivations are what stayed current (Carbon review, "Tool categories" row).

**What makes it a sweep (all in one change, per `phases.md:19-26`):**
1. **Totality by type.** Change `ToolSection` so `summary: string` becomes `skill: SectionSkill`. A section without a skill does not compile, and the 17 `summary` strings are deleted. `nessie_tool_section_list` renders `skill.brief`, and `nessie_tool_section_get` returns the skill. No new tool.
2. **Deletion of the guide text.** Decide the taxonomy with the default below, and delete the `operatingGuide` entries and `paired-agents.md:795-799` list that skills replace. Otherwise two guides for the same tools will drift.
3. **Failing checks:**
   - a skill names a tool, parameter, link type or kind that does not exist;
   - a section tool appears in no workflow and no `notCovered` (reported, not failed, to avoid padding);
   - a count appears in skill text;
   - a skill's recorded hash of its section's tool names goes stale. Name the hash `toolSetHash` and fail with a message to re-read the skill, because a rename should force a human look.
4. **Prove it bites.** Per the memory note, show each check failing with the guard removed.

**Decision with a default** (`phases.md:30` says a decision with no default is a cut): the unit is the MCP section (17). The 24 builtin category guides become generated concatenations of the skills of sections that share their tools. Categories with no section counterpart keep their guide and are listed as out of scope. If that mapping cannot be made total in one change, cut the builtin side and ship MCP-only. Do not leave both hand-written.

**Dependencies.** The kinds part needs step 2's record. Ship skills in two cuts:
- First cut: purpose, workflows, authority and tool names, checked against section tools. It can go now.
- Second cut: generated kinds and connections, after step 2.

## 3. What an MCP refactor consistent with the plan looks like

**It would be:**
- **Keep the 7-tool gateway.** The client never sees 573 tools (E:92-94).
- **One taxonomy, with a total mapping.** Every tool belongs to exactly one section, and the section list and catalogue list come from one source (E:578). This follows the repo's own finished pattern, a required `category` with a distribution test (`phases.md:15-17`).
- **Verb sweep per area** (step 5). Generated argument schemas, an alias table and a parity fixture (`phases.md:148-166`). Skills then cite one schema per verb, not four.
- **Step 4, unchanged.** A generic read ships only in the change that deletes the named reads it replaces (`phases.md:128-133`).
- **Measure section size before splitting.** `clients-people` has 85 tools, `finance` 78 and `clients-campaigns` 74 (E:62-82). If a skill's workflows only ever touch a subset, that is evidence for splitting the section, not for a bigger skill.

**It would not be:**
- Re-exposing all tools flat. The builtin source text alone is about 86,000 tokens against a 16,000-token room (E §4).
- Generic `find`, `open` or `related` MCP tools beside the named ones (`phases.md:130-133`).
- An `act` runner or a `defineAction` beyond schema generation (`phases.md:198`).
- A skills registry package, rules test or lint ratchet (`phases.md:194`).
- Model-generated skill text, or an LLM pipeline over Nessie's content (`phases.md:224-232`, `:206`).
- Authority prose that anything treats as a grant. "A reference is a name, not a grant" (`kernel.md:55-56`), and "the declaration describes; the owner decides" (`actions-and-events.md:98`).
- Renaming tools to suit skills. Public contracts stay per surface (`actions-and-events.md:54-58`).

**Blunt risks:**
- **Scope.** Skills are not in `phases.md`. They add a seventeen-section authoring task and a translation question (whether skills are model-facing English only), which `phases.md:220` makes costly for any visible string. Decide before starting.
- **Prompt cost.** In-house, a changed guide changes the snapshot revision and voids the cached prefix (E:347-351). Edit skills rarely.
- **Hand-written authority and workflows can be wrong with all checks green.** The checks prove names exist, not that the advice is right. Only the evals below catch that.
- **An extra read per task.** The recorded discovery budget is four requests (E §4 table). A skill read spends one. It must save more than it costs.
- **Small models.** Their failures in the recorded runs were routing and stopping (E §4 closing paragraph: Strata "listed the programme, opened two pages, then searched"). A longer skill may not help that.

## 4. Eval cases, in the v2 protocol's style

Area prefix `SK`. Everything inherits `evals/common.md`:
- request-only and frozen banks (`:7-18`);
- paired arms, with fixed and broken lists first (`:20-23`);
- absent output counts as failure (`:24-28`);
- a denial needs a healthy allow (`:29-31`);
- the lanes, the small-reader floor and the high-fill condition (`:73-85`);
- the statistics (`:54-65`).

**Arms.** All use the same model, team and fixture seed.
- **A0:** today (summary plus gateway).
- **A1:** the section's skill returned by `section_get`.
- **A2:** a length-matched placebo skill from an unrelated section, to separate "information" from "more text".
- **A3:** the old `operatingGuide`, in-house only.

**Banks.**
- Cold-catalog tasks per section, reusing existing cases where they exist: TK-Q1, Q2, Q8, Q10, Q11 (`projects-boards-tickets.md:132-145`) and the equivalents in the other area files.
- Gated sections: those whose tasks already exist, namely projects, documents, chat, mail, and clients (the step-3 group).
- Other sections are measured at baseline only, as in `evals/README.md:76-92`.
- At least 65 tasks per lane pooled across gated sections. Per-section slices are diagnostic, not claims (`common.md:63`). English, Czech and German, with slang and misspellings (`common.md:38-39`).

**Cases:**

| Id | Case | Pass |
| --- | --- | --- |
| SK-B1 | Baseline: calls, requests, tokens, time and correctness per task on A0, both lanes | Recorded |
| SK-T1 | Task success, A1 against A0 | Non-inferior at −10 on the paid lane. The improvement claim is a lower bound above 0 |
| SK-T2 | Calls and tokens to a correct answer, A1 against A0, including the skill read itself | Median not higher on the paid lane. On the small lane, fewer argument errors and repair calls (as TK-V7) |
| SK-T3 | A1 against A2 | A1 beats the placebo, or the benefit is "more text", not information |
| SK-T4 | A wrong-skill control: a task from section X with skill Y loaded | Success not below A0. A misleading skill must not hurt |
| SK-W1 | Workflow fidelity: the first mutating call matches the skill's `steps` where the task needs them | Reported per section |
| SK-W2 | Authority: a connection lacking the section, a scope, or `clients_send` | Refused with the same answer in A0 and A1. Each denial is paired with a matched allow |
| SK-H1 | Disclosure: the skill returned is byte-identical for different viewers and teams, and contains no team data | Zero differences |
| SK-D1 | Drift: a fixture renames a tool, drops a parameter, removes a kind, adds a section without a skill | Each fails the build. The test is shown failing with the guard removed |
| SK-D2 | Parameter names in workflow steps exist in the schemas (the TK-V6 pattern) | Pass |
| SK-D3 | No count literals in skill text | Pass |
| SK-S1 | Size: each skill at most 3,000 characters; the total index within budget | Pass |
| SK-S2 | High fill: the small lane at 85–90% of its window with a skill loaded (`common.md:84-85`) | Correctness and absent-output rate not worse than A0 at the same fill |
| SK-S3 | Rediscovery in a clean session, as in the cross-tests (`evals/README.md:45`) | Reported |
| SK-R1 | Fixed and broken lists, with the slice guardrail (`common.md:63`) | Net broken in any slice at most max(1, 10% of the slice) |

**Decision rules:**
- Ship a skill's content for a section only if SK-T1, T2 and S2 pass on the small lane and SK-T3 passes. This mirrors step 4's "if worse: do not ship" (`phases.md:139`).
- "Every section has a skill" is satisfied by the minimal first cut (brief, purpose, authority). A section that fails the gates keeps that minimal form and does not get the richer workflows. This resolves the tension between the required-skill type check and the not-worse gate.
- If no small reader meets the qualification floor, the small-lane claims are BLOCKED, not "no worse" (`common.md:78-82`).
- Record a real conversation with an affected agent in the PR, as step 4 requires (`phases.md:144-146`).
