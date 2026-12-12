import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { AGENT_PORTRAIT_OWNER_KIND, agentInTeamWhere, conversableSiteAgentFilter, enqueueQueueJob } from '@nessie/db'
import {
  canEditAgent,
  type AgentEditActor,
  type FileService,
  type LedgerAttribution,
  type LedgerIdentityService,
} from '@nessie/runtime'
import {
  AGENT_PORTRAIT_DRAW_TOPIC,
  AgentPortraitDrawJobPayloadSchema,
  agentPortraitDrawJobKey,
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type AgentAvatarStyle,
  type AgentPortraitDrawJobPayload,
  type AgentPortraitRedrawSummary,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import {
  generateAgentAvatar,
  generatedAvatarFields,
  type AvatarPromptWriter,
} from './agent-avatar-generation.js'
import { resolveAgentAvatarStyle, sameAgentAvatarStyle } from './agent-avatar-style.js'
import { drawTemplatePortrait } from './agent-templates/portraits.js'
import {
  copyStockPortrait,
  listingStockPortrait,
  missingListingPresets,
  stockAvatarFields,
  stockPortraitForAgent,
} from './agent-portrait-stock.js'

/**
 * Redrawing portraits in a team's style, and drawing a listing's stock, in the
 * background (docs/standards/agent-portraits.md).
 *
 * A team redraw covers the agents the presser may edit in the selected team.
 * An uploaded picture is a person's own and is never replaced; a portrait that
 * already matches is left alone. A shop agent whose stock exists in the style
 * takes a free copy; every other portrait is a drawing billed to the team.
 */

const PORTRAIT_COMPONENT = 'agent-avatar-image'

type PortraitAgentRow = {
  avatarAttachmentId: string | null
  avatarOrigin: string | null
  avatarStyle: Prisma.JsonValue
  id: string
  organizationId: string
  ownerUserId: string | null
  recruitKey: string | null
  systemManaged: boolean
  visibility: string
}

const portraitAgentSelect = {
  avatarAttachmentId: true, avatarOrigin: true, avatarStyle: true, id: true, organizationId: true,
  ownerUserId: true, recruitKey: true, systemManaged: true, visibility: true,
} as const

/** Whether a redraw leaves this portrait as it is, and why. */
const keptPortrait = (
  agent: Pick<PortraitAgentRow, 'avatarAttachmentId' | 'avatarOrigin' | 'avatarStyle'>,
  style: AgentAvatarStyle,
  replaceUntracked: boolean,
): 'uploaded' | 'current' | null => {
  if (!agent.avatarAttachmentId) return null
  if (agent.avatarOrigin === 'uploaded') return 'uploaded'
  // A portrait older than origin tracking may be somebody's upload. Only the
  // one-off redraw of every agent, asked for explicitly, replaces it.
  if (agent.avatarOrigin === null && !replaceUntracked) return 'uploaded'
  return sameAgentAvatarStyle(agent.avatarStyle, style) ? 'current' : null
}

export type PortraitRedrawPlan = {
  summary: AgentPortraitRedrawSummary
  agentIds: string[]
}

export const planTeamPortraitRedraw = async (
  prisma: PrismaClient,
  input: { editActor: AgentEditActor; organizationId: string; teamId: string },
): Promise<PortraitRedrawPlan> => {
  const { style } = await resolveAgentAvatarStyle(prisma, input)
  const agents = await prisma.agent.findMany({
    orderBy: { createdAt: 'asc' },
    select: portraitAgentSelect,
    where: {
      AND: [agentInTeamWhere(input.teamId)],
      deletedAt: null,
      organizationId: input.organizationId,
      siteAgentInstallation: conversableSiteAgentFilter(),
      systemManaged: false,
    },
  })
  const summary: AgentPortraitRedrawSummary = { billed: 0, current: 0, free: 0, style, uploaded: 0 }
  const agentIds: string[] = []
  for (const agent of agents) {
    if (!(await canEditAgent(prisma, input.editActor, agent))) continue
    const kept = keptPortrait(agent, style, false)
    if (kept) {
      summary[kept] += 1
      continue
    }
    agentIds.push(agent.id)
    if (await stockPortraitForAgent(prisma, agent, style)) summary.free += 1
    else summary.billed += 1
  }
  return { agentIds, summary }
}

/** The person a background drawing is made for, as a call made for them acts. */
export const portraitBillingActor = (billing: AgentPortraitDrawJobPayload['billing'], requestId: string):
AuthorizedActionContext => ({
  actor: { actorId: billing.userId, actorType: 'user', roles: ['member'] },
  actionContext: {
    effectiveUserId: parseUserId(billing.userId),
    purpose: PORTRAIT_COMPONENT,
    requestId,
    teamId: parseTeamId(billing.teamId),
    ...(billing.uoaIdentity ? { uoaIdentity: billing.uoaIdentity } : {}),
  },
  tenant: { organizationId: parseOrganizationId(billing.organizationId), teamId: parseTeamId(billing.teamId) },
})

/**
 * Who pays for drawings this person starts: their selected team, as them, with
 * their session's UOA identity when it has one. Null without a selected team.
 */
export const portraitBillingOf = (actor: AuthorizedActionContext): AgentPortraitDrawJobPayload['billing'] | null => {
  const teamId = actor.tenant.teamId
  if (!teamId || actor.actor.actorType !== 'user') return null
  const uoaIdentity = actor.actionContext.uoaIdentity
  return {
    organizationId: actor.tenant.organizationId,
    teamId,
    userId: actor.actor.actorId,
    ...(uoaIdentity ? { uoaIdentity } : {}),
  }
}

export const enqueuePortraitDraws = async (
  db: Prisma.TransactionClient | PrismaClient,
  input: {
    billing: AgentPortraitDrawJobPayload['billing']
    requestId: string
    targets: AgentPortraitDrawJobPayload['target'][]
  },
): Promise<void> => {
  for (const target of input.targets) {
    const subject = target.kind === 'agent' ? target.agentId
      : target.kind === 'listing' ? `${target.listingId}:${target.preset}`
        : `${target.templateId}:${target.memberId}:${target.preset}`
    await enqueueQueueJob(db, {
      idempotencyKey: agentPortraitDrawJobKey({ requestId: input.requestId, subject }),
      // A retry spends the prompt writer and may spend a render again.
      maxAttempts: 2,
      payload: AgentPortraitDrawJobPayloadSchema.parse({ billing: input.billing, target }),
      topic: AGENT_PORTRAIT_DRAW_TOPIC,
    })
  }
}

export type PortraitDrawDeps = {
  files: FileService
  /** The image transport; tests pass a stub, production uses Ledger's. */
  imageRequest?: (url: URL, init: RequestInit) => Promise<Response>
  /** The image-prompt writer; tests pass a stub, production uses OpenAI on Ledger. */
  writePrompt?: AvatarPromptWriter
  ledgerIdentity: LedgerIdentityService | null
  modelConfig: Pick<ModelConfig, 'apiKey' | 'baseUrl' | 'imagePurposeApiId'>
  prisma: PrismaClient
}

const keptIn = (place: { organizationId: string; teamId: string }, actor: AuthorizedActionContext,
  extra: Partial<LedgerAttribution> = {}): LedgerAttribution => ({
  actorId: actor.actor.actorId,
  actorType: 'user',
  organizationId: place.organizationId,
  systemComponent: PORTRAIT_COMPONENT,
  teamId: place.teamId,
  userId: actor.actor.actorId,
  ...extra,
})

const drawAgentPortrait = async (
  deps: PortraitDrawDeps,
  actor: AuthorizedActionContext,
  target: Extract<AgentPortraitDrawJobPayload['target'], { kind: 'agent' }>,
): Promise<void> => {
  const agent = await deps.prisma.agent.findFirst({
    select: { ...portraitAgentSelect, name: true, role: true, systemPrompt: true, teamId: true },
    where: { deletedAt: null, id: target.agentId, systemManaged: false },
  })
  if (!agent?.teamId || !agent.organizationId || keptPortrait(agent, target.style, target.replaceUntracked)) return
  const place = { organizationId: agent.organizationId, teamId: agent.teamId }
  const storage = keptIn(place, actor, { agentId: agent.id })
  const stock = await stockPortraitForAgent(deps.prisma, agent, target.style)
  const copied = stock
    ? await copyStockPortrait(deps.files, stock, { ...place, uploaderId: actor.actor.actorId }, storage)
    : null
  const fields = stock && copied
    ? stockAvatarFields(copied, stock)
    : generatedAvatarFields(await generateAgentAvatar({
      actorContext: actor,
      agent: { id: agent.id, name: agent.name, role: agent.role, systemPrompt: agent.systemPrompt },
      config: deps.modelConfig,
      fileService: deps.files,
      ...(deps.imageRequest ? { imageRequest: deps.imageRequest } : {}),
      ledgerIdentity: deps.ledgerIdentity,
      storeIn: { attribution: storage, ...place },
      style: target.style,
      ...(deps.writePrompt ? { writePrompt: deps.writePrompt } : {}),
    }))
  // Only over the portrait this job read: a picture somebody set meanwhile wins.
  await deps.prisma.agent.updateMany({
    data: fields,
    where: { avatarAttachmentId: agent.avatarAttachmentId, deletedAt: null, id: agent.id },
  })
}

const drawListingPortrait = async (
  deps: PortraitDrawDeps,
  actor: AuthorizedActionContext,
  target: Extract<AgentPortraitDrawJobPayload['target'], { kind: 'listing' }>,
): Promise<void> => {
  if (await listingStockPortrait(deps.prisma, target.listingId, { preset: target.preset })) return
  const listing = await deps.prisma.agentListing.findUnique({
    select: {
      name: true, organizationId: true, role: true, status: true, teamId: true,
      publishedVersion: { select: { items: { select: { preparedText: true }, where: { kind: 'identity' } } } },
    },
    where: { id: target.listingId },
  })
  if (!listing || listing.status !== 'listed') return
  const place = { organizationId: listing.organizationId, teamId: listing.teamId }
  const generated = await generateAgentAvatar({
    actorContext: actor,
    agent: {
      name: listing.name,
      role: listing.role,
      systemPrompt: listing.publishedVersion?.items[0]?.preparedText ?? null,
    },
    config: deps.modelConfig,
    fileService: deps.files,
    ...(deps.imageRequest ? { imageRequest: deps.imageRequest } : {}),
    ledgerIdentity: deps.ledgerIdentity,
    storeIn: { attribution: keptIn(place, actor), ...place },
    style: { preset: target.preset },
    ...(deps.writePrompt ? { writePrompt: deps.writePrompt } : {}),
  })
  try {
    await deps.prisma.agentPortrait.create({
      data: {
        attachmentId: generated.avatarAttachmentId,
        backgroundColor: generated.avatarBackgroundColor,
        memberKey: '',
        ownerId: target.listingId,
        ownerKind: AGENT_PORTRAIT_OWNER_KIND.LISTING,
        style: target.preset,
      },
    })
  } catch (error) {
    // A parallel run drew the same style first: keep theirs, drop this copy.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error
    await deps.files.delete(generated.avatarAttachmentId, place.organizationId, keptIn(place, actor))
  }
}

export const executePortraitDrawJob = async (deps: PortraitDrawDeps, job: { payload: unknown }): Promise<void> => {
  const payload = AgentPortraitDrawJobPayloadSchema.parse(job.payload)
  const actor = portraitBillingActor(payload.billing, randomUUID())
  if (payload.target.kind === 'agent') await drawAgentPortrait(deps, actor, payload.target)
  else if (payload.target.kind === 'listing') await drawListingPortrait(deps, actor, payload.target)
  else {
    const place = { organizationId: payload.billing.organizationId, teamId: payload.billing.teamId }
    await drawTemplatePortrait(deps, actor, payload.target, { ...place, attribution: keptIn(place, actor) })
  }
}

/**
 * The one-off redraw of every agent in the installation and the stock every
 * listed listing still lacks, each agent in its own team's style. Run by a
 * platform super-admin and paid by their own team. Uploaded pictures stay.
 */
export const planPlatformPortraitRedraw = async (
  prisma: PrismaClient,
): Promise<{ agents: number; kept: number; listingPortraits: number; targets: AgentPortraitDrawJobPayload['target'][] }> => {
  const agents = await prisma.agent.findMany({
    orderBy: { createdAt: 'asc' },
    select: { ...portraitAgentSelect, teamId: true },
    where: {
      deletedAt: null,
      siteAgentInstallation: conversableSiteAgentFilter(),
      systemManaged: false,
      teamId: { not: null },
    },
  })
  const styles = new Map<string, AgentAvatarStyle>()
  const targets: AgentPortraitDrawJobPayload['target'][] = []
  let kept = 0
  for (const agent of agents) {
    if (!agent.organizationId || !agent.teamId) continue
    const key = `${agent.organizationId}:${agent.teamId}`
    const style = styles.get(key)
      ?? (await resolveAgentAvatarStyle(prisma, { organizationId: agent.organizationId, teamId: agent.teamId })).style
    styles.set(key, style)
    if (keptPortrait(agent, style, true)) kept += 1
    else targets.push({ agentId: agent.id, kind: 'agent', replaceUntracked: true, style })
  }
  const agentCount = targets.length
  const listings = await prisma.agentListing.findMany({ select: { id: true }, where: { status: 'listed' } })
  for (const listing of listings) {
    for (const preset of await missingListingPresets(prisma, listing.id)) {
      targets.push({ kind: 'listing', listingId: listing.id, preset })
    }
  }
  return { agents: agentCount, kept, listingPortraits: targets.length - agentCount, targets }
}
