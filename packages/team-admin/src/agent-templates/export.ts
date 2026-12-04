import type { Prisma, PrismaClient } from '@prisma/client'
import { readCanonicalMarkdownAttachment, readPortableAgentSkillPolicy } from '@nessie/knowledge'
import {
  parseIntervalMinutes,
  parseScheduledCronConfig,
  stripProtectedExplicitToolPolicy,
  BUILTIN_TOOL_DEFINITIONS,
  type FileService,
} from '@nessie/runtime'
import {
  AgentAvatarBackgroundColorSchema,
  AgentAvatarPresetSchema,
  AgentRunLimitsSchema,
  parseStoredAgentAvatarStyle,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  AGENT_PACKAGE_FORMAT,
  AGENT_PACKAGE_MAX_AGENTS,
  AGENT_PACKAGE_MAX_DEPTH,
  AGENT_PACKAGE_MAX_DOCUMENTS,
  AGENT_PACKAGE_PORTRAIT_MAX_BYTES,
  AGENT_PACKAGE_PORTRAIT_TYPES,
  AgentPackageSchema,
  type AgentPackage,
  type AgentPackageAgent,
  type AgentPackageExportLeftOut,
  type AgentPackageExportSummary,
  type AgentPackagePortraitStyle,
} from '@nessie/schemas/agent-packages'

import {
  resolveAgentPublishAuthority,
  type AgentStoreAuthorityDeps,
  type AgentStoreDeps,
} from '../agent-store/authority.js'
import { AgentStoreError } from '../agent-store/errors.js'
import { agentGrantNeeds, agentReachedApps } from '../agent-store/publish/agent-facts.js'
import { loadSourceChecklists, loadSourceDocuments } from '../agent-store/publish/sources.js'
import { isOrganisationModelLane } from '../model-lanes.js'
import { visibleTriggerWhere } from '../trigger-visibility.js'
import { readTeamInterface } from '../team-interface.js'
import { resolveLiveAgentPackage } from './catalogue.js'
import {
  afterImportNote,
  installNote,
  withTriggerSections,
  type ExportedAgentFacts,
  type ExportedTrigger,
} from './export-notes.js'
import type { AgentPackageArchive } from './manage.js'
import {
  AGENT_PACKAGE_AFTER_IMPORT,
  AGENT_PACKAGE_EXTENSION,
  AGENT_PACKAGE_INSTALL,
  AgentPackageError,
} from './package-files.js'
import type { PackagePortrait } from './portraits.js'
import { readPackageSkills } from './skills.js'

/*
 * A team's own agent as a package (docs/standards/agent-templates.md →
 * "Exporting an agent"): the agent, every sub-agent it hands work to, and how
 * each is set up, read through the functions the Agent Store publishes an
 * agent with. Whoever may publish an agent may export it. What an agent
 * gathered while working never travels: no memory, conversation, record or
 * anything learned from a private conversation.
 */

export type AgentPackageExportDeps = AgentStoreAuthorityDeps & {
  files: Pick<FileService, 'openStream'>
  readAgentCore: AgentStoreDeps['readAgentCore']
}

const AGENT_SELECT = {
  avatarAttachmentId: true, avatarBackgroundColor: true, avatarOrigin: true, avatarStyle: true,
  contextStrategy: true, defaultRunCreditCap: true, effort: true, id: true, localInferenceBindingId: true,
  memoryEnabled: true, model: true, modelSubscriptionId: true, modelTier: true, name: true, provider: true,
  recruitKey: true, role: true, runLimits: true, subAgentTemplate: true, thinking: true, todosEnabled: true,
  toolPolicy: true, voiceName: true,
} satisfies Prisma.AgentSelect
type AgentRow = Prisma.AgentGetPayload<{ select: typeof AGENT_SELECT }>

type Place = { organizationId: string; teamId: string }
type Collected = { facts: ExportedAgentFacts; member: AgentPackageAgent; portrait: PackagePortrait | null }

/**
 * The lead's own notes: a document called `INSTALL.md` or `IMPORT.md` at the
 * top of its Documents is the package's note, not one of its documents. A
 * hire puts both there, so an agent hired from a package goes back into one
 * with the notes it has now, as somebody may have rewritten them.
 */
