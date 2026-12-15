import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  BuildMeProjectHandoffRequestSchema,
  DeepTestReviewHandoffRequestSchema,
} from '@nessie/schemas'
import { ManualStartAuthorityError } from '@nessie/db'
import { AgentAccessUnavailableError } from '@nessie/runtime'
import { TeamHomeUnavailableError } from '@nessie/team-admin'

import { ChannelRecordSchema } from '../../contracts/team.js'
import { ThreadMessageRecordSchema, ThreadRecordSchema } from '../../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { createPersonalAssistantIntegrationHandoff } from '../../services/integration-handoffs.js'
import { listIntegratedProducts } from '../../services/integrations.js'
import type { RouteDeps } from '../types.js'
import {
  buildBuildMeProjectHandoffMessage,
  buildBuildMeProjectHandoffMetadata,
  buildDeepTestReviewHandoffMessage,
  buildDeepTestReviewHandoffMetadata,
} from './handoff-builders.js'
import {
  normalizeBuildMeProjectHandoffInput,
  normalizeDeepTestReviewHandoffInput,
  ProductSlugParamsSchema,
} from './route-schemas.js'

type IntegrationHandoff = Awaited<ReturnType<typeof createPersonalAssistantIntegrationHandoff>>

const buildMeRefusals = {
  BUILDME_TEAM_DISABLED: 'buildme.live is not enabled for this team',
  BUILDME_ACCOUNT_UNLINKED: 'buildme.live account link is unavailable',
} as const

class BuildMeHandoffRefusal extends Error {
  readonly statusCode = 409
  constructor(readonly code: keyof typeof buildMeRefusals) { super(buildMeRefusals[code]) }
}

const sendHandoffFailure = (reply: FastifyReply, error: unknown) => {
  if (error instanceof ManualStartAuthorityError || error instanceof AgentAccessUnavailableError) throw error
  if (error instanceof TeamHomeUnavailableError || error instanceof BuildMeHandoffRefusal) {
    sendApiError(reply, error.statusCode, error.code, error.message)
    return
  }
  sendApiError(reply, 500, 'PERSONAL_ASSISTANT_UNAVAILABLE', 'Personal Assistant is unavailable')
}

const sendHandoffResponse = (
  reply: FastifyReply,
  handoff: IntegrationHandoff,
  extra?: Record<string, unknown>,
) =>
  reply.code(202).send(createApiResponse({
    channel: ChannelRecordSchema.parse(handoff.channel),
    message: ThreadMessageRecordSchema.parse(handoff.message),
    thread: ThreadRecordSchema.parse(handoff.thread),
    ...extra,
  }))

export const registerIntegrationHandoffRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/api/v1/integrations/products/:productSlug/security-handoff', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.productSlug !== 'deeptest') {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }

    const parsedBody = parseInput(DeepTestReviewHandoffRequestSchema, request.body, reply)
    if (!parsedBody) return reply
    const body = normalizeDeepTestReviewHandoffInput(parsedBody)

    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'TEAM_CONTEXT_REQUIRED', 'A team context is required')
      return reply
    }

    const products = await listIntegratedProducts(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    })
    const product = products.find((candidate) => candidate.slug === 'deeptest')
    if (!product) {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }
    if (!product.teamEnablement?.enabled) {
      sendApiError(reply, 409, 'DEEPTEST_TEAM_DISABLED', 'DeepTest is not enabled for this team')
      return reply
    }
    const mcpInstallation = product.mcpInstallation
    if (!mcpInstallation || mcpInstallation.lifecycleState !== 'active') {
      sendApiError(reply, 409, 'DEEPTEST_MCP_INACTIVE', 'DeepTest MCP is not active for this team')
      return reply
    }

    let handoff: IntegrationHandoff
    try {
      handoff = await createPersonalAssistantIntegrationHandoff(deps, {
        actorContext,
        content: buildDeepTestReviewHandoffMessage(body),
        metadata: ({ channelId }) => buildDeepTestReviewHandoffMetadata(body, {
          channelId,
          connectorId: mcpInstallation.id,
          launchUrl: product.launchUrl,
          productSlug: product.slug,
        }),
      })
    } catch (error) {
      sendHandoffFailure(reply, error)
      return reply
    }

    return sendHandoffResponse(reply, handoff)
  })

  app.post('/api/v1/integrations/products/:productSlug/project-handoff', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(ProductSlugParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (params.productSlug !== 'buildme') {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }

    const parsedBody = parseInput(BuildMeProjectHandoffRequestSchema, request.body, reply)
    if (!parsedBody) return reply
    const body = normalizeBuildMeProjectHandoffInput(parsedBody)

    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'TEAM_CONTEXT_REQUIRED', 'A team context is required')
      return reply
    }

    const products = await listIntegratedProducts(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    })
    const product = products.find((candidate) => candidate.slug === 'buildme')
    if (!product) {
      sendApiError(reply, 404, 'INTEGRATION_PRODUCT_NOT_FOUND', 'Integration product not found')
      return reply
    }
    if (!product.teamEnablement?.enabled) {
      sendApiError(reply, 409, 'BUILDME_TEAM_DISABLED', buildMeRefusals.BUILDME_TEAM_DISABLED)
      return reply
    }
    if (product.accountLink?.status !== 'linked') {
      sendApiError(reply, 409, 'BUILDME_ACCOUNT_UNLINKED', buildMeRefusals.BUILDME_ACCOUNT_UNLINKED)
      return reply
    }

    let handoff: IntegrationHandoff
    try {
      handoff = await createPersonalAssistantIntegrationHandoff(deps, {
        actorContext,
        beforeEnqueue: async tx => {
          const [access] = await tx.$queryRaw<{ enabled: boolean; linked: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM product_team_enablements
              WHERE organization_id = ${actorContext.tenant.organizationId}::uuid AND team_id = ${teamId}::uuid
                AND product_slug = 'buildme' AND enabled FOR SHARE) AS enabled,
              EXISTS (SELECT 1 FROM product_account_links
                WHERE organization_id = ${actorContext.tenant.organizationId}::uuid
                  AND user_id = ${actorContext.actor.actorId}::uuid
                  AND product_slug = 'buildme' AND status = 'linked' FOR SHARE) AS linked
          `
          if (!access?.enabled) throw new BuildMeHandoffRefusal('BUILDME_TEAM_DISABLED')
          if (!access.linked) throw new BuildMeHandoffRefusal('BUILDME_ACCOUNT_UNLINKED')
        },
        content: buildBuildMeProjectHandoffMessage(body, product.launchUrl),
        metadata: ({ channelId }) => buildBuildMeProjectHandoffMetadata(body, {
          channelId,
          launchUrl: product.launchUrl,
          productSlug: product.slug,
        }),
      })
    } catch (error) {
      sendHandoffFailure(reply, error)
      return reply
    }

    return sendHandoffResponse(reply, handoff)
  })
}
