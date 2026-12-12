import { randomUUID } from 'node:crypto'

import type { PrismaClient, SiteAgentInstallation } from '@prisma/client'
import { createAgentRecord, deleteAgent } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'

export type SiteAgentInstallationInput = {
  id: string
  name: string
  frontendOrigin: string
  instructions?: string
  conversationEnabled?: boolean
}

export class SiteAgentInstallationError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) {
    super(message)
  }
}

/** Exact origin, never a page URL, wildcard, credential, or HTTP production origin. */
export const siteAgentOrigin = (value: string, allowLoopback = false): string => {
  let url: URL
  try { url = new URL(value) } catch {
    throw new SiteAgentInstallationError('SITE_AGENT_ORIGIN_INVALID', 'Enter an HTTPS site origin')
  }
  const local = allowLoopback && url.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash
    || url.pathname !== '/' || url.origin !== value.replace(/\/$/, '')) {
    throw new SiteAgentInstallationError('SITE_AGENT_ORIGIN_INVALID', 'Enter an exact HTTPS site origin')
  }
  return url.origin
}

const scope = (actor: AuthorizedActionContext) => {
  const teamId = actor.tenant.teamId
  if (!teamId) {
    throw new SiteAgentInstallationError('SITE_AGENT_TEAM_REQUIRED', 'Select a team first', 403)
  }
  return { organizationId: actor.tenant.organizationId, teamId }
}

export const listSiteAgentInstallations = (
  prisma: PrismaClient, actor: AuthorizedActionContext,
): Promise<SiteAgentInstallation[]> => prisma.siteAgentInstallation.findMany({
  where: { ...scope(actor), deletedAt: null }, orderBy: { createdAt: 'asc' },
})

export const findSiteAgentInstallation = (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
): Promise<SiteAgentInstallation | null> => prisma.siteAgentInstallation.findFirst({
  where: { ...scope(actor), id, deletedAt: null },
})

/** The agent and its installation commit together; an HTTP retry keeps their IDs. */
export const createSiteAgentInstallation = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: SiteAgentInstallationInput, allowLoopback = false,
): Promise<SiteAgentInstallation> => {
  const tenant = scope(actor)
  const frontendOrigin = siteAgentOrigin(input.frontendOrigin, allowLoopback)
  const name = input.name.trim()
  const instructions = input.instructions?.trim() ?? ''
  const matchesRetry = (existing: SiteAgentInstallation | null) =>
    existing?.organizationId === tenant.organizationId && existing.teamId === tenant.teamId
    && existing.name === name && existing.frontendOrigin === frontendOrigin
    && existing.instructions === instructions && existing.conversationEnabled === (input.conversationEnabled ?? false)
    && existing.deletedAt === null
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.siteAgentInstallation.findUnique({ where: { id: input.id } })
      if (existing) {
        if (matchesRetry(existing)) return existing
        throw new SiteAgentInstallationError('SITE_AGENT_INSTALLATION_CONFLICT',
          'This installation ID is already in use', 409)
      }
      const team = await tx.team.findFirst({
        where: { id: tenant.teamId, project: { organizationId: tenant.organizationId } },
        select: { id: true },
      })
      if (!team) throw new SiteAgentInstallationError('SITE_AGENT_TEAM_REQUIRED', 'Select a team first', 403)
      const agentId = randomUUID()
      await createAgentRecord(tx, {
        id: agentId, name: input.conversationEnabled ? name : `Site agent ${input.id.slice(0, 8)}: ${name}`,
        role: 'Site agent', organizationId: tenant.organizationId, teamId: tenant.teamId,
        visibility: 'team', systemPrompt: instructions,
      })
      return tx.siteAgentInstallation.create({
        data: { id: input.id, agentId, name, frontendOrigin, instructions,
          conversationEnabled: input.conversationEnabled ?? false, ...tenant },
      })
    })
  } catch (error) {
    // Concurrent retries can race before either transaction sees the row.
    // Read after rollback and return only this team's exact same request.
    const existing = await prisma.siteAgentInstallation.findUnique({ where: { id: input.id } })
    if (existing && matchesRetry(existing)) return existing
    throw error
  }
}

/** Draft-only changes: an activated installation will need a UOA gate first. */
export const updateSiteAgentInstallation = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
  input: { name?: string; instructions?: string; frontendOrigin?: string; conversationEnabled?: boolean },
  allowLoopback = false,
): Promise<SiteAgentInstallation> => {
  const tenant = scope(actor)
  const row = await findSiteAgentInstallation(prisma, actor, id)
  if (!row) throw new SiteAgentInstallationError('SITE_AGENT_NOT_FOUND', 'Site agent not found', 404)
  if (row.state !== 'draft') {
    throw new SiteAgentInstallationError('SITE_AGENT_NOT_EDITABLE', 'This installation cannot be edited', 409)
  }
  const name = input.name?.trim() ?? row.name
  const conversationEnabled = input.conversationEnabled ?? row.conversationEnabled
  const instructions = input.instructions?.trim() ?? row.instructions
  const frontendOrigin = input.frontendOrigin
    ? siteAgentOrigin(input.frontendOrigin, allowLoopback) : row.frontendOrigin
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.siteAgentInstallation.updateMany({
      where: { id, ...tenant, state: 'draft', deletedAt: null },
      data: { name, instructions, frontendOrigin, conversationEnabled },
    })
    if (claimed.count !== 1) {
      throw new SiteAgentInstallationError('SITE_AGENT_NOT_EDITABLE', 'This installation changed', 409)
    }
    await tx.agent.update({
      where: { id: row.agentId },
      data: { ...(conversationEnabled !== row.conversationEnabled || name !== row.name
        ? { name: conversationEnabled ? name : `Site agent ${id.slice(0, 8)}: ${name}` } : {}),
        ...(row.conversationEnabled ? {} : { systemPrompt: instructions }) },
    })
    return tx.siteAgentInstallation.findUniqueOrThrow({ where: { id } })
  })
}

/** A draft has no paid unit; deletion still revokes through the shared agent path. */
export const deleteSiteAgentInstallation = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
): Promise<void> => {
  const tenant = scope(actor)
  const row = await findSiteAgentInstallation(prisma, actor, id)
  if (!row) throw new SiteAgentInstallationError('SITE_AGENT_NOT_FOUND', 'Site agent not found', 404)
  if (row.state !== 'draft' && row.state !== 'deleting') {
    throw new SiteAgentInstallationError('SITE_AGENT_NOT_DELETABLE',
      'This installation requires billing cancellation before removal', 409)
  }
  if (row.state === 'draft') {
    await prisma.siteAgentInstallation.updateMany({
      where: { id, ...tenant, state: 'draft', deletedAt: null }, data: { state: 'deleting' },
    })
  }
  const outcome = await deleteAgent(prisma, actor, row.agentId, id)
  if (outcome.kind === 'refused') {
    throw new SiteAgentInstallationError(outcome.code, outcome.message, 403)
  }
  if (outcome.kind === 'not_found') {
    const agent = await prisma.agent.findUnique({ where: { id: row.agentId }, select: { deletedAt: true } })
    if (!agent?.deletedAt) {
      throw new SiteAgentInstallationError('SITE_AGENT_DELETE_PENDING', 'Deletion is waiting to retry', 409)
    }
  }
  await prisma.siteAgentInstallation.updateMany({
    where: { id, ...tenant, state: 'deleting', deletedAt: null },
    data: { state: 'deleted', deletedAt: new Date() },
  })
}
