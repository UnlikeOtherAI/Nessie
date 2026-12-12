import { seedHash } from '../../../lib/seed-hash'

/**
 * The generated customer avatar (docs/plans/2026-09-28-comms/dashboard.md §6).
 * A seed — the contact's id, else the customer's normalised address — always
 * draws the same picture: one of twelve vivid tones and one of eight dark
 * line-drawn faces. Pure, so the same seed is provably the same picture
 * everywhere it appears and for good; the tones are tokens in `styles.css`.
 */

export const CUSTOMER_AVATAR_TONES = 12
export const CUSTOMER_AVATAR_FACES = [
  'smile', 'grin', 'glasses', 'fringe', 'freckles', 'wink', 'surprised', 'calm',
] as const

export type CustomerAvatarFaceName = (typeof CUSTOMER_AVATAR_FACES)[number]

export type CustomerAvatarFace = {
  tone: number
  face: CustomerAvatarFaceName
}

/** The same normalisation the server applies to an address seed. */
export const normaliseCustomerSeed = (seed: string): string => seed.trim().toLowerCase()

export const customerAvatarFace = (seed: string): CustomerAvatarFace => {
  const hash = seedHash(normaliseCustomerSeed(seed))
  return {
    tone: hash % CUSTOMER_AVATAR_TONES,
    face: CUSTOMER_AVATAR_FACES[Math.floor(hash / CUSTOMER_AVATAR_TONES) % CUSTOMER_AVATAR_FACES.length]!,
  }
}

/** A CRM record no contact is linked to is seeded by its scoped key. */
export const customerRecordSeed = (key: { provider: string; teamId: string; recordId: string }): string =>
  `${key.provider}:${key.teamId}:${key.recordId}`
