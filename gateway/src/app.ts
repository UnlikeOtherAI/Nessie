import { timingSafeEqual } from 'node:crypto'

import { captureNodeFault } from '@nessie/error-reporting/node'
import Fastify from 'fastify'
import { createProviderOutageTracker, type GatewayProvider } from './provider-outages.js'
import type {
  GatewayConfig,
  GatewayPushPayload,
  GatewayPushRequest,
  GatewayPushResponse,
  GatewayPushTarget,
  GatewaySender,
  GatewayTargetResult,
} from './types.js'

interface BuildGatewayAppOptions {
  config: GatewayConfig
  sender: GatewaySender
  logger?: boolean
}

interface ValidationResult {
  ok: boolean
  request?: GatewayPushRequest
  error?: string
}

interface DeliveryObservations {
  healthy: boolean
  unavailable: boolean
  throttled: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseTarget = (value: unknown, index: number): GatewayPushTarget | string => {
  if (!isRecord(value)) return `targets[${index}] must be an object`
  if (typeof value.token !== 'string' || value.token.length === 0) {
    return `targets[${index}].token must be a non-empty string`
  }
  if (value.platform !== 'ios' && value.platform !== 'android') {
    return `targets[${index}].platform must be "ios" or "android"`
  }
  return { token: value.token, platform: value.platform }
}

const parseData = (value: unknown): Record<string, string> | string | undefined => {
  if (value === undefined) return undefined
  if (!isRecord(value)) return 'payload.data must be an object'
  const data: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') return `payload.data.${key} must be a string`
    data[key] = entry
  }
  return data
}

const parsePayload = (value: unknown): GatewayPushPayload | string => {
  if (!isRecord(value)) return 'payload must be an object'
  if (typeof value.title !== 'string') return 'payload.title must be a string'
  if (typeof value.body !== 'string') return 'payload.body must be a string'
  const badge = value.badge
  if (
    badge !== undefined
    && (typeof badge !== 'number' || !Number.isInteger(badge) || badge < 0)
  ) {
    return 'payload.badge must be a non-negative integer'
  }
  const collapseId = value.collapseId
  if (collapseId !== undefined && typeof collapseId !== 'string') {
    return 'payload.collapseId must be a string'
  }
  const data = parseData(value.data)
  if (typeof data === 'string') return data

  return {
    title: value.title,
    body: value.body,
    ...(badge !== undefined ? { badge } : {}),
    ...(data !== undefined ? { data } : {}),
    ...(collapseId !== undefined ? { collapseId } : {}),
  }
}

const parseRequestBody = (body: unknown): ValidationResult => {
  if (!isRecord(body)) return { ok: false, error: 'body must be a JSON object' }
  if (!Array.isArray(body.targets)) {
    return { ok: false, error: 'targets must be an array' }
  }
  const targets: GatewayPushTarget[] = []
  for (const [index, target] of body.targets.entries()) {
    const parsed = parseTarget(target, index)
    if (typeof parsed === 'string') return { ok: false, error: parsed }
    targets.push(parsed)
  }
  const payload = parsePayload(body.payload)
  if (typeof payload === 'string') return { ok: false, error: payload }
  return { ok: true, request: { targets, payload } }
}

// Constant-time, like every other credential comparison in the estate
// (api/src/auth/session.ts): `!==` bails on the first differing byte, which
// is a timing oracle for the key. The length pre-check exists because
// timingSafeEqual throws on unequal lengths; length itself is not secret.
const unauthorized = (authorization: string | undefined, apiKey: string): boolean => {
  const presented = Buffer.from(authorization ?? '')
  const expected = Buffer.from(`Bearer ${apiKey}`)
  return presented.length !== expected.length || !timingSafeEqual(presented, expected)
}

const providerMissingResult = (token: string, provider: 'APNs' | 'FCM'): GatewayTargetResult => ({
  token,
  ok: false,
  deadToken: false,
  error: `${provider} is not configured`,
})

