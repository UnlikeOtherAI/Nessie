import type { NessieTone } from '../theme/theme'

const avatarTones: readonly NessieTone[] = ['accent', 'info', 'success', 'warning', 'danger']

/** The initials an avatar falls back to: the first letter of the first two words. */
export function avatarInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2)
  return words.map((word) => [...word][0] ?? '').join('').toUpperCase()
}

/** The tint an avatar falls back to, so the same name always gets the same colour on both platforms. */
export function avatarTone(name: string): NessieTone {
  let sum = 0
  for (const char of name) sum = (sum + (char.codePointAt(0) ?? 0)) % 9973
  return avatarTones[sum % avatarTones.length] ?? 'accent'
}
