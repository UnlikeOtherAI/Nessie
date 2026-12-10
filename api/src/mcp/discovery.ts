import type { AgentAccessScope } from '@prisma/client'

import { renderSkill } from './skills/render.js'
import type { SectionSkill } from './skills/skill.js'
import type { ToolSection } from './tool-sections.js'
import type { McpToolDefinition } from './tool-context.js'

/**
 * What a connected program learns before it runs a tool, built from the
 * section registry alone.
 *
 * Nothing here reads the connection's data, so every credential of the same
 * build gets the same instructions, index and skills, which keeps a client's
 * cached prefix stable. The one per-credential fact, the scopes a section
 * needs that this credential lacks, is in the section list beside the
 * catalogue and never inside a skill. The index never carries schemas: those
 * come one tool at a time from `nessie_tool_section_get {tools}` or with a
 * workflow skill from `nessie_skill_get`.
 */

/** A section's tools as names, titles and effects. */
export const toolIndex = (tools: readonly Pick<McpToolDefinition, 'name' | 'title' | 'effect'>[]) =>
  tools.map(({ name, title, effect }) => ({ name, title, effect }))

/** Where the input schemas went when a section's answer stopped carrying them. */
export const SCHEMAS_BY_NAME = 'Input schemas: nessie_tool_section_get with tools set to the names you need.'

export const sectionNotFound = (section: string) => ({
  code: 'MCP_TOOL_SECTION_NOT_FOUND',
  section,
  error: 'That section is unavailable. Use a section id from nessie_tool_section_list.',
})

export const skillNotFound = (skill: string) => ({
  code: 'MCP_SKILL_NOT_FOUND',
  skill,
  error: 'That skill is unavailable. Use a section id or a skill id from nessie_tool_section_list.',
})

const catalogueEntry = ({ id, title, when }: SectionSkill) => ({ id, title, when })

/**
 * The section list: what each section is for (its skill's `when`; the section
 * id is that skill's id), the scopes its tools ask for, which of those this
 * credential lacks, and its workflow skills.
 */
export const sectionCatalogue = (sections: readonly ToolSection[], held: readonly AgentAccessScope[]) =>
  sections.map(({ id, title, skill, workflows }) => {
    const scopes = [...new Set([...skill.scopes.read, ...skill.scopes.change])]
    return {
      id, title, when: skill.when, scopes: skill.scopes,
      missingScopes: scopes.filter(scope => !held.includes(scope)),
      skills: workflows.map(catalogueEntry),
    }
  })

/** One section's answer: its skill, its tool index and its workflow skills. */
export const sectionAnswer = (section: ToolSection, sections: readonly ToolSection[]) => ({
  section: section.id,
  skill: renderSkill(section.skill, sections),
  tools: toolIndex(section.tools),
  workflows: section.workflows.map(catalogueEntry),
  schemas: SCHEMAS_BY_NAME,
})

export const findSkill = (sections: readonly ToolSection[], id: string) =>
  sections.flatMap(section => [section.skill, ...section.workflows]).find(skill => skill.id === id)

/** The tool names a skill's text mentions, in order, once each. */
export const skillToolNames = (markdown: string) =>
  [...new Set(markdown.match(/nessie_[A-Za-z0-9_]*[A-Za-z0-9]/g) ?? [])]

/**
 * The handshake instructions: how to call, one line per section from its
 * skill, then teams and authority. A section added, renamed or switched off
 * changes them without a hand edit.
 */
export const discoveryInstructions = (sections: readonly ToolSection[], multiTeam: boolean): string => [
  'Nessie is a team workspace. Its tools are grouped in sections:',
  ...sections.map(({ id, skill }) => `${id} — ${skill.when}`),
  'Start with nessie_tool_section_get {section}: it returns that section’s skill (its things, where their ids come '
  + 'from, its rules) and its tool names. With {tools:[names]} it returns their input schemas.',
  'nessie_skill_get {skill} reads a skill, by section id or workflow skill id, with the schemas of the tools it '
  + 'names. nessie_tool_section_list lists the workflow skills and the scopes this connection lacks.',
  'Run a tool by passing its name and arguments to nessie_tool_run_read, _write or _delete, by its effect.',
  'Use nessie_team_list to find connected teams and nessie_team_target for a team endpoint.'
  + (multiTeam ? ' Pass teamId alongside name and arguments on every runner call.' : ''),
  'Tools run with the person’s access and the scopes they granted. Some steps are the person’s alone, such as '
  + 'consent, passwords, payment and approvals; each skill names them.',
].join('\n')
