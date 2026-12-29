import type { EntityLinkType, ObjectKind } from '@nessie/schemas'
import type { AgentAccessScope } from '@prisma/client'

/**
 * A section skill: short, model-facing reference for one tool section, kept
 * beside the code it describes and checked against the registry by
 * `api/test/mcp-skills.test.ts`.
 *
 * Backticks are reserved. A backticked word is a scope, or an input parameter
 * of a tool named in the same line (of any tool in the section where the line
 * names none). Tool names are written bare. A result field is described in
 * words. A skill never states a count of tools, sections or skills, never
 * speaks about the viewer and never carries a URL: the same bytes go to every
 * connection.
 */

export const DOMAIN_IDS = [
  'projects', 'documents', 'tables', 'mail', 'channels', 'calendar',
  'clients', 'finance', 'agents', 'approvals', 'coding-sessions', 'workspace',
] as const

export type DomainId = typeof DOMAIN_IDS[number]

export const SECTION_IDS = [
  'projects', 'code-reviews',
  'documents', 'spreadsheets',
  'tables',
  'mail',
  'channels-inbox',
  'calendar',
  'clients-inbox', 'clients-outbox', 'clients-contacts', 'clients-crm', 'clients-imports',
  'clients-followups', 'clients-outreach', 'clients-newsletters', 'clients-forms',
  'clients-channels', 'clients-phone', 'clients-signatures',
  'finance-cash', 'finance-billing', 'finance-payables', 'finance-ledger', 'finance-reports',
  'agents', 'approvals',
  'coding-sessions', 'dev-work', 'computers', 'builds',
  'website', 'team',
] as const

export type SectionId = typeof SECTION_IDS[number]

/** One step of a workflow skill, and whose step it is. */
export type SkillStep = { by: 'agent' | 'person'; text: string }

/**
 * One "Things" line: either free text (for concepts outside `ObjectKind`), or a
 * kind in `ObjectKind` whose label is generated from `KINDS` (P8b / D12).
 */
export type SkillThingLine = string | {
  kind: ObjectKind
  text: string
}

/**
 * One "Connections" line: either written text, or a declared `EntityLinkType`
 * whose endpoints are generated from `KINDS` and checked against `ENTITY_LINK_TYPES` (P8b / D12).
 */
export type SkillLinkLine = string | {
  link: EntityLinkType
  direction?: 'forward' | 'inverse'
  via?: string
}

export type SectionSkill = {
  /** The section id for a section skill; `<section>.<workflow>` for a workflow skill. */
  id: string
  /** The owning section. */
  section: SectionId
  /** At most 60 characters. A section skill's title is its section's title. */
  title: string
  /** At most 110 characters: the catalogue line and the instructions line. */
  when: string
  /** What the section's tools ask for: the read tools' scopes, and the writing and deleting tools'. */
  scopes: { read: AgentAccessScope[]; change: AgentAccessScope[] }
  /** At most 8 lines: a thing, its id parameter in backticks, `←`, the tools that give the id. */
  things: SkillThingLine[]
  /** At most 6 lines on how things connect. */
  links?: SkillLinkLine[]
  /** At most 8 steps, in the order they are taken, and whose each one is. */
  steps?: SkillStep[]
  /** At most 5 lines: authority, the person's own steps, irreversible effects. */
  rules: string[]
  /** At most 3 neighbouring sections and what to look for there. */
  elsewhere: { section: SectionId; for: string }[]
  /**
   * A hash of what the skill describes: a section skill's section tool names,
   * a workflow skill's named tools with their effects and parameters. The
   * skills test fails with the new value when the tools change, so the skill
   * is read again before the hash is updated.
   */
  toolSetHash: string
  /**
   * Only on an evaluation placebo (docs/plans/2026-12-10-mcp-sections-and-skills/evals.md,
   * arm A3): the skill it stands in for. A placebo's text names no tool on
   * purpose, so the schemas beside it, and the tools it is re-read against,
   * are that skill's.
   */
  standsInFor?: SectionSkill
}
