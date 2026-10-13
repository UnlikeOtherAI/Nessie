import type { SecretResolver } from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import {
  CommsLifecycleSummarySchema,
  type AuthorizedActionContext,
  type CommsLifecycleSummary,
  type CommsOverviewLifecycle,
} from '@nessie/schemas'

import { listVisibleCustomerAuthorities } from './customer-authority-access.js'
import { readProfileMapping } from './crm-records/access.js'
import { CustomerProviderError } from './customer-provider.js'
import {
  customerViewer, resolveCustomerProvider, type DeepCrmConnection,
} from './customer-provider-resolution.js'

const LIFECYCLE_TTL_MS = 60_000
const LIFECYCLE_CACHE_LIMIT = 200

export type CommsLifecycleReader = (
  actor: AuthorizedActionContext,
  requestId: string,
  teamId?: string,
) => Promise<CommsOverviewLifecycle>

/**
 * The Dashboard's Lifecycle row: customers per stage from the team's CRM
 * authority, read as the caller exactly as the Contacts directory reads.
 *
 * Counting takes one CRM request per stage, so answers are kept for a minute.
 * The cache is per authority *and* per caller — DeepCRM applies each person's
 * own record visibility, so one person's counts are never another's answer —
 * and it is a bounded read-through cache, never an authority: a replica that
 * misses simply asks the CRM again (horizontal-scaling invariant 1). It lives
 * in this factory's closure, created once per registration. The Dashboard, the
 * Clients menu and the Inbox rows share one reader, and callers asking for the
 * same answer at once share one CRM read, since its stage counts run one
 * HubSpot search after another.
 */
export const createCommsLifecycleReader = (deps: {
  prisma: PrismaClient
  secretResolver: SecretResolver
  deepCrm: DeepCrmConnection
  resolveProvider?: typeof resolveCustomerProvider
  now?: () => number
}): CommsLifecycleReader => {
  const resolveProvider = deps.resolveProvider ?? resolveCustomerProvider
  const now = deps.now ?? Date.now
  const cache = new Map<string, { at: number; summary: CommsLifecycleSummary }>()
  const pending = new Map<string, Promise<CommsLifecycleSummary | null>>()
  const remember = (key: string, summary: CommsLifecycleSummary) => {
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
    const key = [
      authority.id, authority.updatedAt.getTime(), actor.actor.actorId,
    ].join(':')
    const cached = cache.get(key)
    const ready = (summary: CommsLifecycleSummary): CommsOverviewLifecycle => ({
      state: 'ready', teamId: authority.teamId, provider: authority.provider, ...summary,
    })
    if (cached && now() - cached.at < LIFECYCLE_TTL_MS) return ready(cached.summary)
    /** The CRM's answer, or null for a CRM that could not give one. */
    const load = async (): Promise<CommsLifecycleSummary | null> => {
      try {
        const provider = await resolveProvider({
          authority,
          viewer: customerViewer(actor, requestId),
          secretResolver: deps.secretResolver,
          deepCrm: deps.deepCrm,
        })
        const summary = CommsLifecycleSummarySchema.parse(await provider.lifecycleSummary())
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
