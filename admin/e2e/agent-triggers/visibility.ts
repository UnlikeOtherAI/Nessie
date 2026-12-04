import type { AgentTriggerRecord } from '../../src/lib/api-client'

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

const saved = { agentId: AGENT, createdAt: STAMP, enabled: true, status: 'active' as const,
  targetChannelId: CHANNEL, updatedAt: STAMP }
const triggers: AgentTriggerRecord[] = [
  { ...saved, id: TEAM_TRIGGER, type: 'webhook', name: 'Deploy finished', visibility: 'team',
    description: 'Post the release notes when a deploy lands.', config: { prompt: 'Post the release notes.' } },
  { ...saved, id: PRIVATE_TRIGGER, type: 'scheduled', name: 'My morning brief', visibility: 'private',
    description: 'Summarise my unread mail and my notes.', nextRunAt: '2099-01-04T08:00:00.000Z',
    config: { cron: '0 8 * * 1-5', timezone: 'Europe/London' } },
]

export const visibilityGet = (path: string): unknown => {
  if (new URLSearchParams(location.search).get('scenario') !== 'visibility') return undefined
  if (path === '/api/triggers' || path === `/api/agents/${AGENT}/triggers`) return triggers
  return undefined
}
