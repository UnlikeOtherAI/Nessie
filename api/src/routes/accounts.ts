import { isAdminActor } from '@nessie/schemas'
import { mailConnectionSignatureSettings, MailboxSignatureSettingsError } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { buildVisibleAgentWhere, selectedTeamIdOf } from '@nessie/db'
import {
  MailAutomationSettingsInputSchema,
  MailAutomationSettingsSchema,
  MailboxSignatureSettingsSchema,
  MailSyncSettingsSchema,
  UpdateMailboxSignatureSettingsBodySchema,
  SetMailSyncSettingsSchema,
  AccountAgentGrantsSchema,
  AccountDetailSchema,
  AccountListResponseSchema,
  AgentAccountGrantsSchema,
  SetAccountAgentAccessBodySchema,
  parseAccountId,
  parseAccountListScope,
  parseListedAccountId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readRequestTeamName } from '../services/request-team-name.js'
import { gmailToolsState, mailboxToolsState, readAccountAgentGrants } from '../services/accounts/account-grants-read.js'
import { listAccounts, loadAccount, viewerTeamIds } from '../services/accounts/account-reads.js'
import { readCommsAccounts, readMailboxAccounts, type AccountViewer } from '../services/accounts/account-sources.js'
import { readAccountUsedIn } from '../services/accounts/account-used-in.js'
import { mailAutomationSettings } from '../services/accounts/mail-automation-settings.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { mailSyncSettings } from '../services/accounts/mail-sync-settings.js'
import { writeAccountAgentAccess } from './account-grant-write.js'
import type { RouteDeps } from './types.js'

/**
 * Accounts (plan §6.7, §10.1, §10.2): one read model over every login a
 * person or the company holds at another service, and the one write that
 * decides which agents may use one.
 *
 * - `GET /api/accounts?scope=me|team:<id>|organisation` — the list.
 * - `GET /api/accounts/:id` — one account and what depends on it (Used in).
 * - `GET /api/accounts/:id/agents` — Agents with access.
 * - `PUT /api/accounts/:id/agents/:agentId` — allow or stop one agent.
 * - `GET /api/accounts/for-agent/:agentId` — the same decisions from the
 *   agent's side, which its Access tab mirrors.
 *
 * A person's own accounts are theirs alone. A team's and the company's are
 * read by the people who manage company connections — an owner or admin,
 * Company connections' own gate. An account the viewer may not see answers
 * exactly as one that does not exist.
 */

const AgentParams = z.object({ agentId: z.string().uuid() }).strict()

export const accountViewer = (actor: AuthorizedActionContext,
  deps?: Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver'>): AccountViewer => ({
  isManager: isAdminActor(actor),
  isOrganizationAdmin: isAdminActor(actor),
  organizationId: actor.tenant.organizationId,
  teamId: selectedTeamIdOf(actor.tenant),
  userId: actor.actor.actorId,
  actorContext: actor,
  ...(deps ? { readTeamName: (teamId: string) => readRequestTeamName(deps.prisma, actor, teamId,
    { assuranceResolver: deps.uoaAssuranceResolver }) } : {}),
})

const notFound = (reply: FastifyReply): FastifyReply => {
  sendApiError(reply, 404, 'ACCOUNT_NOT_FOUND', 'That account could not be found.')
  return reply
}

