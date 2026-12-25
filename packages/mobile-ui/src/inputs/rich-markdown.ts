import { escapeLine, escapeTyped, settleLines } from './rich-markdown-escape'
import { lineStyles, markerOf, range, units } from './rich-markdown-spans'
import type { NessieRichTextCommand, RichEdit, RichSelection, Span, Style } from './rich-markdown-spans'
import { markerBeside, toggleWords } from './rich-markdown-toggle'

export { inlineMarkers, richTextCommands } from './rich-markdown-spans'
export type { NessieRichTextCommand, RichEdit, RichSelection } from './rich-markdown-spans'

const label = String.raw`((?:\\.|[^\]\\\n])+)`
const destination = String.raw`(?:<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)`
const media = String.raw`!\[${label}\]\(${destination}\)`
const addresses = /(?:https?:\/\/|www\.)[^\s<>*`]+/g
const blockPrefix = /^(#{1,6}|>|[-*+]|\d+\.)[ \t]+([^\n]*)/gm

function delimiter(text: string, minimum: number): string {
  const lengths = Array.from(text.matchAll(/`+/g), match => match[0].length + 1)
  return '`'.repeat(lengths.reduce((longest, length) => Math.max(longest, length), minimum))
}

export class RichMarkdown {
  readonly text: string
  readonly spans: Span[] = []
  readonly visible: number[]

