import { MeResponseSchema, type MeResponse } from '@nessie/schemas'
import { z } from 'zod'

import { sha256Hex } from './sha256-hex'
import { isSiteAgentFrame } from './site-agent-frame-session'
import { getStoredJson, removeStoredJson, SESSION_SNAPSHOT_KEY, setStoredJson } from './storage'

/**
 * What a session snapshot is bound to. The API origin, the refresh-cookie slot
 * and the bearer itself: a snapshot is only ever read back for exactly the
 * sign-in it was written for, never for another slot's, another origin's, or
 * the next bearer's.
 */
export type SessionSnapshotBinding = {
  accountSlot: string | null
  apiOrigin: string
  token: string
}

const SNAPSHOT_VERSION = 1

const StoredSnapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  binding: z.string().length(64),
  me: z.unknown(),
})

// The bearer never sits in this record twice: only its digest, which proves
// the match without being a second copy of the credential.
const bindingDigest = ({ accountSlot, apiOrigin, token }: SessionSnapshotBinding): string =>
  sha256Hex(JSON.stringify([apiOrigin.replace(/\/$/, ''), accountSlot, token]))

/**
 * Keep the last `/me` this device was admitted with, beside the bearer it was
 * read with, so a return visit can paint the shell before the server answers
 * again. It is a display hint, never admission: the startup restore re-reads
 * `/api/auth/me` at once and the server's answer replaces or withdraws it.
 * A site-agent frame keeps its session in memory only, so it keeps none.
 * `detectedCountry` is never stored (identity.ts): it is read afresh with
 * every `/me` and the snapshot goes without it.
 */
export const rememberSessionSnapshot = (binding: SessionSnapshotBinding, me: MeResponse): void => {
  if (isSiteAgentFrame()) return
  const stored: MeResponse = { ...me }
  delete stored.detectedCountry
  delete stored.startupAppearance
  setStoredJson(SESSION_SNAPSHOT_KEY, { version: SNAPSHOT_VERSION, binding: bindingDigest(binding), me: stored })
}

/** The snapshot written for exactly this binding, or null. Never throws. */
export const readSessionSnapshot = (binding: SessionSnapshotBinding): MeResponse | null => {
  if (isSiteAgentFrame()) return null
  const stored = StoredSnapshotSchema.safeParse(getStoredJson(SESSION_SNAPSHOT_KEY))
  if (!stored.success || stored.data.binding !== bindingDigest(binding)) return null
  const me = MeResponseSchema.safeParse(stored.data.me)
  return me.success ? me.data : null
}

/** A withheld, refused or replaced session takes its snapshot with it. */
export const forgetSessionSnapshot = (): void => {
  if (isSiteAgentFrame()) return
  removeStoredJson(SESSION_SNAPSHOT_KEY)
}
