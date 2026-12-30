import { lookup as dnsLookup } from 'node:dns/promises'
import proxyAddr from '@fastify/proxy-addr'
import type { FastifyInstance } from 'fastify'

const CACHE_MS = 30_000
const MISS_REFRESH_COOLDOWN_MS = 1_000
/** A request reads its facts shortly after the refresh, so an address about to expire is renewed first. */
const REFRESH_AHEAD_MS = 5_000

type PeerLookup = (hostname: string) => Promise<string[]>

export type TrustProxyOptions = {
  cacheMs?: number
  lookup?: PeerLookup
  missRefreshCooldownMs?: number
  now?: () => number
}

const defaultLookup: PeerLookup = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true })
  return records.map((record) => record.address)
}

/** Only configured reverse proxies can supply forwarded addresses, up to the hop limit. */
export const createFastifyTrustProxyConfig = (
  hops: number,
  peers = 'loopback',
  options: TrustProxyOptions = {},
) => {
  if (hops <= 0) return { trustProxy: false as const }

  const cacheMs = options.cacheMs ?? CACHE_MS
  const lookup = options.lookup ?? defaultLookup
  const missRefreshCooldownMs = options.missRefreshCooldownMs ?? MISS_REFRESH_COOLDOWN_MS
  const now = options.now ?? Date.now

  const entries = peers.split(',').map((entry) => entry.trim()).filter(Boolean)
  const hostnames = entries.filter((entry) => entry.startsWith('dns:')).map((entry) => entry.slice(4))
  if (hostnames.some((name) => !name)) throw new Error('A trusted proxy DNS entry needs a hostname.')
  const trustStatic = proxyAddr.compile(entries.filter((entry) => !entry.startsWith('dns:')))
  const refreshAheadMs = Math.min(REFRESH_AHEAD_MS, cacheMs / 2)
  let trustResolved = proxyAddr.compile([])
  let expiresAt = 0
  let lastResolvedAt = Number.NEGATIVE_INFINITY
  let pending: Promise<void> | undefined

  const resolvePeers = async () => {
    const addresses = await Promise.all(hostnames.map(async (hostname) => {
      try {
        return await lookup(hostname)
      } catch {
        // A proxy that is restarting has no trusted address until DNS recovers.
        return []
      }
    }))
    const resolvedAt = now()
    trustResolved = proxyAddr.compile(addresses.flat())
    lastResolvedAt = resolvedAt
    expiresAt = resolvedAt + cacheMs
  }

  const isTrustedPeer = (address: string, current: number) =>
    trustStatic(address, 0) || (current < expiresAt && trustResolved(address, 0))

  const refresh = async (peerAddress?: string) => {
    const current = now()
    const expired = current >= expiresAt - refreshAheadMs
    const unknownPeer = peerAddress
      ? !isTrustedPeer(peerAddress, current) && current - lastResolvedAt >= missRefreshCooldownMs
      : false
    if (expired || unknownPeer) {
      pending ??= resolvePeers().finally(() => { pending = undefined })
      await pending
    }
  }

  return {
    trustProxy: (address: string, hop: number) => hop < hops && (
      trustStatic(address, hop) || (now() < expiresAt && trustResolved(address, hop))
    ),
    refresh: hostnames.length ? refresh : undefined,
  }
}

/**
 * Decide who a request came from once, when it arrives.
 *
 * Fastify recomputes `host`, `protocol`, `ip` and `ips` on every read, from the
 * trust this module holds at that moment. The proxies' resolved addresses
 * expire on their own clock, so a request that awaited anything (its
 * credential's verification, most of all) could start as `nessie.works` and be
 * finished as `api.nessie.works`, and an MCP credential issued for the first
 * was refused as out of scope. The facts are pinned right after the refresh,
 * before anything reads them.
 */
export const registerTrustedProxyFacts = (
  app: FastifyInstance,
  proxies: Pick<ReturnType<typeof createFastifyTrustProxyConfig>, 'refresh'>,
): void => {
  const { refresh } = proxies
  if (!refresh) return
  app.addHook('onReady', async () => {
    await refresh()
  })
  app.addHook('onRequest', async (request) => {
    await refresh(request.raw.socket?.remoteAddress)
    // `hostname` and `port` are read from `host`.
    const { host, ip, ips, protocol } = request
    for (const [name, value] of Object.entries({ host, ip, ips, protocol })) {
      Object.defineProperty(request, name, { configurable: true, enumerable: true, value })
    }
  })
}
