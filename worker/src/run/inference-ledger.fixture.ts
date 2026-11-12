import assert from 'node:assert/strict'
import type { ModelConfig } from '@nessie/config'
import type { LedgerAttribution } from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

export const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const TEAM_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
export const AGENT_ID = '44444444-4444-4444-8444-444444444444'
const RUN_ID = '55555555-5555-4555-8555-555555555555'

export const attribution: LedgerAttribution = {
  actorId: USER_ID,
  actorType: 'user',
  agentId: AGENT_ID,
  organizationId: ORGANIZATION_ID,
  requestId: 'request-provider-ledger',
  runId: RUN_ID,
  teamId: TEAM_ID,
  userId: USER_ID,
}

export const actorContext: AuthorizedActionContext = {
  actor: {
    actorId: USER_ID,
    actorType: 'user',
    roles: ['member'],
  },
  actionContext: {
    requestId: 'request-provider-ledger',
  },
  tenant: {
    organizationId: parseOrganizationId(ORGANIZATION_ID),
    teamId: parseTeamId(TEAM_ID),
  },
}

export const modelConfig: ModelConfig = {
  apiKey: 'ledger-proxy-token',
  baseUrl: 'https://ledger.unlikeotherai.com/v1',
  backends: [],
  maxTokens: 2048,
  modelName: 'gpt-5-mini',
  provider: 'openai',
  temperature: 0.2,
}

/** Serve actual hosted completion metadata before the existing synthetic chat reply. */
export const ledgerInferenceCatalogResponse = (url: string | URL, init?: RequestInit): Response | undefined => {
  if (url.toString() !== 'https://ledger.unlikeotherai.com/v1/models') return undefined
  assert.equal(init?.method, 'GET')
  assert.ok(new Headers(init?.headers).has('Authorization'), 'catalogue read must retain its scoped bearer')
  assert.equal(init?.body, undefined, 'metadata reads never transmit conversation contents')
  return Response.json({ data: [
    ['openai', 'gpt-5-mini', 32_000], ['deepseek', 'deepseek-v4-flash', 393_216],
    ['mistral', 'mistral-large', 32_000], ['openrouter', 'meta/muse-spark-1.3', 32_000],
    ['openrouter', 'meta/muse-spark-1.3-contributor', 32_000],
  ].map(([provider, model, maximum]) => ({ id: model, kind: 'service',
    service: { id: provider, name: provider }, endpoints: ['chat/completions'], max_output_tokens: maximum,
  })) })
}

export const ledgerInferenceSse = (model: string, content: string): Response => new Response([
  `data: ${JSON.stringify({ id: 'fixture', model, choices: [{ delta: { content }, finish_reason: null }] })}\n\n`,
  `data: ${JSON.stringify({ id: 'fixture', model, choices: [{ delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`,
  'data: [DONE]\n\n',
].join(''), { headers: { 'Content-Type': 'text/event-stream' } })
