import {
  agentPackageLead,
  agentPackageProblems,
  type AgentPackage,
  type AgentPackageAgent,
  type AgentPackageLink,
  type AgentTemplateDetail,
  type AgentTemplateSummary,
} from '@nessie/schemas/agent-packages'

import type { TeamDiagramGraph } from '../../../lib/team-diagram'

/*
 * What the Agent templates screens decide without the server
 * (docs/standards/agent-templates.md): where a template's pages are, how its
 * state reads, and the package edits each screen sends as one whole package.
 * Pure, so every branch is a unit test.
 */

export const AGENT_TEMPLATES_PATH = '/admin/advanced/agent-templates'
export const agentTemplatePath = (key: string): string => `${AGENT_TEMPLATES_PATH}/${encodeURIComponent(key)}`
export const agentTemplateAgentPath = (key: string, memberId: string): string =>
  `${agentTemplatePath(key)}/agents/${encodeURIComponent(memberId)}`
/** The form that adds an agent to a template. */
export const newTemplateAgentPath = (key: string): string => `${agentTemplatePath(key)}/add-agent`

/** What a row or a page says about a template, as one of a closed set a translation names. */
export type AgentTemplateState =
  | 'shipped' // teams get the version that ships with Nessie, and nothing is waiting
  | 'published' // teams get a version published here, and nothing is waiting
  | 'changes' // teams get something, and there are changes they do not have
  | 'not_offered' // exists only here and has never been published

export const agentTemplateState = (
  template: Pick<AgentTemplateSummary, 'hasUnpublishedChanges' | 'live'>,
): AgentTemplateState => {
  if (template.live === 'none') return 'not_offered'
  if (template.hasUnpublishedChanges) return 'changes'
  return template.live === 'published' ? 'published' : 'shipped'
}

/** What stands between the working copy and Publish, in the order a person meets them. */
export type AgentTemplatePublishBlock =
  | 'nothing_to_publish'
  | 'not_checked'
  | 'checking'
  | 'check_found_problem'
  | 'check_unsure'
  | 'check_could_not_finish'
  | 'check_too_large'

export const agentTemplatePublishBlock = (
  detail: Pick<AgentTemplateDetail, 'check' | 'hasUnpublishedChanges' | 'revision'>,
): AgentTemplatePublishBlock | null => {
  if (detail.revision === 0 || !detail.hasUnpublishedChanges) return 'nothing_to_publish'
  switch (detail.check?.state) {
    case undefined: return 'not_checked'
    case 'pending':
    case 'checking': return 'checking'
    case 'clean': return null
    case 'blocked': return 'check_found_problem'
    case 'uncertain': return 'check_unsure'
    case 'oversized': return 'check_too_large'
    default: return 'check_could_not_finish'
  }
}

/** The findings of a settled check: every part that did not come back clean. */
export const agentTemplateFindings = (detail: Pick<AgentTemplateDetail, 'check'>) =>
  (detail.check?.units ?? []).filter((unit) => unit.state !== 'clean')

/** A package key or an agent id from a name a person typed: lower-case words joined by hyphens. */
export const slugFromName = (name: string, taken: ReadonlySet<string>, limit: number): string => {
  const base = name.normalize('NFKD').replace(/[̀-ͯ]/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').replace(/^[0-9-]+/u, '')
    .slice(0, limit).replace(/-+$/u, '') || 'agent'
  if (!taken.has(base)) return base
  for (let number = 2; number < 100; number += 1) {
    const candidate = `${base.slice(0, limit - String(number).length - 1)}-${number}`
    if (!taken.has(candidate)) return candidate
  }
  return base
}

/** The team as the shared chart draws it: each agent's name with its job under it. */
export const packageTeamDiagram = (pkg: AgentPackage, hrefOf?: (memberId: string) => string): TeamDiagramGraph => ({
  edges: pkg.team.map((link) => ({ from: link.from, to: link.to })),
  nodes: pkg.agents.map((agent) => ({
    caption: agent.role, id: agent.id, label: agent.name,
    ...(hrefOf ? { href: hrefOf(agent.id) } : {}),
  })),
})

/** The agents in reading order: the lead, then each level below it, as the chart lays them out. */
export const packageAgentsInOrder = (pkg: AgentPackage): AgentPackageAgent[] => {
  const ordered: AgentPackageAgent[] = []
  const seen = new Set<string>()
  const queue = [pkg.lead]
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (seen.has(id)) continue
    seen.add(id)
    const agent = pkg.agents.find((candidate) => candidate.id === id)
    if (agent) ordered.push(agent)
    queue.push(...pkg.team.filter((link) => link.from === id).map((link) => link.to))
  }
  // An agent nothing reaches is still shown, last, so it can be linked or removed.
  return [...ordered, ...pkg.agents.filter((agent) => !seen.has(agent.id))]
}

