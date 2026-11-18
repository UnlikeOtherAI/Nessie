import {
  AgentTemplateDetailSchema,
  AgentTemplateRevisionBodySchema,
  AgentTemplatesResponseSchema,
  SaveAgentTemplateBodySchema,
} from '@nessie/schemas'
import {
  AGENT_PACKAGE_EXTENSION,
  AgentPackageError,
  AgentTemplateError,
  checkAgentTemplate,
  discardAgentTemplate,
  exportAgentTemplate,
  importAgentTemplate,
  listAgentTemplates,
  publishAgentTemplate,
  readAgentTemplate,
  saveAgentTemplate,
  withdrawAgentTemplate,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readStreamCapped } from '../lib/markdown.js'
import {
  AGENT_PACKAGE_ZIP_MAX_BYTES,
  exportAgentPackageZip,
  importAgentPackageZip,
} from '../services/agent-package-archive.js'
import type { RouteDeps } from './types.js'

/**
 * Agent templates (docs/standards/agent-templates.md): the teams of agents
 * Nessie offers, as a platform superuser edits, checks and publishes them.
 * Thin: authenticate, parse, call one `@nessie/team-admin` function, map its
 * refusal. Every function re-reads `User.superAdmin` itself, so nothing here
 * decides who may call. What a team is offered is read by the recruit and
 * sub-agent routes, never by these.
 */

const KeyParamsSchema = z.object({ key: z.string().min(1).max(80) }).strict()

const sendTemplateError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof AgentTemplateError) {
    return sendApiError(reply, error.statusCode, error.code, error.message, undefined,
      error.problems.length > 0 ? { problems: error.problems } : undefined)
  }
  if (error instanceof AgentPackageError) {
    return sendApiError(reply, 400, 'AGENT_PACKAGE_INVALID', error.message, undefined, { problems: error.problems })
  }
  throw error
}

export const registerAgentTemplateRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  app.get('/api/agent-templates', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    try {
      return createApiResponse(AgentTemplatesResponseSchema.parse(await listAgentTemplates(prisma, actor)))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  // An uploaded package becomes its key's working copy and its safety check
  // starts at once. Nothing a team is offered changes until it is published.
  app.post('/api/agent-templates/import', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const file = await request.file()
    if (!file) return sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
    const bytes = await readStreamCapped(file.file, AGENT_PACKAGE_ZIP_MAX_BYTES, { drain: true })
    if (!bytes || file.file.truncated) {
      return sendApiError(reply, 413, 'FILE_TOO_LARGE', 'An agent package is at most 4 MiB.')
    }
    try {
      const detail = await importAgentTemplate(prisma, actor, importAgentPackageZip(bytes))
      return reply.code(201).send(createApiResponse(AgentTemplateDetailSchema.parse(detail)))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  app.get('/api/agent-templates/:key', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentTemplateDetailSchema.parse(await readAgentTemplate(prisma, actor, params.key)))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  app.put('/api/agent-templates/:key', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    const body = parseInput(SaveAgentTemplateBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      return createApiResponse(AgentTemplateDetailSchema.parse(
        await saveAgentTemplate(prisma, actor, params.key, body),
      ))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  for (const [action, run] of [['check', checkAgentTemplate], ['publish', publishAgentTemplate]] as const) {
    app.post(`/api/agent-templates/:key/${action}`, async (request, reply) => {
      const actor = requireActorContext(request, reply)
      if (!actor) return reply
      const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
      const body = parseInput(AgentTemplateRevisionBodySchema, request.body, reply)
      if (!params || !body) return reply
      try {
        return createApiResponse(AgentTemplateDetailSchema.parse(
          await run(prisma, actor, params.key, body.revision),
        ))
      } catch (error) { return sendTemplateError(reply, error) }
    })
  }

  app.post('/api/agent-templates/:key/withdraw', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentTemplateDetailSchema.parse(
        await withdrawAgentTemplate(prisma, actor, params.key),
      ))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  app.delete('/api/agent-templates/:key', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await discardAgentTemplate(prisma, actor, params.key))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  // The working copy as a ZIP, or the definition that ships when nothing is stored here.
  app.get('/api/agent-templates/:key/package', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const pkg = await exportAgentTemplate(prisma, actor, params.key)
      const filename = `${pkg.key}${AGENT_PACKAGE_EXTENSION}`
      return reply.header('Content-Type', 'application/zip').header('Cache-Control', 'private, no-store')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(exportAgentPackageZip(pkg))
    } catch (error) { return sendTemplateError(reply, error) }
  })
}
