import type { PrismaClient } from '@prisma/client'
import { isMarkdownAttachment } from '@nessie/knowledge'
import { parseIntervalMinutes, parseScheduledCronConfig } from '@nessie/runtime'

import { visibleTriggerWhere } from '../../trigger-visibility.js'
import {
  AGENT_STORE_LIMITS,
  AGENT_STORE_MEMORY_KINDS,
  AgentStoreDocumentRoleSchema,
  AgentStoreMemoryKindSchema,
  AgentTodoTemplateStepsSchema,
  type AgentStoreDocumentRole,
  type AgentStoreMemoryKind,
} from '@nessie/schemas'

/**
 * What could travel from one agent (docs/plans/2026-10-05-agent-store/
 * 01-product.md → P4), read once and used twice: the inventory shows it, and
 * a draft re-checks every tick against it in the same call, so a tick the
 * inventory would not offer is refused, never silently dropped.
 */

export type SourceAgent = { id: string; organizationId: string; teamId: string }

// ─── Documents ──────────────────────────────────────────────────────────────

export type SourceDocument = {
  attachmentId: string | null
  /** The rich-text body of a `document` page; null for a file page, whose bytes are the text. */
  body: string | null
  defaultOn: boolean
  folder: string | null
  id: string
  refusal: 'private_source' | 'not_text' | 'too_large' | null
  role: AgentStoreDocumentRole
  selectable: boolean
  title: string
  updatedAt: Date
  versionId: string | null
}

const PLAIN_TEXT_MIME = /^text\/plain(;|$)/i

const folderPathOf = (
  parentPageId: string | null,
  folders: ReadonlyMap<string, { parentPageId: string | null; title: string }>,
): string | null => {
  const names: string[] = []
  const seen = new Set<string>()
  let at = parentPageId
  while (at && !seen.has(at)) {
    seen.add(at)
    const folder = folders.get(at)
    if (!folder) break
    names.unshift(folder.title)
    at = folder.parentPageId
  }
  return names.length > 0 ? names.join('/') : null
}

/**
 * The published pages of the agent's Documents home other than its two
 * instruction documents and its folders: a `document` page, or a `file` page
 * whose published version is Markdown or plain text, and only one whose
 * published version has an empty disclosure basis. Everything else is listed
 * with why it stays.
 */
export const loadSourceDocuments = async (prisma: PrismaClient, agent: SourceAgent): Promise<SourceDocument[]> => {
  const space = await prisma.knowledgeSpace.findFirst({
    select: { id: true },
    where: { deletedAt: null, organizationId: agent.organizationId, ownerAgentId: agent.id },
  })
  if (!space) return []
  const pages = await prisma.knowledgePage.findMany({
    orderBy: [{ position: 'asc' }, { title: 'asc' }],
    select: {
      documentRole: true,
      id: true,
      kind: true,
      parentPageId: true,
      publishedVersion: {
        select: {
          attachmentId: true,
          basisScopes: { select: { id: true }, take: 1 },
          body: true,
          disclosureSources: { select: { id: true }, take: 1 },
          id: true,
        },
      },
      status: true,
      title: true,
      updatedAt: true,
    },
    where: { coreDocumentFor: null, deletedAt: null, spaceId: space.id },
  })
  const folders = new Map(pages.filter((page) => page.kind === 'folder')
    .map((page) => [page.id, { parentPageId: page.parentPageId, title: page.title }]))
  const attachmentIds = pages.flatMap((page) => (page.kind === 'file' ? page.publishedVersion?.attachmentId ?? [] : []))
  const attachments = new Map((attachmentIds.length === 0 ? [] : await prisma.attachment.findMany({
    select: { filename: true, id: true, mime: true, sizeBytes: true },
    where: { id: { in: attachmentIds }, organizationId: agent.organizationId },
  })).map((attachment) => [attachment.id, attachment]))
  return pages.flatMap((page): SourceDocument[] => {
    const role = AgentStoreDocumentRoleSchema.safeParse(page.documentRole)
    const version = page.publishedVersion
    if (page.kind === 'folder' || !role.success || page.status !== 'published' || !version) return []
    const attachment = version.attachmentId ? attachments.get(version.attachmentId) : undefined
    const isText = page.kind === 'document'
      || (page.kind === 'file' && attachment !== undefined
        && (isMarkdownAttachment(attachment) || PLAIN_TEXT_MIME.test(attachment.mime)))
    const length = page.kind === 'document' ? (version.body ?? '').length : Number(attachment?.sizeBytes ?? 0)
    const refusal = version.basisScopes.length > 0 || version.disclosureSources.length > 0
      ? 'private_source'
      : !isText ? 'not_text' : length > AGENT_STORE_LIMITS.itemChars ? 'too_large' : null
    return [{
      attachmentId: page.kind === 'file' ? version.attachmentId : null,
      body: page.kind === 'document' ? version.body ?? '' : null,
      defaultOn: refusal === null && role.data !== 'knowledge',
      folder: folderPathOf(page.parentPageId, folders),
      id: page.id,
      refusal,
      role: role.data,
      selectable: refusal === null,
      title: page.title,
      updatedAt: page.updatedAt,
      versionId: version.id,
    }]
  })
}

// ─── Learned memories ───────────────────────────────────────────────────────

export type SourceMemory = { id: string; kind: AgentStoreMemoryKind; learnedAt: Date; text: string }

const metadataOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** One lesson, whichever copy of it: the run, the messages it came from and its kind. */
const lessonKey = (metadata: Record<string, unknown>): string =>
  JSON.stringify([metadata['source_run_id'] ?? null, metadata['source_message_ids'] ?? null, metadata['kind'] ?? null])

/**
 * The memories this agent learned after its own runs in its team, by the
 * structural facts that say so: owned by the agent, stamped with its team,
 * filed by post-run consolidation, not deleted or superseded. `travelling` are
 * the kinds that may go (procedures, templates, examples, experiences); the
 * rest are counted as staying. When a run filed a lesson twice — the room's
 * copy and a generalised copy for the team — only the team's copy is offered.
 */
export const loadSourceMemories = async (
  prisma: PrismaClient,
  agent: SourceAgent,
): Promise<{ staying: number; travelling: SourceMemory[] }> => {
  const rows = await prisma.thought.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    select: { audienceType: true, content: true, createdAt: true, id: true, metadata: true },
    where: {
      AND: [{ metadata: { equals: 'post_run_consolidation', path: ['memory_origin'] } }],
      deletedAt: null,
      organizationId: agent.organizationId,
      ownerId: agent.id,
      ownerType: 'agent',
      teamId: agent.teamId,
    },
  })
  const travellingKinds = new Set<string>(AGENT_STORE_MEMORY_KINDS)
  const teamCopies = new Set(rows.flatMap((row) => {
    const metadata = metadataOf(row.metadata)
    return metadata['team_shared'] ? [lessonKey(metadata)] : []
  }))
  let staying = 0
  const travelling: SourceMemory[] = []
  for (const row of rows) {
    const metadata = metadataOf(row.metadata)
    const kind = AgentStoreMemoryKindSchema.safeParse(metadata['kind'])
    if (!kind.success || !travellingKinds.has(kind.data)) {
      staying += 1
      continue
    }
    if (row.audienceType === 'channel' && teamCopies.has(lessonKey(metadata))) continue
    travelling.push({ id: row.id, kind: kind.data, learnedAt: row.createdAt, text: row.content })
  }
  return { staying, travelling }
}

// ─── Checklists ─────────────────────────────────────────────────────────────

export type SourceChecklist = {
  description: string | null
  id: string
  name: string
  steps: Array<{ instructions: string; title: string }>
  version: number
}

/** The team's active checklists for this agent — never one person's. */
export const loadSourceChecklists = async (prisma: PrismaClient, agent: SourceAgent): Promise<SourceChecklist[]> => {
  const rows = await prisma.agentTodoTemplate.findMany({
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { description: true, id: true, name: true, steps: true, version: true },
    where: {
      agentId: agent.id,
      organizationId: agent.organizationId,
      principalUserId: null,
      status: 'active',
      teamId: agent.teamId,
    },
  })
  return rows.flatMap((row) => {
    const steps = AgentTodoTemplateStepsSchema.safeParse(row.steps)
    return steps.success
      ? [{
        description: row.description,
        id: row.id,
        name: row.name,
        steps: steps.data.map((step) => ({ instructions: step.instructions, title: step.title })),
        version: row.version,
      }]
      : []
  })
}

// ─── Schedules ──────────────────────────────────────────────────────────────

export type SourceSchedule = {
  cron: string | null
  id: string
  intervalMinutes: number | null
  name: string
  prompt: string | null
  refusal: 'bound_here' | null
  selectable: boolean
  timezone: string | null
  type: 'scheduled' | 'interval' | 'other'
}

const BOUND_TRIGGER_TYPES = ['webhook', 'event', 'ticket_changed', 'document_changed'] as const

/**
 * The agent's triggers that could be listed: a schedule (`scheduled`,
 * `interval`) travels as its definition — name, timing, instruction — when it
 * has an instruction of its own; anything bound to something that exists only
 * here (a webhook, an event, a ticket board, a document, a checklist) stays.
 */
export const loadSourceSchedules = async (
  prisma: PrismaClient,
  agent: SourceAgent,
  /** Whose private triggers are offered with the team's: the publisher's, never somebody else's. */
  viewerUserId: string | null,
): Promise<SourceSchedule[]> => {
  const rows = await prisma.agentTrigger.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { config: true, id: true, name: true, type: true },
    where: { AND: [{ agentId: agent.id, retiredAt: null, type: { in: ['scheduled', 'interval', ...BOUND_TRIGGER_TYPES] } },
      visibleTriggerWhere(viewerUserId)] },
  })
  return rows.map((row) => {
    const config = metadataOf(row.config)
    const cron = row.type === 'scheduled' ? parseScheduledCronConfig(config) : null
    const intervalMinutes = row.type === 'interval' ? parseIntervalMinutes(config) : null
    const prompt = typeof config['prompt'] === 'string' && config['prompt'].trim() !== '' ? config['prompt'] : null
    const travels = (cron !== null || intervalMinutes !== null) && prompt !== null && !('todoTemplateId' in config)
    return {
      cron: cron?.cron ?? null,
      id: row.id,
      intervalMinutes,
      name: row.name?.trim() || 'Schedule',
      prompt,
      refusal: travels ? null : 'bound_here',
      selectable: travels,
      timezone: cron?.timezone ?? null,
      type: row.type === 'scheduled' || row.type === 'interval' ? row.type : 'other',
    }
  })
}
