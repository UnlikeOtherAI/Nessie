import { ApiClientError } from '@nessie/client-core'
import type { AgentTriggerRecord } from '../../src/lib/api-client'
import type { EmailTriggerReplyConsentViewSchema } from '@nessie/schemas'
import type { z } from 'zod'
import { PA_ID, PA_DM } from './personal-assistant-fixture'

const ID = '60000000-0000-4000-8000-000000000710'
const ACCOUNT = '60000000-0000-4000-8000-000000000711'
const SENDER = '60000000-0000-4000-8000-000000000712'
const PERMISSION = '60000000-0000-4000-8000-000000000713'
const PROJECT = '60000000-0000-4000-8000-000000000011'
const T0 = '2026-10-14T08:00:00.000Z'
const params = new URLSearchParams(location.search)
let state = params.get('permission') ?? 'none'
let projectId: string | undefined
let expiresAt: string | null = null
type Write = { path: string; body: unknown }
declare global { interface Window { __emailReplyConsentWrites: Write[]; __emailReplyConsentReads: number } }
window.__emailReplyConsentWrites = []
window.__emailReplyConsentReads = 0
let refusal = params.get('refuse')

export const replyConsentTrigger: AgentTriggerRecord = {
  id: ID, agentId: PA_ID, type: 'event', status: 'active', enabled: true, name: 'Project email updates',
  targetChannelId: PA_DM, targetThreadId: '60000000-0000-4000-8000-000000000099',
  config: { events: ['comms.email.received'], filter: { connectionId: ACCOUNT }, emailReplyBehavior: 'automatic',
    emailSource: { version: 1, account: { kind: 'mailbox', id: ACCOUNT }, senderAccount: { kind: 'mailbox', id: SENDER } },
    prompt: 'Reply with our project decisions only when a reply is needed. Otherwise stay quiet.' },
  createdAt: T0, updatedAt: T0,
}
const view = (): z.infer<typeof EmailTriggerReplyConsentViewSchema> => ({
  canApprove: params.get('owner') !== '0', requests: state === 'none' ? [] : [{
    id: PERMISSION, triggerId: ID, state: state as 'pending' | 'active' | 'revoked' | 'expired' | 'unavailable',
    expiresAt, accountName: 'Business', senderName: 'Deepwater', projectName: projectId ? 'Project decisions' : null,
    scope: { version: 1, agentId: PA_ID, account: { kind: 'mailbox', id: ACCOUNT },
      senderAccount: { kind: 'mailbox', id: SENDER }, accountAddress: 'business@example.test',
      senderAddress: 'hello@deepwater.test', targetChannelId: PA_DM,
      targetThreadId: replyConsentTrigger.targetThreadId!, instructions: String(replyConsentTrigger.config.prompt),
      ...(projectId ? { projectId } : {}) },
  }],
})
export const emailReplyConsentGet = (url: URL): unknown => {
  if (url.pathname === `/api/v1/workflows/triggers/${ID}/email-replies`) {
    window.__emailReplyConsentReads += 1
    if (refusal === '1') throw new ApiClientError('Not available', 'NOT_FOUND', 404)
    if (refusal === 'once' || (refusal === 'refresh' && window.__emailReplyConsentWrites.length > 0)) {
      refusal = null
      throw new ApiClientError('Not available', 'UNAVAILABLE', 503)
    }
    return view()
  }
  return undefined
}
export const emailReplyConsentPost = (path: string, body: Record<string, unknown>): unknown => {
  if (!path.startsWith(`/api/v1/workflows/triggers/${ID}/email-replies/`)) return undefined
  window.__emailReplyConsentWrites.push({ path, body })
  if (params.get('refuseWrite') === '1') throw new ApiClientError('Not allowed', 'FORBIDDEN', 403)
  if (path.endsWith('/request')) { state = 'pending'; projectId = body.projectId as string | undefined }
  if (path.endsWith('/approve')) {
    state = 'active'; expiresAt = body.duration === 'forever' ? null : '2026-10-14T08:10:00.000Z'
  }
  if (path.endsWith('/revoke')) state = 'revoked'
  return view()
}
export const replyConsentProjectId = PROJECT
