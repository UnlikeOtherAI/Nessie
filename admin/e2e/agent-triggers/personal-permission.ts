import type { AgentTriggerRecord } from '../../src/lib/api-client'
import { ApiClientError } from '@nessie/client-core'
import { PersonalAutomationAuthorizationStatusSchema } from '@nessie/schemas'

export const PERSONAL_TRIGGER = '60000000-0000-4000-8000-000000000071'
const params = new URLSearchParams(location.search)
let revision = params.get('permission') === 'authorized' ? 1 : 0
let status = params.get('permission') ?? 'needs_authorization'
let grant = status === 'authorized' || params.get('grant') === '1'
const trigger: AgentTriggerRecord = { id: PERSONAL_TRIGGER, agentId: '60000000-0000-4000-8000-000000000001',
  type: 'scheduled', name: 'My appointment check', description: 'Review my appointments every morning.',
  config: { cron: '0 9 * * *', prompt: 'Review my appointments every morning.' }, enabled: true,
  status: 'active', targetChannelId: '60000000-0000-4000-8000-000000000002',
  createdAt: '2026-10-14T09:00:00.000Z', updatedAt: '2026-10-14T09:00:00.000Z' }

// The computer's own agreement, given there while this page waits for it.
;(window as unknown as { __personalPermissionFixture: { agree: () => void } }).__personalPermissionFixture = {
  agree: () => { if (status === 'local_consent_required') status = 'needs_authorization' },
}
const stamp = '2026-10-14T09:00:00.000Z'
const availability = { availability: 'online', reason: 'online', revision: 1, serverTime: stamp,
  validUntil: '2099-01-01T00:00:00.000Z', inference: { provider: 'executor/chatgpt',
    source: { kind: 'chatgpt', profileId: '60000000-0000-4000-8000-000000000090' },
    hostId: '60000000-0000-4000-8000-000000000091', executorId: '60000000-0000-4000-8000-000000000092',
    computerLabel: 'Studio Mac', modelName: 'gpt-5' } }

export const personalPermissionGet = (path: string): unknown => {
  if (params.get('scenario') !== 'personal-permission') return undefined
  if (path === `/api/v1/agents/${trigger.agentId}/availability`) return availability
  if (path === '/api/v1/workflows/triggers') return [trigger]
  if (path === `/api/v1/workflows/triggers/${PERSONAL_TRIGGER}`) return trigger
  if (path === `/api/v1/workflows/triggers/${PERSONAL_TRIGGER}/history`) return []
  if (path !== `/api/v1/workflows/triggers/${PERSONAL_TRIGGER}/personal-inference-authorization`) return undefined
  return PersonalAutomationAuthorizationStatusSchema.parse({ eligible: status !== 'not_private', usesChatgpt: true,
    revision, status, canAuthorize: ['needs_authorization', 'authorized'].includes(status), canRevoke: grant })
}

export const personalPermissionPost = (path: string, body: Record<string, unknown>,
  posted: Array<{ path: string; body: unknown }>): unknown => {
  if (params.get('scenario') !== 'personal-permission'
    || path !== `/api/v1/workflows/triggers/${PERSONAL_TRIGGER}/personal-inference-authorization`) return undefined
  posted.push({ path, body })
  if (params.get('fail') === '1' || body.expectedRevision !== revision) {
    throw new ApiClientError('Permission changed', 'PERSONAL_AUTOMATION_AUTHORITY_UNAVAILABLE', 409)
  }
  revision += 1
  grant = body.authorize === true
  status = grant ? 'authorized' : 'needs_authorization'
  return { revision, authorized: grant }
}
