import { isSelectedTeam } from '@nessie/db'
import {
  ConnectedMailAccountSummaryResponseSchema,
  parseOrganizationId,
  parseTeamId,
  parseUserId,
  type ConnectedMailAccountRecord,
  type ConnectedMailAccountSummaryItem,
  type ConnectedMailAccountSummaryResponse,
  type ConnectedMailSource,
  type WsScope,
} from '@nessie/schemas'
import {
  ConnectedMailError,
  listConnectedMailAccounts,
  listConnectedMailFolders,
  type Actor,
  type ConnectedMailDeps,
} from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'

const SUMMARY_TTL_MS = 60_000
const ACCOUNT_SUMMARY_TIMEOUT_MS = 5_000
const MAX_CACHE_ENTRIES = 1_000

type CacheEntry = {
  expiresAt: number
  value: ConnectedMailAccountSummaryResponse
}

// eslint-disable-next-line no-restricted-syntax -- Display-only cache; 60-second TTL and at most 1,000 entries.
const summaryCache = new Map<string, CacheEntry>()

const cacheKeyFor = (actor: Pick<Actor, 'organizationId' | 'teamId' | 'userId'>): string =>
  `${actor.organizationId}:${actor.teamId}:${actor.userId}`

const userScopesFor = (actor: Pick<Actor, 'organizationId' | 'teamId' | 'userId'>): WsScope[] => [{
  kind: 'user',
  organizationId: parseOrganizationId(actor.organizationId),
  userId: parseUserId(actor.userId),
  ...(isSelectedTeam(actor.teamId) ? { teamId: parseTeamId(actor.teamId) } : {}),
}]

export const invalidateConnectedMailSummary = (
  actor: Pick<Actor, 'organizationId' | 'teamId' | 'userId'>,
): void => {
  summaryCache.delete(cacheKeyFor(actor))
}

export const publishMailAccountUpdated = async (
  deps: Pick<RouteDeps, 'realtimeHub'>,
  actor: Pick<Actor, 'organizationId' | 'teamId' | 'userId'>,
  data: {
    accountId: string
    source: ConnectedMailSource
    unreadCount?: number
    status?: 'ok' | 'degraded' | 'needs_reauthorization'
  },
): Promise<void> => {
  if (!deps.realtimeHub) return
  await deps.realtimeHub.publishWs(userScopesFor(actor), {
    event: 'mail.account.updated',
    data,
  }).catch(() => undefined)
}

export const publishMailSendSettled = async (
  deps: Pick<RouteDeps, 'realtimeHub'>,
  actor: Pick<Actor, 'organizationId' | 'teamId' | 'userId'>,
  data: {
    actionId: string
    accountId: string
    source: ConnectedMailSource
    status: 'sent' | 'cancelled' | 'failed' | 'delivery_unknown'
  },
): Promise<void> => {
  if (!deps.realtimeHub) return
  await deps.realtimeHub.publishWs(userScopesFor(actor), {
    event: 'mail.send.settled',
    data,
  }).catch(() => undefined)
}

const withTimeout = async <T>(work: Promise<T>, milliseconds: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), milliseconds)
    })])
  } finally {
    clearTimeout(timer)
  }
}

const summarizeAccount = async (
  deps: Pick<RouteDeps, 'prisma'>,
  actor: Actor,
  account: ConnectedMailAccountRecord,
  serviceDeps: ConnectedMailDeps,
): Promise<ConnectedMailAccountSummaryItem> => {
  if (account.status === 'needs_reauthorization') {
    return { accountId: account.id, source: account.source, unreadCount: 0, status: 'needs_reauthorization' }
  }
  if (!account.canRead || account.status === 'disabled') {
    return { accountId: account.id, source: account.source, unreadCount: 0, status: 'degraded' }
  }
  try {
    const folders = await withTimeout(
      listConnectedMailFolders(deps.prisma, actor, { source: account.source, accountId: account.id }, serviceDeps),
      ACCOUNT_SUMMARY_TIMEOUT_MS,
    )
    const inbox = folders.find((folder) => folder.role === 'inbox')
    const drafts = folders.find((folder) => folder.role === 'drafts')
    return {
      accountId: account.id,
      source: account.source,
      unreadCount: inbox?.unreadCount ?? 0,
      ...(drafts ? { draftCount: drafts.unreadCount } : {}),
      status: 'ok',
    }
  } catch (error) {
    const reauth = error instanceof ConnectedMailError && error.code === 'NEEDS_REAUTHORIZATION'
    return {
      accountId: account.id,
      source: account.source,
      unreadCount: 0,
      status: reauth ? 'needs_reauthorization' : 'degraded',
    }
  }
}

export const getConnectedMailSummary = async (
  deps: Pick<RouteDeps, 'prisma' | 'realtimeHub'>,
  actor: Actor,
  serviceDeps: ConnectedMailDeps,
  options: { now?: () => number; bypassCache?: boolean } = {},
): Promise<ConnectedMailAccountSummaryResponse> => {
  const now = options.now?.() ?? Date.now()
  const key = cacheKeyFor(actor)
  const cached = options.bypassCache ? undefined : summaryCache.get(key)
  if (cached && cached.expiresAt > now) {
    return cached.value
  }
  const accounts = await listConnectedMailAccounts(deps.prisma, actor)
  const items = await Promise.all(accounts.map((account) => summarizeAccount(deps, actor, account, serviceDeps)))
  const value = ConnectedMailAccountSummaryResponseSchema.parse({
    totalUnread: items.reduce((sum, item) => sum + item.unreadCount, 0),
    accounts: items,
  })
  if (summaryCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = summaryCache.keys().next().value
    if (oldest) summaryCache.delete(oldest)
  }
  summaryCache.set(key, { expiresAt: now + SUMMARY_TTL_MS, value })
  return value
}
