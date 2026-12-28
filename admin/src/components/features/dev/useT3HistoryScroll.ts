import { useLayoutEffect, useRef } from 'react'

type Sample = { top: number; height: number; time: number; speed: number }
type Request = { boundary: string; row: Element | null; offset: number; count: number }

function sample(el: HTMLElement, previous?: Sample): Sample {
  const time = performance.now()
  const height = el.scrollHeight
  const top = Math.max(0, el.scrollTop)
  const dt = previous ? time - previous.time : 0
  const speed = previous && dt > 0 && dt <= 400 && Math.abs(previous.height - height) <= 2
    ? previous.speed * 0.6 + Math.max(-8000, Math.min(8000, (previous.top - top) * 1000 / Math.max(dt, 8))) * 0.4
    : 0
  return { time, height, top, speed }
}

// T3's top-of-thread policy. The extra 600ms of travel lets fast scrolls fetch
// early without downloading an entire thread when it first opens.
export function prefetchDistance(viewport: number, range: number, speed: number) {
  const base = Math.max(700, viewport * 1.25)
  return Math.min(Math.max(2400, viewport * 3),
    (range > 0 ? Math.min(base, range * 0.65) : base) + Math.max(0, speed) * 0.6)
}

const rowOffset = (el: HTMLElement, row: Element) =>
  row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop

export function useT3HistoryScroll<T extends HTMLElement>(
  boundary: string, loading: boolean, failed: boolean, load?: () => void,
) {
  const ref = useRef<T>(null)
  const follow = useRef(true)
  const last = useRef<Sample | undefined>(undefined)
  const pending = useRef<Request | null>(null)
  const touch = useRef<number | undefined>(undefined)
  const continuation = useRef(0)

  const request = (count: number) => {
    const el = ref.current
    if (!el || !load || loading || pending.current || (count && failed)) return
    const top = el.getBoundingClientRect().top
    const row = Array.from(el.querySelectorAll('[data-t3-row]'))
      .find(candidate => candidate.getBoundingClientRect().bottom > top) ?? null
    pending.current = { boundary, row, offset: row ? rowOffset(el, row) : 0, count }
    follow.current = false
    load()
  }

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const active = pending.current
    if (active) {
      // A live append can land while the request is in flight. Only compensate
      // for pixels inserted above the old first row, including header changes.
      if (active.row && el.contains(active.row)) {
        const offset = rowOffset(el, active.row)
        el.scrollTop += offset - active.offset
        active.offset = offset
      }
      if (!loading && (boundary !== active.boundary || failed || !load)) {
        pending.current = null
        continuation.current = !failed && load && active.count > 0 && active.count < 4
          && active.boundary !== boundary ? active.count + 1 : 0
      }
    } else if (follow.current) el.scrollTop = el.scrollHeight
    last.current = sample(el)
    if (pending.current && !loading) {
      // The query cache may publish after the busy flag clears. Allow it to
      // commit before treating an unchanged boundary as an abandoned request.
      const timer = setTimeout(() => { pending.current = null }, 1500)
      return () => clearTimeout(timer)
    }
    if (continuation.current) {
      const frame = requestAnimationFrame(() => {
        const count = continuation.current
        continuation.current = 0
        if (count && el.scrollTop <= Math.max(500, el.clientHeight * 0.75)) request(count)
      })
      return () => cancelAnimationFrame(frame)
    }
  })

  const onScroll = () => {
    const el = ref.current
    if (!el) return
    const previous = last.current
    const next = sample(el, previous)
    last.current = next
    const range = next.height - el.clientHeight
    follow.current = range - next.top < 48
    if (!previous || previous.height !== next.height) return
    if (next.top > previous.top + 1) {
      if (pending.current) pending.current.count = 0
      continuation.current = 0
    }
    if (next.top < previous.top - 1 && next.top <= prefetchDistance(el.clientHeight, range, next.speed)) request(1)
  }

  // A short page or a gesture at the top may never produce a scroll event.
  const intent = () => { if (ref.current && ref.current.scrollTop <= 1) request(1) }
  return {
    triggerEarlier: () => request(0),
    scrollProps: {
      ref, onScroll,
      onWheel: (event: React.WheelEvent) => { if (event.deltaY < 0) intent() },
      onTouchStart: (event: React.TouchEvent) => { touch.current = event.touches[0]?.clientY },
      onTouchMove: (event: React.TouchEvent) => {
        const y = event.touches[0]?.clientY
        if (y !== undefined && touch.current !== undefined && y - touch.current > 4) {
          touch.current = y
          intent()
        }
      },
    },
  }
}
