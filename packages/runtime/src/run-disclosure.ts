import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import type { LiveEntitlements } from './uoa-live-entitlements.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'
import { canReadAgentMailbox } from './agent-mailbox-access.js'
import { parsePrivateAgentHomeKey, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { canReadPrivateTicketWorkSource } from './private-ticket-work-read.js'

import {
  canUserReadDisclosureBasis,
  type DisclosureAccessPrisma,
} from './disclosure-access.js'

export type RunDisclosurePrisma = DisclosureAccessPrisma & Pick<PrismaClient, 'run' | 'runBasisScope'>

/** May this viewer read material derived from a given run? */
export const canUserReadRunBasis = async (
  prisma: RunDisclosurePrisma,
  input: {
    organizationId: string
    runId: string
    /** Current request/run assertion; explicit undefined for a no-IdP read. */
    sourceActor?: AuthorizedActionContext
    liveEntitlements?: LiveEntitlements
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<boolean> => {
  if (input.liveEntitlements
    && !liveEntitlementsMatchReader(input.liveEntitlements, input.organizationId, input.userId)) return false
  const basis = await prisma.runBasisScope.findMany({
    where: { runId: input.runId },
    select: { scopeType: true, scopeId: true },
  })
  if (basis.length === 0) return true

  // A run has no reply relation to join. Its destination channel is therefore
  // the only valid standing-grant destination, and a per-message grant cannot
  // release the reasoning for every run in that channel.
  const run = await prisma.run.findUnique({
    where: { id: input.runId },
    select: { agentId: true, thread: { select: { channelId: true } } },
  })
  if (!run?.thread) return false

  return canUserReadDisclosureBasis(prisma, {
    agentId: run.agentId,
    basis,
    channelId: run.thread.channelId,
    messageId: null,
    organizationId: input.organizationId,
    sourceActor: input.sourceActor, liveEntitlements: input.liveEntitlements,
    uoaIdentity: input.uoaIdentity,
    userId: input.userId,
  })
}

/**
 * Tasks, plans, and child-agent summaries can retain the run prompt before a
 * reply exists. They inherit both the run channel entitlement and provenance.
 */
export const canUserReadRunDerivedRecord = async (
  prisma: RunDisclosurePrisma,
  input: {
    organizationId: string
    runId: string | null
    /** Current request/run assertion; explicit undefined for a no-IdP read. */
    sourceActor?: AuthorizedActionContext
    liveEntitlements?: LiveEntitlements
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<boolean> => {
  if (input.liveEntitlements
    && !liveEntitlementsMatchReader(input.liveEntitlements, input.organizationId, input.userId)) return false
  if (!input.runId) return true
  const source = input.sourceActor
  const teamId = source?.tenant.teamId ?? source?.actionContext.teamId
  if (source && (!teamId || source.tenant.organizationId !== input.organizationId
    || (source.actor.actorType === 'user' ? source.actor.actorId : source.actionContext.effectiveUserId) !== input.userId
    || source.tenant.teamId && source.actionContext.teamId
      && source.tenant.teamId !== source.actionContext.teamId)) return false

  const run = await prisma.run.findFirst({
    where: {
      id: input.runId,
      thread: {
        channel: {
          organizationId: input.organizationId,
          ...(teamId ? channelInTeamWhere(teamId) : {}),
          OR: [
            { visibility: 'public' },
            { members: { some: { userId: input.userId } } },
            { systemChannelType: 'agent_email', agentMailbox: { isNot: null } },
          ],
        },
      },
    },
    select: {
      agentId: true,
      agent: { select: { teamId: true, visibility: true } },
      id: true,
      ticketWork: { select: { projectId: true, task: { select: { organizationId: true, projectId: true } } } },
      thread: { select: { channelId: true, channel: { select: {
        dmKey: true, systemChannelType: true, agentMailbox: { select: { id: true, teamId: true } },
      } }, emailConversation: { select: { id: true } } } },
      triggerMessage: {
        select: {
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          id: true,
        },
      },
    },
  })
  if (!run) return false
  const home = parsePrivateAgentHomeKey(run.thread.channel?.dmKey)
  if (run.ticketWork && (home || run.agent.visibility === 'private')) {
    const work = run.ticketWork
    const privateTeamId = teamId ?? run.agent.teamId
    if (!home || home.organizationId !== input.organizationId || home.agentId !== run.agentId
      || !privateTeamId || !work.task.projectId || work.task.organizationId !== input.organizationId
      || !await canReadPrivateTicketWorkSource(prisma, { ...input, teamId: privateTeamId,
        ownerUserId: home.ownerUserId, agentId: run.agentId,
        projectIds: [work.projectId, work.task.projectId] })) return false
  }
  const mailbox = run.thread.channel?.agentMailbox
  const mailThread = run.thread.channel?.systemChannelType === 'agent_email' || run.thread.emailConversation
  if (mailbox && mailThread && !await canReadAgentMailbox(prisma as PrismaClient, {
    mailboxId: mailbox.id, teamId: mailbox.teamId, organizationId: input.organizationId,
    userId: input.userId, uoaIdentity: input.uoaIdentity,
  }, { liveEntitlements: input.liveEntitlements })) return false

  // A hidden trigger may already carry its private basis while the run is
  // planning and before the durable RunBasisScope is written.
  const trigger = run.triggerMessage
  if (trigger && trigger.basisScopes.length > 0 && !(await canUserReadDisclosureBasis(prisma, {
    agentId: run.agentId,
    basis: trigger.basisScopes,
    channelId: run.thread.channelId,
    disclosureSources: trigger.disclosureSources,
    messageId: trigger.id,
    organizationId: input.organizationId,
    sourceActor: input.sourceActor, liveEntitlements: input.liveEntitlements,
    uoaIdentity: input.uoaIdentity,
    userId: input.userId,
  }))) return false

  return canUserReadRunBasis(prisma, {
    organizationId: input.organizationId,
    runId: run.id,
    sourceActor: input.sourceActor, liveEntitlements: input.liveEntitlements,
    uoaIdentity: input.uoaIdentity,
    userId: input.userId,
  })
}

/**
 * A search result has no place to carry a run's private basis into a model
 * response. Tool search therefore excludes any run that carries one, even
 * when the acting person could read it, unless the caller explicitly records
 * that provenance before presenting the row.
 */
export const runCarriesDisclosureBasis = async (
  prisma: Pick<PrismaClient, 'run'>,
  runId: string | null,
): Promise<boolean> => {
  if (!runId) return false
  return Boolean(await prisma.run.findFirst({
    where: {
      id: runId,
      OR: [
        { basisScopes: { some: {} } },
        {
          triggerMessage: {
            OR: [
              { basisScopes: { some: {} } },
              { disclosureSources: { some: {} } },
            ],
          },
        },
      ],
    },
    select: { id: true },
  }))
}

/**
 * A tool-search result cannot itself carry channel or run provenance into the
 * model response. Keep that doorway to public, basis-free runs until the tool
 * result has a consumed-source sink that records every returned lineage.
 */
export const runIsSearchSafe = async (
  prisma: Pick<PrismaClient, 'run'>,
  runId: string | null,
): Promise<boolean> => {
  if (!runId) return true
  return Boolean(await prisma.run.findFirst({
    where: {
      id: runId,
      thread: { channel: { visibility: 'public' } },
      NOT: [
        { basisScopes: { some: {} } },
        { triggerMessage: { basisScopes: { some: {} } } },
        { triggerMessage: { disclosureSources: { some: {} } } },
      ],
    },
    select: { id: true },
  }))
}
