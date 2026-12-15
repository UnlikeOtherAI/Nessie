import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { loadUoaSettings, readUoaTeamInterfaces } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import type { RequestWithRawBody } from '../lib/server-context.js'
import { acceptUoaDirectoryEvent, UoaDirectoryEventSchema, verifyUoaDirectorySignature } from '../services/uoa-directory-webhook.js'
import type { RouteDeps } from './types.js'
import { ORGANIZATION_CREATED_ACTION } from '../services/provisioned-team-interface.js'

const TeamInterfacesRequest = z.object({
  type: z.literal('team.interfaces'),
  version: z.literal(1),
  domain: z.string().min(1).max(253),
  teams: z.array(z.object({
    orgId: z.string().min(1).max(256), teamId: z.string().min(1).max(256),
  }).strict()).min(1).max(40),
}).strict()

export const registerUoaDirectoryWebhook = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'realtimeHub'>,
  options: { secret?: string; domain?: string } = {},
): void => {
  const secret = options.secret ?? process.env.UOA_DIRECTORY_WEBHOOK_SECRET
  app.post('/api/auth/uoa/directory-webhook', { config: { public: true }, bodyLimit: 4_096 }, async (request, reply) => {
    if (!secret) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
    const rawBody = (request as RequestWithRawBody).rawBody
    if (!rawBody || !verifyUoaDirectorySignature({ rawBody, secret,
      timestamp: request.headers['x-uoa-timestamp'], signature: request.headers['x-uoa-signature'] })) {
      return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'The delivery signature is invalid')
    }
    const parsed = UoaDirectoryEventSchema.safeParse(request.body)
    if (!parsed.success) return sendApiError(reply, 400, 'INVALID_EVENT', 'The directory event is invalid')
    const domain = options.domain ?? loadUoaSettings().domain
    if (parsed.data.domain !== domain) return sendApiError(reply, 403, 'DOMAIN_MISMATCH', 'The delivery domain is invalid')
    await acceptUoaDirectoryEvent({ event: parsed.data, domain, prisma: deps.prisma, realtime: deps.realtimeHub })
    return reply.code(204).send()
  })

  app.post('/api/auth/uoa/team-interfaces', { config: { public: true }, bodyLimit: 24_576 }, async (request, reply) => {
    if (!secret) return sendApiError(reply, 404, 'NOT_FOUND', 'Not found')
    const rawBody = (request as RequestWithRawBody).rawBody
    if (!rawBody || !verifyUoaDirectorySignature({ rawBody, secret,
      timestamp: request.headers['x-uoa-timestamp'], signature: request.headers['x-uoa-signature'] })) {
      return sendApiError(reply, 403, 'SIGNATURE_INVALID', 'The delivery signature is invalid')
    }
    const parsed = TeamInterfacesRequest.safeParse(request.body)
    if (!parsed.success) return sendApiError(reply, 400, 'INVALID_EVENT', 'The classification request is invalid')
    if (parsed.data.domain !== (options.domain ?? loadUoaSettings().domain)) {
      return sendApiError(reply, 403, 'DOMAIN_MISMATCH', 'The delivery domain is invalid')
    }
    const references = parsed.data.teams.map(({ orgId, teamId }) => ({ organizationId: orgId, teamId }))
    const teamInterface = await readUoaTeamInterfaces(deps.prisma, references)
    // Product-created families can still be awaiting their first local team materialization.
    const work = references.filter((reference) => teamInterface(reference) === 'work')
    const pendingFamilies = work.length ? await deps.prisma.auditLog.findMany({
      where: { resourceType: 'organization', resourceId: { in: [...new Set(work.map((item) => item.organizationId))] },
        action: ORGANIZATION_CREATED_ACTION, outcome: 'success', metadata: { path: ['teamInterface'], equals: 'family' } },
      select: { resourceId: true, metadata: true },
    }) : []
    const referenceKey = (orgId: string | null, teamId: unknown) => JSON.stringify([orgId, teamId])
    const familyKeys = new Set(pendingFamilies.map(({ resourceId, metadata }) => referenceKey(resourceId,
      (metadata as Record<string, unknown> | null)?.externalTeamId)))
    return reply.send({ teams: references.map((reference) => ({
      orgId: reference.organizationId,
      teamId: reference.teamId,
      interface: familyKeys.has(referenceKey(reference.organizationId, reference.teamId)) ? 'family' : teamInterface(reference),
    })) })
  })
}
