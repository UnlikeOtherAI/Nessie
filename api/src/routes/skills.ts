import AdmZip from 'adm-zip'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  AddSkillReferenceBodySchema,
  AgentSkillsViewSchema,
  CreateSkillBodySchema,
  ImportSkillBodySchema,
  parseAgentId,
  SetAgentSkillBodySchema,
  SkillFollowingAgentSchema,
  SkillImportResultSchema,
  SkillListSourceSchema,
  SkillRecordSchema,
  UpdateSkillBodySchema,
} from '@nessie/schemas'
import {
  addSkillReference,
  archiveSkill,
  createSkill,
  exportSkill,
  getSkill,
  importSkill,
  listAgentSkills,
  listSkills,
  readSkillReference,
  removeSkillReference,
  setAgentSkill,
  SkillError,
  updateSkill,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/**
 * The skills directory (docs/standards/skills.md). Every route is a signed-in
 * person's; the service decides the rest — who may edit a custom skill, who
 * may switch one on for an agent — and a refusal comes back as its status
 * with the field it belongs beside.
 */

const SkillParams = z.object({ skillId: z.string().uuid() }).strict()
const ReferenceParams = SkillParams.extend({ referenceId: z.string().uuid() })
const AgentParams = z.object({ agentId: z.string().uuid() }).strict()
const AgentSkillParams = AgentParams.extend({ skillId: z.string().uuid() })
const ListQuery = z.object({ source: SkillListSourceSchema.optional() }).strict()
const SkillDetailSchema = z.object({ skill: SkillRecordSchema, agents: SkillFollowingAgentSchema.array() })

const sendSkillError = (reply: FastifyReply, error: unknown) => {
  if (!(error instanceof SkillError)) throw error
  return sendApiError(reply, error.statusCode, error.code, error.message, error.field, error.details)
}

export const registerSkillRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const actor = (request: Parameters<RouteDeps['requireActorContext']>[0], reply: FastifyReply) => {
    const context = deps.requireActorContext(request, reply)
    return context && deps.requireUserActor(context, reply) ? context : null
  }

  app.get('/api/skills', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const query = parseInput(ListQuery, request.query, reply, 'query')
    if (!query) return reply
    try {
      return createApiResponse(SkillRecordSchema.array().parse(await listSkills(deps.prisma, context, query)))
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.post('/api/skills', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const body = parseInput(CreateSkillBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const skill = SkillRecordSchema.parse(await createSkill(deps.prisma, context, body))
      return reply.code(201).send(createApiResponse(skill))
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.post('/api/skills/import', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const body = parseInput(ImportSkillBodySchema, request.body, reply)
    if (!body) return reply
    try {
      const result = SkillImportResultSchema.parse(await importSkill(deps.prisma, context, body))
      return reply.code(201).send(createApiResponse(result))
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.get('/api/skills/:skillId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(SkillParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(SkillDetailSchema.parse(await getSkill(deps.prisma, context, params.skillId)))
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.put('/api/skills/:skillId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(SkillParams, request.params, reply, 'params')
    const body = parseInput(UpdateSkillBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      return createApiResponse(SkillRecordSchema.parse(await updateSkill(deps.prisma, context, params.skillId, body)))
    } catch (error) { return sendSkillError(reply, error) }
  })

  // Remove from the directory. The row stays, hidden, as an archive: a run
  // that pinned the skill's revision still resolves it.
  app.delete('/api/skills/:skillId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(SkillParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(SkillRecordSchema.parse(await archiveSkill(deps.prisma, context, params.skillId)))
    } catch (error) { return sendSkillError(reply, error) }
  })

  // The folder a skill exports as, zipped: `SKILL.md` and each reference by name.
  app.get('/api/skills/:skillId/export', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(SkillParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      const exported = await exportSkill(deps.prisma, context, params.skillId)
      const zip = new AdmZip()
      for (const file of exported.files) zip.addFile(`${exported.slug}/${file.name}`, Buffer.from(file.body, 'utf8'))
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="${exported.slug}.zip"`)
        .send(zip.toBuffer())
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.post('/api/skills/:skillId/references', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(SkillParams, request.params, reply, 'params')
    const body = parseInput(AddSkillReferenceBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const skill = SkillRecordSchema.parse(await addSkillReference(deps.prisma, context, params.skillId, body))
      return reply.code(201).send(createApiResponse(skill))
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.get('/api/skills/:skillId/references/:referenceId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(ReferenceParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await readSkillReference(deps.prisma, context, params.skillId, params.referenceId))
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.delete('/api/skills/:skillId/references/:referenceId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(ReferenceParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(SkillRecordSchema.parse(
        await removeSkillReference(deps.prisma, context, params.skillId, params.referenceId),
      ))
    } catch (error) { return sendSkillError(reply, error) }
  })

  // An agent's switches: every directory skill, on or off, and whether the reader may flip them.
  app.get('/api/agents/:agentId/skills', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentSkillsViewSchema.parse(await listAgentSkills(deps.prisma, context, params.agentId)))
    } catch (error) { return sendSkillError(reply, error) }
  })

  app.put('/api/agents/:agentId/skills/:skillId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(AgentSkillParams, request.params, reply, 'params')
    const body = parseInput(SetAgentSkillBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      const view = AgentSkillsViewSchema.parse(
        await setAgentSkill(deps.prisma, context, params.agentId, params.skillId, body.enabled),
      )
      // Id-only, after the write: the agent page re-reads what changed.
      await deps.realtimeHub.publishWs(
        [
          { kind: 'organization', organizationId: context.tenant.organizationId },
          { kind: 'agent', agentId: parseAgentId(params.agentId) },
        ],
        { data: { agentId: parseAgentId(params.agentId) }, event: 'agent.updated' },
      )
      return createApiResponse(view)
    } catch (error) { return sendSkillError(reply, error) }
  })
}
