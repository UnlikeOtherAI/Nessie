import type { Prisma } from '@prisma/client'
import { McpFirstPartyTransportConfigSchema } from '@nessie/schemas'
import { z } from 'zod'

import { MCP_INSTANCE_ERROR_CODES, McpInstanceError } from './mcp-instance-errors.js'

/**
 * The organisation at the provider that a first-party connection addresses —
 * for Xero, the tenant every call names in `xero-tenant-id`. It lives on the
 * connection's own `McpServerInstance.transportConfig` under `tenant`, the one
 * key a first-party connection's transport config holds: `createInstance`
 * refuses every other override for a first-party entry, and the merged
 * transport parse drops the key, so nothing dials by it.
 *
 * The connect flow writes it after the token exchange, from the connections
 * the person authorised; the worker and the probe read it.
 */

export const FirstPartyTenantSchema = z.object({
  /** The provider's id for the organisation (Xero: `tenantId`, a GUID). */
  id: z.string().trim().min(1).max(200).transform((value) => value.toLowerCase()),
  /** Its name, for a person to read (Xero: `tenantName`). */
  name: z.string().trim().min(1).max(500),
}).strict()
export type FirstPartyTenant = z.infer<typeof FirstPartyTenantSchema>

const TENANT_KEY = 'tenant'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** The organisation a connection addresses, or null while none is chosen. */
export const readFirstPartyTenant = (instanceTransportConfig: unknown): FirstPartyTenant | null => {
  const parsed = FirstPartyTenantSchema.safeParse(record(instanceTransportConfig)[TENANT_KEY])
  return parsed.success ? parsed.data : null
}

/**
 * Record the organisation a first-party connection addresses. Refuses an
 * instance of any other catalogue entry, so the key never lands on a dialled
 * connector's transport config.
 */
export const writeFirstPartyTenant = async (
  db: Pick<Prisma.TransactionClient, 'mcpServerInstance'>,
  input: { organizationId: string; instanceId: string; tenant: FirstPartyTenant },
): Promise<FirstPartyTenant> => {
  const tenant = FirstPartyTenantSchema.parse(input.tenant)
  const instance = await db.mcpServerInstance.findFirst({
    where: { id: input.instanceId, organizationId: input.organizationId },
    select: { transportConfig: true, catalogEntry: { select: { defaultTransportConfig: true } } },
  })
  if (!instance) {
    throw new McpInstanceError(MCP_INSTANCE_ERROR_CODES.NOT_FOUND, `MCP server instance ${input.instanceId} not found`)
  }
  if (!McpFirstPartyTransportConfigSchema.safeParse(instance.catalogEntry.defaultTransportConfig).success) {
    throw new McpInstanceError(
      MCP_INSTANCE_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
      'Only a first-party connection addresses a provider organisation',
    )
  }
  await db.mcpServerInstance.update({
    where: { id: input.instanceId },
    data: { transportConfig: {
      ...(record(instance.transportConfig) as Record<string, Prisma.InputJsonValue>), [TENANT_KEY]: tenant,
    } },
  })
  return tenant
}
