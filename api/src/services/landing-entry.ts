import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { PresentedRefreshCookie } from '../lib/refresh-cookie.js'
import { BrowserSessionBindingSchema, matchesLiveBrowserSession,
  readBrowserSessionProof, signBrowserSessionProof } from './browser-session-proof.js'
import { loadSignedInScope, readReplayableRefreshSession, type SignedInScope } from './signed-in-scope.js'
import type { RefreshTokenRecord } from './refresh-token-family.js'
import { loadBoundUoaCredential, UoaRefreshBindingError } from './refresh-token-uoa.js'
import { loadBoundRefreshOriginal, UoaRefreshOriginalError } from './uoa-refresh-original.js'
import { tenantTeamPathUrl } from './tenant-host-address.js'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'

const PURPOSE = 'nessie-landing-entry-v1'
const TargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('uoa'), organizationId: z.string().min(1).max(512), teamId: z.string().min(1).max(512) }).strict(),
  z.object({ kind: z.literal('local'), teamId: z.string().uuid() }).strict(),
])
const EntrySchema = BrowserSessionBindingSchema.extend({
  canonicalOrigin: z.string().url(), targetHref: z.string().url(), target: TargetSchema,
  expiresAt: z.number().int().positive(),
}).strict()
export type LandingEntry = z.infer<typeof EntrySchema>
export type LandingEntrySource = Pick<LandingEntry,
  'accountSlot' | 'familyId' | 'sessionId' | 'userId' | 'tokenVersion' | 'expiresAt'>
export type LandingEntryDeps = {
  authSecret: string
  adminOrigin: string | null
  teamHostBaseDomain: string | undefined
  resolveTeamAddress: (teamId: string) => Promise<{ orgSlug: string; teamSlug: string } | null>
  /**
   * The family address of a team whose interface has one (a family), or null
   * for a team opened at its tenant address (team-app-address.ts).
   */
  resolveInterfaceAppUrl?: (externalTeamId: string) => Promise<string | null>
  uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps
}

/** Read immutable expiry bounds without rotating or exporting any credential. */
export const loadLandingEntrySource = async (
  prisma: PrismaClient, record: RefreshTokenRecord, scope: SignedInScope,
  slot: PresentedRefreshCookie['slot'], now: Date,
): Promise<LandingEntrySource | null> => {
  const user = await prisma.user.findUnique({ where: { id: record.userId }, select: { tokenVersion: true } })
  if (!user || !Number.isSafeInteger(user.tokenVersion) || user.tokenVersion < 0) return null
  let deadline = record.expiresAt.getTime()
  if (scope.kind === 'uoa') {
    try {
      const upstream = await loadBoundUoaCredential(prisma, record)
      const original = await loadBoundRefreshOriginal(prisma,
        { identity: scope.identity, familyId: record.familyId, now })
      if (!original) return null
      deadline = Math.min(deadline, upstream.refreshTokenExpiresAt.getTime(), original.expiresAt.getTime())
    } catch (error) {
      if (error instanceof UoaRefreshBindingError || error instanceof UoaRefreshOriginalError) return null
      throw error
    }
  }
  const expiresAt = Math.floor(deadline / 1000)
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(now.getTime() / 1000)) return null
  return { accountSlot: slot, familyId: record.familyId, sessionId: record.sessionId,
    userId: record.userId, tokenVersion: user.tokenVersion, expiresAt }
}

/** A selector identifies a cookie-backed entry; it cannot authenticate without that cookie. */
export const issueLandingEntry = (input: LandingEntry, secret: string): string =>
  signBrowserSessionProof(EntrySchema.parse(input), PURPOSE, secret)

export const verifyLandingEntry = (
  value: string, secret: string, canonicalOrigin: string, targetHref: string, now = Date.now(),
): LandingEntry | null => {
  const parsed = EntrySchema.safeParse(readBrowserSessionProof(value, PURPOSE, secret))
  if (!parsed.success || parsed.data.canonicalOrigin !== canonicalOrigin || parsed.data.targetHref !== targetHref
    || parsed.data.expiresAt <= Math.floor(now / 1000)) return null
  return parsed.data
}

export const landingEntryHref = (input: LandingEntry, secret: string): string => {
  const url = new URL('/login', input.canonicalOrigin)
  url.searchParams.set('return', input.targetHref)
  url.hash = new URLSearchParams({ 'nessie-entry': issueLandingEntry(input, secret) }).toString()
  return url.href
}

/** Recheck the exact team id's current address, never adopt a reassigned label. */
export const admitsLandingEntry = async (
  prisma: PrismaClient, entry: LandingEntry, rawToken: string, deps: LandingEntryDeps, now = new Date(),
): Promise<boolean> => {
  if (entry.expiresAt <= Math.floor(now.getTime() / 1000)
    || !deps.adminOrigin || new URL(deps.adminOrigin).origin !== entry.canonicalOrigin
    || !await matchesLiveBrowserSession(prisma, entry, rawToken, now)) return false
  const record = await readReplayableRefreshSession(prisma, rawToken, deps.authSecret, now)
  if (!record) return false
  const scope = await loadSignedInScope(prisma, record, deps.uoaDirectoryRefreshDeps, { strict: true })
  if (!scope || !await loadLandingEntrySource(prisma, record, scope, entry.accountSlot, now)) return false
  return matchesLandingEntryTarget(scope, entry, deps)
}

export const matchesLandingEntryTarget = async (
  scope: SignedInScope, entry: Pick<LandingEntry, 'target' | 'targetHref' | 'canonicalOrigin'>, deps: LandingEntryDeps,
): Promise<boolean> => {
  if (entry.target.kind === 'local') {
    const target = entry.target
    return scope.kind === 'local' && entry.targetHref === new URL('/channels', entry.canonicalOrigin).href
      && scope.memberships.some(org => org.projects.some(project =>
        project.teams.some(team => team.teamId === target.teamId)))
  }
  const target = entry.target
  if (scope.kind !== 'uoa' || !scope.uoaTeams?.some(team => team.organizationId === target.organizationId
    && team.teamId === target.teamId)) return false
  const interfaceUrl = deps.resolveInterfaceAppUrl ? await deps.resolveInterfaceAppUrl(target.teamId) : null
  if (interfaceUrl) return `${interfaceUrl}/channels` === entry.targetHref
  if (!deps.teamHostBaseDomain) return false
  const address = await deps.resolveTeamAddress(target.teamId)
  const current = address ? tenantTeamPathUrl({ ...address, baseDomain: deps.teamHostBaseDomain }) : null
  return current !== null && `${current}/channels` === entry.targetHref
}
