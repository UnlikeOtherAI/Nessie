import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor } from '@nessie/schemas'
import { AGENT_EDIT_AUTHORITY_ERROR_CODES, AgentEditAuthorityError, assertAgentFieldAuthority,
  findEntitledAgent, resolveSelectedTeamManagement } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { discoverTelephoneModels, VoiceSessionProviderSchema } from '../services/voice/telephony/ledger-telephone-models.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ agentId: z.string().uuid() }).strict()
const Choice = z.object({ enabled: z.boolean(), provider: VoiceSessionProviderSchema.nullable(),
  model: z.string().min(1).max(200).nullable(), voice: z.string().min(1).max(200).nullable(),
}).strict().refine(value => !value.enabled || Boolean(value.provider && value.model && value.voice))

/** The Settings tab owns telephone speech; ordinary text model selection stays independent. */
export const registerAgentTelephoneVoiceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  const accessibleAgent = async (request: Parameters<typeof deps.requireActorContext>[0],
    reply: Parameters<typeof deps.requireActorContext>[1], agentId: string) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    if (!actor.tenant.teamId) {
      sendApiError(reply, 403, 'TEAM_REQUIRED', 'Select a team first')
      return null
    }
    const agent = await prisma.agent.findFirst({ where: { id: agentId,
      organizationId: actor.tenant.organizationId,
      OR: [{ teamId: actor.tenant.teamId }, { systemManaged: true }],
      deletedAt: null },
    select: { id: true, organizationId: true, teamId: true, ownerUserId: true,
      visibility: true, systemManaged: true, agentKind: true, todosEnabled: true } })
    const visible = agent?.systemManaged
      ? await findEntitledAgent(prisma, agentId, {
        userId: actor.actor.actorId,
        organizationId: actor.tenant.organizationId,
        teamId: selectedTeamIdOf(actor.tenant),
        includeUnbound: isAdminActor(actor),
        includeSystemManaged: true,
        // In a UOA-bound organisation the read is answered from the request's
        // own admitted authority; without it every built-in agent read as 404.
        sourceActor: actor,
      }) !== null
      : agent && await deps.isAgentAccessibleToActor(actor, agentId)
    if (!agent || !visible) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return null
    }
    return { actor, agent }
  }
  app.get('/api/voice/telephone/models', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!actor.tenant.teamId) return sendApiError(reply, 403, 'TEAM_REQUIRED', 'Select a team first')
    try {
      return createApiResponse(await discoverTelephoneModels({ actorContext: actor,
        ledgerIdentity: deps.ledgerIdentity }))
    } catch {
      return sendApiError(reply, 503, 'VOICE_MODELS_UNAVAILABLE', 'Telephone models are unavailable')
    }
  })
  app.get('/api/agents/:agentId/telephone-voice', async (request, reply) => {
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params || !await accessibleAgent(request, reply, params.agentId)) return reply
    const choice = await prisma.agentTelephoneVoice.findUnique({ where: { agentId: params.agentId } })
    return createApiResponse({ enabled: choice?.enabled ?? false,
      provider: choice?.provider ?? null, model: choice?.model ?? null, voice: choice?.voice ?? null })
  })
  app.put('/api/agents/:agentId/telephone-voice', async (request, reply) => {
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(Choice, request.body, reply)
    if (!params || !body) return reply
    const selected = await accessibleAgent(request, reply, params.agentId)
    if (!selected) return reply
    const editor = { organizationId: selected.actor.tenant.organizationId,
      uoaIdentity: selected.actor.actionContext.uoaIdentity,
      userId: selected.actor.actor.actorId, teamId: selected.actor.tenant.teamId }
    const assertCanChooseVoice = async (agent: typeof selected.agent) => {
      if (agent.systemManaged && agent.agentKind === 'personal_assistant') {
        const access = await resolveSelectedTeamManagement(prisma, selected.actor,
          { assuranceResolver: deps.uoaAssuranceResolver })
        if (!access.canManageOrganization) throw new AgentEditAuthorityError(
          AGENT_EDIT_AUTHORITY_ERROR_CODES.SYSTEM_IMMUTABLE,
          'Only an organisation admin can choose the Personal Assistant telephone voice')
        return
      }
      await assertAgentFieldAuthority(prisma, editor, agent, {})
    }
    try {
      await assertCanChooseVoice(selected.agent)
      if (body.enabled) {
        const discovery = await discoverTelephoneModels({ actorContext: selected.actor,
          ledgerIdentity: deps.ledgerIdentity })
        if (!discovery.models.some(model => model.provider === body.provider
          && model.model === body.model && model.voices.some(voice => voice.voice === body.voice))) {
          return sendApiError(reply, 409, 'VOICE_MODEL_UNAVAILABLE', 'This telephone model or voice is unavailable')
        }
      }
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM agents WHERE id = ${params.agentId}::uuid FOR UPDATE`
        const current = await tx.agent.findFirst({ where: { id: params.agentId,
          organizationId: selected.actor.tenant.organizationId,
          teamId: selected.actor.tenant.teamId },
        select: { id: true, organizationId: true, teamId: true, ownerUserId: true,
          visibility: true, systemManaged: true, agentKind: true, todosEnabled: true } })
        if (!current) throw new Error('Agent changed')
        await assertCanChooseVoice(current)
        if (body.enabled) {
          await tx.agentTelephoneVoice.upsert({ where: { agentId: current.id },
            create: { agentId: current.id, provider: body.provider!, model: body.model!,
              voice: body.voice!, enabled: true },
            update: { provider: body.provider!, model: body.model!, voice: body.voice!, enabled: true } })
        } else {
          await tx.agentTelephoneVoice.updateMany({ where: { agentId: current.id },
            data: { enabled: false } })
        }
      })
      return createApiResponse({ enabled: body.enabled,
        provider: body.provider, model: body.model, voice: body.voice })
    } catch (error) {
      return error instanceof AgentEditAuthorityError
        ? sendApiError(reply, 403, 'VOICE_SETTINGS_FORBIDDEN', 'Telephone voice settings could not be saved')
        : sendApiError(reply, 503, 'VOICE_SETTINGS_UNAVAILABLE', 'Telephone voice settings are unavailable')
    }
  })
}
