import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, sendApiError } from '../../src/lib/api.js'
import { registerSiteAgentEmbedRoutes } from '../../src/routes/site-agent-embed.js'
import { registerSiteAgentPilotRoutes } from '../../src/routes/site-agent-pilot.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { createSiteAgentDecisionClient } from '../../src/services/site-agent-decision-client.js'
import type { authorizeUoaRequest } from '../../src/services/uoa-request-authorization.js'
import type { createFinanceClientFixture } from '../finance-clients-fixture.js'

type Fixture = Awaited<ReturnType<typeof createFinanceClientFixture>>

/** The model the local OpenAI-compatible server has loaded right now. */
const loadedModel = async (origin: URL) => {
  const answer = await fetch(new URL('/health', origin), { signal: AbortSignal.timeout(5_000) })
  assert.equal(answer.status, 200, 'The local model server is not healthy')
  const health = await answer.json() as { loaded?: boolean; model?: string }
  assert.ok(health.loaded !== false && health.model, 'The local model server has no loaded model')
  return health.model
}

/**
 * The page assistant for the local Finance journey: the production pilot, frame,
 * chat service, model contract and decision client, answered by a real local
 * model. Sign-in, team admission and Ledger billing are stand-ins, so this
 * shows what the assistant reads and says, never how a turn is authorized or billed.
 */
export const installJourneyAssistant = async (app: FastifyInstance, deps: RouteDeps, input: {
  f: Fixture; browserOrigin: string; modelOrigin: string; localPath: string
}) => {
  const { f, browserOrigin } = input
  const origin = new URL(input.modelOrigin)
  assert.ok(origin.hostname === '127.0.0.1', 'The journey model must be on this machine')
  const modelName = await loadedModel(origin)
  const agent = await f.prisma.agent.create({ data: { name: 'Nessie Help', organizationId: f.org.id,
    teamId: f.team.id, systemPrompt: 'Finance journey page assistant' } })
  const installation = await f.prisma.siteAgentInstallation.create({ data: { name: 'Finance journey',
    organizationId: f.org.id, teamId: f.team.id, agentId: agent.id, frontendOrigin: browserOrigin } })

  const model = { provider: 'openai' as const, modelName, baseUrl: new URL('/v1', origin).href, apiKey: 'local' }
  const client = createSiteAgentDecisionClient(model, {})
  const transcript = resolve(input.localPath, 'assistant-turns.jsonl')
  // The turn log holds this run's synthetic records only; it is how the journey checks what the model was told.
  const record = (value: unknown) => appendFile(transcript, JSON.stringify(value) + '\n')
  const assistantDeps = { ...deps,
    // The service refuses an unrouted deployment. This flag-only address is never called.
    config: { ...deps.config, mode: 'local', api: {},
      model: { ...model, baseUrl: 'https://ledger.unlikeotherai.com/v1/openai' } },
    ledgerIdentity: { requestHeaders: async () => ({}) },
    sharedModelClient: { chatResult: async () => { throw new Error('Procedure review is not part of this journey') } },
    siteAgentDecisionClient: { close: client.close, decide: async (...turn: Parameters<typeof client.decide>) => {
      const [messages, tools] = turn
      const result = await client.decide(...turn)
      await record({ at: new Date().toISOString(), model: modelName, context: messages.at(-1)?.content,
        functions: tools.map(tool => tool.toolName + ' ' + (tool.description ?? '').slice(0, 80)),
        calls: result.toolCalls.map(call => ({ name: call.toolName, arguments: call.arguments })),
        output: result.outputText, finishReason: result.finishReason })
      return result
    } },
    siteAgentPilot: { installationId: installation.id, origin: browserOrigin },
    siteAgentFrameOrigin: browserOrigin,
  } as unknown as RouteDeps
  const authorize: typeof authorizeUoaRequest = async (_organization, identity) =>
    ({ status: 'allowed', role: 'member', externalTeamIds: [identity!.teamId] })
  registerSiteAgentPilotRoutes(app, assistantDeps, { authorize })
  registerSiteAgentEmbedRoutes(app, assistantDeps, { authorize })

  // The frame signs in with the journey's own session through a one-use grant, as the real handoff does.
  const grants = new Map<string, string>()
  app.post('/api/auth/debug-login/issue', (request, reply) => {
    const bearer = request.headers.authorization
    if (!request.actorContext || !bearer) return sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
    const token = 'nessie-site-session-v1.' + randomBytes(32).toString('base64url')
    grants.set(token, bearer)
    return createApiResponse({ token, expiresIn: 60, url: browserOrigin })
  })
  app.post('/api/auth/debug-login/redeem', { config: { public: true } }, async (request, reply) => {
    const token = (request.body as { token?: string } | null)?.token ?? ''
    const bearer = grants.get(token)
    if (!bearer || request.headers.origin !== browserOrigin) {
      return sendApiError(reply, 401, 'LOGIN_CODE_INVALID', 'This login code is invalid.')
    }
    grants.delete(token)
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: bearer } })
    return createApiResponse({ token: bearer.replace(/^Bearer\s+/i, ''), me: me.json().data,
      frameRefreshToken: randomBytes(32).toString('base64url') })
  })
  return { modelName, transcript }
}
