import { PRIVATE_HOME } from './private-home'
import type { AgentTriggerRecord } from '../../src/lib/api-client'
import { ApiClientError } from '@nessie/client-core'

/**
 * A shared agent's Triggers panel holding one team-wide trigger and one that
 * is the reader's own (docs/standards/trigger-visibility.md). The server never
 * answers somebody else's private trigger, so the panel has none to hide.
 */
const AGENT = '60000000-0000-4000-8000-000000000001'
const CHANNEL = '60000000-0000-4000-8000-000000000002'
const STAMP = '2026-12-01T09:00:00.000Z'

export const TEAM_TRIGGER = '60000000-0000-4000-8000-000000000801'
export const PRIVATE_TRIGGER = '60000000-0000-4000-8000-000000000802'
export const SIGNED_TRIGGER = '60000000-0000-4000-8000-000000000803'
const DONE_TRIGGER = '60000000-0000-4000-8000-000000000804'
const TEAM_DONE_TRIGGER = '60000000-0000-4000-8000-000000000805'
const REPOSITORY_TRIGGER = '60000000-0000-4000-8000-000000000806'

const saved = { agentId: AGENT, createdAt: STAMP, enabled: true, status: 'active' as const,
  targetChannelId: CHANNEL, updatedAt: STAMP }
const triggers: AgentTriggerRecord[] = [
  { ...saved, id: TEAM_TRIGGER, type: 'webhook', name: 'Deploy finished', visibility: 'team',
    description: 'Post the release notes when a deploy lands.', config: { prompt: 'Post the release notes.' },
    hasWebhookApiKey: true },
  { ...saved, id: PRIVATE_TRIGGER, type: 'scheduled', name: 'My morning brief', visibility: 'private',
    description: 'Summarise my unread mail and my notes.', nextRunAt: '2099-01-04T08:00:00.000Z',
    config: { cron: '0 8 * * 1-5', timezone: 'Europe/London' } },
  { ...saved, id: SIGNED_TRIGGER, type: 'webhook', name: 'Signed delivery', visibility: 'team', config: {},
    hasWebhookSigningSecret: true, enabled: false, status: 'needs_reauthorization' },
  { ...saved, id: DONE_TRIGGER, type: 'scheduled', name: 'Finished private reminder', visibility: 'private',
    config: {}, done: true, enabled: false, status: 'paused', lastFiredAt: STAMP },
  { ...saved, id: TEAM_DONE_TRIGGER, type: 'scheduled', name: 'Finished team reminder', visibility: 'team',
    config: {}, done: true, enabled: false, status: 'paused', lastFiredAt: STAMP },
]

const params = new URLSearchParams(location.search)
if (params.get('destination') === 'missing') {
  triggers[0]!.targetChannelId = '60000000-0000-4000-8000-000000000099'
}
const repository = params.get('repository')
if (repository) triggers.push({
  ...saved, ...(repository === 'dm' ? { targetChannelId: PRIVATE_HOME } : {}),
  id: REPOSITORY_TRIGGER, name: 'Repository test', enabled: false, status: 'paused',
  type: 'webhook', visibility: 'team', hasWebhookSigningSecret: true,
  config: { repositorySource: {
    provider: 'github', host: 'github.com', repository: 'demo/app', repositoryId: '23', actor: 'tester',
    teamId: CHANNEL, projectId: AGENT, ticketId: PRIVATE_TRIGGER, generation: SIGNED_TRIGGER,
    pr: 7, head: 'a'.repeat(40), base: 'main', testing: true, hookId: '42',
    callbackOrigin: 'https://api.example', callbackId: SIGNED_TRIGGER,
    subscribed: ['comments', 'reviews', 'checks'], observed: ['reviews'], readable: ['reviews'],
    ...(repository === 'verified' ? { proof: 'test', proofHookId: '42', proofCallbackId: SIGNED_TRIGGER, proofGeneration: SIGNED_TRIGGER } : {}),
  } },
})

const enabledScenario = () => new URLSearchParams(location.search).get('scenario') === 'visibility'
const pathOf = (id: string) => `/api/v1/workflows/triggers/${id}`

