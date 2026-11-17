import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import type { LiveEntitlements } from './uoa-live-entitlements.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'
import { canReadAgentMailbox, type MailboxAuthorityDeps } from './agent-mailbox-access.js'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

import {
  canUserReadDisclosureBasis,
  type DisclosureAccessPrisma,
  type DisclosureBasisReadFacts,
} from './disclosure-access.js'

export type RunDisclosurePrisma = DisclosureAccessPrisma & Pick<PrismaClient, 'run' | 'runBasisScope'>

/** The ordinary run-derived reader's exact source boundary, also used by joined page reads. */
export const runDerivedSourceWhere = (input: {
  organizationId: string; userId: string; teamId?: string | null
}): Prisma.RunWhereInput => ({ thread: { channel: {
  organizationId: input.organizationId,
  ...(input.teamId ? channelInTeamWhere(input.teamId) : {}),
  OR: [{ visibility: 'public' }, { members: { some: { userId: input.userId } } },
    { systemChannelType: 'agent_email', agentMailbox: { isNot: null } }],
} } })

export type RunDerivedReadSource = {
  id: string; agentId: string | null
  thread: { channelId: string; channel: { systemChannelType: string | null;
    agentMailbox: { id: string; teamId: string } | null };
    emailConversation: { id: string } | null }
  triggerMessage: { id: string; basisScopes: Array<{ scopeType: string; scopeId: string }>;
    disclosureSources: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }> } | null
}

export type RunBasisReadFacts = {
  organizationId: string; userId: string; teamId: string; uoaMembershipVerified: boolean
  runId: string; source: { agentId: string | null; thread: { channelId: string } } | null
  basis: Array<{ scopeType: string; scopeId: string }>
  disclosure?: DisclosureBasisReadFacts
}

export type RunDerivedReadFacts = Omit<RunBasisReadFacts, 'source'> & { source: RunDerivedReadSource | null;
  mailboxAuthority?: MailboxAuthorityDeps['preparedRead'] }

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
    readFacts?: RunBasisReadFacts
  },
): Promise<boolean> => {
  if (input.liveEntitlements
    && !liveEntitlementsMatchReader(input.liveEntitlements, input.organizationId, input.userId)) return false
  const facts = input.readFacts
  const exact = facts?.organizationId === input.organizationId && facts.userId === input.userId
    && facts.runId === input.runId && facts.uoaMembershipVerified === (input.liveEntitlements?.kind === 'uoa')
    && facts.teamId === (input.sourceActor?.tenant.teamId ?? input.sourceActor?.actionContext.teamId)
  const basis = exact ? facts.basis : await prisma.runBasisScope.findMany({
    where: { runId: input.runId },
    select: { scopeType: true, scopeId: true },
  })
  if (basis.length === 0) return true

  // A run has no reply relation to join. Its destination channel is therefore
  // the only valid standing-grant destination, and a per-message grant cannot
  // release the reasoning for every run in that channel.
  const run = exact ? facts.source : await prisma.run.findUnique({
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
    ...(exact ? { readFacts: facts.disclosure } : {}),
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
    readFacts?: RunDerivedReadFacts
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

  const facts = input.readFacts
  const exact = facts?.organizationId === input.organizationId && facts.userId === input.userId
    && facts.teamId === teamId && facts.runId === input.runId
    && facts.uoaMembershipVerified === (input.liveEntitlements?.kind === 'uoa')
  const run = exact ? facts.source : await prisma.run.findFirst({
    where: {
      id: input.runId,
      ...runDerivedSourceWhere({ ...input, teamId }),
    },
    select: {
      agentId: true,
      id: true,
      thread: { select: { channelId: true, channel: { select: {
        systemChannelType: true, agentMailbox: { select: { id: true, teamId: true } },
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
  const mailbox = run.thread.channel?.agentMailbox
  const mailThread = run.thread.channel?.systemChannelType === 'agent_email' || run.thread.emailConversation
  if (mailbox && mailThread && !await canReadAgentMailbox(prisma as PrismaClient, {
    mailboxId: mailbox.id, teamId: mailbox.teamId, organizationId: input.organizationId,
    userId: input.userId, uoaIdentity: input.uoaIdentity,
  }, { liveEntitlements: input.liveEntitlements,
    ...(exact ? { preparedRead: facts.mailboxAuthority } : {}) })) return false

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
    ...(exact ? { readFacts: facts.disclosure } : {}),
  }))) return false

  return canUserReadRunBasis(prisma, {
    organizationId: input.organizationId,
    runId: run.id,
    ...(exact ? { readFacts: facts } : {}),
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
