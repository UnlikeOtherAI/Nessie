# The first curated skill: "Check against the rules"

The check tool (chapter 3) is a builtin any agent may hold. The skill is what
teaches an agent *when* to reach for it and *how* to act on what it says: how
to gather the rules, what to check, how to read a verdict, how many times to
fix and recheck, and what to tell the person. It ships in the repository as
the first curated skill (chapter 5), switched on by an organisation admin and
attached per agent. Its text is below in the `SKILL.md` form the import and
export use, so the file in `packages/team-admin/src/skill-blueprints.ts` and
the text here are one thing.

Two design choices behind the wording. First, the skill grants nothing: an
agent without `rule_check` in its tool policy reads these instructions and
cannot call the tool — the skill's `tools` list is a request to preload, never
a grant (chapter 5, "What a skill is"). Second, the instructions are written
for the model to follow, not for a person to read, so they are short,
imperative and gated on what the agent has (the terse-prompt rule the Personal
Assistant's tools follow, `docs/standards/personal-assistant-tools.md`).

## `SKILL.md`

```markdown
---
name: check-against-the-rules
description: >
  Check a draft, a document, a ticket's result, a diff or an email draft
  against written rules before finishing it — acceptance criteria, a
  project's writing rules, a team's coding standards, a room's rules. Use
  when the work must meet rules someone wrote down, or when asked whether
  something breaks them.
nessie:
  tools:
    - rule_check
    - kb_page_read
    - ticket_read
    - ticket_checklist_read
  rules:
    - Never mark work finished while a rule check reports a broken rule you
      did not fix or explain.
    - Never present a rule check's verdict as approval, permission or a
      decision someone else owns.
---

# Check against the rules

You have `rule_check`. It takes resources and rules and answers, per rule,
whether the resource breaks it, how sure it is, and where. It does not fix
anything and it does not decide anything: you do.

## When to check

Check before you hand something over, when what you hand over must meet rules
somebody wrote: a ticket's acceptance criteria, a document's writing rules, a
team's coding standards, a brief's deliverables, a room's rules. Check when a
person asks whether something breaks the rules. Do not check chat replies,
questions, or work that has no written rules.

## Gather the rules

Rules are text someone wrote. In this order, take what applies and name the
source in your answer:

1. Rules the person gave you in this conversation.
2. The ticket's Detail and checklist, when you are working a ticket: give
   `rule_check` its `ticketId` and it takes the Detail's list items and each
   checklist step as rules.
3. The room's rules and your own instructions, when they say how the work
   must be done.
4. A Documents page the project keeps for this kind of work (a style guide,
   a checklist, a standard). Read it first with `kb_page_read`; give
   `rule_check` its `pageId`.
5. The rules of a skill you are following.

Give each rule as one sentence that can be broken or kept. Split a paragraph
into its sentences. Leave out advice that cannot be broken ("consider",
"where useful"). If there are more than sixty rules, check the ones that
matter for this work and say which you left out.

## Run the check

Call `rule_check` with the resource — the page, the ticket, the diff, the
range, the draft, or the text itself — and the rules. Ask for what you
produced, not for what you read. One call per thing you are handing over.

## Read the verdicts

- **breaks** — treat as broken. Fix it, or explain in your answer why the
  rule does not apply here. Quote the evidence excerpt the tool gave.
- **unsure** — read the evidence yourself and decide. Say the check was
  unsure.
- **keeps** — say nothing about it unless asked.
- **unavailable** — the check could not run. Say so; do not claim the work
  was checked.

## Fix and recheck

After fixing, check again — the same resource, the same rules. Stop after
three rounds on one resource; if a rule still breaks, say which and why you
could not fix it. A recheck is not a way to wear the tool down.

## What to say

Lead with the result. One line per broken rule you fixed, one per rule you
left broken and why, the count you kept. Name the rule sources. Never say
"passed the check" when a rule is unsure or the check was unavailable; say
what the check said.

## What the check is not

It is not approval. It does not send, publish, move a ticket, close a job or
grant anything; those decisions stay with the people and gates that own them.
It never replaces a review someone asked for.
```

## Why these words

- **"Ask for what you produced, not for what you read."** The tool records
  every resource it reads in the run's consumed-source sink (chapter 3,
  "Disclosure"); checking a document the agent merely read would widen the
  reply's disclosure basis for nothing.
- **"One sentence that can be broken or kept."** Jev judges each rule as a
  two-option question (chapter 2, `checkEach`); a rule that is advice has
  no "breaks" side and returns noise. The tool splits list items and
  paragraphs structurally (chapter 3, "Rules"); the skill asks the model to do
  the semantic part — leaving out what is not a rule — which is the model's
  job, not code's (`AGENTS.md:162-175`).
- **"Stop after three rounds."** The tool refuses a fourth recheck of the
  same resource in one turn (chapter 3, "The fix-and-recheck loop"); the
  skill says it in words so the model plans for it instead of hitting it.
- **"unavailable — do not claim the work was checked."** On a
  personal-subscription or local-model run the tool answers `unavailable`
  without a request (chapter 2, "The lane"); the honest answer is what the
  completion judge expects (`packages/runtime/src/run-decisions.ts:116-127`
  counts a claim of work not done as unfinished).
- **The two `rules` in the frontmatter** are the skill's own rules, which the
  check tool can be given (`rules: { skillId }`, chapter 3) — so a run
  following this skill can be checked against it. They are also what the
  Designer shows when it proposes attaching the skill.

## Where a person sees it

- **Admin › Skills** lists it under Curated with its description and an
  on/off switch (chapter 5, "Admin surfaces").
- **An agent's page › Skills** shows it attached, with "Provided by Nessie"
  and a read-only view of the text above, as a global agent's page shows its
  blueprint (`docs/standards/global-agents.md:53-62`).
- **A run's thought process** shows "Following skill: Check against the
  rules" as its first line when the picker chose it or the model loaded it,
  then each `rule_check` call with its verdict counts (chapter 3, "What the
  person sees").
- **The Agent Designer's proposal card** lists it in the tool/app fold as a
  skill line, so a person accepting a designed agent sees which skills it
  will follow (chapter 5, "Proposed by the Agent Designer").

## Tests

- A blueprint round-trip: export the curated skill to `SKILL.md`, import it
  as a custom skill, and the parsed fields equal the blueprint's.
- The skill's `tools` list names only builtin ids that exist
  (`BUILTIN_TOOL_IDS`), asserted in the blueprint test so a renamed tool
  fails CI rather than a run.
- A mock-LLM scenario (`docs/mock-llm-harness.md`) where the scripted model,
  with the skill's text appended, calls `rule_check`, receives one `breaks`
  verdict, edits the page and calls again: the harness has no Jev, so the
  builtin's Jev lane is a test double that answers `breaks` then `keeps`, and
  the assertion is on the two calls and the final answer's wording.
