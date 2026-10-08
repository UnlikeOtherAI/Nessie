import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  resolveSelectedTeamManagement, setCommsEndpointAgentAccess, listCommsEndpointAgentCandidates,
  SmsDomainError,
} from '@nessie/team-admin'
import { parseInput, sendApiError } from '../lib/api.js'
import { visibleCommsTeamIds } from '../services/comms/access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { SmsAdministrationContext } from './sms-administration-context.js'

const Params = z.object({ teamId: z.string().uuid(), id: z.string().uuid() })
export const registerSmsTeamAgentRoutes = (app: FastifyInstance, context: SmsAdministrationContext) => {
  const { deps, operation } = context
  const managed = async (request: Parameters<typeof deps.requireActorContext>[0],
    reply: Parameters<typeof deps.requireActorContext>[1]) => {
    const actor = deps.requireActorContext(request, reply), params = parseInput(Params, request.params, reply, 'params')
    if (!actor || !params || !deps.requireUserActor(actor, reply)) return null
    if (!(await visibleCommsTeamIds(deps.prisma, actor)).includes(params.teamId)) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Number unavailable'); return null
    }
    const access = await resolveSelectedTeamManagement(deps.prisma, actor)
    if (!access.canManageTeam || !access.isTeamMember || access.teamId !== params.teamId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Number unavailable'); return null
    }
    const allocation = await deps.prisma.smsAllocation.findFirst({ where: {
      numberId: params.id, endedAt: null, endpoint: { teamId: params.teamId, organizationId: actor.tenant.organizationId },
    }, include: { number: true } })
    if (!allocation) { sendApiError(reply, 404, 'NOT_FOUND', 'Number unavailable'); return null }
    return { actor, params, allocation }
  }
  app.get('/api/sms/teams/:teamId/numbers/:id/agent-candidates', async (request, reply) => {
    const selected = await managed(request, reply)
    if (!selected) return reply
    return operation(reply, () => listCommsEndpointAgentCandidates(deps.prisma, {
      organizationId: selected.actor.tenant.organizationId, endpointId: selected.allocation.endpointId,
      teamId: selected.params.teamId, viewerUserId: selected.actor.actor.actorId,
    }))
  })
  app.post('/api/sms/teams/:teamId/numbers/:id', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const selected = await managed(request, reply)
    const body = parseInput(z.object({ revision: z.number().int().nonnegative(), agentId: z.string().uuid().nullable(),
      mode: z.enum(['on_request', 'draft', 'auto']) }).strict(), request.body, reply)
    if (!selected || !body) return reply
    return operation(reply, async () => {
      const { actor, allocation, params } = selected
      const authorize: NonNullable<Parameters<typeof setCommsEndpointAgentAccess>[1]['authorize']> = async (tx) => {
        const live = await resolveSelectedTeamManagement(deps.prisma, actor)
        if (!live.isTeamMember || !live.canManageTeam || live.teamId !== params.teamId) return false
        const current = await tx.smsAllocation.findFirst({ where: {
          id: allocation.id, endedAt: null, number: { revision: body.revision,
            status: { notIn: ['released', 'suspended', 'unacquired'] } },
        } })
        if (!current) throw new SmsDomainError('REVISION_CHANGED')
        await tx.commsEndpointGrant.upsert({ where: { endpointId_userId: {
          endpointId: allocation.endpointId, userId: actor.actor.actorId,
        } }, create: { endpointId: allocation.endpointId, userId: actor.actor.actorId, role: 'manager',
          grantedByUserId: actor.actor.actorId },
        update: { role: 'manager' } })
        return true
      }
      const current = await deps.prisma.commsEndpointAgentAccess.findMany({ where: { endpointId: allocation.endpointId } })
      for (const row of current) if (row.agentId !== body.agentId) await setCommsEndpointAgentAccess(deps.prisma, {
        organizationId: actor.tenant.organizationId, endpointId: allocation.endpointId, agentId: row.agentId,
        mode: null, actorUserId: actor.actor.actorId, authorize,
      })
      if (body.agentId) await setCommsEndpointAgentAccess(deps.prisma, {
        organizationId: actor.tenant.organizationId, endpointId: allocation.endpointId, agentId: body.agentId,
        mode: body.mode, actorUserId: actor.actor.actorId, authorize, replaceResponder: true,
      })
      return { id: params.id }
    })
  })
}
