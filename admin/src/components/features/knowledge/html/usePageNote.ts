import { useEffect, useState } from 'react'

/** Long enough to read, then the page speaks for itself again. */
const NOTE_MS = 5_000

/** What just happened to a press on the page that a preview does not follow. It is said for a moment. */
export const usePageNote = <Note extends string>(): [note: Note | null, say: (note: Note) => void] => {
  const [said, setSaid] = useState<{ note: Note } | null>(null)
  useEffect(() => {
    if (!said) return undefined
    const timer = window.setTimeout(() => setSaid(null), NOTE_MS)
    return () => window.clearTimeout(timer)
  }, [said])
  return [said?.note ?? null, (note) => setSaid({ note })]
}
