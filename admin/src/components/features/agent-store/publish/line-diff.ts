/**
 * A line diff between what the agent held and what will be published.
 *
 * Longest common subsequence over lines: the texts here are documents of a few
 * hundred lines at most (an item is capped at 64 KiB), and a publisher reads
 * the result line by line, so nothing finer or faster is wanted. Above the
 * cap the two texts are shown whole, removed then added — still true, only
 * less helpful.
 */

export type DiffLine = { kind: 'same' | 'removed' | 'added'; text: string }

const MAX_CELLS = 4_000_000

const splitLines = (text: string): string[] => text.replace(/\r\n?/g, '\n').split('\n')

export const lineDiff = (before: string, after: string): DiffLine[] => {
  const left = splitLines(before)
  const right = splitLines(after)
  if (left.length * right.length > MAX_CELLS) {
    return [
      ...left.map((text): DiffLine => ({ kind: 'removed', text })),
      ...right.map((text): DiffLine => ({ kind: 'added', text })),
    ]
  }

  // lengths[i][j]: the longest common run of left[i..] and right[j..].
  const width = right.length + 1
  const lengths = new Uint32Array((left.length + 1) * width)
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] = left[i] === right[j]
        ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
        : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0)
    }
  }

  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      lines.push({ kind: 'same', text: left[i] ?? '' })
      i += 1
      j += 1
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) {
      lines.push({ kind: 'removed', text: left[i] ?? '' })
      i += 1
    } else {
      lines.push({ kind: 'added', text: right[j] ?? '' })
      j += 1
    }
  }
  while (i < left.length) {
    lines.push({ kind: 'removed', text: left[i] ?? '' })
    i += 1
  }
  while (j < right.length) {
    lines.push({ kind: 'added', text: right[j] ?? '' })
    j += 1
  }
  return lines
}

export const diffChanged = (lines: readonly DiffLine[]): boolean => lines.some((line) => line.kind !== 'same')