/** The links that hand work to one agent. */
export const linksTo = (pkg: AgentPackage, memberId: string): AgentPackageLink[] =>
  pkg.team.filter((link) => link.to === memberId)

/**
 * The package with one agent written and the links that hand it work
 * replaced. Used for a change and for a new agent alike; the lead has no
 * links to it.
 */
export const withPackageAgent = (
  pkg: AgentPackage,
  agent: AgentPackageAgent,
  handedWorkBy: ReadonlyArray<{ from: string; purpose: string }>,
): AgentPackage => {
  const exists = pkg.agents.some((candidate) => candidate.id === agent.id)
  return {
    ...pkg,
    agents: exists
      ? pkg.agents.map((candidate) => (candidate.id === agent.id ? agent : candidate))
      : [...pkg.agents, agent],
    team: agent.id === pkg.lead ? pkg.team : [
      ...pkg.team.filter((link) => link.to !== agent.id),
      ...handedWorkBy.map((link) => ({ from: link.from, purpose: link.purpose, to: agent.id })),
    ],
  }
}

/** The package without one agent, without its links, and without any agent only it led to. */
export const withoutPackageAgent = (pkg: AgentPackage, memberId: string): AgentPackage => {
  if (memberId === pkg.lead) return pkg
  const team = pkg.team.filter((link) => link.from !== memberId && link.to !== memberId)
  const reached = new Set<string>()
  const queue = [pkg.lead]
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (reached.has(id)) continue
    reached.add(id)
    queue.push(...team.filter((link) => link.from === id).map((link) => link.to))
  }
  return {
    ...pkg,
    agents: pkg.agents.filter((agent) => agent.id !== memberId && reached.has(agent.id)),
    team: team.filter((link) => reached.has(link.from) && reached.has(link.to)),
  }
}

/** The agents another agent could hand work to this one without making a loop: everyone not below it. */
export const possibleCoordinators = (pkg: AgentPackage, memberId: string): AgentPackageAgent[] => {
  const below = new Set<string>([memberId])
  const queue = [memberId]
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const link of pkg.team.filter((candidate) => candidate.from === id)) {
      if (!below.has(link.to)) {
        below.add(link.to)
        queue.push(link.to)
      }
    }
  }
  return pkg.agents.filter((agent) => !below.has(agent.id))
}

/** A package a person has not finished: what the server would refuse, said before it is sent. */
export const packageProblems = (pkg: AgentPackage): string[] => agentPackageProblems(pkg)

/** The texts a package carries, as the screens name them. */
export type AgentTemplateTextKind = 'instructions' | 'personality' | 'install' | 'afterImport' | 'document' | 'checklist'

/** One changed thing between what teams are offered and the working copy. */
export type AgentTemplateChange =
  | { kind: 'agent_added'; name: string }
  | { kind: 'agent_removed'; name: string }
  | {
    kind: 'text'
    /** Null for a note of the whole package. */
    agentName: string | null
    before: string
    after: string
    which: AgentTemplateTextKind
    /** A document's title or a checklist's name. */
    name?: string
  }
  | { kind: 'setting'; agentName: string | null; field: string; before: string; after: string }

