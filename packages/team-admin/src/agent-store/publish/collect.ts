import { auditAgentStoreMutation } from '../audit.js'
import { randomBytes } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { readCanonicalMarkdownAttachment } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  AGENT_STORE_LIMITS,
  type AgentListingCounts,
  type AgentStoreAudience,
  type AgentStoreDraftBody,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { resolveAgentPublishAuthority, type AgentStoreDeps } from '../authority.js'
import { formatChecklistItemText, formatListingItemText, formatScheduleItemText } from '../checks/item-text.js'
import { preparedTextDigest } from '../checks/stored-findings.js'
import { snapshotDeclarationText } from '../snapshot-config.js'
import { AgentStoreError } from '../errors.js'
import { buildSnapshotConfig, SNAPSHOT_AGENT_SELECT } from './agent-facts.js'
import { loadPublishSources, type PublishSources } from './inventory.js'
import { enqueueAgentStorePrepare } from './prepare-job.js'
import { countsOfItems, versionOpenRace } from './version-rows.js'

/**
 * Creating a draft (docs/plans/2026-10-05-agent-store/03-architecture.md →
 * "Creating a draft: collect"): the one step that needs the publisher's
 * authority over the source, so it runs in their request and reads as them.
 * Everything after it reads only the version.
 */

type ItemDraft = {
  documentRole?: string
  folder?: string | null
  kind: 'identity' | 'working_rules' | 'document' | 'memory' | 'checklist' | 'schedule'
  memoryKind?: string
  sourceRef: Prisma.InputJsonValue
  sourceText: string
  structure?: Prisma.InputJsonValue
  title: string
}

const selectionInvalid = (details: Record<string, string[]>): AgentStoreError =>
  new AgentStoreError(
    'AGENT_STORE_SELECTION_INVALID',
    'Something you ticked cannot travel. Refresh the list and choose again.',
    details,
  )

const overLimit = (limit: keyof typeof AGENT_STORE_LIMITS, item?: string): AgentStoreError =>
  new AgentStoreError(
    'AGENT_STORE_OVER_LIMIT', 'This is more than a listing can carry.', item ? { item, limit } : { limit },
  )

/** Every tick must be one the inventory offers; anything else is refused by name, never dropped. */
const checkSelection = (sources: PublishSources, selection: AgentStoreDraftBody['selection']): void => {
  const offered = (ids: readonly string[], allowed: ReadonlySet<string>) => ids.filter((id) => !allowed.has(id))
  const invalid = {
    checklists: offered(selection.checklistIds, new Set(sources.checklists.map((checklist) => checklist.id))),
    documents: offered(selection.documentIds,
      new Set(sources.documents.filter((document) => document.selectable).map((document) => document.id))),
    memories: offered(selection.memoryIds, new Set(sources.memories.map((memory) => memory.id))),
    schedules: offered(selection.scheduleIds,
      new Set(sources.schedules.filter((schedule) => schedule.selectable).map((schedule) => schedule.id))),
  }
  const refused = Object.fromEntries(Object.entries(invalid).filter(([, ids]) => ids.length > 0))
  if (selection.picture && sources.pictureAttachmentId === null) refused['picture'] = ['picture']
  if (Object.keys(refused).length > 0) throw selectionInvalid(refused)
}

const firstLine = (text: string): string => {
  const line = text.trim().split('\n')[0]?.trim() ?? ''
  return line.length > 80 ? `${line.slice(0, 79)}…` : line || 'Learned memory'
}

