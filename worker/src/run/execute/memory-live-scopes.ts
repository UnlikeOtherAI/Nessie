import { resolveAccessibleScopes, type AccessibleScopes, type ScopeResolutionMode } from '@nessie/memory'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { RecallDeps } from './learned-recall.js'

/** Reconsume the original custody after inference/remote reads; an older decision cannot widen this one. */
export const refreshMemoryScopes = async (
  deps: RecallDeps,
  input: {
    actorContext: RunExecuteJobPayload['actorContext']
    agentId: string
    mode: ScopeResolutionMode
    organizationId: string
    requestedBy: string | null
    scopes: AccessibleScopes
    teamId: string
    userId: string | null
  },
): Promise<AccessibleScopes> => {
  const fresh = await resolveAccessibleScopes({ ...input,
    entitlements: input.userId ? await resolveRunLiveEntitlements(deps.prisma, {
      actorContext: input.actorContext, organizationId: input.organizationId,
      uoaIdentity: input.actorContext.actionContext.uoaIdentity, userId: input.userId,
    }) : undefined,
  }, deps.searchConfig.pool)
  if (input.requestedBy && fresh.audienceTypes.length > 0) {
    fresh.audienceTypes.push('user')
    fresh.audienceIds.push(input.requestedBy)
  }
  const allowed = new Set(fresh.audienceTypes.map((type, index) => `${type}:${fresh.audienceIds[index]}`))
  const { scopes } = input
  const indices = scopes.audienceTypes.flatMap((type, index) =>
    allowed.has(`${type}:${scopes.audienceIds[index]}`) ? [index] : [])
  return { audienceTypes: indices.map(index => scopes.audienceTypes[index]!),
    audienceIds: indices.map(index => scopes.audienceIds[index]!),
    channelIds: scopes.channelIds.filter(id => fresh.channelIds.includes(id)) }
}
