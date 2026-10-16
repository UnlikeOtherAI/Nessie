import { useMemo, useState } from 'react'
import type { ThoughtSteerHandlers } from './feed-steering'
import type { LocalSteer } from './thought-timeline'

/**
 * The thought-process dialog's own record of the steers it sent — drawn the
 * moment Send is pressed, and kept when the run ends under its composer, when
 * the row says it was not read.
 */
export const useThoughtSteers = () => {
  const [local, setLocal] = useState<LocalSteer[]>([])
  const steers = useMemo<ThoughtSteerHandlers>(() => ({
    failed: (id) => setLocal((current) => current.filter((steer) => steer.id !== id)),
    refused: ({ content, id }) => setLocal((current) => [
      ...current.filter((steer) => steer.id !== id),
      { content, createdAt: new Date().toISOString(), id, refused: true },
    ]),
    sending: ({ content, id }) => setLocal((current) => current.some((steer) => steer.id === id)
      ? current
      : [...current, { content, createdAt: new Date().toISOString(), id, refused: false }]),
  }), [])
  return { local, steers }
}
