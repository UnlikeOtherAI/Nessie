import type { SecretResolver } from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import {
  CommsLifecycleStagesSchema, CommsLifecycleSummarySchema,
  type AuthorizedActionContext, type CommsLifecycleStages, type CommsLifecycleSummary,
  type CommsOverviewStages, type CommsOverviewLifecycle,
} from '@nessie/schemas'

import { listVisibleCustomerAuthorities } from './customer-authority-access.js'
import { readProfileMapping } from './crm-records/access.js'
import { CustomerProviderError, type CustomerProvider } from './customer-provider.js'
import {
  customerViewer, resolveCustomerProvider, type DeepCrmConnection,
} from './customer-provider-resolution.js'

const LIFECYCLE_TTL_MS = 60_000
const LIFECYCLE_CACHE_LIMIT = 200

export type CommsLifecycleReader = (
  actor: AuthorizedActionContext, requestId: string, teamId?: string,
) => Promise<CommsOverviewLifecycle>
export type CommsStagesReader = (
  actor: AuthorizedActionContext, requestId: string, teamId?: string,
) => Promise<CommsOverviewStages>

type LifecycleDeps = {
  prisma: PrismaClient
  secretResolver: SecretResolver
  deepCrm: DeepCrmConnection
  resolveProvider?: typeof resolveCustomerProvider
  now?: () => number
}
type LifecycleResult<T> = (T & {
  state: 'ready'; teamId: string; provider: 'deepcrm' | 'hubspot'
}) | Exclude<CommsOverviewStages, { state: 'ready' }>

/**
 * A bounded, per-viewer CRM read. Every hit rechecks the visible authority;
 * its revision retires edited definitions/styles across replicas. Metadata and
 * counted summaries use separate caches, so slow counts cannot hold labels.
 * Concurrent identical reads share their provider call, never another viewer's.
 */
const createLifecycleRead = <T extends CommsLifecycleStages>(
  deps: LifecycleDeps,
  loadProvider: (provider: CustomerProvider) => Promise<T>,
): ((actor: AuthorizedActionContext, requestId: string, teamId?: string) => Promise<LifecycleResult<T>>) => {
  const resolveProvider = deps.resolveProvider ?? resolveCustomerProvider
  const now = deps.now ?? Date.now
  const cache = new Map<string, { at: number; summary: T }>()
  const pending = new Map<string, Promise<T | null>>()
  const remember = (key: string, summary: T) => {
    cache.delete(key)
    if (cache.size >= LIFECYCLE_CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, { at: now(), summary })
  }
  return async (actor, requestId, teamId) => {
    const authorities = (await listVisibleCustomerAuthorities(deps.prisma, actor))
      .filter((authority) => teamId === undefined || authority.teamId === teamId)
    const authority = authorities[0]
    if (!authority) return { state: 'not_configured' }
    if (authorities.length > 1) return { state: 'needs_team' }
    const key = [actor.tenant.organizationId, actor.tenant.teamId,
      authority.id, authority.updatedAt.getTime(), actor.actor.actorId].join(':')
    const ready = (summary: T): LifecycleResult<T> => ({
      ...summary, state: 'ready', teamId: authority.teamId, provider: authority.provider,
    })
    const cached = cache.get(key)
    if (cached && now() - cached.at < LIFECYCLE_TTL_MS) return ready(cached.summary)
    const load = async (): Promise<T | null> => {
      try {
        const provider = await resolveProvider({
          authority, viewer: customerViewer(actor, requestId),
          secretResolver: deps.secretResolver, deepCrm: deps.deepCrm,
        })
        const summary = await loadProvider(provider)
        const styles = readProfileMapping(authority)?.optionStyles?.filter((item) =>
          item.objectType === (authority.provider === 'hubspot' ? 'contacts' : authority.objectType)
          && (item.fieldKey === 'lifecycle_stage' || item.fieldKey === 'lifecyclestage')) ?? []
        summary.stages = summary.stages.map((stage) => {
          const style = styles.find((item) => item.optionKey === stage.key)
          return { ...stage, ...(style?.icon ? { icon: style.icon } : {}),
            ...(style?.color ? { color: style.color } : {}) }
        })
        remember(key, summary)
        return summary
      } catch (error) {
        if (error instanceof CustomerProviderError) return null
        throw error
      }
    }
    let read = pending.get(key)
    if (!read) {
      read = load().finally(() => pending.delete(key))
      pending.set(key, read)
    }
    const summary = await read
    return summary ? ready(summary) : { state: 'unavailable', provider: authority.provider }
  }
}

/** Dashboard counts, including empty stages; one CRM record-count read per stage. */
export const createCommsLifecycleReader = (deps: LifecycleDeps): CommsLifecycleReader =>
  createLifecycleRead<CommsLifecycleSummary>(deps,
    async (provider) => CommsLifecycleSummarySchema.parse(await provider.lifecycleSummary()))

/** Navigation, filters and row labels need definitions without record counts. */
export const createCommsStagesReader = (deps: LifecycleDeps): CommsStagesReader =>
  createLifecycleRead<CommsLifecycleStages>(deps,
    async (provider) => CommsLifecycleStagesSchema.parse(await provider.lifecycleStages()))
