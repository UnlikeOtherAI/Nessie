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

export const SECTION_IDS = [
  'projects', 'documents', 'tables', 'agents', 'calendar', 'coding-sessions', 'finance', 'website', 'mail',
  'channels-inbox', 'clients-inbox', 'clients-outbox', 'clients-people', 'clients-campaigns', 'clients-channels',
  'clients-phone', 'team',
] as const

export type SectionId = typeof SECTION_IDS[number]

/** One step of a workflow skill, and whose step it is. */
export type SkillStep = { by: 'agent' | 'person'; text: string }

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
  things: string[]
  /** At most 6 lines on how things connect. Added only once a workflow pilot has shown it helps. */
  links?: string[]
  /** At most 8 steps. Added only once a workflow pilot has shown it helps. */
  steps?: SkillStep[]
  /** At most 5 lines: authority, the person's own steps, irreversible effects. */
  rules: string[]
  /** At most 3 neighbouring sections and what to look for there. */
  elsewhere: { section: SectionId; for: string }[]
  /**
   * A hash of what the skill describes: for a section skill, its section's
   * tool names. The skills test fails with the new value when the tools
   * change, so the skill is read again before the hash is updated.
   */
  toolSetHash: string
}
