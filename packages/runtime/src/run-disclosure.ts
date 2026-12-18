import { Prisma, type PrismaClient } from '@prisma/client'
import { channelInTeamSql, channelInTeamWhere, type TeamViewer } from '@nessie/db'
import type { LiveEntitlements } from './uoa-live-entitlements.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'
import { canReadAgentMailbox } from './agent-mailbox-access.js'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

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
          ...(teamId ? channelInTeamWhere(teamId, input.userId) : {}),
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
      id: true,
      basisScopes: { select: { scopeType: true, scopeId: true } },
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

  if (run.basisScopes.length === 0) return true
  return canUserReadDisclosureBasis(prisma, {
    agentId: run.agentId,
    basis: run.basisScopes,
    channelId: run.thread.channelId,
    messageId: null,
    organizationId: input.organizationId,
    sourceActor: input.sourceActor, liveEntitlements: input.liveEntitlements,
    uoaIdentity: input.uoaIdentity,
    userId: input.userId,
  })
}

/**
 * Batched equivalent of `canUserReadRunDerivedRecord`: evaluates a whole page
 * of distinct `runId`s in one `run.findMany` query instead of N×2–3 queries.
 */
export const filterReadableRunDerivedIds = async (
  prisma: RunDisclosurePrisma,
  input: {
    organizationId: string
    runIds: readonly string[]
    sourceActor?: AuthorizedActionContext
    liveEntitlements?: LiveEntitlements
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<Set<string>> => {
  const uniqueRunIds = [...new Set(input.runIds)]
  if (uniqueRunIds.length === 0) return new Set()
  if (input.liveEntitlements
    && !liveEntitlementsMatchReader(input.liveEntitlements, input.organizationId, input.userId)) return new Set()
  const source = input.sourceActor
  const teamId = source?.tenant.teamId ?? source?.actionContext.teamId
  if (source && (!teamId || source.tenant.organizationId !== input.organizationId
    || (source.actor.actorType === 'user' ? source.actor.actorId : source.actionContext.effectiveUserId) !== input.userId
    || source.tenant.teamId && source.actionContext.teamId
      && source.tenant.teamId !== source.actionContext.teamId)) return new Set()

  const runs = await prisma.run.findMany({
    where: {
      id: { in: uniqueRunIds },
      thread: {
        channel: {
          organizationId: input.organizationId,
          ...(teamId ? channelInTeamWhere(teamId, input.userId) : {}),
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
      id: true,
      basisScopes: { select: { scopeType: true, scopeId: true } },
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

  const allowed = new Set<string>()
  const checks = await Promise.all(runs.map(async (run) => {
    const mailbox = run.thread.channel?.agentMailbox
    const mailThread = run.thread.channel?.systemChannelType === 'agent_email' || run.thread.emailConversation
    if (mailbox && mailThread && !await canReadAgentMailbox(prisma as PrismaClient, {
      mailboxId: mailbox.id, teamId: mailbox.teamId, organizationId: input.organizationId,
      userId: input.userId, uoaIdentity: input.uoaIdentity,
    }, { liveEntitlements: input.liveEntitlements })) return null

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
    }))) return null

    if (run.basisScopes.length > 0 && !(await canUserReadDisclosureBasis(prisma, {
      agentId: run.agentId,
      basis: run.basisScopes,
      channelId: run.thread.channelId,
      messageId: null,
      organizationId: input.organizationId,
      sourceActor: input.sourceActor, liveEntitlements: input.liveEntitlements,
      uoaIdentity: input.uoaIdentity,
      userId: input.userId,
    }))) return null

    return run.id
  }))
  for (const id of checks) {
    if (id) allowed.add(id)
  }
  return allowed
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
 * The room rule of the search-safe run admission, in SQL, shared by every
 * ticket search arm and the per-row `runIsSearchSafe` check so the two never
 * drift. `ch` must be the joined `channels` row of the producing run.
 *
 * Only a live, ordinary, non-system public room of the selected team admits a
 * run-derived ticket: DMs and system rooms are participant-only even when their
 * stored visibility says public (`buildAccessibleChannelWhere`), and a sibling
 * team's public room is outside the team boundary. A room with an agent
 * mailbox behind it is excluded (fail closed).
 */
export const searchSafeRunChannelSql = (input: {
  channel: Prisma.Sql
  organizationId: Prisma.Sql
  teamId: string | null | undefined
  /** Who is searching: a guest of the team finds only their projects' rooms. */
  viewer: TeamViewer
}): Prisma.Sql => {
  const { channel, organizationId, teamId, viewer } = input
  return Prisma.sql`
    ${channel}.organization_id = ${organizationId}
    AND ${channel}.deleted_at IS NULL
    AND ${channel}.dashboard_id IS NULL
    AND ${channel}.type = 'standard'
    AND ${channel}.system_channel_type IS NULL
    AND ${channel}.visibility = 'public'
    AND ${channelInTeamSql(channel, teamId, viewer)}
    AND NOT EXISTS (SELECT 1 FROM agent_mailboxes am WHERE am.channel_id = ${channel}.id)`
}

/**
 * The run half of the search-safe admission, given `r` (the `runs` row) and
 * `ch` (its room): the room rule above, no basis on the run itself, and no
 * basis or private-conversation lineage on its trigger message.
 */
export const searchSafeRunSql = (input: {
  run: Prisma.Sql
  channel: Prisma.Sql
  organizationId: Prisma.Sql
  teamId: string | null | undefined
  viewer: TeamViewer
}): Prisma.Sql => Prisma.sql`
  ${searchSafeRunChannelSql(input)}
  AND NOT EXISTS (SELECT 1 FROM run_basis_scopes rbs WHERE rbs.run_id = ${input.run}.id)
  AND (${input.run}.trigger_message_id IS NULL OR (
    NOT EXISTS (SELECT 1 FROM message_basis_scopes mbs WHERE mbs.message_id = ${input.run}.trigger_message_id)
    AND NOT EXISTS (SELECT 1 FROM message_disclosure_sources mds WHERE mds.message_id = ${input.run}.trigger_message_id)
  ))`

/**
 * A tool-search result cannot itself carry channel or run provenance into the
 * model response. Keep that doorway to basis-free runs of a live, ordinary,
 * public room in the selected team until the tool result has a consumed-source
 * sink that records every returned lineage. The rule is `searchSafeRunSql`,
 * the same SQL fragment the ticket search arms compose into their queries.
 */
export const runIsSearchSafe = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  input: {
    runId: string | null
    organizationId: string
    /** The selected team; absent fails closed. */
    teamId?: string | null
    viewer: TeamViewer
  },
): Promise<boolean> => {
  if (!input.runId) return true
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r.id FROM runs r
    JOIN threads th ON th.id = r.thread_id
    JOIN channels ch ON ch.id = th.channel_id
    WHERE r.id = ${input.runId}::uuid
      AND ${searchSafeRunSql({
        run: Prisma.sql`r`,
        channel: Prisma.sql`ch`,
        organizationId: Prisma.sql`${input.organizationId}::uuid`,
        teamId: input.teamId,
        viewer: input.viewer,
      })}
    LIMIT 1`)
  return rows.length > 0
}