export const registerAccountRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps

  /** A person asking, never a program or an agent: these are a person's accounts. */
  const requirePerson = (
    request: Parameters<typeof deps.requireActorContext>[0],
    reply: FastifyReply,
  ): AuthorizedActionContext | null => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    return actor
  }

  app.get('/api/accounts', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const { scope: raw } = (request.query ?? {}) as { scope?: string }
    const scope = parseAccountListScope(raw)
    if (!scope) {
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Name a scope: me, organisation or team:<id>.', 'scope')
      return reply
    }
    if (scope.kind !== 'me') {
      if (!deps.requireOrgAdmin(actor, reply)) return reply
      if (scope.kind === 'team') {
        // Only the selected team's accounts are reachable: another team, of
        // this organisation or any other, is not found
        // (docs/standards/team-model.md).
        const team = scope.teamId === actor.tenant.teamId
          ? await prisma.team.findFirst({
            select: { id: true },
            where: { id: scope.teamId, project: { organizationId: actor.tenant.organizationId } },
          })
          : null
        if (!team) {
          sendApiError(reply, 404, 'TEAM_NOT_FOUND', 'That team could not be found.')
          return reply
        }
      }
    }
    const accounts = await listAccounts(prisma, accountViewer(actor, deps), scope)
    return createApiResponse(AccountListResponseSchema.parse({ accounts }))
  })

  app.get('/api/accounts/for-agent/:agentId', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const viewer = accountViewer(actor, deps)
    const agent = await prisma.agent.findFirst({
      select: { agentKind: true, id: true, toolPolicy: true },
      where: {
        AND: [
          { id: params.agentId },
          buildVisibleAgentWhere({
            organizationId: viewer.organizationId,
            teamId: viewer.teamId,
            userId: viewer.userId,
          }),
        ],
      },
    })
    if (!agent) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'That agent could not be found.')
      return reply
    }
    // The accounts with a per-agent switch the viewer can see: their own
    // mailboxes, and the selected team's shared ones, exactly as the mailbox
    // list reads them.
    const mailboxes = await readMailboxAccounts(prisma, viewer, {
      OR: [
        { ownerUserId: viewer.userId },
        { teamId: { in: await viewerTeamIds(prisma, viewer) } },
      ],
    })
    const access = await prisma.mailboxConnectionAgentAccess.findMany({
      select: { connectionId: true },
      where: { agentId: agent.id, organizationId: viewer.organizationId },
    })
    const allowed = new Set(access.map((row) => row.connectionId))
    const tools = mailboxToolsState(agent)
    const googleAccounts = (await readCommsAccounts(prisma, viewer)).filter((account) => account.service === 'google')
    const gmailGrants = await prisma.gmailMailboxAgentAccess.findMany({
      where: { agentId: agent.id, ownerUserId: viewer.userId, connection: { teamId: viewer.teamId,
        organizationId: viewer.organizationId } }, select: { connectionId: true },
    })
    const gmailAllowed = new Set(gmailGrants.map((row) => row.connectionId))
    return createApiResponse(AgentAccountGrantsSchema.parse({
      accounts: [...mailboxes.map((account) => ({
        account,
        allowed: allowed.has(account.id.slice('mailbox:'.length)),
        canManage: account.agents.canManage,
        tools,
      })), ...googleAccounts.map((account) => ({
        account, allowed: gmailAllowed.has(account.id.slice('comms:'.length)),
        canManage: account.agents.canManage, tools: gmailToolsState(agent),
      }))],
      agentId: agent.id,
    }))
  })

  app.get('/api/accounts/:accountId', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const target = parseListedAccountId((request.params as { accountId: string }).accountId)
    if (!target) return notFound(reply)
    const viewer = accountViewer(actor, deps)
    const account = await loadAccount(prisma, viewer, target)
    if (!account) return notFound(reply)
    const usedIn = await readAccountUsedIn(
      prisma,
      viewer,
      target,
      () => deps.listAccessibleProjectIds(actor),
    )
    return createApiResponse(AccountDetailSchema.parse({ account, usedIn }))
  })

  for (const method of ['GET', 'PUT'] as const) {
    app.route({ method, url: '/api/accounts/:accountId/mail-sync', handler: async (request, reply) => {
      const actor = requirePerson(request, reply)
      if (!actor) return reply
      const params = parseInput(z.object({ accountId: z.string().max(100) }).strict(), request.params, reply, 'params')
      if (!params) return reply
      const target = parseListedAccountId(params.accountId)
      if (!target) return notFound(reply)
      const body = method === 'PUT' ? parseInput(SetMailSyncSettingsSchema, request.body, reply) : undefined
      if (method === 'PUT' && !body) return reply
      const result = await mailSyncSettings(prisma, accountViewer(actor, deps), target, body ?? undefined, actor)
      if (result === 'forbidden') {
        sendApiError(reply, 403, 'ACCOUNT_NOT_MANAGEABLE', 'Only the account owner or team manager can change this setting.')
        return reply
      }
      if (!result) return notFound(reply)
      return createApiResponse(MailSyncSettingsSchema.parse(result))
    } })
  }

  // Readable by whoever may open the account (the composer defaults its switch from it); written by its manager.
  for (const method of ['GET', 'PUT'] as const) {
    app.route({ method, url: '/api/accounts/:accountId/signature', handler: async (request, reply) => {
      const actor = requirePerson(request, reply)
      if (!actor) return reply
      reply.header('Cache-Control', 'private, no-store')
      const target = parseListedAccountId((request.params as { accountId: string }).accountId)
      if (!target) return notFound(reply)
      const body = method === 'PUT'
        ? parseInput(UpdateMailboxSignatureSettingsBodySchema, request.body, reply) : undefined
      if (method === 'PUT' && !body) return reply
      try {
        const result = await mailConnectionSignatureSettings(prisma, accountViewer(actor), target,
          body ?? undefined, actor)
        if (result === 'forbidden') {
          sendApiError(reply, 403, 'ACCOUNT_NOT_MANAGEABLE',
            'Only the account owner or team manager can change this setting.')
          return reply
        }
        if (!result) return notFound(reply)
        return createApiResponse(MailboxSignatureSettingsSchema.parse(result))
      } catch (error) {
        if (!(error instanceof MailboxSignatureSettingsError)) throw error
        sendApiError(reply, 400, error.code, error.message)
        return reply
      }
    } })
  }

  for (const method of ['GET', 'PUT'] as const) app.route({
    method, url: '/api/accounts/:accountId/mail-automation', handler: async (request, reply) => {
      const actor = requirePerson(request, reply)
      if (!actor) return reply
      reply.header('Cache-Control', 'private, no-store')
      const target = parseListedAccountId((request.params as { accountId: string }).accountId)
      if (!target) return notFound(reply)
      if (method === 'PUT' && (!deps.isJsonContentType(request)
        || !isOriginAllowed({ origin: deps.parseHeaderValue(request.headers.origin) ?? '',
          mode: deps.config.mode, allowedOrigins: deps.allowedCorsOrigins }))) {
        sendApiError(reply, 403, 'FORBIDDEN', 'This request is not permitted.')
        return reply
      }
      const write = method === 'PUT' ? parseInput(MailAutomationSettingsInputSchema, request.body, reply) : undefined
      if (method === 'PUT' && !write) return reply
      const settings = await mailAutomationSettings(deps, accountViewer(actor, deps), actor, target, write ?? undefined)
      if (settings === 'forbidden' || settings === 'invalid') {
        sendApiError(reply, settings === 'forbidden' ? 403 : 409, 'MAIL_AUTOMATION_REFUSED',
          'Choose an agent that currently has permission to use this mailbox in this team.')
        return reply
      }
      if (!settings) return notFound(reply)
      return createApiResponse(MailAutomationSettingsSchema.parse(settings))
    },
  })

  app.get('/api/accounts/:accountId/agents', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const target = parseAccountId((request.params as { accountId: string }).accountId)
    if (!target) return notFound(reply)
    const viewer = accountViewer(actor, deps)
    const grants = await readAccountAgentGrants(prisma, viewer, actor, target, async () =>
      target.kind !== 'computer' && (await loadAccount(prisma, viewer, { id: target.id, kind: target.kind })) !== null)
    if (!grants) return notFound(reply)
    return createApiResponse(AccountAgentGrantsSchema.parse(grants))
  })

  app.put('/api/accounts/:accountId/agents/:agentId', async (request, reply) => {
    const actor = requirePerson(request, reply)
    if (!actor) return reply
    const { accountId, agentId } = request.params as { accountId: string; agentId: string }
    const target = parseAccountId(accountId)
    if (!target) return notFound(reply)
    const agent = parseInput(AgentParams, { agentId }, reply, 'params')
    if (!agent) return reply
    const body = parseInput(SetAccountAgentAccessBodySchema, request.body, reply)
    if (!body) return reply
    const outcome = await writeAccountAgentAccess(deps, reply, request.log, actor, target, {
      agentId: agent.agentId,
      allowed: body.allowed,
    })
    if (outcome === 'refused') return reply
    const viewer = accountViewer(actor, deps)
    const grants = await readAccountAgentGrants(prisma, viewer, actor, target, async () => true)
    const row = grants?.agents.find((entry) => entry.agentId === agent.agentId) ?? null
    return createApiResponse({ agent: row, subjectId: grants?.subjectId ?? accountId })
  })
}