const sendTarget = async (
  target: GatewayPushTarget,
  payload: GatewayPushPayload,
  config: GatewayConfig,
  sender: GatewaySender,
  observations: Map<GatewayProvider, DeliveryObservations>,
): Promise<GatewayTargetResult> => {
  const provider = target.platform === 'ios' ? 'apns' : 'fcm'
  if (!config[provider]) {
    return providerMissingResult(target.token, provider === 'apns' ? 'APNs' : 'FCM')
  }

  try {
    const result = provider === 'apns'
      ? await sender.sendApns({ token: target.token }, payload)
      : await sender.sendFcm({ token: target.token }, payload)
    const observed = observations.get(provider) ?? { healthy: false, unavailable: false, throttled: false }
    observed.healthy ||= result.ok
    observed.unavailable ||= result.failure === 'provider' || result.failure === 'transport'
    observed.throttled ||= result.failure === 'throttled'
    observations.set(provider, observed)
    return {
      token: target.token,
      ok: result.ok,
      deadToken: result.deadToken,
      ...(result.error !== undefined ? { error: result.error } : {}),
    }
  } catch {
    captureNodeFault(new Error(), {
      component: 'gateway',
      surface: 'gateway',
      phase: 'delivery',
      faultCode: 'unexpected_sender_error',
      provider,
      fingerprint: ['gateway', provider, 'unexpected_sender_error'],
    })
    return {
      token: target.token,
      ok: false,
      deadToken: false,
      error: 'Push sender failed',
    }
  }
}

export const buildGatewayApp = ({ config, sender, logger = true }: BuildGatewayAppOptions) => {
  const app = Fastify({ logger })
  const observeProvider = createProviderOutageTracker()

  app.setErrorHandler((error, request, reply) => {
    const candidate = error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : undefined
    const status = typeof candidate === 'number' && Number.isInteger(candidate) ? candidate : 500
    if (status >= 400 && status < 500) return reply.status(status).send(error)
    const statusCode = status >= 500 && status <= 599 ? status : 500

    const route = request.routeOptions.url
    if (route !== '/health') {
      captureNodeFault(error instanceof Error ? { name: error.name, stack: error.stack } : new Error(), {
        component: 'gateway',
        surface: 'gateway',
        phase: 'request',
        faultCode: 'request_failed',
        routeTemplate: route === '/v1/push' ? route : undefined,
        statusCode,
      })
    }
    return reply.status(statusCode).send({
      error: 'Internal Server Error',
    })
  })

  app.get('/health', { config: { public: true } }, async () => ({ ok: true }))

  app.post('/v1/push', async (request, reply) => {
    const authorization = Array.isArray(request.headers.authorization)
      ? request.headers.authorization[0]
      : request.headers.authorization
    if (unauthorized(authorization, config.apiKey)) {
      return reply.status(401).send({ error: 'unauthorized' })
    }

    const parsed = parseRequestBody(request.body)
    if (!parsed.ok || !parsed.request) {
      return reply.status(400).send({
        error: 'invalid_request',
        message: parsed.error ?? 'invalid request body',
      })
    }
    const pushRequest = parsed.request

    const observations = new Map<GatewayProvider, DeliveryObservations>()
    const results = await Promise.all(
      pushRequest.targets.map((target) =>
        sendTarget(target, pushRequest.payload, config, sender, observations),
      ),
    )
    for (const [provider, { healthy, unavailable, throttled }] of observations) {
      observeProvider(provider, healthy ? 'healthy' : unavailable ? 'unavailable' : 'irrelevant')
      if (provider === 'fcm') {
        observeProvider(provider, healthy ? 'healthy' : throttled ? 'unavailable' : 'irrelevant', 'provider_throttled')
      }
    }
    const response: GatewayPushResponse = { results }
    return reply.send(response)
  })

  app.addHook('onClose', async () => {
    await sender.close?.()
  })

  return app
}