const takeLeadNotes = (member: AgentPackageAgent): { afterImport?: string; install?: string } => {
  const noteOf = (path: string): string | undefined => {
    const body = member.documents?.find((document) => document.path === path)?.body.trim()
    return body || undefined
  }
  const notes = { afterImport: noteOf(AGENT_PACKAGE_AFTER_IMPORT), install: noteOf(AGENT_PACKAGE_INSTALL) }
  const kept = member.documents?.filter((document) =>
    document.path !== AGENT_PACKAGE_INSTALL && document.path !== AGENT_PACKAGE_AFTER_IMPORT)
  if (kept && kept.length > 0) member.documents = kept
  else delete member.documents
  return {
    ...(notes.afterImport ? { afterImport: notes.afterImport } : {}),
    ...(notes.install ? { install: notes.install } : {}),
  }
}

const ORDINARY_BUILTINS = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu

/** Lower-case words joined by hyphens, starting with a letter, at most `max` long. */
const slugOf = (name: string, max: number, fallback: string): string => {
  const words = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '')
  const slug = (/^[a-z]/u.test(words) ? words : words ? `${fallback}-${words}` : fallback)
    .slice(0, max).replace(/-+$/u, '')
  return slug.length >= 2 ? slug : fallback
}

const unique = (wanted: string, taken: Set<string>, max: number): string => {
  let name = wanted
  for (let number = 2; taken.has(name); number += 1) name = `${wanted.slice(0, max - 3)}-${number}`
  taken.add(name)
  return name
}

const pathSegment = (text: string): string =>
  text.replace(/[\\/:\u0000-\u001f\u007f]+/gu, ' ').replace(/^\.+$/u, '').trim().slice(0, 100) || 'Document'

/** Where a document sits in the package: its folders, then its title as a `.md` file. */
const documentPath = (folder: string | null, title: string, taken: Set<string>): string => {
  const folders = (folder ?? '').split('/').filter((part) => part.trim() !== '').map(pathSegment)
  const name = pathSegment(title).replace(/\.md$/iu, '')
  const base = [...folders, name].join('/')
  let path = `${base}.md`
  for (let number = 2; taken.has(path.toLowerCase()); number += 1) path = `${base} ${number}.md`
  taken.add(path.toLowerCase())
  return path
}

const readBytes = async (stream: AsyncIterable<unknown>, max: number): Promise<Buffer | null> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += bytes.length
    if (size > max) return null
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}

const recordOf = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {})

/**
 * The agent's triggers as the import note describes them. A person's one-off
 * or exact message is theirs, not the agent's, and so is somebody else's
 * private trigger: the package carries the team's, and the downloader's own
 * (docs/standards/trigger-visibility.md).
 */
const loadTriggers = async (
  prisma: PrismaClient,
  agentId: string,
  checklistNames: ReadonlyMap<string, string>,
  viewerUserId: string | null,
): Promise<ExportedTrigger[]> => {
  const rows = await prisma.agentTrigger.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { config: true, description: true, name: true, type: true },
    where: { AND: [{ agentId, retiredAt: null, type: { not: 'manual' }, workflowInstallationId: null },
      visibleTriggerWhere(viewerUserId)] },
  })
  return rows.flatMap((row): ExportedTrigger[] => {
    const config = recordOf(row.config)
    if (config['mode'] === 'once' || 'scheduledMessage' in config) return []
    const cron = row.type === 'scheduled' ? parseScheduledCronConfig(config) : null
    const minutes = row.type === 'interval' ? parseIntervalMinutes(config) : null
    const general = recordOf(config['instructions'])['general']
    const prompt = [config['prompt'], general].find((text): text is string => typeof text === 'string' && text.trim() !== '')
    const template = typeof config['todoTemplateId'] === 'string' ? config['todoTemplateId'] : null
    return [{
      checklist: template ? checklistNames.get(template) ?? null : null,
      description: row.description?.trim() || null,
      kind: cron || minutes ? 'schedule' : 'other',
      name: row.name?.trim() || 'Schedule',
      prompt: prompt?.trim() ?? null,
      timing: cron ? { cron: cron.cron, timezone: cron.timezone ?? null }
        : minutes ? { intervalMinutes: minutes } : null,
      type: row.type,
    }]
  })
}

