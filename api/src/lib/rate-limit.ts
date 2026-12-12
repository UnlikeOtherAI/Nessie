import { lookup as dnsLookup } from 'node:dns/promises'
import proxyAddr from '@fastify/proxy-addr'

const CACHE_MS = 30_000
const MISS_REFRESH_COOLDOWN_MS = 1_000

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
    const expired = current >= expiresAt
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
