export const richTextCommands = [
  'bold', 'italic', 'heading2', 'heading3', 'bulletList', 'numberedList', 'quote', 'inlineCode', 'codeBlock', 'link',
] as const

export type NessieRichTextCommand = typeof richTextCommands[number]
export type RichSelection = { start: number; end: number }
export type RichEdit = { source: string; selection: RichSelection }
type Style = NessieRichTextCommand | 'media' | 'escape'
type Span = { style: Style; outer: RichSelection; inner: RichSelection }

export const inlineMarkers: Partial<Record<NessieRichTextCommand, string>> = {
  bold: '**', italic: '*', inlineCode: '`',
}

const label = String.raw`((?:\\.|[^\]\\\n])+)`
const destination = String.raw`(?:<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)`
const media = String.raw`!\[${label}\]\(${destination}\)`
const blockPrefix = /^(#{1,6}|>|[-*+]|\d+\.)[ \t]+([^\n]*)/gm

function range(start: number, end = start): RichSelection {
  return { start, end }
}

function delimiter(text: string, minimum: number): string {
  const lengths = Array.from(text.matchAll(/`+/g), match => match[0].length + 1)
  return '`'.repeat(lengths.reduce((longest, length) => Math.max(longest, length), minimum))
}

export class RichMarkdown {
  readonly text: string
  readonly spans: Span[] = []
  private readonly visible: number[]

  constructor(readonly source: string) {
    const hidden = new Uint8Array(source.length)
    const exclusive = new Uint8Array(source.length)
    const characters = source.split('')

    const parse = (
      pattern: RegExp, style: Style, content: (match: RegExpMatchArray) => [number, string], lock = false,
    ) => {
      for (const match of source.matchAll(pattern)) {
        const start = match.index ?? 0
        const end = start + match[0].length
        if (exclusive[start] || hidden[start]) continue
        const [offset, words] = content(match)
        const lo = start + offset
        const hi = lo + words.length
        hidden.fill(1, start, lo)
        hidden.fill(1, hi, end)
        if (lock) exclusive.fill(1, start, end)
        this.spans.push({ style, outer: range(start, end), inner: range(lo, hi) })
      }
    }

    const afterDelimiter = (match: RegExpMatchArray): [number, string] =>
      [match[1]?.length ?? 0, match[2] ?? '']
    parse(/^(`{3,})[^\n]*\n(.*?)\n\1[ \t]*(?=\n|$)/gms, 'codeBlock',
      match => [match[0].indexOf('\n') + 1, match[2] ?? ''], true)
    parse(/(?<![\\`])(`+)(?!`)([^\n]+?)(?<!`)\1(?!`)/g, 'inlineCode', afterDelimiter, true)
    const code = exclusive.slice()
    parse(new RegExp(String.raw`(?<!\\)\[${media}\]\(${destination}\)`, 'g'),
      'media', match => [3, match[1] ?? ''], true)
    parse(new RegExp(String.raw`(?<!\\)${media}`, 'g'), 'media', match => [2, match[1] ?? ''], true)
    parse(new RegExp(String.raw`(?<!\\)\[${label}\]\(${destination}\)`, 'g'),
      'link', match => [1, match[1] ?? ''], true)
    for (const match of source.matchAll(blockPrefix)) {
      const start = match.index ?? 0
      const end = start + match[0].length
      if (exclusive[start]) continue
      const lo = end - (match[2]?.length ?? 0)
      const hi = end
      const prefix = match[1] ?? ''
      let style: Style = 'bulletList'
      if (prefix.startsWith('#')) {
        style = prefix.length < 3 ? 'heading2' : 'heading3'
        hidden.fill(1, start, lo)
      } else if (prefix === '>') {
        style = 'quote'
        characters[start] = '▎'
      } else if (prefix.endsWith('.')) {
        style = 'numberedList'
      } else {
        characters[start] = '•'
      }
      this.spans.push({ style, outer: range(start, end), inner: range(lo, hi) })
    }
    parse(/(?<!\\)(\*\*|__)(?=\S)(.+?)(?<=\S)(?<!\\)\1/g, 'bold', afterDelimiter)
    parse(/(?<![\\*])(\*)(?!\*)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\*)/g, 'italic', afterDelimiter)
    parse(/(?<![\w\\])(_)(?!_)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\w)/g, 'italic', afterDelimiter)
    for (const match of source.matchAll(/\\([!-/:-@\x5B-\x60{-~])/g)) {
      const start = match.index ?? 0
      if (code[start] || hidden[start]) continue
      hidden[start] = 1
      this.spans.push({ style: 'escape', outer: range(start, start + 2), inner: range(start + 1, start + 2) })
    }
    this.visible = characters.flatMap((_, i) => hidden[i] ? [] : [i])
    this.text = this.visible.map(i => characters[i]).join('')
  }

  displayOffset(sourceOffset: number): number {
    let lo = 0
    let hi = this.visible.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if ((this.visible[mid] ?? Infinity) < sourceOffset) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  sourceRange(selection: RichSelection): RichSelection {
    const endOfText = (this.visible[this.visible.length - 1] ?? this.source.length - 1) + 1
    const start = this.visible[selection.start] ?? endOfText
    return range(start, selection.end > selection.start ? (this.visible[selection.end - 1] ?? start - 1) + 1 : start)
  }

  private enclosing(style: Style, selection: RichSelection) {
    return this.spans.find(span => span.style === style &&
      span.inner.start <= selection.start && span.inner.end >= selection.end)
  }

  linkDestination(selection: RichSelection): string {
    const span = this.enclosing('link', this.sourceRange(selection))
    return span ? this.source.slice(span.inner.end + 2, span.outer.end - 1).replace(/^<(.+)>$/, '$1') : ''
  }

  private replace({ start, end }: RichSelection, words: string, selection = range(start + words.length)): RichEdit {
    return { source: this.source.slice(0, start) + words + this.source.slice(end), selection }
  }

  apply(command: NessieRichTextCommand, selection: RichSelection, href = ''): RichEdit | undefined {
    const selected = this.sourceRange(selection)
    const span = this.enclosing(command, selected)
    const words = this.source.slice(selected.start, selected.end)
    if (command === 'link') {
      if ((!href && !span) || (href && !isRichTextLink(href))) return
      const caption = span ? this.source.slice(span.inner.start, span.inner.end) : words || href
      const target = /[()]/.test(href) ? `<${href}>` : href
      return this.replace(span?.outer ?? selected, href ? `[${caption}](${target})` : caption)
    }
    const marker = inlineMarkers[command]
    if (span && (marker || command === 'codeBlock')) {
      const content = this.source.slice(span.inner.start, span.inner.end)
      return this.replace(span.outer, content, range(span.outer.start, span.outer.start + content.length))
    }
    if (marker) {
      if (!words) return
      const start = selected.start + marker.length
      return this.replace(selected, marker + words + marker, range(start, start + words.length))
    }
    const start = selected.start === 0 ? 0 : this.source.lastIndexOf('\n', selected.start - 1) + 1
    const lineEnd = this.source.indexOf('\n', Math.max(selected.start, selected.end - 1))
    const end = lineEnd === -1 ? this.source.length : lineEnd
    const content = this.source.slice(start, end)
    if (command === 'codeBlock') {
      const fence = delimiter(content, 3)
      const caret = range(start + fence.length + 1 + content.length)
      return this.replace(range(start, end), `${fence}\n${content}\n${fence}`, caret)
    }
    const prefix = (i: number) => {
      switch (command) {
        case 'heading2': return '## '
        case 'heading3': return '### '
        case 'quote': return '> '
        case 'numberedList': return `${i + 1}. `
        default: return '- '
      }
    }
    const lines = content.split('\n').map(line => {
      const match = new RegExp(blockPrefix.source).exec(line)
      return { prefix: match?.[1], content: match?.[2] ?? line }
    })
    const remove = lines.every(line => {
      if (command === 'bulletList') return ['-', '*', '+'].includes(line.prefix ?? '')
      if (command === 'numberedList') return line.prefix?.endsWith('.') === true
      return line.prefix === prefix(0).trimEnd()
    })
    return this.replace(range(start, end), lines.map((line, i) => (remove ? '' : prefix(i)) + line.content).join('\n'))
  }

  literalEdit(selection: RichSelection, input: string, marker: string | undefined): RichEdit {
    const selected = this.sourceRange(selection)
    let { start, end } = selected
    const closing: Span[] = []
    const opening: Span[] = []
    if (start < end) {
      for (const span of this.spans) {
        const { start: lo, end: hi } = span.inner
        if (selected.start <= lo && selected.end >= hi) {
          start = Math.min(start, span.outer.start)
          end = Math.max(end, span.outer.end)
        } else if (selected.start > lo && selected.start < hi && selected.end >= hi) {
          end = Math.max(end, span.outer.end)
          closing.push(span)
        } else if (selected.start <= lo && selected.end > lo && selected.end < hi) {
          start = Math.min(start, span.outer.start)
          opening.push(span)
        }
      }
    }
    const left = closing.sort((a, b) => b.outer.start - a.outer.start)
      .map(span => this.source.slice(span.inner.end, span.outer.end)).join('')
    const right = opening.sort((a, b) => a.outer.start - b.outer.start)
      .map(span => this.source.slice(span.outer.start, span.inner.start)).join('')
    const code = this.spans.find(span => ['inlineCode', 'codeBlock'].includes(span.style) &&
      start >= span.inner.start && end <= span.inner.end)
    if (code && (input.includes('`') || (code.style === 'inlineCode' && input.includes('\n')))) {
      const original = this.source.slice(code.inner.start, code.inner.end)
      const from = start - code.inner.start
      const result = original.slice(0, from) + input + original.slice(end - code.inner.start)
      const fenced = code.style === 'codeBlock' || result.includes('\n')
      const fence = delimiter(result, fenced ? 3 : 1)
      const padding = fenced ? '\n' : /^`|`$/.test(result) ? ' ' : ''
      const lead = fence + padding
      return this.replace(code.outer, lead + result + padding + fence,
        range(code.outer.start + lead.length + from + input.length))
    }
    let previous = this.source[start - 1] ?? ''
    const words = code ? input : Array.from(input, char => {
      const literal = '\\*`[]!#>+-.|~<'.includes(char) || (char === '_' && !/[\p{L}\p{N}]/u.test(previous))
      previous = char
      return (literal ? '\\' : '') + char
    }).join('')
    const wrap = input ? marker ?? '' : ''
    const prefix = left + wrap + words
    return this.replace(range(start, end), prefix + wrap + right, range(start + prefix.length))
  }
}

const uuid = '[a-f\\d]{8}-(?:[a-f\\d]{4}-){3}[a-f\\d]{12}'
const documentLink = new RegExp(`^/documents/${uuid}/${uuid}$`, 'i')

export function isRichTextLink(value: string): boolean {
  if (/[\s\\<>]/.test(value)) return false
  if (documentLink.test(value)) return true
  return /^(?:https?:\/\/[^/:?#@]+(?::\d+)?(?:[/?#].*)?|(?:mailto|tel):[^?#]+(?:[?#].*)?)$/i.test(value)
}

export function richTextChange(old: string, next: string, selection: RichSelection): [RichSelection, string] {
  const tail = old.length - selection.end
  if (tail >= 0 && next.length >= selection.start + tail &&
    next.startsWith(old.slice(0, selection.start)) && next.endsWith(old.slice(selection.end))) {
    return [selection, next.slice(selection.start, next.length - tail)]
  }
  let start = 0
  let suffix = 0
  while (start < old.length && start < next.length && old[start] === next[start]) start++
  if (start > 0 && /[\uDC00-\uDFFF]/.test(old.charAt(start))) start--
  while (suffix < old.length - start && suffix < next.length - start &&
    old[old.length - suffix - 1] === next[next.length - suffix - 1]) suffix++
  if (suffix && /[\uDC00-\uDFFF]/.test(old.charAt(old.length - suffix))) suffix--
  return [range(start, old.length - suffix), next.slice(start, next.length - suffix)]
}
