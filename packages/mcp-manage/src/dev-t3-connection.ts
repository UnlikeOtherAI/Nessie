import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { buildAuthorizedTransport, callInstanceTool, withInstanceMcpConnection } from './mcp-instance-call.js'
import { recordMcpCredentialFailure, recordTriggerMcpDependency } from './mcp-credential-health.js'
import { resolveCredentialRef } from './mcp-credentials.js'
import type { SecretResolver } from './secret-resolver.js'
import { DEV_T3_CATALOG_ID } from './dev-t3-grant.js'
import { DevT3Client, DevT3Error } from './dev-t3-client.js'

const connectT3 = async (
  prisma: PrismaClient, resolver: SecretResolver, organizationId: string, instanceId: string, triggerId: string | null,
  discovery: boolean, signal?: AbortSignal, call = callInstanceTool, readOnly = false,
) => {
  signal?.throwIfAborted()
  const instance = await prisma.mcpServerInstance.findFirst({
    where: { id: instanceId, organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user' },
    include: { catalogEntry: true },
  })
  signal?.throwIfAborted()
  if (!instance || instance.installedBy !== instance.scopeId) throw new DevT3Error('unreachable')
  if (instance.lifecycleState === 'pending_setup') throw new DevT3Error('signed_out')
  const credentialRef = await resolveCredentialRef(prisma, instance.id, { organizationId, userId: instance.scopeId,
    expectedInstanceScope: { scopeId: instance.scopeId, scopeType: 'user' } })
  signal?.throwIfAborted()
  if (!credentialRef) throw new DevT3Error('signed_out')
  const secret = await resolver.resolve(credentialRef)
  signal?.throwIfAborted()
  if (!secret) throw new DevT3Error('signed_out')
  const binding = { instanceId, credentialRef }
  // Discovery creates no trigger dependency. A confirmed rejection still affects existing dependants.
  const rejected = discovery
    ? await prisma.mcpCredentialFailure.findUnique({
      where: { instanceId_credentialRef: binding }, select: { failedAt: true },
    })
    : !await recordTriggerMcpDependency(prisma, { ...binding, triggerId })
  signal?.throwIfAborted()
  if (rejected) throw new DevT3Error('signed_out')
  if (instance.lifecycleState !== 'active') throw new DevT3Error('unreachable')
  const transport = buildAuthorizedTransport({
    catalogDefaultTransportConfig: instance.catalogEntry.defaultTransportConfig,
    instanceTransportConfig: instance.transportConfig, authConfig: instance.catalogEntry.authConfig, secret })
  if (transport.transport !== 'http' || !transport.url.startsWith('https://')) throw new DevT3Error('unreachable')
  return {
    credentialDigest: createHash('sha256').update(secret).digest('hex'),
    client: new DevT3Client((toolName, args, timeoutMs) => {
      signal?.throwIfAborted()
      return call({ transport, toolName, args, timeoutMs: timeoutMs ?? 35_000, abort: signal })
    }, async () => {
      if (signal?.aborted) throw new DevT3Error('unreachable')
      if (readOnly) return
      await recordMcpCredentialFailure(prisma, binding)
    }, () => {
      const deadline = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000)
      return withInstanceMcpConnection({ transport, abort: deadline },
        (manager, id) => manager.listTools(id, { abort: deadline, timeoutMs: 5000 }))
    }),
  }
}

export const devT3Connection = (prisma: PrismaClient, resolver: SecretResolver, organizationId: string,
  instanceId: string, triggerId: string | null) =>
  connectT3(prisma, resolver, organizationId, instanceId, triggerId, false)

export async function readDevT3Connection(
  prisma: PrismaClient,
  resolver: SecretResolver,
  organizationId: string,
  instanceId: string,
  signal?: AbortSignal,
  call = callInstanceTool,
  options: { readOnly?: boolean } = {},
): Promise<Pick<DevT3Client, 'capabilities' | 'projectPreview' | 'projectRead'>> {
  return (await connectT3(
    prisma, resolver, organizationId, instanceId, null, true, signal, call, Boolean(options.readOnly),
  )).client
}

export const linkedDevInterrupt = (db: PrismaClient, resolver: SecretResolver, connect = devT3Connection) =>
  async (target: { organizationId: string; instanceId: string; threadId: string }, key: string) => {
    const { client } = await connect(db, resolver, target.organizationId, target.instanceId, null)
    return client.interrupt(target.threadId, key)
  }
