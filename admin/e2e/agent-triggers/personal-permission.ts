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

export const personalPermissionGet = (path: string): unknown => {
  if (params.get('scenario') !== 'personal-permission') return undefined
  if (path === '/api/triggers') return [trigger]
  if (path === `/api/triggers/${PERSONAL_TRIGGER}`) return trigger
  if (path === `/api/triggers/${PERSONAL_TRIGGER}/history`) return []
  if (path !== `/api/triggers/${PERSONAL_TRIGGER}/personal-inference-authorization`) return undefined
  return PersonalAutomationAuthorizationStatusSchema.parse({ eligible: status !== 'not_private', usesChatgpt: true,
    revision, status, canAuthorize: ['needs_authorization', 'authorized'].includes(status), canRevoke: grant })
}

export const personalPermissionPost = (path: string, body: Record<string, unknown>,
  posted: Array<{ path: string; body: unknown }>): unknown => {
  if (params.get('scenario') !== 'personal-permission'
    || path !== `/api/triggers/${PERSONAL_TRIGGER}/personal-inference-authorization`) return undefined
  posted.push({ path, body })
  if (params.get('fail') === '1' || body.expectedRevision !== revision) {
    throw new ApiClientError('Permission changed', 'PERSONAL_AUTOMATION_AUTHORITY_UNAVAILABLE', 409)
  }
  revision += 1
  grant = body.authorize === true
  status = grant ? 'authorized' : 'needs_authorization'
  return { revision, authorized: grant }
}
