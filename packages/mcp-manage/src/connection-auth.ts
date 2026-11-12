import { stableJsonStringify } from '@nessie/runtime'
import { createHash } from 'node:crypto'
import { z } from 'zod'

type Instance = { transportConfig: unknown; transportSecretRef?: string | null; discoveredAuth?: unknown }
type Catalog = { authMethod: string; authConfig?: unknown; defaultTransportConfig?: unknown }
const DiscoverySchema = z.object({ binding: z.string(), method: z.enum(['oauth2', 'bearer']) })

/** Discovery belongs to this exact connection configuration, never the public catalog. */
export const connectionAuthBinding = (instance: Instance, catalog: Catalog): string =>
  createHash('sha256').update(stableJsonStringify([
    instance.transportConfig, instance.transportSecretRef ?? null,
    catalog.defaultTransportConfig, catalog.authMethod, catalog.authConfig,
  ])).digest('hex')

export const connectionAuth = <T extends Catalog>(instance: Instance, catalog: T): T => {
  const learned = DiscoverySchema.safeParse(instance.discoveredAuth)
  if (catalog.authMethod !== 'none' || !learned.success
    || learned.data.binding !== connectionAuthBinding(instance, catalog)) return catalog
  return { ...catalog, authMethod: learned.data.method, authConfig: { method: learned.data.method } }
}
