/**
 * The generated customer avatar (docs/plans/2026-09-28-comms/dashboard.md §6).
 * A seed — for now the customer's normalised address — always draws the same
 * face: one of eight tones, one of three eye shapes and one of three mouths.
 * Pure, so the same seed is provably the same picture everywhere it appears.
 */

export const CUSTOMER_AVATAR_TONES = 8
export const CUSTOMER_AVATAR_EYES = ['dots', 'arcs', 'closed'] as const
export const CUSTOMER_AVATAR_MOUTHS = ['smile', 'open', 'flat'] as const

export type CustomerAvatarFace = {
  tone: number
  eyes: (typeof CUSTOMER_AVATAR_EYES)[number]
  mouth: (typeof CUSTOMER_AVATAR_MOUTHS)[number]
}

/** 32-bit FNV-1a: small, stable across engines, and well spread for short strings. */
const fnv1a = (value: string): number => {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

/** The same normalisation the server applies to an address seed. */
export const normaliseCustomerSeed = (seed: string): string => seed.trim().toLowerCase()

export const customerAvatarFace = (seed: string): CustomerAvatarFace => {
  const hash = fnv1a(normaliseCustomerSeed(seed))
  return {
    tone: hash % CUSTOMER_AVATAR_TONES,
    eyes: CUSTOMER_AVATAR_EYES[Math.floor(hash / CUSTOMER_AVATAR_TONES) % CUSTOMER_AVATAR_EYES.length]!,
    mouth: CUSTOMER_AVATAR_MOUTHS[Math.floor(hash / 24) % CUSTOMER_AVATAR_MOUTHS.length]!,
  }
}

/** A CRM record has no address yet; its scoped key is its seed until contacts carry one. */
export const customerRecordSeed = (key: { provider: string; teamId: string; recordId: string }): string =>
  `${key.provider}:${key.teamId}:${key.recordId}`