export const visibilityGet = (url: URL): unknown => {
  if (!enabledScenario()) return undefined
  if (url.pathname === '/api/v1/workflows/triggers') return triggers.slice()
  if (url.pathname === `/api/v1/workflows/agents/${AGENT}/triggers`) {
    return triggers.filter(trigger => url.searchParams.get('state') !== 'live' || !trigger.done)
  }
  if (url.pathname === `/api/v1/workflows/agents/${AGENT}/triggers/done`) {
    return triggers.filter(trigger => trigger.done).map(trigger => ({ trigger, lastOutcome: 'completed' }))
  }
  if (url.pathname === pathOf(REPOSITORY_TRIGGER) && repository === 'member') {
    return { id: REPOSITORY_TRIGGER, type: 'webhook', status: 'active', enabled: true, visibility: 'team',
      config: {}, repositoryFeedbackOnly: true, createdAt: STAMP, updatedAt: STAMP }
  }
  if (url.pathname === pathOf(REPOSITORY_TRIGGER) + '/history' && ['verified', 'member'].includes(repository ?? '')) {
    return [
      { id: '60000000-0000-4000-8000-000000000807', triggerId: REPOSITORY_TRIGGER, createdAt: STAMP,
        source: 'repository-feedback', status: 'delivered', payload: { kind: 'repositoryFeedback',
          number: 12, status: 'sent', state: 'open', changed: 2 } },
      { id: '60000000-0000-4000-8000-000000000808', triggerId: REPOSITORY_TRIGGER, createdAt: STAMP,
        source: 'repository-feedback', status: 'delivered', payload: { kind: 'repositoryFeedback',
          number: 13, status: 'partial', state: 'open', changed: 1 } },
    ]
  }
  return triggers.find(trigger => pathOf(trigger.id) === url.pathname)
}

export const visibilityPut = (path: string, patch: unknown): AgentTriggerRecord | undefined => {
  if (!enabledScenario()) return undefined
  const position = triggers.findIndex(trigger => pathOf(trigger.id) === path)
  const trigger = triggers[position]
  if (!trigger) return undefined
  const { description, enabled, visibility, nextRunAt, targetChannelId, webhookSigningSecret } =
    patch as Pick<AgentTriggerRecord, 'enabled' | 'visibility' | 'nextRunAt' | 'targetChannelId'>
      & { description?: string | null; webhookSigningSecret?: string }
  const conversion = trigger.visibility === 'team' && visibility === 'private' && trigger.type === 'webhook'
  if (conversion && trigger.hasWebhookSigningSecret
    && (!webhookSigningSecret || webhookSigningSecret === 'fixture-original-signature')) {
    throw new ApiClientError('Choose a replacement signing secret.', 'TRIGGER_CONFIG_REFUSED', 400,
      { refusals: [{ path: 'webhookSigningSecret', reason: 'Choose a replacement signing secret.' }] })
  }
  const updated: AgentTriggerRecord = {
    ...trigger,
    ...(description === undefined ? {} : { description: description ?? undefined }),
    ...(targetChannelId ? { targetChannelId } : {}),
    ...(visibility ? { visibility } : {}),
    ...(enabled === undefined ? {} : { enabled, status: enabled ? 'active' : 'paused' }),
    ...(nextRunAt ? { nextRunAt, done: false } : {}),
    ...(conversion && !trigger.hasWebhookSigningSecret ? { hasWebhookApiKey: undefined } : {}),
    updatedAt: new Date().toISOString(),
  }
  triggers[position] = updated
  return updated
}

const ISSUED_SECRET = 'ntk_0123456789abcdef0123456789abcdef'

/** The one response that shows a webhook secret. The record keeps only that it exists. */
export const visibilityIssueSecret = (path: string): { secret: string } | undefined => {
  if (!enabledScenario()) return undefined
  const id = /^\/api\/v1\/workflows\/triggers\/([^/]+)\/webhook-secret$/.exec(path)?.[1]
  const trigger = triggers.find(item => item.id === id)
  if (!trigger || trigger.type !== 'webhook' || trigger.hasWebhookSigningSecret) return undefined
  trigger.hasWebhookApiKey = true
  return { secret: ISSUED_SECRET }
}

export const visibilityDelete = (path: string): void => {
  if (!enabledScenario()) return
  const position = triggers.findIndex(trigger => pathOf(trigger.id) === path)
  if (position !== -1) triggers.splice(position, 1)
}
