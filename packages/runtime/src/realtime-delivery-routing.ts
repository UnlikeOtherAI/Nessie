import { isDeepStrictEqual } from 'node:util'
import { WsScopeSchema, type WsScope } from '@nessie/schemas'
import { z } from 'zod'

// Internal publication facts, never a permission receipt or part of the wire payload.
const DeliveryRoutingSchema = z.object({
  version: z.literal(1),
  scopes: z.array(WsScopeSchema),
}).strict()

export type RealtimeDeliveryRouting = z.infer<typeof DeliveryRoutingSchema>

const scopeKey = (scope: WsScope): string => {
  switch (scope.kind) {
    case 'channel': return `channel:${scope.channelId}`
    case 'agent': return `agent:${scope.agentId}`
    case 'dashboard': return `dashboard:${scope.dashboardId}`
    case 'user': return `user:${scope.organizationId}:${scope.userId}`
    case 'team': return `team:${scope.organizationId}:${scope.teamId}`
    case 'organization': return `organization:${scope.organizationId}`
    case 'executor_inventory': return `executor_inventory:${scope.organizationId}`
  }
}

export const createRealtimeDeliveryRouting = (scopes: WsScope[]): RealtimeDeliveryRouting => {
  const parsed = DeliveryRoutingSchema.parse({ version: 1, scopes })
  // WsScopeSchema strips unknown keys for public wire compatibility. Persisted
  // authority facts must instead reject any field that parsing would discard.
  if (!isDeepStrictEqual(parsed.scopes, scopes)) throw new Error('Invalid realtime delivery scopes')
  const unique = new Map(parsed.scopes.map((scope) => [scopeKey(scope), scope]))
  return { version: 1, scopes: [...unique.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([, scope]) => scope) }
}

/** NULL/old-writer and unknown versions remain uncertain; never infer lost scopes. */
export const parseRealtimeDeliveryRouting = (value: unknown): RealtimeDeliveryRouting | null => {
  const parsed = DeliveryRoutingSchema.safeParse(value)
  if (!parsed.success || !isDeepStrictEqual(parsed.data, value)) return null
  return createRealtimeDeliveryRouting(parsed.data.scopes)
}
