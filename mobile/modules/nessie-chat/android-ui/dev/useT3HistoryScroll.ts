import { useCallback, useEffect, useRef } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native'

function initialMotion() {
  return { top: 0, viewport: 0, height: 0, speed: 0, time: 0, requested: '', count: 0, active: false }
}

/** ScrollView's native visible-content anchor handles prepends. Never interpret
 * that correction, initial positioning or an incoming live row as a gesture. */
export function useT3HistoryScroll(
  session: string, cursor: string | null, busy: boolean, load: () => Promise<void>,
) {
  const ref = useRef<ScrollView>(null)
  const state = useRef(initialMotion())
  const start = useRef(0)
  const request = useCallback((continuing: boolean) => {
    const motion = state.current
    if (!cursor || busy || motion.requested === cursor) return
    motion.requested = cursor
    motion.count = continuing ? motion.count + 1 : 1
    void load()
  }, [cursor, busy, load])

  useEffect(() => {
    state.current = initialMotion()
  }, [session])

  useEffect(() => {
    const motion = state.current
    if (!motion.count || motion.count >= 4 || !cursor || cursor === motion.requested || busy) return
    const frame = requestAnimationFrame(() => {
      if (motion.count && motion.top <= Math.max(500, motion.viewport * 0.75)) request(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [cursor, busy, request])

  return {
    ref,
    scrollEventThrottle: 16,
    onContentSizeChange: (_width: number, height: number) => {
      const motion = state.current
      motion.height = height
      if (!motion.active) ref.current?.scrollToEnd({ animated: false })
    },
    onScrollBeginDrag: () => { state.current.active = true },
    onTouchStart: (event: NativeSyntheticEvent<{ pageY: number }>) => {
      start.current = event.nativeEvent.pageY
    },
    onTouchMove: (event: NativeSyntheticEvent<{ pageY: number }>) => {
      if (state.current.top > 1 || event.nativeEvent.pageY - start.current < 8) return
      state.current.active = true
      request(false)
    },
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      const motion = state.current
      const top = Math.max(0, nativeEvent.contentOffset.y)
      const viewport = nativeEvent.layoutMeasurement.height
      const height = nativeEvent.contentSize.height
      const time = Date.now()
      const elapsed = time - motion.time
      const delta = motion.top - top
      const resized = Math.abs(motion.height - height) > 2
      const speed = elapsed > 0 && elapsed <= 400 && !resized
        ? motion.speed * 0.6 + Math.max(-8000, Math.min(8000, delta * 1000 / Math.max(elapsed, 8))) * 0.4 : 0
      Object.assign(motion, { top, viewport, height, time, speed })
      if (!motion.active || resized) return
      if (delta < -1) motion.count = 0
      const base = Math.min(Math.max(700, viewport * 1.25), (height - viewport) * 0.65)
      const threshold = Math.min(Math.max(2400, viewport * 3), base + Math.max(0, speed) * 0.6)
      if (delta > 1 && top <= threshold) request(false)
    },
  }
}
