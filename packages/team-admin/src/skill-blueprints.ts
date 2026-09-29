import { BUILTIN_TOOL_IDS } from '@nessie/runtime'
import { TOOL_CATEGORIES } from '@nessie/schemas'

/**
 * Curated skills are blueprints in code, one row per organisation, the
 * global-agent pattern (docs/standards/skills.md → "The model"). A blueprint
 * added here appears in every organisation's directory on its next read,
 * read-only ("Provided by Nessie"), without a migration. The first is
 * "Check against the rules", which teaches an agent when to reach for
 * `rule_check` (docs/standards/rule-checks.md).
 */

export type SkillBlueprint = {
  /** Unique across blueprints; the row's `curatedSlug`, and its `slug` unless a custom skill took it first. */
  slug: string
  name: string
  description: string
  instructions: string
  /** Operation ids or `group:<category>` entries, in priority order; every id must exist in this build. */
  toolIds: readonly string[]
  rules: readonly string[]
  references?: readonly { name: string; body: string }[]
}

/**
 * "Check against the rules" (docs/standards/rule-checks.md): the file and the
 * blueprint are one thing. It tells the agent when to reach for `rule_check`
 * and what a verdict is not; the agent judges, the code reads none of it.
 */
export const CHECK_AGAINST_THE_RULES_SLUG = 'check-against-the-rules'

export const CHECK_AGAINST_THE_RULES_BLUEPRINT: SkillBlueprint = {
  slug: CHECK_AGAINST_THE_RULES_SLUG,
  name: 'Check against the rules',
  description: 'Check a draft, a document, a ticket’s result, a diff or an email draft against written rules '
    + 'before finishing it — acceptance criteria, writing rules, coding standards, a room’s rules. Use when the '
    + 'work must meet rules someone wrote down, or when asked whether something breaks them.',
  instructions: `# Check against the rules

You have \`rule_check\`. It takes resources and rules and answers, per rule,
whether the resource breaks it, how sure it is, and where. It does not fix
anything and it does not decide anything: you do.

## When to check
Check before you hand something over, when what you hand over must meet rules
somebody wrote: a ticket's acceptance criteria, a document's writing rules, a
team's coding standards, a brief's deliverables, a room's rules. Check when a
person asks whether something breaks the rules. Do not check chat replies,
questions, or work that has no written rules.

## Gather the rules
In this order, take what applies and name the source in your answer: rules the
person gave you in this conversation; the ticket's Detail and checklist (give
\`rule_check\` its \`ticketId\`); the room's rules and your own instructions; a
Documents page the project keeps for this kind of work (read it with
\`kb_page_read\`, give \`rule_check\` its \`pageId\`); the rules of a skill you are
following. Give each rule as one sentence that can be broken or kept. Split a
paragraph into its sentences. Leave out advice that cannot be broken. If there
are more than sixty rules, check the ones that matter for this work and say
which you left out.

## Run the check
Call \`rule_check\` with the resource and the rules. Ask for what you produced,
not for what you read. One call per thing you are handing over.

## Read the verdicts
- **breaks** — treat as broken. Fix it, or explain why the rule does not apply here. Quote the evidence excerpt.
- **unsure** — read the evidence yourself and decide. Say the check was unsure.
- **keeps** — say nothing about it unless asked.
- **unavailable** — the check could not run. Say so; do not claim the work was checked.

## Fix and recheck
After fixing, check again — the same resource, the same rules. Stop after three
rounds on one resource; if a rule still breaks, say which and why you could
not fix it.

## What to say
Lead with the result. One line per broken rule you fixed, one per rule you
left broken and why, the count you kept. Name the rule sources. Never say
"passed the check" when a rule is unsure or the check was unavailable.

## What the check is not
It is not approval. It does not send, publish, move a ticket, close a job or
grant anything; those decisions stay with the people and gates that own them.
It never replaces a review someone asked for.`,
  toolIds: ['rule_check', 'kb_page_read', 'ticket_read', 'ticket_checklist_read'],
  rules: [
    'Never mark work finished while a rule check reports a broken rule you did not fix or explain.',
    'Never present a rule check’s verdict as approval, permission or a decision someone else owns.',
  ],
}

const BLUEPRINTS: readonly SkillBlueprint[] = [CHECK_AGAINST_THE_RULES_BLUEPRINT]

export const listSkillBlueprints = (): readonly SkillBlueprint[] => BLUEPRINTS

export const getSkillBlueprint = (slug: string): SkillBlueprint | undefined =>
  BLUEPRINTS.find((blueprint) => blueprint.slug === slug)

/** A custom skill may not take a blueprint's slug: the curated row owns it. */
export const isReservedSkillSlug = (slug: string): boolean => getSkillBlueprint(slug) !== undefined

const GROUP_PREFIX = 'group:'

/**
 * The tool ids a skill may ask for in this installation: every builtin, and
 * every catalog category as `group:<id>`. A connector's operations are
 * projected per organisation and are not known here.
 */
export const isKnownSkillToolId = (toolId: string): boolean =>
  toolId.startsWith(GROUP_PREFIX)
    ? TOOL_CATEGORIES.some((category) => category.id === toolId.slice(GROUP_PREFIX.length))
    : BUILTIN_TOOL_IDS.has(toolId)
