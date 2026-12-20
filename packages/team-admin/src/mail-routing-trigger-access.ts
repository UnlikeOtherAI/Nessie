import { Prisma, type PrismaClient } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { mailAutomationAgentAuthorized } from './mail-automation-authority.js'
import { prepareEmailTriggerAuthority } from './email-trigger-authority.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'

type Viewer = { organizationId: string; teamId: string; userId: string; uoaMembershipVerified?: boolean }
type Rule = { id: string; agentId: string | null; config: unknown }
const routingSchema = z.object({ accountId: z.string().uuid(), teamId: z.string().uuid(),
  source: z.enum(['mailbox', 'provider']) })

export const mailRoutingTriggerWhere: Prisma.AgentTriggerWhereInput = {
  config: { path: ['mailboxRouting'], not: Prisma.AnyNull },
}
const nonMailboxTriggerWhere: Prisma.AgentTriggerWhereInput = {
  config: { path: ['mailboxRouting'], equals: Prisma.AnyNull },
}

export const hasMailRoutingTrigger = (config: unknown): boolean =>
  isJsonRecord(config) && config.mailboxRouting != null

export const readMailRoutingViewer = async (
  prisma: PrismaClient, viewer: Viewer, actor: AuthorizedActionContext,
): Promise<Viewer | null> => {
  try {
    const source = await prepareEmailTriggerAuthority(prisma, { ...viewer, isManager: isAdminActor(actor) }, actor)
    return await source.viewer(prisma)
  } catch (error) {
    if (error instanceof EmailTriggerSetupError && error.status === 404) return null
    throw error
  }
}

/**
 * Whose mailbox a rule reads: the viewer's own, in a rule they set up, or one
 * their selected team shares. Answered from stored rows alone, so it can be
 * asked before the authority that may be down. Null for anyone else's.
 */
export const mailRoutingRuleMailbox = async (
  prisma: PrismaClient, viewer: Viewer, rule: Rule,
): Promise<{ accountId: string; agentId: string; source: 'mailbox' | 'provider' } | null> => {
  if (!rule.agentId || !isJsonRecord(rule.config)) return null
  const parsed = routingSchema.safeParse(rule.config.mailboxRouting)
  if (!parsed.success || parsed.data.teamId !== viewer.teamId) return null
  const { accountId, source } = parsed.data
  if (source === 'provider' && !await prisma.agent.count({ where: {
    id: rule.agentId, organizationId: viewer.organizationId, agentKind: 'personal_assistant', deletedAt: null,
  } })) return null
  const scope = { id: accountId, organizationId: viewer.organizationId, status: 'active' as const }
  const account = source === 'mailbox'
    ? await prisma.mailboxConnection.findFirst({ where: { ...scope, clientsOnly: false,
      OR: [{ ownerUserId: viewer.userId, teamId: null }, { ownerUserId: null, teamId: viewer.teamId }] },
    select: { ownerUserId: true } })
    : await prisma.commsConnection.findFirst({ where: { ...scope, ownerUserId: viewer.userId, teamId: viewer.teamId,
      provider: 'google' }, select: { ownerUserId: true } })
  if (!account || (account.ownerUserId !== null && rule.config.createdByUserId !== viewer.userId)) return null
  return { accountId, agentId: rule.agentId, source }
}

/** The selected team and current connection grant are part of the trigger's audience. */
export const canReadMailRoutingTrigger = async (
  prisma: PrismaClient, viewer: Viewer, rule: Rule, verify?: () => Promise<Viewer | null>,
): Promise<boolean> => {
  const mailbox = await mailRoutingRuleMailbox(prisma, viewer, rule)
  if (!mailbox) return false
  const current = verify ? await verify() : viewer
  return current !== null && mailAutomationAgentAuthorized(prisma, { ...mailbox,
    organizationId: viewer.organizationId, teamId: viewer.teamId, ownerUserId: viewer.userId,
    uoaMembershipVerified: current.uoaMembershipVerified })
}

/** Exclude inaccessible rows before search, counts, activity previews and pagination. */
export const mailRoutingTriggerVisibility = async (
  prisma: PrismaClient, viewer: Viewer, base: Prisma.AgentTriggerWhereInput, actor?: AuthorizedActionContext,
): Promise<Prisma.AgentTriggerWhereInput> => {
  const candidates = await prisma.agentTrigger.findMany({ where: { AND: [base, mailRoutingTriggerWhere,
    { config: { path: ['mailboxRouting', 'teamId'], equals: viewer.teamId } }] },
  select: { id: true, agentId: true, config: true } })
  if (!candidates.length) return nonMailboxTriggerWhere
  // Ask once, and only if a rule could be ours. Another person's private
  // rule must stay invisible even when the authority cannot answer.
  let current: Promise<Viewer | null> | undefined
  const verify = actor ? () => current ??= readMailRoutingViewer(prisma, viewer, actor) : undefined
  const allowed: string[] = []
  for (const row of candidates) if (await canReadMailRoutingTrigger(prisma, viewer, row, verify)) allowed.push(row.id)
  return { OR: [nonMailboxTriggerWhere, { id: { in: allowed } }] }
}

export const withoutMailRoutingTriggers = nonMailboxTriggerWhere
