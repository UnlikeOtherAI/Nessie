import type { ReactNode } from 'react'

type ListingItemReaderProps = {
  /** Marked passages, by character offsets into `text`; overlapping marks are merged. */
  marks?: ReadonlyArray<{ end: number; start: number }>
  testId?: string
  text: string
}

const mergedMarks = (marks: ReadonlyArray<{ end: number; start: number }>, length: number) => {
  const sorted = marks
    .map((mark) => ({ end: Math.min(length, Math.max(0, mark.end)), start: Math.min(length, Math.max(0, mark.start)) }))
    .filter((mark) => mark.end > mark.start)
    .sort((left, right) => left.start - right.start)
  const merged: { end: number; start: number }[] = []
  for (const mark of sorted) {
    const last = merged[merged.length - 1]
    if (last && mark.start <= last.end) last.end = Math.max(last.end, mark.end)
    else merged.push({ ...mark })
  }
  return merged
}

/**
 * An item's text **exactly as it is stored** — pre-wrapped plain text, never
 * rendered as Markdown or HTML. What a person reads here is what the agent is
 * told; a renderer between the two is where hidden text would live. React
 * escapes every character, so nothing in a listing can become markup.
 */
export const ListingItemReader = ({ marks = [], testId, text }: ListingItemReaderProps) => {
  const pieces: ReactNode[] = []
  let cursor = 0
  for (const [index, mark] of mergedMarks(marks, text.length).entries()) {
    if (mark.start > cursor) pieces.push(text.slice(cursor, mark.start))
    pieces.push(
      <mark
        className="rounded-sm bg-[color:var(--warning-soft)] text-[color:var(--tx)]"
        data-testid="listing-item-mark"
        key={`${index}-${mark.start}`}
      >
        {text.slice(mark.start, mark.end)}
      </mark>,
    )
    cursor = mark.end
  }
  if (cursor < text.length) pieces.push(text.slice(cursor))

  return (
    <pre
      className={[
        'max-h-[28rem] overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-md)]',
        'border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-3',
        'font-mono text-[12px] leading-5 text-[color:var(--tx)]',
      ].join(' ')}
      data-testid={testId}
      // A scrolling region has to be reachable without a pointer.
      tabIndex={0}
    >
      {pieces}
    </pre>
  )
}
