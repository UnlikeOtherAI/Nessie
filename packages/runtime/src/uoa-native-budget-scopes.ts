import type { LedgerAttribution } from './ledger.js'
import type { UoaProductIdentity } from './uoa-delegated-identity.js'
import { createNativeBudgetClientFromEnv, type NativeRunScope } from './uoa-native-budget-client.js'
import type { PinnedFetch, ResolveHost } from './url-safety.js'

export type NativeScopeRegistrar = (
  attribution: LedgerAttribution,
  identity: UoaProductIdentity,
  origin: Record<string, string>,
) => Promise<void>

/** Register immutable run admissions before paid dispatch. */
export const createNativeScopeRegistrarFromEnv = (
  env: NodeJS.ProcessEnv = process.env,
  deps: { fetchImpl?: PinnedFetch; resolveHost?: ResolveHost } = {},
): NativeScopeRegistrar | null => {
  const client = createNativeBudgetClientFromEnv(env, deps)
  if (!client) return null
  const delivered = new Set<string>()

  const register = async (scope: NativeRunScope, identity: UoaProductIdentity) => {
    const cacheKey = [scope.organization_id, scope.team_id, scope.scope_id,
      scope.created_at, scope.owner_sub].join(':')
    if (delivered.has(cacheKey)) return
    await client.register(identity, scope)
    delivered.add(cacheKey)
  }

  return async (attribution, identity, origin) => {
    if (!attribution.runId || !identity.organizationId || !identity.teamId
      || !origin.run_started_at || origin.run_owner_sub !== identity.subject) {
      throw new Error('Paid run lacks a registered original billing owner and birth.')
    }
    const common = {
      product: 'nessie' as const,
      organization_id: identity.organizationId,
      team_id: identity.teamId,
      scope_type: 'run' as const,
      owner_sub: identity.subject,
    }
    await register({ ...common, scope_id: attribution.runId,
      created_at: origin.run_started_at }, identity)
    if (origin.budget_run_id && origin.budget_run_id !== attribution.runId) {
      if (!origin.budget_run_started_at || !origin.budget_run_owner_sub) {
        throw new Error('Paid run lacks original root billing ownership proof.')
      }
      // The physical owner cannot register a different member's immutable
      // root. Its earlier registration and ceiling are enforced by UOA at
      // dispatch; this request carries the signed original tuple unchanged.
      if (origin.budget_run_owner_sub !== identity.subject) {
        return
      }
      await register({ ...common, scope_id: origin.budget_run_id,
        created_at: origin.budget_run_started_at }, identity)
    }
  }
}
