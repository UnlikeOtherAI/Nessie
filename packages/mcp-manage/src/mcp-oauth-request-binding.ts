import type { Prisma } from '@prisma/client'

import type { OAuthStateRecord } from './mcp-oauth-state.js'

/** A callback may settle only the card attempt that minted its OAuth state. */
export const oauthRequestWhere = (
  record: OAuthStateRecord,
): Prisma.AgentAppConnectionRequestWhereInput => ({
  ...(record.requestBinding ? {
    id: record.requestBinding.requestId,
    connectAttemptRevision: record.requestBinding.attemptRevision,
  } : { mcpInstanceId: record.instanceId }),
  organizationId: record.organizationId,
  requestedByUserId: record.actorId,
})

export const connectingOAuthRequestWhere = (
  record: OAuthStateRecord,
): Prisma.AgentAppConnectionRequestWhereInput => ({
  ...oauthRequestWhere(record),
  status: 'connecting',
})
