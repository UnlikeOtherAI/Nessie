import type { Prisma, PrismaClient } from '@prisma/client'
import type { PreparedSavedActorAuthority } from '@nessie/runtime'
import { consumeOAuthAuthority } from './mcp-oauth-authority.js'
import { assertCurrentOAuthRequest } from './mcp-oauth-request-binding.js'
import { resolveInstanceTransport } from './mcp-instance-probe.js'
import { McpOAuthError, MCP_OAUTH_ERROR_CODES } from './mcp-oauth-errors.js'
import type { McpInstanceRow } from './mcp-instances.js'
import type { OAuthStateRecord } from './mcp-oauth-state.js'
import type { OAuthSecretInput, SecretStore } from './mcp-oauth.js'
import { instanceOAuthClientRef } from './instance-oauth-client.js'

/** One callback's writes retain original source, connector scope and the exact newly stored credential. */
export const createOAuthCallbackWriter = (prisma: PrismaClient, secretStore: SecretStore | undefined,
  record: OAuthStateRecord, authority: PreparedSavedActorAuthority, initial: McpInstanceRow) => {
  let committedRef: string | undefined
  const changed = (): never => { throw new McpOAuthError(MCP_OAUTH_ERROR_CODES.STATE_INVALID,
    'This connection changed during authorization. Start a new authorization.') }
  const authorize = async (tx: Prisma.TransactionClient): Promise<void> => {
    // Every caller takes card -> instance -> original custody locks in this order.
    await assertCurrentOAuthRequest(tx, record)
    await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${initial.id}::uuid FOR UPDATE`
    const current = await tx.mcpServerInstance.findUniqueOrThrow({ where: { id: initial.id } })
    if (current.organizationId !== record.organizationId || current.catalogEntryId !== initial.catalogEntryId
      || current.scopeType !== initial.scopeType || current.scopeId !== initial.scopeId) changed()
    if (record.instanceClientRef !== undefined
      && record.instanceClientRef !== instanceOAuthClientRef(current.transportConfig)) changed()
    if (record.transportUrl) {
      const catalog = await tx.mcpCatalogEntry.findFirst({ where: { id: current.catalogEntryId,
        OR: [{ organizationId: null }, { organizationId: record.organizationId }] } })
      const transport = catalog ? resolveInstanceTransport(current, catalog) : null
      if (!transport || (transport.transport !== 'http' && transport.transport !== 'sse')
        || transport.url !== record.transportUrl) changed()
    }
    await consumeOAuthAuthority(tx, record, authority, current)
    if (committedRef) {
      if (current.scopeType === 'user' && current.scopeId === record.actorId) {
        if (current.credentialRef !== committedRef) changed()
      } else {
        await tx.$queryRaw`SELECT id FROM mcp_server_credential_overrides
          WHERE instance_id = ${initial.id}::uuid AND principal_type = 'user'
            AND principal_id = ${record.actorId}::uuid FOR UPDATE`
        const override = await tx.mcpServerCredentialOverride.findUnique({ where: {
          instanceId_principalType_principalId: { instanceId: initial.id,
            principalType: 'user', principalId: record.actorId },
        } })
        if (override?.credentialRef !== committedRef) changed()
      }
    }
  }
  const write = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    prisma.$transaction(async tx => { await authorize(tx); return work(tx) })
  return {
    authorize,
    write,
    persist: async (bundle: OAuthSecretInput): Promise<string> => {
      if (!secretStore) throw new Error('Credential storage is required for OAuth completion.')
      const ref = await write(async tx => {
        // PG encryption and placement commit atomically. No cleanup can delete an uncertain committed ref.
        const next = secretStore.putInTransaction ? await secretStore.putInTransaction(tx, bundle)
          : await secretStore.put(bundle)
        if (initial.scopeType === 'user' && initial.scopeId === record.actorId) {
          await tx.mcpServerInstance.update({ where: { id: initial.id }, data: { credentialRef: next } })
        } else {
          await tx.mcpServerCredentialOverride.upsert({ where: { instanceId_principalType_principalId: {
            instanceId: initial.id, principalType: 'user', principalId: record.actorId,
          } }, create: { instanceId: initial.id, principalType: 'user', principalId: record.actorId,
            credentialRef: next }, update: { credentialRef: next } })
        }
        return next
      })
      committedRef = ref
      return ref
    },
  }
}
