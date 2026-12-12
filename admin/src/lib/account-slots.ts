import { AccountSlotSchema } from '@nessie/schemas'

import { getStoredJson, setStoredJson } from './storage'

/**
 * This device's sign-ins (docs/deployment-modes-and-auth-spec/
 * multiple-accounts.md).
 *
 * Every sign-in keeps its refresh family in its own httpOnly cookie, named by a
 * slot the admin mints here. A slot is used by exactly one sign-in and never
 * again, which is what lets the server forget a slot's cookie without any risk
 * of erasing a newer login. `null` is the original cookie, which only sessions
 * from before slots still live in.
 */

/** A fresh slot for one new sign-in: 16 lowercase hex characters. */
export const mintAccountSlot = (): string => {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const SIGNED_OUT_SLOTS_KEY = 'nessie.admin.signed-out-slots'
const MAX_SIGNED_OUT_SLOTS = 16

const readSignedOutSlots = (): Array<string | null> => {
  const stored = getStoredJson(SIGNED_OUT_SLOTS_KEY)
  if (!Array.isArray(stored)) return []
  return stored.filter((slot): slot is string | null =>
    slot === null || AccountSlotSchema.safeParse(slot).success)
}

/**
 * Sign-ins somebody signed out of on this device, kept until the server no
 * longer lists them. A logout's revocation can fail — offline, a dropped
 * response — and the refresh family then outlives the person's intent. The
 * single-account app fences that with the ambient-refresh gate; with several
 * accounts the family would also reappear as a one-click "switch to" row, so
 * a signed-out slot is hidden from every list until its family is truly gone.
 */
export const rememberSignedOutSlot = (slot: string | null): void => {
  const slots = readSignedOutSlots().filter((entry) => entry !== slot)
  slots.push(slot)
  setStoredJson(SIGNED_OUT_SLOTS_KEY, slots.slice(-MAX_SIGNED_OUT_SLOTS))
}

export const isSignedOutSlot = (slot: string | null): boolean =>
  readSignedOutSlots().includes(slot)

/** Drop every marker the server's own list no longer contains. */
export const forgetEndedSignedOutSlots = (listed: ReadonlyArray<string | null>): void => {
  const slots = readSignedOutSlots()
  const remaining = slots.filter((slot) => listed.includes(slot))
  if (remaining.length !== slots.length) setStoredJson(SIGNED_OUT_SLOTS_KEY, remaining)
}

/**
 * Whether this device still remembers a sign-out. Every such marker is a
 * refresh family that may be alive on the server against the person's intent,
 * so a list built from the server's cookies alone must not be offered.
 */
export const hasSignedOutSlots = (): boolean => readSignedOutSlots().length > 0
