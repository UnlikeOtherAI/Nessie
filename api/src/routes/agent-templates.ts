import {
  AgentPackageExportSummarySchema,
  AgentPackageMemberIdSchema,
  AgentPackagePortraitStyleSchema,
  AgentTemplateDetailSchema,
  AgentTemplateImportResponseSchema,
  AgentTemplateRevisionBodySchema,
  AgentTemplatesResponseSchema,
  SaveAgentTemplateBodySchema,
} from '@nessie/schemas/agent-packages'
import {
  AGENT_PACKAGE_EXTENSION,
  AgentPackageError,
  AgentTemplateError,
  checkAgentTemplate,
  discardAgentTemplate,
  exportAgentPackage,
  exportAgentTemplate,
  importAgentTemplate,
  readAgentTemplatePortrait,
  type AgentStoreDeps,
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
import { sendAgentStoreError } from './agent-store.js'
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
const AgentParamsSchema = z.object({ agentId: z.string().uuid() }).strict()
const PortraitParamsSchema = z.object({
  key: z.string().min(1).max(80), memberId: AgentPackageMemberIdSchema, style: AgentPackagePortraitStyleSchema,
}).strict()

const sendZip = (reply: FastifyReply, fileName: string, bytes: Buffer): FastifyReply =>
  reply.header('Content-Type', 'application/zip').header('Cache-Control', 'private, no-store')
    .header('Content-Disposition', `attachment; filename="${fileName}"`).send(bytes)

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

export const registerAgentTemplateRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  agentStore: AgentStoreDeps,
): void => {
  const { prisma, requireActorContext } = deps
  const archive = { files: deps.fileService }

  // A team's own agent and its sub-agents as a package: first what the download
  // would hold and what would stay behind, then the ZIP itself. Whoever may
  // publish the agent to the Agent Store may download it.
  for (const part of ['summary', 'zip'] as const) {
    app.get(`/api/v1/agents/:agentId/package${part === 'summary' ? '/summary' : ''}`, async (request, reply) => {
      const actor = requireActorContext(request, reply)
      if (!actor) return reply
      const params = parseInput(AgentParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      try {
        const exported = await exportAgentPackage(prisma, agentStore, actor, params.agentId)
        return part === 'summary'
          ? createApiResponse(AgentPackageExportSummarySchema.parse(exported.summary))
          : sendZip(reply, exported.summary.fileName, exportAgentPackageZip(exported))
      } catch (error) {
        if (sendAgentStoreError(reply, error)) return reply
        return sendTemplateError(reply, error)
      }
    })
  }

  app.get('/api/v1/agents/agent-templates', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    try {
      return createApiResponse(AgentTemplatesResponseSchema.parse(await listAgentTemplates(prisma, actor)))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  // An uploaded package becomes its key's working copy and its safety check
  // starts at once. Nothing a team is offered changes until it is published.
  app.post('/api/v1/agents/agent-templates/import', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const caller = actor.actor.actorType === 'user'
      ? await prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { superAdmin: true } })
      : null
    if (!caller?.superAdmin) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only a platform superuser can change agent templates.')
    }
    const file = await request.file()
    if (!file) return sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
    const bytes = await readStreamCapped(file.file, AGENT_PACKAGE_ZIP_MAX_BYTES, { drain: true })
    if (!bytes || file.file.truncated) {
      return sendApiError(reply, 413, 'FILE_TOO_LARGE', 'This package is larger than an upload can be.')
    }
    try {
      const imported = await importAgentTemplate(prisma, archive, actor, importAgentPackageZip(bytes))
      return reply.code(201).send(createApiResponse(AgentTemplateImportResponseSchema.parse({
        report: imported.report, template: imported.detail,
      })))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  app.get('/api/v1/agents/agent-templates/:key', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentTemplateDetailSchema.parse(await readAgentTemplate(prisma, actor, params.key)))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  app.put('/api/v1/agents/agent-templates/:key', async (request, reply) => {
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
    app.post(`/api/v1/agents/agent-templates/:key/${action}`, async (request, reply) => {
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

  app.post('/api/v1/agents/agent-templates/:key/withdraw', async (request, reply) => {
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

  app.delete('/api/v1/agents/agent-templates/:key', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(await discardAgentTemplate(prisma, actor, params.key))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  // The working copy as a ZIP, or the definition that ships when nothing is stored here.
  app.get('/api/v1/agents/agent-templates/:key/package', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(KeyParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const exported = await exportAgentTemplate(prisma, archive, actor, params.key)
      return sendZip(reply, `${exported.package.key}${AGENT_PACKAGE_EXTENSION}`, exportAgentPackageZip(exported))
    } catch (error) { return sendTemplateError(reply, error) }
  })

  // One of a template's pictures, for the page that reviews it.
  app.get('/api/v1/agents/agent-templates/:key/portraits/:memberId/:style', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(PortraitParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const picture = await readAgentTemplatePortrait(prisma, archive, actor, params)
      if (!picture) return sendApiError(reply, 404, 'NOT_FOUND', 'This template has no such picture.')
      return reply.header('Content-Type', picture.mime).header('Cache-Control', 'private, max-age=3600')
        .send(picture.stream)
    } catch (error) { return sendTemplateError(reply, error) }
  })
}
