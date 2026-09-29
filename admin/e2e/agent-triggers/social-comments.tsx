import { ApiClientError } from '@nessie/client-core'
import { SOCIAL_PAGE_COMMENT_EVENT } from '@nessie/schemas'

/**
 * The comment agent's half of the agent-triggers fixture
 * (docs/plans/2026-09-28-comms/event-triggers.md §8): the Clients channels
 * the editor's comment form offers — a Page whose connection allows
 * comments, its Instagram account connected without them, and a shared
 * mailbox the viewer may not put an agent on — and the server's refusal of a
 * create that names no channel. Built only into the preview bundle
 * `NESSIE_AGENT_TRIGGERS_E2E_FIXTURE` enables.
 */

export const COMMENT_ENDPOINTS = {
  facebook: '60000000-0000-4000-8000-000000000071',
  instagram: '60000000-0000-4000-8000-000000000072',
  mailbox: '60000000-0000-4000-8000-000000000073',
} as const

const endpoint = (
  id: string,
  overrides: { label: string; address: string; provider: string; canManageAgents: boolean; commentsAllowed: boolean },
) => ({
  id, teamId: '60000000-0000-4000-8000-000000000079', mailboxConnectionId: null, status: 'active',
  canRead: true, canReply: true, canSync: true, canManage: true, historyComplete: true, historyTruncated: false,
  activatedAt: null, health: 'healthy', syncHealthCode: 'healthy', lastSyncAttemptAt: null, lastSyncedAt: null,
  repliesEnabled: true, canDisconnect: overrides.canManageAgents, roomChannelId: null,
  connection: overrides.provider === 'email' ? null : { status: 'active', lastVerifiedAt: '2026-09-28T09:00:00.000Z' },
  ...overrides,
})

const endpoints = {
  endpoints: [
    endpoint(COMMENT_ENDPOINTS.facebook, {
      label: 'Harbour Books', address: 'facebook.com/harbourbooks', provider: 'facebook',
      canManageAgents: true, commentsAllowed: true,
    }),
    endpoint(COMMENT_ENDPOINTS.instagram, {
      label: 'Harbour Books IG', address: '@harbour.books', provider: 'instagram',
      canManageAgents: true, commentsAllowed: false,
    }),
    // One the viewer only answers on: neither Clients agent form offers it.
    endpoint('60000000-0000-4000-8000-000000000074', {
      label: 'Harbour Books Café', address: '@harbourbooks.cafe', provider: 'instagram',
      canManageAgents: false, commentsAllowed: true,
    }),
    endpoint(COMMENT_ENDPOINTS.mailbox, {
      label: 'Support mailbox', address: 'support@harbourbooks.test', provider: 'email',
      canManageAgents: false, commentsAllowed: false,
    }),
  ],
  availableMailboxes: [],
}

/** The Clients channels both Clients agent forms read, or undefined for any other path. */
export const socialCommentGet = (url: URL): unknown =>
  url.pathname === '/api/comms/endpoints' ? endpoints : undefined

/** What the create stub answers for a comment trigger that names no channel: the server's own refusal. */
export const refuseCommentCreate = (body: { config?: Record<string, unknown>; type?: string }): void => {
  if (body.type !== 'event' || body.config?.['event'] !== SOCIAL_PAGE_COMMENT_EVENT.name || body.config['endpointId']) return
  const refusal = { path: 'endpointId', reason: 'Required' }
  throw new ApiClientError(`${refusal.path}: ${refusal.reason}`, 'TRIGGER_CONFIG_REFUSED', 400, { refusals: [refusal] })
}