const text = (value: unknown): string => {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ')
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

const checklistText = (checklist: NonNullable<AgentPackageAgent['checklists']>[number]): string => [
  checklist.description ?? '',
  ...checklist.steps.map((step) => `${step.title}\n${step.instructions}`),
].join('\n\n').trim()

/** What a checked path is: the text a finding is in, or the part of the package a verdict is about. */
export type CheckedPart =
  | { kind: AgentTemplateTextKind; agentId: string | null; name?: string }
  | { kind: 'team' | 'settings' | 'texts'; agentId: string | null }

export const checkedPart = (path: string, pkg: AgentPackage): CheckedPart | null => {
  if (path === 'INSTALL.md') return { agentId: null, kind: 'install' }
  if (path === 'IMPORT.md') return { agentId: null, kind: 'afterImport' }
  if (path === 'team' || path.startsWith('team/')) return { agentId: null, kind: 'team' }
  const match = /^agents\/([^/]+)\/(.+)$/u.exec(path)
  if (!match) return null
  const agentId = match[1] as string
  const rest = match[2] as string
  if (rest === 'AGENTS.md') return { agentId, kind: 'instructions' }
  if (rest === 'personality.md') return { agentId, kind: 'personality' }
  if (rest === 'settings') return { agentId, kind: 'settings' }
  if (/^texts-\d+$/u.test(rest)) return { agentId, kind: 'texts' }
  const agent = pkg.agents.find((candidate) => candidate.id === agentId)
  if (rest.startsWith('documents/')) {
    const documentPath = rest.slice('documents/'.length)
    return {
      agentId, kind: 'document',
      name: agent?.documents?.find((document) => document.path === documentPath)?.title ?? documentPath,
    }
  }
  return rest.startsWith('checklists/')
    ? { agentId, kind: 'checklist', name: rest.slice('checklists/'.length).replace(/\.md$/u, '') }
    : null
}

/** Every text of a package by the path the safety check names it with. */
export const checkedTextPaths = (pkg: AgentPackage): string[] => [
  ...(pkg.install ? ['INSTALL.md'] : []),
  ...(pkg.afterImport ? ['IMPORT.md'] : []),
  ...pkg.agents.flatMap((agent) => [
    `agents/${agent.id}/AGENTS.md`,
    `agents/${agent.id}/personality.md`,
    ...(agent.documents ?? []).map((document) => `agents/${agent.id}/documents/${document.path}`),
  ]),
]

/** Everything that differs, texts last so the short changes are read first. */
export const agentTemplateChanges = (live: AgentPackage | null, draft: AgentPackage): AgentTemplateChange[] => {
  if (!live) return draft.agents.map((agent) => ({ kind: 'agent_added', name: agent.name }))
  const changes: AgentTemplateChange[] = []
  const texts: AgentTemplateChange[] = []
  const setting = (agentName: string | null, field: string, before: unknown, after: unknown) => {
    if (text(before) === text(after)) return
    changes.push({ after: text(after), agentName, before: text(before), field, kind: 'setting' })
  }
  for (const field of ['summary', 'purpose', 'interface', 'offeredTo', 'minimumAge', 'setupSteps'] as const) {
    setting(null, field, live[field], draft[field])
  }
  for (const which of ['install', 'afterImport'] as const) {
    if ((live[which] ?? '') !== (draft[which] ?? '')) {
      texts.push({ after: draft[which] ?? '', agentName: null, before: live[which] ?? '', kind: 'text', which })
    }
  }
  setting(null, 'lead', agentPackageLead(live).name, agentPackageLead(draft).name)
  for (const agent of draft.agents) {
    const before = live.agents.find((candidate) => candidate.id === agent.id)
    if (!before) {
      changes.push({ kind: 'agent_added', name: agent.name })
      continue
    }
    for (const field of ['name', 'role', 'level', 'thinking', 'settings', 'toolCategories', 'tools', 'apps', 'needs',
      'skill', 'pageSkills', 'skillPolicy', 'portraitBackground'] as const) {
      setting(agent.name, field, before[field], agent[field])
    }
    setting(agent.name, 'documents', (before.documents ?? []).map((document) => document.title),
      (agent.documents ?? []).map((document) => document.title))
    setting(agent.name, 'checklists', (before.checklists ?? []).map((item) => item.name),
      (agent.checklists ?? []).map((item) => item.name))
    for (const document of agent.documents ?? []) {
      const earlier = before.documents?.find((candidate) => candidate.path === document.path)
      if (earlier && earlier.body !== document.body) {
        texts.push({
          after: document.body, agentName: agent.name, before: earlier.body, kind: 'text', name: document.title,
          which: 'document',
        })
      }
    }
    for (const checklist of agent.checklists ?? []) {
      const earlier = before.checklists?.find((candidate) => candidate.name === checklist.name)
      if (earlier && checklistText(earlier) !== checklistText(checklist)) {
        texts.push({
          after: checklistText(checklist), agentName: agent.name, before: checklistText(earlier), kind: 'text',
          name: checklist.name, which: 'checklist',
        })
      }
    }
    for (const which of ['instructions', 'personality'] as const) {
      if (before[which] !== agent[which]) {
        texts.push({ after: agent[which], agentName: agent.name, before: before[which], kind: 'text', which })
      }
    }
  }
  for (const agent of live.agents) {
    if (draft.agents.some((candidate) => candidate.id === agent.id)) continue
    changes.push({ kind: 'agent_removed', name: agent.name })
  }
  const linkText = (pkg: AgentPackage) => pkg.team
    .map((link) => `${link.from} > ${link.to}: ${link.purpose}`).sort().join('\n')
  setting(null, 'team', linkText(live), linkText(draft))
  return [...changes, ...texts]
}