  constructor(readonly source: string) {
    const hidden = new Uint8Array(source.length)
    const exclusive = new Uint8Array(source.length)
    const characters = source.split('')
    const linked = Array.from(source.matchAll(addresses), match =>
      range(match.index ?? 0, (match.index ?? 0) + match[0].length))
    const inAddress = (at: number) => linked.some(address => address.start <= at && at < address.end)

    const parse = (
      pattern: RegExp, style: Style, content: (match: RegExpMatchArray) => [number, string], lock = false,
    ) => {
      for (const match of source.matchAll(pattern)) {
        const start = match.index ?? 0
        const end = start + match[0].length
        if (exclusive[start] || hidden[start]) continue
        // The underscores of a web address belong to it.
        if (match[0].startsWith('_') && inAddress(start)) continue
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
    parse(/(?<![\\*])(\*)(?!\*)(?=\S)((?:\\.|[^*\\\n]|\*\*(?=\S).+?(?<=\S)\*\*)+?)(?<=\S)\1(?!\*)/g,
      'italic', afterDelimiter)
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
    const shown = this.visible[selection.start] ?? endOfText
    const escape = selection.end > selection.start &&
      this.spans.find(span => span.style === 'escape' && span.inner.start === shown)
    const start = escape ? escape.outer.start : shown
    return range(start, selection.end > selection.start ? (this.visible[selection.end - 1] ?? start - 1) + 1 : start)
  }

  private enclosing(style: Style, selection: RichSelection) {
    return this.spans.find(span => span.style === style &&
      span.inner.start <= selection.start && span.inner.end >= selection.end)
  }

  linkDestination(selection: RichSelection): string {
    const span = this.enclosing('link', this.sourceRange(selection))
    return span ? this.address(span) : ''
  }

  private address(link: Span): string {
    return this.source.slice(link.inner.end + 2, link.outer.end - 1).replace(/^<(.+)>$/, '$1')
  }

  /** Pictures, videos and links to documents. */
  private isWordless(span: Span): boolean {
    return span.style === 'media' || (span.style === 'link' && this.address(span).startsWith('/'))
  }

  private replace({ start, end }: RichSelection, words: string, selection = range(start + words.length)): RichEdit {
    return { source: this.source.slice(0, start) + words + this.source.slice(end), selection }
  }

  /**
   * Where typing at a caret goes. New words join the formatting before them. They never join a link or
   * a picture they only stand beside. `held` is the formatting that ends right at the caret, inside out.
   */
  private caret(offset: number): { at: number; held: Span[] } {
    const isUnit = (span: Span) => units.includes(span.style)
    const isInline = (span: Span) => isUnit(span) || markerOf(span.style) !== undefined
    const before = offset > 0 ? (this.visible[offset - 1] ?? this.source.length - 1) + 1 : 0
    const held: Span[] = []
    for (let edge = before; ;) {
      const span = this.spans.find(one => isInline(one) && one.inner.end === edge && one.outer.end > edge)
      if (!span) break
      edge = span.outer.end
      held.push(span)
    }
    const unit = held.map(isUnit).lastIndexOf(true)
    if (unit >= 0) return { at: held[unit]?.outer.end ?? before, held: held.slice(unit + 1) }
    const endsCode = before > 0 && this.spans.some(span => span.style === 'codeBlock' && span.inner.end === before)
    if (held.length > 0 || endsCode) return { at: before, held }
    // At the start of a line nothing stands before the words, so they join what follows.
    const starts = before === 0 || this.source[before - 1] === '\n'
    for (let at = this.sourceRange(range(offset)).start; ;) {
      const span = this.spans.find(one => one.inner.start === at && one.outer.start < at && one.outer.start >= before &&
        (one.style === 'escape' || (isInline(one) && !(starts && !isUnit(one)))))
      if (!span) return { at, held }
      at = span.outer.start
    }
  }

  /** What the formatting buttons show for a selection. */
  active(selection: RichSelection): Set<Style> {
    const place = selection.start === selection.end ? this.caret(selection.start) : undefined
    const at = place ? range(place.at) : this.sourceRange(selection)
    const styles = new Set([...place?.held ?? [], ...this.spans.filter(span => !lineStyles.includes(span.style) &&
      span.inner.start <= at.start && span.inner.end >= at.end)].map(span => span.style))
    if (styles.has('codeBlock')) return new Set<Style>(['codeBlock'])
    const line = this.source.lastIndexOf('\n', at.start - 1) + 1
    const block = at.start === 0 ? this.spans.find(span => lineStyles.includes(span.style) && span.outer.start === 0)
      : this.spans.find(span => lineStyles.includes(span.style) && span.outer.start === line)
    if (block) styles.add(block.style)
    return styles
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
    if (command === 'bold' || command === 'italic') return toggleWords(this, command, selection)
    if (span && (command === 'inlineCode' || command === 'codeBlock')) {
      const code = this.source.slice(span.inner.start, span.inner.end)
      const content = command === 'inlineCode' ? escapeTyped(code, '', '') : code
      return this.replace(span.outer, content, range(span.outer.start, span.outer.start + content.length))
    }
    if (command === 'inlineCode') {
      // Nothing inside code is formatting, so the words go in as they are read.
      const code = this.visible.slice(selection.start, selection.end).map(at => this.source[at]).join('')
      if (!code.trim() || code.includes('\n')) return
      const from = selection.start + code.length - code.trimStart().length
      const edit = this.literalEdit(range(from, from + code.trim().length), code.trim(), '`')
      const end = edit.selection.end - (/^`|`$/.test(code.trim()) ? 1 : 0)
      return { source: edit.source, selection: range(end - code.trim().length, end) }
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
    if (selection.start === selection.end) return this.insertion(selection.start, input, marker)
    const selected = this.sourceRange(selection)
    let { start, end } = selected
    const closing: Span[] = []
    const opening: Span[] = []
    for (const span of this.spans) {
      const { start: lo, end: hi } = span.inner
      if (lineStyles.includes(span.style)) continue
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
    return this.codeEdit(start, end, input) ??
      this.edit(start, end, input, { marker, left: this.closers(closing), right: this.openers(opening) })
  }

  /** Emphasis cannot end in a space or run over a line end, so both stand outside it. */
  private insertion(offset: number, input: string, marker: string | undefined): RichEdit {
    const { at, held } = this.caret(offset)
    const blank = input.trim() === ''
    const breaks = input.includes('\n')
    const last = held[held.length - 1]
    if (!last) {
      const split = !breaks ? [] : this.spans.filter(span => ['bold', 'italic'].includes(span.style) &&
        span.inner.start < at && span.inner.end > at)
      return this.codeEdit(at, at, input) ?? this.edit(at, at, input, {
        marker: breaks ? undefined : marker, left: this.closers(split), right: this.openers(split),
        continues: blank && !breaks ? marker : undefined,
      })
    }
    const kinds = held.map(span => markerOf(span.style))
    const end = last.outer.end
    // The command was switched off at the end of its words.
    if (marker && kinds.includes(marker)) return this.edit(end, end, input)
    if ((blank || breaks) && !kinds.includes('`')) {
      return this.edit(end, end, input, { continues: blank ? marker ?? kinds[0] : undefined })
    }
    const code = this.codeEdit(at, at, input)
    if (code) return code
    const core = input.trimEnd()
    if (core === input) return this.edit(at, at, input, { marker })
    const right = this.source.slice(at, end) + input.slice(core.length)
    return this.edit(at, end, core, { marker, right, caretAtEnd: true, continues: kinds[0] })
  }

  private closers(spans: Span[]): string {
    return [...spans].sort((a, b) => b.outer.start - a.outer.start)
      .map(span => this.source.slice(span.inner.end, span.outer.end)).join('')
  }

  private openers(spans: Span[]): string {
    return [...spans].sort((a, b) => a.outer.start - b.outer.start)
      .map(span => this.source.slice(span.outer.start, span.inner.start)).join('')
  }

  private edit(start: number, end: number, input: string, options: {
    marker?: string | undefined; left?: string; right?: string; caretAtEnd?: boolean; continues?: string | undefined
  } = {}): RichEdit {
    const { marker = '', left = '', right = '' } = options
    const line = start === 0 ? 0 : this.source.lastIndexOf('\n', start - 1) + 1
    const before = this.source.slice(line, start) + left
    const after = right + (this.source.slice(end).split('\n')[0] ?? '')
    const inLink = this.spans.some(span => units.includes(span.style) &&
      span.inner.start <= start && span.inner.end >= end)
    const rest = input.trimStart()
    const lead = input.slice(0, input.length - rest.length)
    const core = marker ? rest.trimEnd() : rest
    const spaces = rest.slice(core.length)
    const isCode = marker === '`' && core !== '' && !core.includes('\n')
    const padding = /^`|`$/.test(core) ? ' ' : ''
    const wrap = !core || core.includes('\n') ? '' : isCode ? delimiter(core, 1)
      : markerBeside(marker, [(before + lead).slice(-1), (spaces + after).slice(0, 1)])
    const words = left + lead + wrap +
      (isCode ? padding + core + padding : escapeTyped(core, before + lead + wrap, after, inLink))
    const closed = spaces ? wrap + spaces : ''
    const caret = start + words.length + closed.length + (options.caretAtEnd ? right.length : 0)
    const settled = settleLines(this.source, start, end, words + (closed || wrap) + right, caret)
    return { source: settled.source, selection: range(settled.caret), continues: spaces ? marker : options.continues }
  }

  /** Code keeps what is typed as it is. Backticks cannot be escaped inside it, so its delimiter widens. */
  private codeEdit(start: number, end: number, input: string): RichEdit | undefined {
    const code = this.spans.find(span => ['inlineCode', 'codeBlock'].includes(span.style) &&
      start >= span.inner.start && end <= span.inner.end)
    if (!code) return
    if (!input.includes('`') && !(code.style === 'inlineCode' && input.includes('\n'))) {
      return this.replace(range(start, end), input)
    }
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

  /** This text taken as words without formatting, stored so that it reads exactly as it is. */
  escaped(): string {
    let result = ''
    let start = 0
    const add = (end: number) => {
      result += escapeTyped(this.source.slice(start, end), result.slice(result.lastIndexOf('\n') + 1), '')
    }
    const whole = this.spans.filter(span => this.isWordless(span)).sort((a, b) => a.outer.start - b.outer.start)
    for (const { outer } of whole) {
      if (outer.start < start) continue
      add(outer.start)
      result += this.source.slice(outer.start, outer.end)
      start = outer.end
    }
    add(this.source.length)
    return result.split('\n').map(escapeLine).join('\n')
  }

  /**
   * The words as a field or an email without formatting shows them. Escapes and delimiters are gone,
   * so typed text comes back exactly as it was typed. A link keeps its address behind its words.
   * A picture and a link to a document have no words to stand for them and stay as they are stored.
   */
  plainText(): string {
    const kept = new Set(this.visible)
    const addresses = new Map<number, string>()
    for (const span of this.spans.filter(one => units.includes(one.style))) {
      const target = this.address(span)
      if (this.isWordless(span)) {
        for (let at = span.outer.start; at < span.outer.end; at++) kept.add(at)
      } else {
        const shown = target.replace(/^mailto:/, '')
        if (this.source.slice(span.inner.start, span.inner.end) !== shown) addresses.set(span.inner.end, ` (${shown})`)
      }
    }
    return this.source.split('').map((char, at) => (addresses.get(at) ?? '') + (kept.has(at) ? char : '')).join('')
  }
}

/**
 * The other way round: words that carry no formatting, stored so that they read exactly as they are.
 * Pictures and links to documents stay what they are.
 */
export function nessieMarkdown(plainText: string): string {
  return new RichMarkdown(plainText).escaped()
}

/** The words of stored Markdown for a field or an email that carries no formatting. */
export function nessiePlainText(markdown: string): string {
  return new RichMarkdown(markdown).plainText()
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
