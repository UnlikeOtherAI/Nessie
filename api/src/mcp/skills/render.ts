import type { AgentAccessScope } from '@prisma/client'
import { KINDS, type ConfigurableTeamSection, type ObjectKind } from '@nessie/schemas'

import type { SectionId, SectionSkill, SkillLinkLine, SkillThingLine } from './skill.js'

/** What the renderer reads of the registry: nothing of a connection, a team or a viewer. */
export type SkillRegistrySection = {
  id: SectionId
  title: string
  access: ConfigurableTeamSection | null
}

/** The rail names a person sees for the team sections a tool section is gated by. */
const TEAM_SECTION_NAMES: Record<ConfigurableTeamSection, string> = {
  admin: 'Admin', comms: 'Clients', dev: 'Computers', finance: 'Finance', projects: 'Projects', search: 'Search',
}

/**
 * Exhaustive English labels for `ObjectKind` in MCP skills, bound to `KINDS`
 * so removing or adding a kind fails to compile until skills account for it.
 */
export const KIND_SKILL_LABELS = {
  agent: 'agent',
  app: 'app',
  board: 'board',
  channel: 'room or direct message',
  computer: 'computer',
  connection: 'connection',
  conversation: 'conversation',
  crm_record: 'CRM record',
  dashboard: 'dashboard',
  document: 'document',
  mail_message: 'agent mail message',
  mail_thread: 'mail thread',
  memory: 'memory',
  message: 'message',
  person: 'person',
  project: 'project',
  space: 'space',
  task_set: 'batch job',
  terminal: 'terminal',
  ticket: 'ticket',
  trigger: 'trigger',
} as const satisfies Record<keyof typeof KINDS, string>

export const formatSkillThing = (entry: SkillThingLine): string =>
  typeof entry === 'string' ? entry : `${KIND_SKILL_LABELS[entry.kind]} ${entry.text}`

export const formatSkillLink = (entry: SkillLinkLine): string => {
  if (typeof entry === 'string') return entry
  const [from, to]: readonly [ObjectKind, ObjectKind] = entry.direction === 'inverse'
    ? [entry.link.to, entry.link.from]
    : [entry.link.from, entry.link.to]
  const base = `${KIND_SKILL_LABELS[from]} → ${KIND_SKILL_LABELS[to]}`
  return entry.via ? `${base}: ${entry.via}` : base
}

const scopeList = (scopes: readonly AgentAccessScope[]) => scopes.map(scope => `\`${scope}\``).join(', ')

const scopeLine = ({ read, change }: SectionSkill['scopes']) => {
  const parts = [read.length ? `Reads: ${scopeList(read)}.` : '', change.length ? `Changes: ${scopeList(change)}.` : '']
    .filter(Boolean)
  return parts.length ? parts.join(' ') : 'Scopes: none.'
}

/**
 * A skill as compact Markdown. The title, the team section line and the scope
 * line are generated; the rest is the skill's own text. It takes the registry
 * and nothing else, so every connection of one build gets the same bytes.
 */
export const renderSkill = (skill: SectionSkill, registry: readonly SkillRegistrySection[]): string => {
  const section = registry.find(entry => entry.id === skill.section)
  if (!section) throw new Error(`The ${skill.id} skill names the section ${skill.section}, which is not registered`)
  const lines = [`# ${skill.title}`]
  if (skill.id !== skill.section) lines.push(`Section: ${section.title}.`)
  lines.push(`Use for: ${skill.when}`)
  lines.push((section.access ? `Needs the team's ${TEAM_SECTION_NAMES[section.access]} section. ` : '')
    + scopeLine(skill.scopes))
  const block = (heading: string, items: readonly string[]) => {
    if (items.length) lines.push('', `## ${heading}`, ...items)
  }
  block('Things (id ← where it comes from)', skill.things.map(line => `- ${formatSkillThing(line)}`))
  block('Connections', (skill.links ?? []).map(line => `- ${formatSkillLink(line)}`))
  block('Steps', (skill.steps ?? []).map((step, index) =>
    `${index + 1}. ${step.by === 'person' ? '**Person:** ' : ''}${step.text}`))
  block('Rules', skill.rules.map(line => `- ${line}`))
  block('Elsewhere', skill.elsewhere.flatMap(({ section: id, for: what }) => {
    const target = registry.find(entry => entry.id === id)
    return target ? [`- ${what}: ${target.title}.`] : []
  }))
  return lines.join('\n')
}

/**
 * The same `renderSkill` output wrapped with minimal `name` and `description`
 * YAML frontmatter for `skill://` MCP resources (SEP-2640 / MCP P9).
 */
export const renderSkillResource = (
  skill: SectionSkill,
  registry: readonly SkillRegistrySection[],
): string => [
  '---',
  `name: ${JSON.stringify(skill.id)}`,
  `description: ${JSON.stringify(skill.when)}`,
  '---',
  '',
  renderSkill(skill, registry),
].join('\n')
