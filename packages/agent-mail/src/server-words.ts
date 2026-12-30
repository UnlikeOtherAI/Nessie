const MAX_WORDS = 500

/**
 * What another server wrote, as text a record can hold: without the control
 * characters a database refuses, and cut between characters. It stays untrusted.
 */
export const serverWords = (value: string | null | undefined): string | null => {
  let words = ''
  // eslint-disable-next-line no-control-regex -- these are exactly what is taken out
  for (const character of (value ?? '').replace(/[\x00-\x1f\x7f-\x9f]+/g, '').toWellFormed().trim()) {
    if (words.length + character.length > MAX_WORDS) break
    words += character
  }
  return words || null
}
