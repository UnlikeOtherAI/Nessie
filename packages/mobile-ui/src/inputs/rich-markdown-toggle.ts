import type { RichMarkdown } from './rich-markdown'
import { holds, inlineMarkers, lineStyles, range } from './rich-markdown-spans'
import type { RichEdit, RichSelection, Span, Style } from './rich-markdown-spans'

function shown(model: RichMarkdown, span: Span): RichSelection {
  return range(model.displayOffset(span.inner.start), model.displayOffset(span.inner.end))
}

function isSpace(model: RichMarkdown, index: number): boolean {
  return /\s/.test(model.source[model.visible[index] ?? -1] ?? ' ')
}

/**
 * Bold or italic for exactly the selected words. When all of them have it they lose it, and what
 * stands around them in the same run keeps it.
 */
export function toggleWords(
  model: RichMarkdown, command: 'bold' | 'italic', selection: RichSelection,
): RichEdit | undefined {
  const chosen = range(selection.start, Math.min(selection.end, model.visible.length))
  if (chosen.start >= chosen.end) return
  const touched = model.spans.filter(span => span.style === command &&
    shown(model, span).end >= chosen.start && shown(model, span).start <= chosen.end)
  const formatted = touched.map(span => shown(model, span))
  const has = (index: number) => formatted.some(one => one.start <= index && index < one.end)
  let adds = false
  for (let i = chosen.start; i < chosen.end; i++) adds ||= !has(i) && !isSpace(model, i)
  const runs: RichSelection[] = []
  const last = Math.max(chosen.end, ...formatted.map(one => one.end))
  for (let i = Math.min(chosen.start, ...formatted.map(one => one.start)); i < last; i++) {
    const wanted = i >= chosen.start && i < chosen.end ? adds : has(i)
    if (!wanted || model.source[model.visible[i] ?? -1] === '\n') continue
    const run = runs[runs.length - 1]
    if (run?.end === i) run.end++
    else runs.push(range(i, i + 1))
  }
  const edits = touched.flatMap(span => [
    { ...range(span.outer.start, span.inner.start), text: '' },
    { ...range(span.inner.end, span.outer.end), text: '' },
  ])
  const removed = [...edits]
  for (const piece of runs.flatMap(run => pieces(model, run, command))) {
    const { start, end } = wrapped(model, piece, command)
    const text = emphasisMarker(model.source, inlineMarkers[command] ?? '', { start, end }, removed)
    edits.push({ ...range(start), text }, { ...range(end), text })
  }
  return rewrite(model.source, edits, model.visible[chosen.start] ?? 0, (model.visible[chosen.end - 1] ?? 0) + 1)
}

/**
 * Formats nest and never cross, so a run is cut where another format begins or ends inside it.
 * No piece begins or ends with a space, and none lies inside code or the words of a picture.
 */
function pieces(model: RichMarkdown, run: RichSelection, command: Style): RichSelection[] {
  const others = model.spans.filter(span => span.style !== command && span.style !== 'escape' &&
    !lineStyles.includes(span.style))
  const cuts = others.map(span => shown(model, span))
    .filter(one => one.start < run.end && run.start < one.end && !holds(run, one) && !holds(one, run))
    .flatMap(one => [one.start, one.end]).filter(at => at > run.start && at < run.end)
  const whole = others.filter(span => ['media', 'inlineCode', 'codeBlock'].includes(span.style))
    .map(span => shown(model, span))
  const edges = [...new Set([...cuts, run.start, run.end])].sort((a, b) => a - b)
  return edges.slice(1).flatMap((to, i) => {
    let start = edges[i] ?? to
    let end = to
    while (start < end && isSpace(model, start)) start++
    while (end > start && isSpace(model, end - 1)) end--
    const piece = range(start, end)
    return start === end || whole.some(one => holds(one, piece) && !holds(piece, one)) ? [] : [piece]
  })
}

/** The stored text of a piece with the delimiters of every format that lies inside it. */
function wrapped(model: RichMarkdown, piece: RichSelection, command: Style): RichSelection {
  let start = model.visible[piece.start] ?? 0
  let end = (model.visible[piece.end - 1] ?? 0) + 1
  for (const span of model.spans) {
    const own = shown(model, span)
    const isSame = holds(own, piece) && ['bold', 'italic'].includes(span.style)
    if (span.style === command || lineStyles.includes(span.style) || isSame || !holds(piece, own)) continue
    if (own.start === piece.start) start = Math.min(start, span.outer.start)
    if (own.end === piece.end) end = Math.max(end, span.outer.end)
  }
  return range(start, end)
}

/** Bold in italic and italic in bold would run their asterisks together. Underscores say the same there. */
export function emphasisMarker(
  source: string, marker: string, { start, end }: RichSelection, removed: RichSelection[] = [],
): string {
  const character = (from: number, step: number) => {
    let at = from
    while (removed.some(one => one.start <= at && at < one.end)) at += step
    return source[at] ?? ''
  }
  const outside = [character(start - 1, -1), character(end, 1)]
  const inside = end > start ? [character(start, 1), character(end - 1, -1)] : []
  return markerBeside(marker, outside, inside)
}

/** The marker that stands between these characters. Underscores cannot open or close against a letter. */
export function markerBeside(marker: string, outside: string[], inside: string[] = []): string {
  const touches = [...outside, ...inside].includes('*') && !outside.some(char => /[\p{L}\p{N}]/u.test(char))
  return touches ? marker.replaceAll('*', '_') : marker
}

function rewrite(
  original: string, edits: (RichSelection & { text: string })[], lower: number, upper: number,
): RichEdit {
  // A closing marker stands before what opens at the same place, and both before what is removed there.
  const ordered = [...edits].sort((a, b) => a.start - b.start || (a.end - a.start) - (b.end - b.start))
  let source = original
  let start = lower
  let end = upper
  for (const edit of [...ordered].reverse()) {
    source = source.slice(0, edit.start) + edit.text + source.slice(edit.end)
    const change = edit.text.length - (edit.end - edit.start)
    if (edit.start <= lower) start += change
    if (edit.start < upper) end += change
  }
  return { source, selection: range(start, Math.max(start, end)) }
}
