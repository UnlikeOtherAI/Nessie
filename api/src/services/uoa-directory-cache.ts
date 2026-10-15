import type { UoaSessionIdentity } from '@nessie/schemas'
import type { UoaTeamDirectory } from './uoa-team-directory.js'

/** UOA hierarchy is transient, bounded and scoped to the original proof. */
const DIRECTORY_TTL_MS = 30 * 60 * 1000
export const DIRECTORY_FRESH_MS = 60 * 1000
const MAX_DIRECTORY_SCOPES = 10_000

export const uoaDirectoryProofKey = (userId: string, identity: UoaSessionIdentity): string =>
  JSON.stringify([userId, identity.subject, identity.organizationId,
    identity.teamId, identity.tokenVersion])

type CachedDirectory = {
  userId: string
  directory: UoaTeamDirectory
  expiresAt: number
  storedAt: number
}
type RefreshAdmission = { userId: string; until: number; refused: boolean }

const directoryByScope = new Map<string, CachedDirectory>()
const refreshByScope = new Map<string, RefreshAdmission>()

const boundEntries = <T>(entries: Map<string, T>): void => {
  while (entries.size > MAX_DIRECTORY_SCOPES) {
    const oldest = entries.keys().next()
    if (oldest.done) break
    entries.delete(oldest.value)
  }
}

export const isUoaDirectoryRefreshRefused = (userId: string, identity: UoaSessionIdentity): boolean =>
  refreshByScope.get(uoaDirectoryProofKey(userId, identity))?.refused === true

export const mayAttemptUoaDirectoryRefresh = (
  userId: string,
  now: number = Date.now(),
  identity: UoaSessionIdentity,
): boolean => {
  const key = uoaDirectoryProofKey(userId, identity)
  const admission = refreshByScope.get(key)
  if (!admission) return true
  if (admission.refused || admission.until > now) return false
  refreshByScope.delete(key)
  return true
}

export const noteUoaDirectoryRefreshAttempt = (
  userId: string,
  now: number = Date.now(),
  identity: UoaSessionIdentity,
): void => {
  const key = uoaDirectoryProofKey(userId, identity)
  refreshByScope.delete(key)
  refreshByScope.set(key, { userId, until: now + DIRECTORY_FRESH_MS, refused: false })
  boundEntries(refreshByScope)
}

/** Definitive refusal persists until this exact proof is verified again. */
export const suppressUoaDirectoryRefreshUntilVerifiedRead = (
  userId: string,
  _now: number = Date.now(),
  identity: UoaSessionIdentity,
): void => {
  const key = uoaDirectoryProofKey(userId, identity)
  directoryByScope.delete(key)
  refreshByScope.delete(key)
  refreshByScope.set(key, { userId, until: Number.POSITIVE_INFINITY, refused: true })
  boundEntries(refreshByScope)
}

/** Login, rotation and signed on-demand reads publish only their own proof. */
export const rememberUoaTeamDirectory = (
  userId: string,
  directory: UoaTeamDirectory | undefined,
  now: number = Date.now(),
  identity: UoaSessionIdentity,
): void => {
  if (!directory) return
  const key = uoaDirectoryProofKey(userId, identity)
  refreshByScope.delete(key)
  directoryByScope.delete(key)
  directoryByScope.set(key, { userId, directory, expiresAt: now + DIRECTORY_TTL_MS, storedAt: now })
  boundEntries(directoryByScope)
}

export const readUoaTeamDirectoryAge = (
  userId: string,
  now: number = Date.now(),
  identity: UoaSessionIdentity,
): number | undefined => {
  const cached = directoryByScope.get(uoaDirectoryProofKey(userId, identity))
  if (!cached || cached.expiresAt <= now) return undefined
  return Math.max(0, now - cached.storedAt)
}

export const readUoaTeamDirectory = (
  userId: string,
  now: number = Date.now(),
  identity: UoaSessionIdentity,
): UoaTeamDirectory | undefined => {
  const key = uoaDirectoryProofKey(userId, identity)
  const cached = directoryByScope.get(key)
  if (!cached) return undefined
  if (cached.expiresAt <= now) {
    directoryByScope.delete(key)
    return undefined
  }
  directoryByScope.delete(key)
  directoryByScope.set(key, cached)
  return cached.directory
}

/** Explicit metadata invalidation cannot restore a refused proof's authority. */
export const forgetUoaTeamDirectory = (userId: string): void => {
  for (const [key, cached] of directoryByScope) {
    if (cached.userId === userId) directoryByScope.delete(key)
  }
  for (const [key, admission] of refreshByScope) {
    if (admission.userId === userId && !admission.refused) refreshByScope.delete(key)
  }
}

/** A UOA-accepted rename updates transient display copies only. */
export const renameCachedUoaTeam = (
  userId: string,
  externalTeamId: string,
  label: string,
  now: number = Date.now(),
): void => {
  for (const cached of directoryByScope.values()) {
    if (cached.userId !== userId || cached.expiresAt <= now) continue
    cached.directory = { ...cached.directory, entries: cached.directory.entries.map((entry) =>
      entry.teamId === externalTeamId ? { ...entry, label } : entry) }
  }
}

/** Test seam; production never clears all admission state. */
export const clearUoaTeamDirectoryCache = (): void => {
  directoryByScope.clear()
  refreshByScope.clear()
}
