/**
 * Outbound header lines that any mail server takes. RFC 5322 2.1.1 asks for 78
 * characters and allows 998; a server may refuse or cut a longer line, so a
 * long list is folded between its items. Used by every message builder.
 */

const PREFERRED_LINE = 78
/** Beside the longest header name, an encoded word of this many bytes stays within RFC 2047's 76 characters. */
const ENCODED_WORD_BYTES = 39

/** `Name: one, two` over as many lines as it needs. An item is never broken. */
export const foldedHeader = (name: string, items: readonly string[], separator = ''): string => {
  const lines = [`${name}:`]
  items.forEach((item, index) => {
    const text = index < items.length - 1 ? item + separator : item
    const line = lines.at(-1)!
    // The first item stays beside the name: a line of the name alone reads as an empty header.
    if (index > 0 && line.length + 1 + text.length > PREFERRED_LINE) lines.push(` ${text}`)
    else lines[lines.length - 1] = `${line} ${text}`
  })
  return lines.join('\r\n')
}

/** RFC 2047 only when needed: a printable-ASCII subject stays readable in the raw message. */
export const encodedHeaderText = (value: string): string => {
  if (/^[\x20-\x7E]*$/.test(value)) return value
  const words = ['']
  for (const character of value) {
    const word = words.at(-1)! + character
    if (Buffer.byteLength(word) > ENCODED_WORD_BYTES) words.push(character)
    else words[words.length - 1] = word
  }
  // A reader joins neighbouring encoded words without the line break between them.
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`).join('\r\n ')
}
