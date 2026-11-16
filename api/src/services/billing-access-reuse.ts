import type { PrismaClient } from '@prisma/client'
import { getUoaBillingAccess } from './uoa-billing-access.js'
import type { UoaBillingClientDeps } from './uoa-billing-client.js'
import { registerUoaLiveCache, timeSharedUoaRead } from '@nessie/runtime'
import type { AuthorizedActionContext, BillingAccess } from '@nessie/schemas'

/** The longest UOA's projection may be relied on, matching `getUoaBillingAccess`'s own freshness check. */
export const BILLING_ACCESS_REUSE_MS = 30_000
const MAX_ENTRIES = 1024

type Read = (actor: AuthorizedActionContext) => Promise<BillingAccess>
type Held = { deadline: number; externalOrgId: string; access: BillingAccess }
type Pending = { read: Promise<BillingAccess>; externalOrgId: string; invalidated: boolean }

/** The exact subject UOA's answer binds, plus the credential epoch and custody it was read with. */
const subjectKey = (actor: AuthorizedActionContext): string | null => {
  const identity = actor.actionContext.uoaIdentity
  if (actor.actor.actorType !== 'user' || !identity) return null
  return JSON.stringify([actor.actor.actorId, actor.tenant.organizationId, actor.tenant.teamId ?? null,
    identity.subject, identity.organizationId, identity.teamId, identity.tokenVersion ?? null,
    identity.assuranceCredentialId ?? null])
}

const reusableUntil = (access: BillingAccess, startedAt: number): number => {
  const generated = Date.parse(access.generated_at)
  // Never longer than the projection's own freshness or a deadline it names, and never from before the read.
  const candidates = [startedAt + BILLING_ACCESS_REUSE_MS, generated + BILLING_ACCESS_REUSE_MS]
  if (access.access.deadline) candidates.push(Date.parse(access.access.deadline))
  return Math.min(...candidates.filter(Number.isFinite))
}

/**
 * The billing gate's per-instance reuse of UOA's allowed answer.
 *
 * Every authenticated request passes the gate, so asking UOA each time made a
 * UOA round trip the floor of every request, and a page's parallel requests
 * one UOA transaction each. UOA stays the only authority: only an *allowed*
 * answer is reused, for the exact subject, credential epoch and custody it
 * was read for, until the earlier of the projection's own 30-second freshness
 * and any deadline it names. A held answer is never reused, so a person who
 * pays is let back in by the next read. Concurrent reads of one subject share
 * one call. A UOA revocation signal (`invalidateUoaLiveCaches`) drops every
 * entry and orphans reads in flight. Built per app, never at module scope.
 */
export const createBillingAccessReuse = (read: Read, clock: () => number = Date.now) => {
  // `isAllowed` reaches the maps only through `cache`, which keeps it alive in the weak registry.
  const cache = {
    allowed: new Map<string, Held>(),
    inFlight: new Map<string, Pending>(),
    invalidateOrganization(externalOrgId: string) {
      for (const [key, entry] of cache.allowed) if (entry.externalOrgId === externalOrgId) cache.allowed.delete(key)
      for (const [key, entry] of cache.inFlight) {
        if (entry.externalOrgId !== externalOrgId) continue
        entry.invalidated = true
        cache.inFlight.delete(key)
      }
    },
    invalidateAll() {
      cache.allowed.clear()
      for (const entry of cache.inFlight.values()) entry.invalidated = true
      cache.inFlight.clear()
    },
  }
  registerUoaLiveCache(cache)

  /** Whether UOA currently allows this actor's ordinary access. Throws when UOA could not answer. */
  const readAccess = async (actor: AuthorizedActionContext): Promise<BillingAccess> => {
    const key = subjectKey(actor)
    if (!key) return read(actor)
    const { allowed, inFlight } = cache
    const held = allowed.get(key)
    if (held && held.deadline > clock()) return structuredClone(held.access)
    allowed.delete(key)
    const joined = inFlight.get(key)
    if (joined) return structuredClone(await timeSharedUoaRead(joined.read))
    if (inFlight.size >= MAX_ENTRIES) return read(actor)
    const externalOrgId = actor.actionContext.uoaIdentity?.organizationId ?? ''
    const startedAt = clock()
    const pending: Pending = { externalOrgId, invalidated: false, read: read(actor) }
    inFlight.set(key, pending)
    try {
      const access = await pending.read
      const deadline = reusableUntil(access, startedAt)
      if (access.access.allowed && !pending.invalidated && deadline > clock()) {
        if (allowed.size >= MAX_ENTRIES) allowed.delete(allowed.keys().next().value!)
        allowed.set(key, { deadline, externalOrgId, access: structuredClone(access) })
      }
      return structuredClone(access)
    } finally {
      if (inFlight.get(key) === pending) inFlight.delete(key)
    }
  }
  return {
    read: readAccess,
    readFresh: (actor: AuthorizedActionContext) => {
      const organizationId = actor.actionContext.uoaIdentity?.organizationId
      if (organizationId) cache.invalidateOrganization(organizationId)
      return read(actor)
    },
    isAllowed: async (actor: AuthorizedActionContext) => (await readAccess(actor)).access.allowed,
  }
}


type ReuseDeps = UoaBillingClientDeps & { readAccess?: typeof getUoaBillingAccess; clock?: () => number }
type InstanceReuse = { binding: unknown[]; reuse: ReturnType<typeof createBillingAccessReuse> }
// eslint-disable-next-line no-restricted-syntax -- Weak app/client ownership; bounded, revocation-aware 30 s read reuse.
const instanceReads = new WeakMap<PrismaClient, InstanceReuse[]>()

/** The gate and the explicit GET operation use the same reader and transport on this app instance. */
export const billingAccessReuseFor = (prisma: PrismaClient, deps: ReuseDeps = {}) => {
  const binding = [deps.assuranceResolver, deps.fetchImpl, deps.resolveHost, deps.env, deps.now,
    deps.randomId, deps.presentationLocale, deps.authorityProtocol, deps.clock, deps.readAccess]
  const entries = instanceReads.get(prisma) ?? []
  const existing = entries.find(entry => entry.binding.every((value, index) => value === binding[index]))
  if (existing) return existing.reuse
  const reuse = createBillingAccessReuse(actor => (deps.readAccess ?? getUoaBillingAccess)(prisma, actor, deps), deps.clock)
  if (entries.length >= 8) entries.shift()
  entries.push({ binding, reuse })
  instanceReads.set(prisma, entries)
  return reuse
}