/** The ticked pieces as items, each with its original and where it came from. */
const collectItems = async (
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  sources: PublishSources,
  selection: AgentStoreDraftBody['selection'],
): Promise<ItemDraft[]> => {
  const core = await deps.readAgentCore(actor, sources.agent.id)
  const ticked = <T extends { id: string }>(rows: readonly T[], ids: readonly string[]): T[] => {
    const wanted = new Set(ids)
    return rows.filter((row) => wanted.has(row.id))
  }
  const documents = await Promise.all(ticked(sources.documents, selection.documentIds).map(async (document) => {
    const text = document.body ?? (document.attachmentId
      ? (await readCanonicalMarkdownAttachment(async (attachmentId, organizationId) =>
        (await deps.files.openStream(attachmentId, organizationId))?.stream ?? null,
      document.attachmentId, sources.agent.organizationId).catch(() => {
        throw selectionInvalid({ documents: [document.id] })
      })).content
      : '')
    return {
      documentRole: document.role,
      folder: document.folder,
      kind: 'document' as const,
      sourceRef: { kind: 'document', pageId: document.id, versionId: document.versionId },
      sourceText: `# ${document.title}\n\n${text}`,
      title: document.title,
    }
  }))
  return [
    { kind: 'identity', sourceRef: { kind: 'core', role: 'identity' }, sourceText: core.identity, title: 'AGENTS.md' },
    { kind: 'working_rules', sourceRef: { kind: 'core', role: 'working_rules' }, sourceText: core.workingRules,
      title: 'personality.md' },
    ...documents,
    ...ticked(sources.memories, selection.memoryIds).map((memory) => ({
      kind: 'memory' as const,
      memoryKind: memory.kind,
      sourceRef: { kind: 'memory', thoughtId: memory.id },
      sourceText: memory.text,
      title: firstLine(memory.text),
    })),
    ...ticked(sources.checklists, selection.checklistIds).map((checklist) => ({
      kind: 'checklist' as const,
      sourceRef: { kind: 'checklist', templateId: checklist.id, version: checklist.version },
      sourceText: formatChecklistItemText({
        description: checklist.description, name: checklist.name, steps: checklist.steps,
      }),
      title: checklist.name,
    })),
    ...ticked(sources.schedules, selection.scheduleIds).map((schedule) => ({
      kind: 'schedule' as const,
      sourceRef: { kind: 'schedule', triggerId: schedule.id },
      sourceText: formatScheduleItemText({ name: schedule.name, prompt: schedule.prompt ?? '' }),
      structure: schedule.cron !== null
        ? { cron: schedule.cron, timezone: schedule.timezone, type: 'scheduled' }
        : { intervalMinutes: schedule.intervalMinutes, type: 'interval' },
      title: schedule.name,
    })),
  ]
}

