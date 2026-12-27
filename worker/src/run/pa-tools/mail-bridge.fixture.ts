import { parseOrganizationId } from '@nessie/schemas'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

export const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
export const USER = '22222222-2222-4222-8222-222222222222'
export const AGENT = '33333333-3333-4333-8333-333333333333'
export const CHANNEL = '44444444-4444-4444-8444-444444444444'
export const TEAM = '99999999-9999-4999-8999-999999999999'
export const ACCOUNT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

/** A run for one person whose only mailbox is their own Gmail account. */
export const makeBridgeContext = (prismaOverrides: Record<string, unknown> = {}) => {
  const sink = createConsumedSourceSink()
  sink.openRequestedReads({
    messageId: 'message-1',
    scopeKeys: new Set([`user:${USER}`]),
    userId: USER,
  })
  const context = {
    agentId: AGENT,
    agentKind: 'personal_assistant',
    atRestEncryptionKeyRing: { activeVersion: 'v1', keys: { v1: 'bridge-test-secret' } },
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION), teamId: TEAM },
    },
    channel: { id: CHANNEL, organizationId: parseOrganizationId(ORGANIZATION), owningTeamId: TEAM },
    consumedSources: sink,
    prisma: {
      $queryRaw: async () => [],
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }) },
      user: { findUnique: async () => ({ uoaSub: null }) },
      team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
      agent: { findUnique: async () => ({ visibility: 'team' }) },
      teamMember: { findFirst: async () => ({ id: TEAM, role: 'member' }), findUnique: async () => ({ id: TEAM, role: 'member' }) },
      commsConnection: {
        findMany: async ({ where }: { where: Record<string, unknown> }) => {
          if (where.provider !== 'google') return []
          return [{
            id: ACCOUNT,
            provider: 'google',
            status: 'active',
            label: 'Personal Gmail',
            externalUserId: 'alex@gmail.com',
            ownerUserId: USER,
            teamId: TEAM,
            disabledCapabilities: [],
            grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
          }]
        },
      },
      mailboxConnection: { findMany: async () => [] },
      ...prismaOverrides,
    },
    run: { id: 'run-1', messageId: 'message-1', principalUserId: null, threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return context
}
