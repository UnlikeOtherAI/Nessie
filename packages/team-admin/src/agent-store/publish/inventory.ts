import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import {
  AGENT_STORE_LIMITS,
  AgentStoreCategorySchema,
  type AgentStoreAudience,
  type AgentStoreInventory,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import {
  resolveAgentPublishAuthority,
  type AgentPublishAuthority,
  type AgentStoreDeps,
} from '../authority.js'
import { OPEN_VERSION_STATUSES } from '../catalogue/manage.js'
import {
  loadSourceChecklists,
  loadSourceDocuments,
  loadSourceMemories,
  loadSourceSchedules,
  type SourceAgent,
  type SourceChecklist,
  type SourceDocument,
  type SourceMemory,
  type SourceSchedule,
} from './sources.js'

/**
 * Step 1 of publishing (docs/plans/2026-10-05-agent-store/04-ui.md → §4):
 * what could travel from this agent, read as the publisher. The two
 * instruction documents always travel and are not listed.
 */

export type PublishSources = {
  agent: SourceAgent
  checklists: SourceChecklist[]
  documents: SourceDocument[]
  existing: {
    category: string
    description: string
    id: string
    lastAudience: AgentStoreAudience | null
    lastShowPublisher: boolean | null
    name: string
    openVersionId: string | null
    role: string
    summary: string
  } | null
  memories: SourceMemory[]
  nextVersion: number
  organizationName: string | null
  pictureAttachmentId: string | null
  schedules: SourceSchedule[]
  stayingMemories: number
  teamName: string | null
}

const clip = (value: string, max: number): string => value.trim().slice(0, max)

/**
 * Everything step 1 shows, loaded once. A draft re-checks its ticks against
 * this same load, so the inventory and the refusal cannot disagree. Learned
 * memories pass the one memory gate as the publisher.
 */
export const loadPublishSources = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  authority: AgentPublishAuthority,
): Promise<PublishSources> => {
  const agent: SourceAgent = {
    id: authority.agent.id,
    organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
  }
  const [listing, organization, team, picture, documents, memories, checklists, schedules] = await Promise.all([
    prisma.agentListing.findUnique({
      select: {
        category: true,
        description: true,
        id: true,
        name: true,
        role: true,
        summary: true,
        versions: {
          orderBy: { number: 'desc' },
          select: { audience: true, id: true, number: true, showPublisher: true, status: true },
          take: 1,
        },
      },
      where: { sourceAgentId: agent.id },
    }),
    prisma.organization.findUniqueOrThrow({ select: {externalOrgId:true,name: true },
      where: { id: agent.organizationId } }),
    prisma.team.findUnique({ select: {externalTeamId:true,name: true }, where: { id: agent.teamId } }),
    prisma.agent.findUniqueOrThrow({ select: { avatarAttachmentId: true }, where: { id: agent.id } }),
    loadSourceDocuments(prisma, agent),
    loadSourceMemories(prisma, agent),
    loadSourceChecklists(prisma, agent),
    loadSourceSchedules(prisma, agent, actor.actor.actorType === 'user' ? actor.actor.actorId : null),
  ])
  const readable = await deps.readableMemoryIds(actor, agent.id, memories.travelling.map((memory) => memory.id))
  const latest = listing?.versions[0] ?? null
  const open = latest && (OPEN_VERSION_STATUSES as readonly string[]).includes(latest.status) ? latest : null
  return {
    agent,
    checklists,
    documents,
    existing: listing
      ? {
        category: listing.category,
        description: listing.description,
        id: listing.id,
        lastAudience: latest?.audience ?? null,
        lastShowPublisher: latest?.showPublisher ?? null,
        name: listing.name,
        openVersionId: open?.id ?? null,
        role: listing.role,
        summary: listing.summary,
      }
      : null,
    memories: memories.travelling.filter((memory) => readable.has(memory.id)),
    nextVersion: (latest?.number ?? 0) + 1,
    organizationName: organization.externalOrgId === null ? organization.name : null,
    pictureAttachmentId: picture.avatarAttachmentId,
    schedules,
    stayingMemories: memories.staying,
    teamName: team?.externalTeamId === null ? team.name : null,
  }
}

/** `GET /api/v1/agents/:agentId/store/inventory` — may publish it. */
export const buildPublishInventory = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<AgentStoreInventory> => {
  const authority = await resolveAgentPublishAuthority(prisma, deps, actor, agentId)
  const sources = await loadPublishSources(prisma, deps, actor, authority)
  const existing = sources.existing
  const audience = existing?.lastAudience && authority.audiences.includes(existing.lastAudience)
    ? existing.lastAudience
    : 'team'
  return {
    checklists: sources.checklists.map((checklist) => ({
      id: checklist.id, name: checklist.name, steps: checklist.steps.length,
    })),
    documents: sources.documents.map((document) => ({
      defaultOn: document.defaultOn,
      folder: document.folder,
      id: document.id,
      refusal: document.refusal,
      role: document.role,
      selectable: document.selectable,
      title: document.title,
      updatedAt: document.updatedAt.toISOString(),
    })),
    hasPicture: sources.pictureAttachmentId !== null,
    listing: {
      audience,
      category: existing ? AgentStoreCategorySchema.parse(existing.category) : 'other',
      description: existing?.description ?? '',
      name: existing?.name ?? clip(authority.agent.name, AGENT_STORE_LIMITS.nameChars),
      role: existing?.role ?? clip(authority.agent.role, AGENT_STORE_LIMITS.roleChars),
      showPublisher: existing?.lastShowPublisher ?? false,
      summary: existing?.summary ?? '',
    },
    memories: sources.memories.map((memory) => ({
      id: memory.id,
      kind: memory.kind,
      learnedAt: memory.learnedAt.toISOString(),
      text: memory.text,
    })),
    nextVersion: sources.nextVersion,
    organizationName: sources.organizationName,
    schedules: sources.schedules.map((schedule) => ({
      cron: schedule.cron,
      id: schedule.id,
      intervalMinutes: schedule.intervalMinutes,
      name: schedule.name,
      refusal: schedule.refusal,
      selectable: schedule.selectable,
    })),
    staying: {
      files: sources.documents.filter((document) => document.refusal === 'not_text').length,
      memories: sources.stayingMemories,
      privateDocuments: sources.documents.filter((document) => document.refusal === 'private_source').length,
    },
    teamName: sources.teamName,
  }
}
