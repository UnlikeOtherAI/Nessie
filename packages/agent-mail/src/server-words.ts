const MAX_WORDS = 500

/**
 * What another server wrote, as text a record can hold: without the control
 * characters and half characters a database refuses, and cut between
 * characters. It stays untrusted.
 */
export const serverWords = (value: string | null | undefined): string | null => {
  let words = ''
  for (const character of (value ?? '').replace(/[\x00-\x1f\x7f-\x9f]|\p{Surrogate}/gu, '').trim()) {
    if (words.length + character.length > MAX_WORDS) break
    words += character
  }
  return words || null
}
