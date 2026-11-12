import { z } from 'zod'

import { isSiteAgentFrame } from './site-agent-frame-session'
import { ENTRY_IDENTITIES_KEY, getStoredJson, setStoredJson } from './storage'

const STORE_VERSION = 1
const MAX_ENTRIES = 20
export const ENTRY_IDENTITY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/** One team address: the document's origin and the team path under it (`''` for a team's own hostname). */
export type EntryAddress = { origin: string; teamPath: string }

const EntrySchema = z.object({
  origin: z.string().min(1),
  teamPath: z.string().max(256),
  name: z.string().min(1).max(256),
  // Only a picture the browser may load without a credential in its address.
  imageUrl: z.string().max(2048).refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && !url.username && !url.password
    } catch { return false }
  }).nullable(),
  savedAt: z.number().finite().positive(),
})
const StoreSchema = z.object({ version: z.literal(STORE_VERSION), entries: z.array(EntrySchema).max(MAX_ENTRIES) })
type Entry = z.infer<typeof EntrySchema>

const sameAddress = (entry: Entry, address: EntryAddress): boolean =>
  entry.origin === address.origin && entry.teamPath === address.teamPath

const readEntries = (now: number): Entry[] => {
  const parsed = StoreSchema.safeParse(getStoredJson(ENTRY_IDENTITIES_KEY))
  if (!parsed.success) return []
  return parsed.data.entries
    .filter((entry) => entry.savedAt <= now && now - entry.savedAt < ENTRY_IDENTITY_MAX_AGE_MS)
}

/**
 * The name and picture a team address last opened with on this device, so the
 * waiting card can name the team before the session that proves it has been
 * restored. Display only: it admits nobody and answers no request, the live
 * directory replaces it as soon as it is read, and it leaves with the sign-in
 * (`clearStoredToken`). Callers show it only while a sign-in is present or
 * arriving, so a signed-out visitor is never told which team an address opens.
 */
export const readEntryIdentity = (
  address: EntryAddress,
  now = Date.now(),
): { name: string; imageUrl: string | null } | null => {
  if (isSiteAgentFrame()) return null
  const entry = readEntries(now).find((candidate) => sameAddress(candidate, address))
  return entry ? { name: entry.name, imageUrl: entry.imageUrl } : null
}

export const rememberEntryIdentity = (
  address: EntryAddress,
  identity: { name: string; imageUrl: string | null },
  savedAt = Date.now(),
): void => {
  if (isSiteAgentFrame()) return
  const entry = EntrySchema.safeParse({ ...address, ...identity, savedAt })
  // A picture this store will not keep is dropped; the name is still worth having.
  const kept = entry.success ? entry.data
    : EntrySchema.safeParse({ ...address, name: identity.name, imageUrl: null, savedAt }).data
  if (!kept) return
  const entries = readEntries(savedAt)
  const current = entries.find((candidate) => sameAddress(candidate, address))
  if (current && current.name === kept.name && current.imageUrl === kept.imageUrl
    && savedAt - current.savedAt < 24 * 60 * 60 * 1000) return
  setStoredJson(ENTRY_IDENTITIES_KEY, {
    version: STORE_VERSION,
    entries: [kept, ...entries.filter((candidate) => !sameAddress(candidate, address))].slice(0, MAX_ENTRIES),
  })
}
