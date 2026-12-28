import type { AgentAccessScope } from '@prisma/client'

import { renderSkill } from './skills/render.js'
import type { DomainId, SectionSkill } from './skills/skill.js'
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

export type ToolDomainDescriptor = {
  id: DomainId
  title: string
  when: string
}

export const TOOL_DOMAINS: readonly ToolDomainDescriptor[] = [
  { id: 'projects', title: 'Projects', when: 'Projects, boards, tickets, checklists, evals, labels, types and code reviews.' },
  { id: 'documents', title: 'Documents', when: 'Knowledge spaces, documents, files, wireframes, sharing and spreadsheets.' },
  { id: 'tables', title: 'Tables', when: 'Team databases: schemas, queries, rows, saved views and CSV/Excel transfer.' },
  { id: 'mail', title: 'Mail', when: 'Connected personal and shared mailboxes: search, threads, drafts and send.' },
  { id: 'channels', title: 'Channels', when: 'Team Channels inbox: unreads, rooms, direct messages, threads and search.' },
  { id: 'calendar', title: 'Calendar', when: 'Team availability, working hours, time off, meetings, Nessie calendars, shifts, crews and journeys.' },
  { id: 'clients', title: 'Clients', when: 'Customer inbox, outbox, contacts, CRM, imports, follow-ups, outreach, newsletters, forms, channels, phone and signatures.' },
  { id: 'finance', title: 'Finance', when: 'Cash book, invoicing, receivables, supplier payables, general ledger and reports.' },
  { id: 'approvals', title: 'Approvals', when: 'Review and decide requests and agent instruction drafts.' },
  { id: 'agents', title: 'Agents', when: 'Team agents: settings, access, computers, skills, memory, rooms, triggers, sub-agents and templates.' },
  { id: 'coding-sessions', title: 'Coding sessions', when: 'T3 coding sessions on every computer (list, read, start, message, answer, stop), source imports and builds.' },
  { id: 'workspace', title: 'Workspace', when: 'Hosted website browser control and team avatar.' },
]

/** A section's tools as names, titles and effects. */
export const toolIndex = (tools: readonly Pick<McpToolDefinition, 'name' | 'title' | 'effect'>[]) =>
  tools.map(({ name, title, effect }) => ({ name, title, effect }))

/** Where the input schemas went when a section's answer stopped carrying them. */
export const SCHEMAS_BY_NAME = 'Input schemas: nessie_tool_section_get with tools set to the names you need.'

export const domainNotFound = (domain: string) => ({
  code: 'MCP_TOOL_DOMAIN_NOT_FOUND',
  domain,
  error: 'That domain is unavailable. Use a domain id from nessie_tool_section_list.',
})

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
 * Top-level domains present in the active registry, with their sub-section ids
 * and any scopes this credential lacks across those sub-sections.
 */
export const domainCatalogue = (sections: readonly ToolSection[], held: readonly AgentAccessScope[]) => {
  const byDomain = new Map<DomainId, ToolSection[]>()
  for (const section of sections) {
    byDomain.set(section.domain, [...(byDomain.get(section.domain) ?? []), section])
  }
  return TOOL_DOMAINS.flatMap(({ id, title, when }) => {
    const members = byDomain.get(id)
    if (!members?.length) return []
    const needed = [...new Set(members.flatMap(({ skill }) => [...skill.scopes.read, ...skill.scopes.change]))]
    return [{
      id,
      title,
      when,
      sections: members.map(section => section.id),
      missingScopes: needed.filter(scope => !held.includes(scope)),
    }]
  })
}

/**
 * The section list: what each section is for (its skill's `when`; the section
 * id is that skill's id), its owning domain, the scopes its tools ask for,
 * which of those this credential lacks, and its workflow skills.
 */
export const sectionCatalogue = (
  sections: readonly ToolSection[],
  held: readonly AgentAccessScope[],
  domain?: DomainId,
) =>
  sections
    .filter(section => domain === undefined || section.domain === domain)
    .map(({ id, domain: sectionDomain, title, skill, workflows }) => {
      const scopes = [...new Set([...skill.scopes.read, ...skill.scopes.change])]
      return {
        id,
        domain: sectionDomain,
        title,
        when: skill.when,
        scopes: skill.scopes,
        missingScopes: scopes.filter(scope => !held.includes(scope)),
        skills: workflows.map(catalogueEntry),
      }
    })

