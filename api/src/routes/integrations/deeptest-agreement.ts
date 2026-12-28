import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  DeepTestAccessResponseSchema,
  DeepTestAskToSignBodySchema,
  DeepTestSignAgreementBodySchema,
  DeepTestStartKycBodySchema,
  NativeCommsReturnSchema,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { resolveAdminOrigin } from '../../lib/public-admin-origin.js'
import { toPublicOrigin } from '../../lib/public-origin.js'
import { isOriginAllowed } from '../../lib/server-origin-policy.js'
import { scalarQuery } from '../../lib/request-input.js'
import { sendNativeConsentReturn } from '../comms/native-consent-return.js'
import {
  askDeepTestSigner,
  getDeepTestAccess,
  refreshDeepTestKyc,
  signDeepTestAgreement,
  startDeepTestKyc,
} from '../../services/deeptest-access.js'
import { DEEPTEST_API, deepTestRoute } from './deeptest-support.js'
import type { RouteDeps } from '../types.js'

const NATIVE_KYC_RETURN_PATH = `${DEEPTEST_API}/kyc/return`

const configuredApiOrigin = (
  request: Pick<FastifyRequest, 'protocol' | 'host' | 'hostname'>,
  deps: RouteDeps,
): string | null => {
  const publicUrl = deps.config.api?.publicUrl
  if (publicUrl) {
    const origin = toPublicOrigin(publicUrl)
    if (!origin) return null
    return deps.config.mode === 'local' || origin.startsWith('https://') ? origin : null
  }
  if (deps.config.mode === 'local') {
    return toPublicOrigin(`${request.protocol}://${request.host || request.hostname}`)
  }
  return null
}

const isAllowedKycReturnUrl = (
  request: Pick<FastifyRequest, 'protocol' | 'host' | 'hostname'>,
  deps: RouteDeps,
  rawUrl: string,
): boolean => {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.username || parsed.password) {
    return false
  }
  if (parsed.protocol !== 'https:' && !(deps.config.mode === 'local' && parsed.protocol === 'http:')) {
    return false
  }
  const apiOrigin = configuredApiOrigin(request, deps)
  if (apiOrigin && parsed.origin === apiOrigin && parsed.pathname === NATIVE_KYC_RETURN_PATH) {
    return true
  }
  const adminOrigin = resolveAdminOrigin(deps.config)
  if (adminOrigin && parsed.origin === adminOrigin) return true
  return isOriginAllowed({
    allowedOrigins: deps.allowedCorsOrigins,
    mode: deps.config.mode,
    origin: parsed.origin,
    teamHostBaseDomain: deps.teamHostBaseDomain,
  })
}

/** Who may open security projects: the organisation's agreement and each person's identity check. */
export const registerDeepTestAgreementRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get(`${DEEPTEST_API}/access`, deepTestRoute(deps, async ({ actorContext, request, service }) =>
    createApiResponse(DeepTestAccessResponseSchema.parse(await getDeepTestAccess(service, actorContext, request.id)))))

  app.post(`${DEEPTEST_API}/kyc/start`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const body = parseInput(DeepTestStartKycBodySchema, request.body, reply)
    if (!body) return reply
    if (!isAllowedKycReturnUrl(request, deps, body.returnUrl)) {
      return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Return URL must point to a trusted Nessie origin.')
    }
    const session = await startDeepTestKyc(service, actorContext, request.id, body.returnUrl)
    return reply.code(201).send(createApiResponse({
      sessionId: session.session_id,
      url: session.url,
      status: session.status,
    }))
  }))

  // Public: where Stripe's identity check sends an installed app's browser. The provider only accepts an
  // https address on the product domain, so this hands the app back its own state and nothing else. The
  // outcome itself is read by the app's signed-in refresh.
  app.get(NATIVE_KYC_RETURN_PATH, { config: { public: true } }, async (request, reply) => {
    const query = scalarQuery.parse(request.query)
    const target = NativeCommsReturnSchema.safeParse({ app: query.app, transport: 'session', state: query.state })
    if (!target.success) return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Invalid app return.')
    return sendNativeConsentReturn(reply, target.data, { connected: 'deeptest' },
      `${resolveAdminOrigin(deps.config) ?? ''}/dev/deeptest?kyc=return`, request.headers['accept-language'])
  })

  app.post(`${DEEPTEST_API}/kyc/refresh`, deepTestRoute(deps, async ({ actorContext, request, service }) =>
    createApiResponse(DeepTestAccessResponseSchema.parse(await refreshDeepTestKyc(service, actorContext, request.id)))))

  app.post(`${DEEPTEST_API}/agreement/sign`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const body = parseInput(DeepTestSignAgreementBodySchema, request.body, reply)
    if (!body) return reply
    const payload = await signDeepTestAgreement(service, actorContext, request.id, body)
    return reply.code(201).send(createApiResponse(DeepTestAccessResponseSchema.parse(payload)))
  }))

  app.post(`${DEEPTEST_API}/agreement/ask`, deepTestRoute(deps, async ({ actorContext, reply, request, service }) => {
    const body = parseInput(DeepTestAskToSignBodySchema, request.body, reply)
    if (!body) return reply
    const payload = await askDeepTestSigner(service, actorContext, request.id, body.userId)
    return reply.code(201).send(createApiResponse(DeepTestAccessResponseSchema.parse(payload)))
  }))
}
