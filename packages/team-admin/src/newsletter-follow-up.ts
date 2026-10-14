import { Prisma } from '@prisma/client'
import { NEWSLETTER_ACTIVITY_EVENT } from '@nessie/schemas'

import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'
import { requireNewsletterAgent } from './newsletter-senders.js'
import { mergeTriggerConfigPreservingIdentity } from './trigger-config-identity.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { internalEventConfigAsInput, resolveInternalEventTrigger } from './trigger-internal-event-config.js'
import { internalEventTriggerColumns } from './trigger-internal-event-write.js'

/**
 * Choosing a follow-up agent in Clients › Newsletter is the whole setup
 * (docs/standards/newsletter.md → "Follow-up"): the write that names an agent
 * — the team's default, a list's, a campaign's — calls this in its own
 * transaction, and the agent then holds an enabled `newsletter.activity`
 * trigger, installed by the person who chose it.
 *
 * - No trigger yet: one is created, resolved as the Triggers routes resolve
 *   one (`resolveInternalEventTrigger`: the install hook's authorisation and
 *   the team's follow-up room).
 * - A trigger somebody paused, or one its health stopped: choosing the agent
 *   again is the person saying it follows up, so it is resolved again with
 *   them in the installer's place and switched back on. Wakes that were
 *   already waiting stay: the campaign's cursor has moved past what they hold.
 * - A live trigger is left as it is, its installer included.
 *
 * Throws `TriggerConfigRefusalError` when the agent cannot follow up.
 */
export type NewsletterFollowUpTrigger = { triggerId: string; change: 'none' | 'created' | 'resumed' }

export const ensureNewsletterFollowUpTrigger = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; agentId: string; userId: string },
): Promise<NewsletterFollowUpTrigger> => {
  // One trigger per agent: two people choosing the same agent at once would otherwise both create it.
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`newsletter-follow-up:${input.agentId}`}, 0))`,
  )
  // The team is the boundary: another team's agent is as missing as no agent.
  const agent = await tx.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, teamId: input.teamId },
    select: { id: true, name: true },
  })
  if (!agent) throw new TriggerConfigRefusalError([{ path: 'config', reason: 'no such agent in this team' }])
  const existing = await tx.agentTrigger.findFirst({
    where: { agentId: agent.id, eventName: NEWSLETTER_ACTIVITY_EVENT },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, config: true, enabled: true, scopeRef: true, status: true },
  })
  if (existing?.enabled && existing.status === 'active') return { triggerId: existing.id, change: 'none' }

  const resolution = await resolveInternalEventTrigger(tx, {
    agent: { id: agent.id, name: agent.name, organizationId: input.organizationId },
    author: { userId: input.userId },
    config: existing ? internalEventConfigAsInput(existing.config) : { event: NEWSLETTER_ACTIVITY_EVENT },
    enabled: true,
    ...(existing ? { excludeTriggerId: existing.id } : {}),
    ...(existing?.scopeRef ? { existing: { eventName: NEWSLETTER_ACTIVITY_EVENT, scopeRef: existing.scopeRef } } : {}),
  })
  if (existing) {
    await tx.agentTrigger.update({
      where: { id: existing.id },
      data: {
        enabled: true,
        status: 'active',
        healthDetail: null,
        healthReason: null,
        config: {
          ...mergeTriggerConfigPreservingIdentity(existing.config, resolution.config),
          installedByUserId: input.userId,
        } as Prisma.InputJsonValue,
        ...internalEventTriggerColumns(resolution),
      },
    })
    return { triggerId: existing.id, change: 'resumed' }
  }
  const created = await tx.agentTrigger.create({
    data: {
      agentId: agent.id,
      type: 'event',
      enabled: true,
      status: 'active',
      config: {
        ...resolution.config,
        authorUserId: input.userId,
        installedByUserId: input.userId,
      } as Prisma.InputJsonValue,
      ...internalEventTriggerColumns(resolution),
    },
    select: { id: true },
  })
  return { triggerId: created.id, change: 'created' }
}

/**
 * A follow-up agent chosen — the team's default, a list's or a campaign's —
 * in the transaction that stores the choice: it must be one the person may
 * choose (`requireNewsletterAgent`), and it then holds the trigger that wakes
 * it. An agent that cannot hold one is refused the same way as one that may
 * not be chosen.
 */
export const chooseNewsletterFollowUpAgent = async (
  tx: Prisma.TransactionClient,
  scope: NewsletterScope,
  agentId: string,
): Promise<void> => {
  await requireNewsletterAgent(tx, scope, agentId)
  try {
    await ensureNewsletterFollowUpTrigger(tx, { ...scope, agentId })
  } catch (error) {
    if (!(error instanceof TriggerConfigRefusalError)) throw error
    throw new NewsletterError('NEWSLETTER_AGENT_NOT_ALLOWED', 'This agent cannot follow up on newsletters')
  }
}
