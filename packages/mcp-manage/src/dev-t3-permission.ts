import type { Prisma } from '@prisma/client'
import { DEV_T3_GRANT, isDevThreadGrant } from './dev-t3-grant.js'
import { mcpRegistryDescriptorFingerprint } from './mcp-registry-descriptor.js'
import { isMcpOperationAllowed } from './mcp-tool-access.js'

/** Read exactly the direct descriptor-bound grant that Accounts updates. */
export const devThreadGrantees = async (
  prisma: Prisma.TransactionClient, instanceId: string, organizationId: string,
) => {
  const row = await prisma.toolRegistryEntry.findFirst({
    where: { mcpInstanceId: instanceId, organizationId, toolId: `mcp:${instanceId}:${DEV_T3_GRANT.name}`,
      enabled: true, status: 'active' },
    include: { grants: { where: { roleId: null }, select: { agentId: true, config: true, state: true,
      agent: { select: { toolPolicy: true } } } } },
  })
  if (!row || !isDevThreadGrant(row.metadata)) return []
  const digest = mcpRegistryDescriptorFingerprint(row, DEV_T3_GRANT.name)
  return row.grants.flatMap(grant => {
    const policy = grant.agent?.toolPolicy
    if (!grant.agentId || !policy || typeof policy !== 'object' || Array.isArray(policy)) return []
    return isMcpOperationAllowed(policy as Record<string, boolean>, row.id, 'user', row.metadata,
      [grant], grant.agentId, digest) ? [grant.agentId] : []
  })
}