/** The agent's picture as it is: in the house style it was drawn in, or `own` when it is in none. */
const loadPortrait = async (
  deps: AgentPackageExportDeps,
  agent: AgentRow,
  organizationId: string,
  memberId: string,
): Promise<PackagePortrait | 'unreadable' | null> => {
  if (!agent.avatarAttachmentId) return null
  const opened = await deps.files.openStream(agent.avatarAttachmentId, organizationId)
  const mime = opened?.attachment.mime.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!opened || !Object.values(AGENT_PACKAGE_PORTRAIT_TYPES).includes(mime as never)) return 'unreadable'
  const bytes = await readBytes(opened.stream, AGENT_PACKAGE_PORTRAIT_MAX_BYTES)
  if (!bytes) return 'unreadable'
  const drawnIn = agent.avatarOrigin === 'uploaded' ? null : parseStoredAgentAvatarStyle(agent.avatarStyle)
  const preset = AgentAvatarPresetSchema.safeParse(drawnIn?.preset)
  const style: AgentPackagePortraitStyle = preset.success ? preset.data : 'own'
  return { agentId: memberId, bytes, mime, style }
}

const collectAgent = async (
  prisma: PrismaClient,
  deps: AgentPackageExportDeps,
  actor: AuthorizedActionContext,
  place: Place,
  agent: AgentRow,
  memberId: string,
  leftOut: AgentPackageExportLeftOut[],
): Promise<Collected> => {
  const source = { id: agent.id, ...place }
  const core = await deps.readAgentCore(actor, agent.id)
  const instructions = core.identity.trim()
  if (!instructions) throw new AgentPackageError([`${agent.name} has no instructions. Write them, then download again.`])
  const policy = await stripProtectedExplicitToolPolicy(prisma, agent.toolPolicy)
  const switched = Object.entries(policy).filter(([id]) => ORDINARY_BUILTINS.has(id))
  const [apps, needs, skillPolicy, sourceDocuments, checklists, clientsChannels] = await Promise.all([
    agentReachedApps(prisma, { ...place, toolPolicy: agent.toolPolicy }),
    agentGrantNeeds(prisma, agent),
    readPortableAgentSkillPolicy(prisma, agent.id),
    loadSourceDocuments(prisma, source),
    loadSourceChecklists(prisma, source),
    prisma.commsEndpointAgentAccess.count({ where: { agentId: agent.id } }),
  ])
  const paths = new Set<string>()
  const documents: NonNullable<AgentPackageAgent['documents']> = []
  for (const document of sourceDocuments) {
    if (document.refusal) {
      leftOut.push({ agent: agent.name, kind: `document_${document.refusal}`, name: document.title })
      continue
    }
    if (documents.length >= AGENT_PACKAGE_MAX_DOCUMENTS) {
      leftOut.push({ agent: agent.name, kind: 'document_too_many', name: document.title })
      continue
    }
    const body = document.body ?? (document.attachmentId
      ? (await readCanonicalMarkdownAttachment(async (attachmentId, organizationId) =>
        (await deps.files.openStream(attachmentId, organizationId))?.stream ?? null,
      document.attachmentId, place.organizationId)).content
      : '')
    documents.push({
      body, path: documentPath(document.folder, document.title, paths), role: document.role, title: document.title,
    })
  }
  const triggers = await loadTriggers(prisma, agent.id, new Map(checklists.map((item) => [item.id, item.name])),
    actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  const portrait = await loadPortrait(deps, agent, place.organizationId, memberId)
  if (portrait === 'unreadable') leftOut.push({ agent: agent.name, kind: 'picture', name: null })
  const ownModel = !isOrganisationModelLane(agent)
  const runLimits = AgentRunLimitsSchema.safeParse(agent.runLimits)
  const color = AgentAvatarBackgroundColorSchema.safeParse(agent.avatarBackgroundColor)
  const settings = {
    effort: agent.effort,
    ...(agent.contextStrategy === 'agent_managed' ? { contextStrategy: 'agent_managed' as const } : {}),
    ...(agent.todosEnabled ? { todosEnabled: true } : {}),
    ...(agent.voiceName?.trim() ? { voiceName: agent.voiceName.trim().slice(0, 64) } : {}),
    ...(runLimits.success && Object.keys(runLimits.data).length > 0 ? { runLimits: runLimits.data } : {}),
    ...(agent.defaultRunCreditCap ? { defaultRunCreditCap: agent.defaultRunCreditCap.toString() } : {}),
  }
  const member: AgentPackageAgent = {
    id: memberId,
    instructions,
    name: agent.name,
    personality: core.workingRules.trim(),
    role: agent.role.trim() || 'assistant',
    ...(ownModel ? {} : { level: agent.modelTier, ...(agent.thinking ? { thinking: agent.thinking } : {}) }),
    settings,
    tools: {
      off: switched.filter(([, on]) => !on).map(([id]) => id).sort(),
      on: switched.filter(([, on]) => on).map(([id]) => id).sort(),
    },
    apps,
    ...(needs.length > 0 ? { needs } : {}),
    ...(skillPolicy.mode !== 'all_published' || skillPolicy.selections.length > 0 ? { skillPolicy } : {}),
    ...(portrait && portrait !== 'unreadable' && color.success ? { portraitBackground: color.data } : {}),
    ...(documents.length > 0 ? { documents } : {}),
    ...(checklists.length > 0 ? {
      checklists: checklists.map((item) => ({
        name: item.name, ...(item.description?.trim() ? { description: item.description.trim() } : {}),
        steps: item.steps,
      })),
    } : {}),
  }
  const texts: Array<[string, string]> = [
    ['its instructions', instructions], ['its personality', member.personality],
    ...documents.map((document): [string, string] => [document.title, document.body]),
    ...triggers.map((trigger): [string, string] => [trigger.name, trigger.prompt ?? '']),
    ...(member.checklists ?? []).map((item): [string, string] =>
      [item.name, item.steps.map((step) => step.instructions).join('\n')]),
  ]
  for (const [name, text] of texts) {
    if (UUID.test(text)) leftOut.push({ agent: agent.name, kind: 'id_mentioned', name })
  }
  return {
    facts: { apps, clientsChannels, memoryEnabled: agent.memoryEnabled, name: agent.name, needs, ownModel, triggers },
    member,
    portrait: portrait === 'unreadable' ? null : portrait,
  }
}

/** The agents of the team below a lead that this person may export, breadth-first, and the links between them. */
const walkTeam = async (
  prisma: PrismaClient,
  deps: AgentPackageExportDeps,
  actor: AuthorizedActionContext,
  leadId: string,
  organizationId: string,
  leftOut: AgentPackageExportLeftOut[],
): Promise<{ ids: string[]; links: Array<{ from: string; purpose: string; to: string }> }> => {
  const ids = [leadId]
  const links: Array<{ from: string; purpose: string; to: string }> = []
  const refused = new Set<string>()
  let frontier = [leadId]
  for (let depth = 1; frontier.length > 0; depth += 1) {
    const rows = await prisma.agentSpecialist.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { coordinatorAgentId: true, purpose: true, specialistAgentId: true },
      where: { coordinatorAgentId: { in: frontier }, enabled: true, organizationId },
    })
    if (rows.length > 0 && depth > AGENT_PACKAGE_MAX_DEPTH) {
      leftOut.push({ agent: null, kind: 'too_deep', name: null })
      break
    }
    const next: string[] = []
    for (const row of rows) {
      const to = row.specialistAgentId
      if (refused.has(to)) continue
      if (!ids.includes(to)) {
        if (ids.length >= AGENT_PACKAGE_MAX_AGENTS) {
          leftOut.push({ agent: null, kind: 'too_many', name: null })
          refused.add(to)
          continue
        }
        let seen = false
        const allowed = await resolveAgentPublishAuthority(prisma, deps, actor, to).catch((error: unknown) => {
          if (!(error instanceof AgentStoreError)) throw error
          // "Not found" is an agent this person cannot open: it is never named, here or anywhere.
          seen = error.code === 'AGENT_STORE_NOT_PUBLISHABLE'
          return null
        })
        if (!allowed) {
          const visible = await prisma.agent.findFirst({
            select: { name: true },
            where: { deletedAt: null, id: to, organizationId, ...(seen ? {} : { systemManaged: true }) },
          })
          leftOut.push({ agent: null, kind: 'sub_agent', name: visible?.name ?? null })
          refused.add(to)
          continue
        }
        ids.push(to)
        next.push(to)
      }
      links.push({ from: row.coordinatorAgentId, purpose: row.purpose.trim().slice(0, 1000), to })
    }
    frontier = next
  }
  return { ids, links }
}