/** Limits are refused by name, never trimmed (02-preparation-and-checks.md → "1 — Collect"). */
const checkLimits = (items: readonly ItemDraft[], listingText: string): void => {
  if (items.length + 1 > AGENT_STORE_LIMITS.items) throw overLimit('items')
  if (listingText.length > AGENT_STORE_LIMITS.itemChars) throw overLimit('itemChars', 'Listing and configuration')
  let total = listingText.length
  for (const item of items) {
    if (item.sourceText.length > AGENT_STORE_LIMITS.itemChars) throw overLimit('itemChars', item.title)
    total += item.sourceText.length
  }
  if (total > AGENT_STORE_LIMITS.versionChars) throw overLimit('versionChars')
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** Opaque stable address: no unreviewed publisher text enters a public URL. */
const newListingSlug = (): string => {
  const suffix = [...randomBytes(12)].map((byte) => BASE32[byte % 32]).join('')
  return `agent-${suffix}`
}

export type DraftCreated = {
  audience: AgentStoreAudience
  counts: AgentListingCounts
  listingId: string
  number: number
  versionId: string
}

/** `POST /api/v1/agents/:agentId/store/versions` — start preparing. */
export const createDraftVersion = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  body: AgentStoreDraftBody,
): Promise<DraftCreated> => {
  const authority = await resolveAgentPublishAuthority(prisma, deps, actor, agentId)
  if (!authority.audiences.includes(body.audience)) {
    throw new AgentStoreError('AGENT_STORE_AUDIENCE_NOT_ALLOWED', 'You cannot publish to this audience.')
  }
  const sources = await loadPublishSources(prisma, deps, actor, authority)
  if (sources.existing?.openVersionId) {
    throw new AgentStoreError('AGENT_STORE_VERSION_OPEN', 'This agent already has a version in progress.')
  }
  const changeNote = body.listing.changeNote?.trim() || null
  if (sources.nextVersion >= 2 && changeNote === null) {
    throw new AgentStoreError('AGENT_STORE_CHANGE_NOTE_REQUIRED', 'Say what changed in this version.')
  }
  if (body.selection.picture && !body.selection.pictureAffirmed) {
    throw new AgentStoreError(
      'AGENT_STORE_PICTURE_NOT_AFFIRMED', 'Confirm the picture shows no person and no company mark.',
    )
  }
  checkSelection(sources, body.selection)
  const agent = await prisma.agent.findUniqueOrThrow({ select: SNAPSHOT_AGENT_SELECT, where: { id: sources.agent.id } })
  const config = await buildSnapshotConfig(prisma, agent, sources.agent, (await deps.modelCatalogue(actor)).config)
  const words = { description: body.listing.description, name: body.listing.name, role: body.listing.role,
    summary: body.listing.summary, changeNote: body.listing.changeNote ?? null,
    declarations: snapshotDeclarationText(config) }
  const listingText = formatListingItemText(words)
  const items = await collectItems(deps, actor, sources, body.selection)
  checkLimits(items, listingText)
  const attribution = attributionFromActorContext(actor, { agentId: agent.id, systemComponent: 'agent-store' })
  const folderLabels = new Map<string, string>()
  const neutralFolder = (path: string | null): string | null => {
    if (!path) return null
    let prefix = ''
    return path.split('/').filter(Boolean).map((part) => {
      prefix += `/${part}`
      let label = folderLabels.get(prefix)
      if (!label) {
        label = `Folder ${folderLabels.size + 1}`
        folderLabels.set(prefix, label)
      }
      return label
    }).join('/') || null
  }
  const picture = body.selection.picture && sources.pictureAttachmentId
    ? await deps.files.copy(sources.pictureAttachmentId, {
      attribution,
      organizationId: sources.agent.organizationId,
      scope: { teamId: sources.agent.teamId },
      uploaderId: actor.actor.actorId,
    })
    : null
  if (body.selection.picture && !picture) throw selectionInvalid({ picture: ['picture'] })
  if (picture) await prisma.attachment.update({
    where: { id: picture.attachment.id }, data: { filename: 'agent-picture' },
  })
  const counts = countsOfItems(items.map((item) => ({ ...item, included: true })))
  try {
    return await prisma.$transaction(async (tx) => {
      const listingId = sources.existing?.id ?? (await tx.agentListing.create({
        data: {
          category: body.listing.category,
          createdByUserId: actor.actor.actorId,
          description: words.description,
          name: words.name,
          organizationId: sources.agent.organizationId,
          role: words.role,
          showPublisher: body.showPublisher,
          slug: newListingSlug(),
          sourceAgentId: sources.agent.id,
          summary: words.summary,
          teamId: sources.agent.teamId,
        },
        select: { id: true },
      })).id
      const version = await tx.agentListingVersion.create({
        data: {
          audience: body.audience,
          avatarAttachmentId: picture?.attachment.id ?? null,
          category: body.listing.category,
          changeNote: sources.nextVersion >= 2 ? changeNote : null,
          config: config as Prisma.InputJsonValue,
          counts: counts as Prisma.InputJsonValue,
          createdByUserId: actor.actor.actorId,
          description: words.description,
          listingId,
          name: words.name,
          number: sources.nextVersion,
          role: words.role,
          selection: body.selection as Prisma.InputJsonValue,
          showPublisher: body.showPublisher,
          status: 'preparing',
          summary: words.summary,
        },
        select: { id: true },
      })
      await tx.agentListingItem.createMany({
        data: [
          {
            kind: 'listing',
            position: 0,
            preparedDigest: preparedTextDigest(listingText),
            preparedText: listingText,
            state: 'checking',
            title: words.name,
            versionId: version.id,
          },
          ...items.map((item, index) => ({
            documentRole: item.documentRole ?? null,
            // Preserve folder topology with neutral labels; original folder
            // names never leave the publisher’s inventory.
            folder: neutralFolder(item.folder ?? null),
            kind: item.kind,
            memoryKind: item.memoryKind ?? null,
            position: index + 1,
            sourceRef: item.sourceRef,
            sourceText: item.sourceText,
            state: 'pending' as const,
            structure: item.structure ?? Prisma.DbNull,
            title: item.title,
            versionId: version.id,
          })),
        ],
      })
      await enqueueAgentStorePrepare(tx, actor, {
        id: version.id,
        organizationId: sources.agent.organizationId,
        teamId: sources.agent.teamId,
      })
      await auditAgentStoreMutation(tx, actor, 'agent_listing.draft_created', listingId, {
        agentId, audience: body.audience, counts, number: sources.nextVersion, versionId: version.id,
      })
      return { audience: body.audience, counts, listingId, number: sources.nextVersion, versionId: version.id }
    })
  } catch (error) {
    if (picture) {
      await deps.files.delete(picture.attachment.id, sources.agent.organizationId, attribution).catch(() => undefined)
    }
    throw versionOpenRace(error) ?? error
  }
}
