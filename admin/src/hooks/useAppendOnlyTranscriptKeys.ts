import { useState } from 'react'

/** Local designers append immutable slots and replace only the streaming tail. */
export const useAppendOnlyTranscriptKeys = <T,>(items: readonly T[]) => {
  const [sequence, setSequence] = useState(() => ({
    first: items[0], keys: items.map(() => crypto.randomUUID()), scope: crypto.randomUUID(),
  }))
  const replaced = sequence.first !== items[0] || items.length < sequence.keys.length
  if (replaced) {
    setSequence({ first: items[0], keys: items.map(() => crypto.randomUUID()), scope: crypto.randomUUID() })
  } else if (items.length > sequence.keys.length) {
    setSequence({ ...sequence, keys: [...sequence.keys,
      ...Array.from({ length: items.length - sequence.keys.length }, () => crypto.randomUUID())] })
  }
  return sequence
}
