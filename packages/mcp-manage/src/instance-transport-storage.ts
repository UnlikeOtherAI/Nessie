import { stableJsonStringify } from '@nessie/runtime'
import { McpFirstPartyProviderSchema, type McpFirstPartyProvider, type McpTransportConfig } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { FirstPartyTenantSchema, type FirstPartyTenant } from './first-party-tenant.js'
import type { SecretStore } from './mcp-oauth.js'
import type { SecretResolver } from './secret-resolver.js'
import { MCP_INSTANCE_ERROR_CODES, McpInstanceError } from './mcp-instance-errors.js'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export type PublicInstanceTransport = {
  transport?: McpTransportConfig['transport']; url?: string; statelessMcp?: boolean
  provider?: McpFirstPartyProvider; tenant?: FirstPartyTenant; resources?: FirstPartyTenant[]
}
const TransportKindSchema = z.enum(['http', 'sse', 'stdio', 'ws', 'first_party'])

/** All headers, process arguments, environment and unrecognised fields are private. */
export const publicInstanceTransport = (value: unknown): PublicInstanceTransport => {
  const config = record(value)
  const safe: PublicInstanceTransport = {}
  const transport = TransportKindSchema.safeParse(config.transport)
  if (transport.success) safe.transport = transport.data
  if (typeof config.url === 'string') {
    try {
      const url = new URL(config.url)
      url.username = ''; url.password = ''; url.search = ''; url.hash = ''
      safe.url = url.href
    } catch { /* Invalid private input is never reflected in a read response. */ }
  }
  if (typeof config.statelessMcp === 'boolean') safe.statelessMcp = config.statelessMcp
  const provider = McpFirstPartyProviderSchema.safeParse(config.provider)
  if (provider.success) safe.provider = provider.data
  const tenant = FirstPartyTenantSchema.safeParse(config.tenant)
  if (tenant.success) safe.tenant = tenant.data
  const resources = z.array(FirstPartyTenantSchema).safeParse(config.resources)
  if (resources.success) safe.resources = resources.data
  return safe
}

// First-party organisation choices are display metadata, updated by the existing
// authorised selection flow. They never change the transport's network endpoint.
const withoutFirstPartySelection = (value: unknown): Record<string, unknown> => {
  const config = { ...record(value) }
  delete config.tenant
  delete config.resources
  return config
}
const transportBinding = (value: unknown): string => stableJsonStringify(withoutFirstPartySelection(value))

type TransportOwner = {
  id: string; organizationId: string; transportConfig: unknown; transportSecretRef?: string | null
}
const BundleSchema = z.object({ instanceId: z.string(), organizationId: z.string(),
  publicConfig: z.unknown(), config: z.record(z.unknown()) }).strict()
const unavailable = (): never => {
  throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
    'The connection transport configuration is unavailable')
}

/** The encrypted bundle is bound to both its owning instance and its displayed destination. */
export const readInstanceTransportConfig = async (
  instance: TransportOwner,
  resolver: SecretResolver,
): Promise<Record<string, unknown>> => {
  if (!instance.transportSecretRef) return record(instance.transportConfig)
  const raw = await resolver.resolve(instance.transportSecretRef)
  if (!raw) return unavailable()
  let value: unknown
  try { value = JSON.parse(raw) } catch { return unavailable() }
  const bundle = BundleSchema.safeParse(value)
  if (!bundle.success || bundle.data.instanceId !== instance.id
    || bundle.data.organizationId !== instance.organizationId
    || transportBinding(bundle.data.publicConfig) !== transportBinding(instance.transportConfig)) return unavailable()
  const config = withoutFirstPartySelection(bundle.data.config)
  const metadata = publicInstanceTransport(instance.transportConfig)
  return { ...config, ...(metadata.tenant ? { tenant: metadata.tenant } : {}),
    ...(metadata.resources ? { resources: metadata.resources } : {}) }
}

/** Secret and placement use the same transaction; a failed insert leaves neither behind. */
export const protectInstanceTransport = async (
  tx: Prisma.TransactionClient,
  owner: { id: string; organizationId: string },
  config: Record<string, unknown>,
  store?: SecretStore,
): Promise<{ transportConfig: object; transportSecretRef: string | null }> => {
  const publicConfig = publicInstanceTransport(config)
  // Preserve empty overrides and ordinary URLs without requiring a secret store.
  if (stableJsonStringify(config) === stableJsonStringify(publicConfig)) {
    return { transportConfig: config, transportSecretRef: null }
  }
  if (!store?.putInTransaction) return unavailable()
  const transportSecretRef = await store.putInTransaction(tx, { accessToken: JSON.stringify({
    instanceId: owner.id, organizationId: owner.organizationId, publicConfig, config,
  }) })
  return { transportConfig: publicConfig, transportSecretRef }
}

/** Bounded, retryable data migration. Call until it reports zero; never logs plaintext. */
export const protectLegacyInstanceTransports = async (
  prisma: PrismaClient, store: SecretStore, afterId?: string,
): Promise<{ inspected: number; protected: number; lastId: string | null }> => {
  const rows = await prisma.mcpServerInstance.findMany({
    where: { transportSecretRef: null, ...(afterId ? { id: { gt: afterId } } : {}) },
    orderBy: { id: 'asc' }, take: 100,
  })
  let protectedCount = 0
  for (const row of rows) {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${row.id}::uuid FOR UPDATE`
      const current = await tx.mcpServerInstance.findUniqueOrThrow({ where: { id: row.id } })
      if (current.transportSecretRef) return
      const data = await protectInstanceTransport(tx, current, record(current.transportConfig), store)
      if (!data.transportSecretRef) return
      await tx.mcpServerInstance.update({ where: { id: row.id }, data })
      protectedCount += 1
    })
  }
  return { inspected: rows.length, protected: protectedCount, lastId: rows.at(-1)?.id ?? null }
}
