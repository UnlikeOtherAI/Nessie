import { useEffect, useRef } from 'react'

// After the run ends its cleanup gives each unread steer its outcome; until the
// log says so, it is read again this often, this many times at most.
const SETTLE_RETRY_MS = 1500
const SETTLE_RETRIES = 8

type RefreshSignals = {
  /** How many messages the live stream says the run has read. */
  readMessages: number
  /** How many tool lines are known to have returned (`countSettledToolLines`). */
  settledToolLines: number
  streaming: boolean
  /** The run has ended and the log still lists one of the viewer's steers as waiting. */
  waitingAfterEnd: boolean
}

/**
 * When an open thought-process dialog reads its run's full log again: each
 * time another tool line is known to have returned (its screenshots come only
 * with the log), each time the run read another message (its words travel only
 * in the log, never on the stream), and when the run ends — then a few times
 * more while a steer the viewer sent is still listed as waiting, until the
 * run's cleanup has recorded why it was never read.
 */
export const useThoughtLogRefresh = (
  refetch: () => unknown,
  dataUpdatedAt: number,
  signals: RefreshSignals,
): void => {
  const key = `${signals.settledToolLines}:${signals.readMessages}:${signals.streaming}`
  const seen = useRef(key)
  useEffect(() => {
    if (key === seen.current) return
    seen.current = key
    void refetch()
  }, [key, refetch])

  const retries = useRef(0)
  const { waitingAfterEnd } = signals
  useEffect(() => {
    if (!waitingAfterEnd || retries.current >= SETTLE_RETRIES) return
    const timer = window.setTimeout(() => {
      retries.current += 1
      void refetch()
    }, SETTLE_RETRY_MS)
    return () => window.clearTimeout(timer)
  }, [dataUpdatedAt, refetch, waitingAfterEnd])
}
