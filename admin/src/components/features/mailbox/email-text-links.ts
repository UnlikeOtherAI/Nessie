export type EmailTextPart = { text: string; href?: string }

// Recognize explicit addresses, not prose or intent. Text stays text; React
// escapes every segment, and only these protocols can become an anchor.
const ADDRESS = new RegExp(
  String.raw`\b(?:https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|(?:mailto:)?[\w.!#$%&'*+/=?^` +
    String.raw`\x60{|}~-]+@[\w-]+(?:\.[\w-]+)+)`, 'giu',
)

const trimPunctuation = (value: string): string => {
  let text = value.replace(/[.,!?:;]+$/u, '')
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
    while (text.endsWith(close) && text.split(close).length > text.split(open).length) text = text.slice(0, -1)
  }
  return text
}

export const emailTextParts = (text: string): EmailTextPart[] => {
  const parts: EmailTextPart[] = []
  let offset = 0
  for (const match of text.matchAll(ADDRESS)) {
    const label = trimPunctuation(match[0])
    const href = /^https?:/iu.test(label) ? label
      : /^www\./iu.test(label) ? `https://${label}`
        : /^mailto:/iu.test(label) ? label : `mailto:${label}`
    try {
      const url = new URL(href)
      if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.hostname) continue
    } catch { continue }
    if (match.index > offset) parts.push({ text: text.slice(offset, match.index) })
    parts.push({ href, text: label })
    offset = match.index + label.length
  }
  if (offset < text.length) parts.push({ text: text.slice(offset) })
  return parts
}