/** What a download holds and what stayed behind, for the person to read before they download. */
export type ExportedAgentPackage = AgentPackageArchive & { summary: AgentPackageExportSummary }

export const exportAgentPackage = async (
  prisma: PrismaClient,
  deps: AgentPackageExportDeps,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<ExportedAgentPackage> => {
  const { agent: lead } = await resolveAgentPublishAuthority(prisma, deps, actor, agentId)
  if (!lead.organizationId || !lead.teamId) throw new AgentPackageError(['Only an agent of a team can be downloaded.'])
  const place: Place = { organizationId: lead.organizationId, teamId: lead.teamId }
  const leftOut: AgentPackageExportLeftOut[] = []
  const team = await walkTeam(prisma, deps, actor, lead.id, place.organizationId, leftOut)
  const rows = await prisma.agent.findMany({ select: AGENT_SELECT, where: { id: { in: team.ids } } })
  const takenIds = new Set<string>()
  const memberIds = new Map<string, string>()
  const collected: Collected[] = []
  for (const id of team.ids) {
    const row = rows.find((candidate) => candidate.id === id)
    if (!row) continue
    const memberId = unique(slugOf(row.name, 30, 'agent'), takenIds, 30)
    memberIds.set(id, memberId)
    collected.push(await collectAgent(prisma, deps, actor, place, row, memberId, leftOut))
  }
  const leadRow = rows.find((row) => row.id === lead.id) as AgentRow
  const leadName = leadRow.name
  // An agent hired from a template goes back under that template's key, with the listing it was offered under.
  const cameFrom = leadRow.recruitKey ?? (leadRow.subAgentTemplate?.includes('/') ? null : leadRow.subAgentTemplate)
  const base = cameFrom ? (await resolveLiveAgentPackage(prisma, cameFrom))?.package ?? null : null
  const facts = collected.map((item) => item.facts)
  const own = takeLeadNotes(collected[0]!.member)
  const install = own.install ?? installNote(leadName, facts)
  const afterImport = own.afterImport
    ? withTriggerSections(own.afterImport, facts)
    : afterImportNote(leadName, facts, install !== null)
  const parsed = AgentPackageSchema.safeParse({
    format: AGENT_PACKAGE_FORMAT,
    key: base?.key ?? slugOf(leadName, 40, 'agent'),
    placement: base?.placement ?? 'store',
    interface: base?.interface ?? await readTeamInterface(prisma, place.teamId),
    offeredTo: base?.offeredTo ?? 'everyone',
    minimumAge: base?.minimumAge ?? null,
    summary: base?.summary ?? (leadRow.role.trim() || leadName).slice(0, 400),
    ...(base?.purpose ? { purpose: base.purpose } : {}),
    ...(base?.setupSteps ? { setupSteps: base.setupSteps } : {}),
    ...(install ? { install } : {}),
    ...(afterImport ? { afterImport } : {}),
    lead: memberIds.get(lead.id),
    agents: collected.map((item) => item.member),
    team: team.links.flatMap((link) => {
      const from = memberIds.get(link.from)
      const to = memberIds.get(link.to)
      return from && to ? [{ from, purpose: link.purpose || 'Hands it work when the task fits.', to }] : []
    }),
  } satisfies Record<string, unknown>)
  if (!parsed.success) {
    throw new AgentPackageError(parsed.error.issues.map((issue) =>
      issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
  }
  const pkg: AgentPackage = parsed.data
  // Whoever may change an agent is not thereby a superuser: only what is published goes with it.
  const skills = await readPackageSkills(prisma, pkg, { drafts: false })
  const portraits = collected.flatMap((item) => (item.portrait ? [item.portrait] : []))
  return {
    package: pkg,
    portraits,
    skills,
    summary: {
      agents: collected.map((item) => ({
        checklists: item.member.checklists?.length ?? 0,
        documents: item.member.documents?.length ?? 0,
        id: item.member.id,
        lead: item.member.id === pkg.lead,
        name: item.member.name,
        picture: item.portrait !== null,
        schedules: item.facts.triggers.length,
      })),
      fileName: `${pkg.key}${AGENT_PACKAGE_EXTENSION}`,
      key: pkg.key,
      leftOut,
      skills: skills.map((skill) => skill.name),
    },
  }
}
