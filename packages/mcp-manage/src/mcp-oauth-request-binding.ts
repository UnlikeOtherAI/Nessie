import type { Prisma } from '@prisma/client'

import type { OAuthStateRecord } from './mcp-oauth-state.js'
import { MCP_OAUTH_ERROR_CODES, McpOAuthError } from './mcp-oauth-errors.js'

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
  OR: [{ mcpInstanceId: null }, { mcpInstanceId: record.instanceId }],
})

export const connectingOAuthRequestWhere = (
  record: OAuthStateRecord,
): Prisma.AgentAppConnectionRequestWhereInput => ({
  ...oauthRequestWhere(record),
  status: 'connecting',
})

/** Lock the exact live card attempt before replacing its connector credential. */
export const assertCurrentOAuthRequest = async (
  db: Prisma.TransactionClient,
  record: OAuthStateRecord,
): Promise<void> => {
  if (!record.requestBinding) return
  const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM agent_app_connection_requests
    WHERE id = ${record.requestBinding.requestId}::uuid
      AND organization_id = ${record.organizationId}::uuid
      AND requested_by_user_id = ${record.actorId}::uuid
      AND connect_attempt_revision = ${record.requestBinding.attemptRevision}
      AND (mcp_instance_id IS NULL OR mcp_instance_id = ${record.instanceId}::uuid)
      AND expires_at > NOW()
      AND status = 'connecting' FOR UPDATE`
  if (rows.length !== 1) {
    throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.STATE_INVALID,
      'This connection attempt was replaced. Start a new authorization.')
  }
}
