export type InlineToken = { kind: 'text' | 'code'; value: string }
  | { kind: 'strong' | 'emphasis'; children: InlineToken[] }
  | { kind: 'link'; href: string; children: InlineToken[] }
  | { kind: 'mention'; value: string; userId: string }

export type InlineMentionScanner = (text: string, at: number) => { label: string; userId?: string } | undefined

const punctuation = /^[!-/:-@[-`{-~]$/u
const linkLabel = String.raw`^\[((?:\\[^\n]|[^\[\]\\\n])*)\]\(`
const linkDestination = String.raw`(<[^<>\n]+>|(?:\\[^\n]|[^()\s\\]|\([^()\s]*\))+)`
const linkTitle = String.raw`(?:[ \t]+(["'])[^\n]*?\3)?[ \t]*\)`
const markdownLink = new RegExp(linkLabel + linkDestination + linkTitle, 'u')
const autolink = /^<(https?:\/\/[^<>\s]+)>/iu
const fenceOpener = /^ {0,3}(`{3,}|~{3,})[^\n]*(?:\n|$)/u
const unescape = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/gu, '$1')

function safeHref(value: string) {
  if (!/^https?:\/\//iu.test(value) || /[\u0000-\u0020\u007f]/u.test(value)) return undefined
  try {
    const url = new URL(value)
    return url.host && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

function escapedAt(text: string, index: number) {
  let count = 0
  for (let cursor = index - 1; text[cursor] === '\\'; cursor--) count++
  return count % 2 === 1
}

function nextRun(text: string, character: string, start: number) {
  let end = start
  while (text[end] === character) end++
  return end
}

function closingDelimiter(text: string, marker: string, after: number): number {
  const char = marker[0]
  for (let cursor = after; cursor < text.length;) {
    const at = text.indexOf(marker, cursor)
    if (at === -1) return -1
    if (char !== '`') {
      const code = text.indexOf('`', cursor)
      if (code !== -1 && code < at) {
        const end = nextRun(text, '`', code)
        const size = end - code
        const close = escapedAt(text, code) ? -1 : closingDelimiter(text, '`'.repeat(size), end)
        cursor = close === -1 ? end : close + size
        continue
      }
      if (escapedAt(text, at)) { cursor = at + 1; continue }
    }
    const end = nextRun(text, char, at)
    const size = end - at
    if (char === '`') {
      if (size === marker.length && text[at - 1] !== char) return at
    } else {
      const close = end - marker.length
      if (close > after && !(marker.length === 1 && size === 2) && !/\s/u.test(text[at - 1])
        && (char === '*' || !/[\p{L}\p{N}]/u.test(text[end] ?? ''))) return close
    }
    cursor = end
  }
  return -1
}

export function parseInlineMarkdown(text: string, mention?: InlineMentionScanner, depth = 0): InlineToken[] {
  if (depth >= 12) return [{ kind: 'text', value: unescape(text) }]
  const tokens: InlineToken[] = []
  const exhausted = new Set<string>()
  let plain = ''
  const emit = (token: InlineToken) => {
    if (plain) tokens.push({ kind: 'text', value: plain })
    plain = ''
    tokens.push(token)
  }
  for (let at = 0; at < text.length;) {
    const char = text[at]
    if (char === '\\' && punctuation.test(text[at + 1] ?? '')) {
      plain += text[at + 1]
      at += 2
      continue
    }
    if (at === 0 || text[at - 1] === '\n') {
      const fence = fenceOpener.exec(text.slice(at))
      if (fence) {
        const after = at + fence[0].length
        const marker = fence[1]!
        const closer = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \t]*(?:\n|$)`, 'mu')
        const rest = text.slice(after)
        const end = closer.exec(rest)
        emit({ kind: 'code', value: rest.slice(0, end?.index) })
        at = end ? after + end.index + end[0].length : text.length
        if (end?.[0].endsWith('\n')) plain = '\n'
        continue
      }
    }
    if (char === '[' || char === '<') {
      const match = (char === '[' ? markdownLink : autolink).exec(text.slice(at))
      if (match) {
        const source = char === '[' ? match[2] : match[1]
        const value = source.startsWith('<') ? source.slice(1, -1) : source
        const href = safeHref(unescape(value))
        if (href) {
          const children = char === '[' ? parseInlineMarkdown(match[1], undefined, depth + 1)
            : [{ kind: 'text' as const, value }]
          emit({ kind: 'link', href, children })
        } else plain += match[0]
        at += match[0].length
        continue
      }
    }
    if (char === '*' || char === '_' || char === '`') {
      const run = nextRun(text, char, at) - at
      const length = char === '`' ? run : Math.min(run, 3)
      const marker = char.repeat(length)
      const after = at + length
      const canOpen = char === '`' || (!/\s/u.test(text[after] ?? ' ')
        && (char === '*' || !/[\p{L}\p{N}]/u.test(text[at - 1] ?? '')))
      if (canOpen && !exhausted.has(marker)) {
        const close = closingDelimiter(text, marker, after)
        if (close !== -1) {
          const value = text.slice(after, close)
          if (char === '`') {
            const code = value.replace(/\r\n?|\n/g, ' ')
            emit({ kind: 'code', value: /^ .* $/u.test(code) && /[^ ]/u.test(code) ? code.slice(1, -1) : code })
          } else {
            const children = parseInlineMarkdown(value, mention, depth + 1)
            if (length === 3) emit({ kind: 'strong', children: [{ kind: 'emphasis', children }] })
            else emit({ kind: length === 1 ? 'emphasis' : 'strong', children })
          }
          at = close + length
          continue
        }
        exhausted.add(marker)
      }
      plain += char.repeat(run)
      at += run
      continue
    }
    if (char === '@' && mention) {
      const match = mention(text, at)
      if (match) {
        if (match.userId) emit({ kind: 'mention', value: match.label, userId: match.userId })
        else plain += match.label
        at += match.label.length
        continue
      }
    }
    plain += char
    at++
  }
  if (plain) tokens.push({ kind: 'text', value: plain })
  return tokens
}
