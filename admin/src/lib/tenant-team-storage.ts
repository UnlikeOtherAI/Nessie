import { z } from 'zod'

import { isSiteAgentFrame } from './site-agent-frame-session'
import { getStoredJson, setStoredJson, TENANT_TEAM_ANSWERS_KEY } from './storage'
import type { TenantTeam } from './tenant-host'

const STORE_VERSION = 1
const MAX_ENTRIES = 20
export const TENANT_TEAM_ANSWER_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/** One address as one person sees it: the document origin, its team path and who is asking. */
export type TenantTeamAddress = { origin: string; slug: string | null; userId: string }

const EntrySchema = z.object({
  origin: z.string().min(1),
  slug: z.string().min(1).nullable(),
  userId: z.string().min(1),
  team: z.object({ externalOrgId: z.string().min(1), externalTeamId: z.string().min(1) }),
  savedAt: z.number().finite().positive(),
})
const StoreSchema = z.object({ version: z.literal(STORE_VERSION), entries: z.array(EntrySchema).max(MAX_ENTRIES) })
type Entry = z.infer<typeof EntrySchema>

const sameAddress = (entry: Entry, address: TenantTeamAddress): boolean =>
  entry.origin === address.origin && entry.slug === address.slug && entry.userId === address.userId

const readEntries = (now: number): Entry[] => {
  const parsed = StoreSchema.safeParse(getStoredJson(TENANT_TEAM_ANSWERS_KEY))
  if (!parsed.success) return []
  return parsed.data.entries
    .filter((entry) => entry.savedAt <= now && now - entry.savedAt < TENANT_TEAM_ANSWER_MAX_AGE_MS)
}

const writeEntries = (entries: Entry[]): void => {
  setStoredJson(TENANT_TEAM_ANSWERS_KEY, { version: STORE_VERSION, entries: entries.slice(0, MAX_ENTRIES) })
}

/**
 * The team this address last opened for this person, so a return visit can
 * mount without waiting for `GET /api/hosts/team` again. A seed, never a
 * verdict: the read runs behind it and its answer replaces it. Only a named
 * team is kept — a "no team" answer is never remembered, so a lookup that
 * was unavailable once cannot close the address on the next visit.
 */
export const readTenantTeamAnswer = (
  address: TenantTeamAddress,
  now = Date.now(),
): { savedAt: number; team: TenantTeam } | null => {
  if (isSiteAgentFrame()) return null
  const entry = readEntries(now).find((candidate) => sameAddress(candidate, address))
  return entry ? { savedAt: entry.savedAt, team: entry.team } : null
}

export const rememberTenantTeamAnswer = (address: TenantTeamAddress, team: TenantTeam, savedAt: number): void => {
  if (isSiteAgentFrame()) return
  const others = readEntries(Date.now()).filter((entry) => !sameAddress(entry, address))
  const kept = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  writeEntries([{ ...address, savedAt, team: kept }, ...others])
}

/** A read that failed for this address leaves no remembered answer behind. */
export const forgetTenantTeamAnswer = (address: TenantTeamAddress): void => {
  if (isSiteAgentFrame()) return
  const entries = readEntries(Date.now())
  const kept = entries.filter((entry) => !sameAddress(entry, address))
  if (kept.length !== entries.length) writeEntries(kept)
}
