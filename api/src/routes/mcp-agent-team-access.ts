import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import {
  parseAgentAccessCredentialTeams,
  parseAgentAuthMailboxes,
  serializeAgentAccessCredentialTeams,
} from '@nessie/db'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { agentGrantDeps, issueAgentConnectionGrant, revokeAgentConnectionGrants } from '../services/mcp-agent/agent-connection-grant.js'
import { replayableUoaIdentity } from '../services/mcp-agent/agent-credential.js'
import { mailboxGrantRows, MAX_MAILBOX_SELECTIONS } from '../services/mcp-agent/mailbox-selection.js'
import { resolveMailboxSelections } from './mcp-agent-mailboxes.js'
import { resolveAgentApprovalTenant } from './mcp-agent-approval.js'
import type { RouteDeps } from './types.js'

class TeamGrantUnavailable extends Error {}

const Update = z.object({ mode: z.enum(['current', 'all']), teamId: z.string().uuid(),
  mailboxSelections: z.array(z.string().max(4096)).max(MAX_MAILBOX_SELECTIONS).default([]) }).strict()

/** Expand only your own active program, from a human session in the team being granted. */
export const registerMcpTeamAccessRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  app.post<{ Params: { credentialId: string } }>('/api/mcp/agent-access/credentials/:credentialId/teams', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const body = parseInput(Update, request.body, reply)
    if (!body) return reply
    if (body.teamId !== actor.tenant.teamId) return sendApiError(reply, 409, 'TEAM_CHANGED', 'Your selected team changed.')
    const id = z.string().uuid().safeParse(request.params.credentialId)
    if (!id.success) return sendApiError(reply, 404, 'AGENT_CREDENTIAL_NOT_FOUND', 'Program not found.')
    const where = { id: id.data, userId: actor.actor.actorId, revokedAt: null, expiresAt: { gt: new Date() } }
    const credential = await deps.prisma.agentAccessCredential.findFirst({ where })
    if (!credential) return sendApiError(reply, 404, 'AGENT_CREDENTIAL_NOT_FOUND', 'Active program not found.')
    if (credential.resourceTeamId) return sendApiError(reply, 409, 'TEAM_RESOURCE_BOUND', 'This program connected to a team-specific endpoint.')
    const tenant = await resolveAgentApprovalTenant(deps, actor, { approve: true, scopes: credential.scopes }, reply)
    if (!tenant?.teamId) return reply
    const teamId = tenant.teamId
    if (body.mode === 'all' && credential.teamId !== teamId) {
      return sendApiError(reply, 409, 'HOME_TEAM_REQUIRED', 'Open the team where you first connected this program.')
    }
    const selections = await resolveMailboxSelections(deps, actor, { approve: true, tokens: body.mailboxSelections,
      approvedScopes: credential.scopes, requestedScopes: credential.scopes }, reply)
    if (!selections) return reply
    const authority = agentGrantDeps(deps)
    const result = await deps.prisma.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_access_credentials WHERE id = ${id.data}::uuid FOR UPDATE`)
      const live = await tx.agentAccessCredential.findFirst({ where: { ...where, expiresAt: { gt: new Date() } } })
      if (!live || live.tokenVersion !== (await tx.user.findUnique({ where: { id: live.userId },
        select: { tokenVersion: true } }))?.tokenVersion) return { ok: false }
      if (live.blockedOrgIds.includes(actor.tenant.organizationId)) return { ok: false }
      let currentMailboxes = parseAgentAuthMailboxes(live.mailboxes)
      let mailboxesChanged = false
      if (selections.length) {
        const existingKeys = new Set(currentMailboxes.map((row) =>
          `${row.teamId}:${row.mailboxConnectionId ?? ''}:${row.commsConnectionId ?? ''}`,
        ))
        const nowIso = new Date().toISOString()
        for (const row of mailboxGrantRows(selections)) {
          const key = `${row.teamId}:${row.mailboxConnectionId ?? ''}:${row.commsConnectionId ?? ''}`
          if (existingKeys.has(key)) continue
          existingKeys.add(key)
          currentMailboxes = [
            ...currentMailboxes,
            {
              id: randomUUID(),
              teamId: row.teamId,
              source: row.source,
              mailboxConnectionId: row.mailboxConnectionId ?? null,
              commsConnectionId: row.commsConnectionId ?? null,
              ownerUserId: row.ownerUserId ?? null,
              sourceRevision: row.sourceRevision,
              providerAccountId: row.providerAccountId ?? null,
              createdAt: nowIso,
            },
          ]
          mailboxesChanged = true
        }
        if (mailboxesChanged) {
          await tx.agentAccessCredential.update({
            where: { id: live.id },
            data: { mailboxes: currentMailboxes as unknown as Prisma.InputJsonValue },
          })
        }
      }
      const currentTeams = parseAgentAccessCredentialTeams(live.teams)
      if ((live.allTeams && body.mode === 'all') || (body.mode === 'current' && (live.teamId === teamId || currentTeams.some((entry) => entry.teamId === teamId)))) return { ok: true }
      const identity = actor.actionContext.uoaIdentity
      const allTeams = body.mode === 'all'
      const issued = identity && await issueAgentConnectionGrant(tx, authority, {
        approvalId: live.id + (allTeams ? ':all' : ':selected'), connectionId: live.id, identity, allTeams,
      })
      if (identity && !issued) throw new TeamGrantUnavailable()
      if (allTeams) {
        await tx.agentAccessCredential.update({ where: { id: live.id }, data: { allTeams: true,
          ...(issued ? { uoaIdentity: issued.identity as never } : {}) } })
        return { ok: true, previous: replayableUoaIdentity(live.uoaIdentity)?.assuranceCredentialId }
      }
      const nextTeams = [
        ...currentTeams,
        {
          teamId,
          projectId: tenant.projectId,
          uoaIdentity: (identity ? (issued?.identity ?? identity) : null) as Prisma.JsonValue | null,
          createdAt: new Date(),
        },
      ]
      await tx.agentAccessCredential.update({
        where: { id: live.id },
        data: {
          teams: serializeAgentAccessCredentialTeams(nextTeams),
          ...(!live.reachedOrgIds.includes(actor.tenant.organizationId)
            ? { reachedOrgIds: { push: actor.tenant.organizationId } }
            : {}),
        },
      })
      return { ok: true }
    }, { timeout: 30_000 }).catch(error => {
      if (error instanceof TeamGrantUnavailable) return { ok: false, previous: undefined }
      throw error
    })
    if (!result.ok) return sendApiError(reply, 409, 'TEAM_GRANT_UNAVAILABLE', 'Team access could not be updated.')
    if (result.previous) await revokeAgentConnectionGrants(deps.prisma, authority, [result.previous])
    return createApiResponse({ updated: true })
  })
}
