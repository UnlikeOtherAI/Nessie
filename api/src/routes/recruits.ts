import {
  NessieRecruitAccessSchema,
  NessieRecruitAccessUpdateSchema,
  NessieRecruitHiredSchema,
  NessieRecruitHireRequestSchema,
  NessieRecruitSetupSchema,
  NessieRecruitsResponseSchema,
} from '@nessie/schemas'
import {
  hireNessieRecruit,
  listNessieRecruits,
  NessieRecruitError,
  builtInStockPortrait,
  readNessieRecruitSetup,
  resolveAgentAvatarStyleSafely,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { agentModelTierSourcesFor } from '../services/agent-model-tier-sources.js'
import { enterKnowledgeInferenceActorContext } from '../services/knowledge-inference-origin.js'
import { grantConfirmedRecruitAccess, setNessieRecruitAccess } from '../services/nessie-recruit-access.js'
import { createNessieRecruitDeps } from '../services/nessie-recruits.js'
import { sendAgentManagementError, sendProtectedPolicyError } from './agent-route-errors.js'
import { sendMcpError } from './mcp/shared.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'

/**
 * Agents Nessie provides for a team to hire (docs/standards/nessie-recruits.md).
 * Thin: authenticate, parse, call one `@nessie/team-admin` function, map its
 * refusal. The selected team is the session's (`tenant.teamId`), never a body
 * or path value; hiring takes exactly what adding an agent from the Agent
 * Store takes. Hiring is a person's act in the admin: there is no MCP tool.
 * What is offered is the published template of each key
 * (docs/standards/agent-templates.md).
 */

const KeyParamsSchema = z.object({ key: z.string().min(1).max(80) }).strict()
const AgentParamsSchema = z.object({ agentId: z.string().uuid() }).strict()
const AccessParamsSchema = z.object({ access: NessieRecruitAccessSchema, agentId: z.string().uuid() }).strict()

const sendRecruitError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof NessieRecruitError)) return false
  sendApiError(reply, error.statusCode, error.code, error.message)
  return true
}

export const registerRecruitRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  const accessDeps = { humanAuthority: deps.humanAuthority, prisma, realtimeHub: deps.realtimeHub,
    mailbox: { emailConfig: deps.config.email, uoaAssuranceResolver: deps.uoaAssuranceResolver } }
  const recruits = createNessieRecruitDeps({
    fileService: deps.fileService,
    humanAuthority: deps.humanAuthority,
    knowledge: createKnowledgeAccess(deps).provider,
    prisma,
    uoaAssuranceResolver: deps.uoaAssuranceResolver,
    avatarGeneration: {
      config: deps.config.model,
      ledgerIdentity: deps.ledgerIdentity,
      onFailure: (error) => app.log.warn({ err: error }, 'hired agent avatar generation failed'),
    },
  })

  app.get('/api/v1/agents/recruits', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    return createApiResponse(NessieRecruitsResponseSchema.parse(await listNessieRecruits(prisma, actor)))
  })

  // The pre-drawn portrait a hire in the caller's team would receive. The
  // query's style only busts caches; the team's own style decides the picture.
  app.get('/api/v1/agents/recruits/:key/portrait', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const style = await resolveAgentAvatarStyleSafely(prisma, {
      organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId ?? null,
    })
    const stock = builtInStockPortrait(params.key, style)
    const opened = stock ? await stock.open(deps.fileService) : null
    if (!opened) {
      sendApiError(reply, 404, 'RECRUIT_NOT_FOUND', 'This recruit has no portrait in your team’s style.')
      return reply
    }
    return reply
      .header('Cache-Control', 'private, max-age=86400')
      .type(opened.mime)
      .send(opened.stream)
  })

  app.post('/api/v1/agents/recruits/:key/hire', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(NessieRecruitHireRequestSchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      // The instruction documents that follow attribute their inference to
      // this person, as `POST /api/v1/agents` and a store install arrange.
      enterKnowledgeInferenceActorContext(actor)
      const hired = await hireNessieRecruit(prisma,
        { ...recruits, models: agentModelTierSourcesFor(deps, actor) }, actor, params.key)
      // What the person saw listed and confirmed, granted as them; the rest
      // stays on the setup list, which names who can give it.
      if (body.access?.length) {
        await grantConfirmedRecruitAccess(accessDeps, actor, { access: body.access, agentId: hired.agentId })
        hired.setup = await readNessieRecruitSetup(prisma, recruits, actor, hired.agentId)
      }
      return reply.code(hired.created ? 201 : 200).send(createApiResponse(NessieRecruitHiredSchema.parse(hired)))
    } catch (error) {
      if (sendRecruitError(reply, error)) return reply
      if (sendProtectedPolicyError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      if (sendMcpError(reply, error)) return reply
      throw error
    }
  })

  // One access the recruit's job needs, given later or taken away, by a person
  // who could do it by hand (`setNessieRecruitAccess`). Answers the new list.
  app.put('/api/v1/agents/recruits/agents/:agentId/access/:access', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AccessParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(NessieRecruitAccessUpdateSchema, request.body, reply)
    if (!body) return reply
    try {
      await setNessieRecruitAccess(accessDeps, actor, { ...params, enabled: body.enabled })
      return createApiResponse(NessieRecruitSetupSchema.parse(
        await readNessieRecruitSetup(prisma, recruits, actor, params.agentId),
      ))
    } catch (error) {
      if (sendRecruitError(reply, error)) return reply
      if (sendMcpError(reply, error)) return reply
      throw error
    }
  })

  app.get('/api/v1/agents/recruits/agents/:agentId/setup', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(NessieRecruitSetupSchema.parse(
        await readNessieRecruitSetup(prisma, recruits, actor, params.agentId),
      ))
    } catch (error) {
      if (sendRecruitError(reply, error)) return reply
      throw error
    }
  })
}