const tokenize = (text: string): string[] =>
  [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(token => token.length >= 2))]

const scoreText = (haystack: string, tokens: readonly string[], weight: number): number => {
  const lower = haystack.toLowerCase()
  let score = 0
  for (const token of tokens) {
    if (lower.includes(token)) score += weight
  }
  return score
}

/**
 * Keyword lookup across sections and tools without returning schemas.
 * Lets a client jump directly to the owning section and exact tool names
 * instead of loading unrelated sections.
 */
export const searchCatalogue = (
  sections: readonly ToolSection[],
  query: string,
  held: readonly AgentAccessScope[],
) => {
  const tokens = tokenize(query)
  if (!tokens.length) return { query, sections: [], tools: [] }

  const matchedSections = sections
    .map(section => {
      const score = scoreText(section.id, tokens, 6)
        + scoreText(section.title, tokens, 4)
        + scoreText(section.skill.when, tokens, 2)
      return { section, score }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ section: { id, domain, title, skill } }) => {
      const scopes = [...new Set([...skill.scopes.read, ...skill.scopes.change])]
      return {
        id,
        domain,
        title,
        when: skill.when,
        missingScopes: scopes.filter(scope => !held.includes(scope)),
      }
    })

  const matchedTools = sections
    .flatMap(section => section.tools.map(tool => {
      const score = scoreText(tool.name, tokens, 6)
        + scoreText(tool.title, tokens, 4)
        + scoreText(tool.description, tokens, 1)
        + scoreText(section.id, tokens, 1)
      return { section: section.id, domain: section.domain, tool, score }
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .slice(0, 15)
    .map(({ section, domain, tool: { name, title, effect } }) => ({
      section,
      domain,
      name,
      title,
      effect,
    }))

  return { query, sections: matchedSections, tools: matchedTools, schemas: SCHEMAS_BY_NAME }
}

/** One section's answer: its domain, skill, tool index and workflow skills. */
export const sectionAnswer = (section: ToolSection, sections: readonly ToolSection[]) => ({
  section: section.id,
  domain: section.domain,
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
 * The handshake instructions: how to call, one compact line per top-level
 * domain naming its sub-section ids, then teams and authority. A section added,
 * renamed or switched off changes them without a hand edit.
 */
export const discoveryInstructions = (sections: readonly ToolSection[], multiTeam: boolean): string => {
  const byDomain = new Map<DomainId, ToolSection[]>()
  for (const section of sections) {
    byDomain.set(section.domain, [...(byDomain.get(section.domain) ?? []), section])
  }
  const domainLines = TOOL_DOMAINS.flatMap(({ id, when }) => {
    const members = byDomain.get(id)
    if (!members?.length) return []
    const ids = members.map(section => section.id)
    if (ids.length === 1 && ids[0] === id) return [`${id} — ${when}`]
    return [`${id} [${ids.join(', ')}] — ${when}`]
  })
  return [
    'Nessie is a team workspace. Tools are organized by domain [section ids]:',
    ...domainLines,
    'Start with nessie_tool_section_get {section} for one section’s skill and tool names, or '
      + 'nessie_tool_section_list {domain} / {query} to find the right section or tool first. '
      + 'Call nessie_tool_section_get {tools:[names]} for input schemas.',
    'nessie_skill_get {skill} reads a section or workflow skill with the schemas of the tools it names. '
      + 'nessie_tool_section_list {} lists domains, sections, workflow skills and missing scopes.',
    'Run a tool via nessie_tool_run_read, _write or _delete, matching its effect.',
    'Use nessie_team_list for connected teams and nessie_team_target for a team endpoint.'
      + (multiTeam ? ' Pass teamId beside name and arguments on every runner call.' : ''),
    'Tools run with the person’s access and granted scopes. Consent, passwords, payment and approvals remain the person’s.',
  ].join('\n')
}
