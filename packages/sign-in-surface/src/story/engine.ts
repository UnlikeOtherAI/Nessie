import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// The clock behind every scripted scene: a list of steps played in a loop
// while the window is on screen, with one optional typed line per scene.

export type Step = {
  id: string
  /** How long the step holds; a typing step defaults to its text's length. */
  ms?: number
  /** `data-aim` of the element the cursor glides to during this step. */
  aim?: string
  /** The cursor presses at the start of this step. */
  click?: boolean
  /** Text typed into the composer during this step. */
  type?: string
  /** The step shown, unmoving, to a reader who prefers reduced motion. */
  still?: boolean
}

export type Timeline = {
  index: number
  step: Step
  typed: number
  still: boolean
  past: (id: string) => boolean
}

export const typeMs = 34
// Every held step lasts this much longer than written, so a reader can
// follow the story; typing keeps its own speed.
const pace = 1.25
const fallbackStep: Step = { id: 'idle' }

export function reducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Wide windows are laid out at 820×600 design pixels, phone ones at 400×660;
// the frame scales whichever fits to the column it is given.
export const wideDesign = { width: 820, height: 600 }
export const narrowDesign = { width: 400, height: 660 }

export type Frame = ReturnType<typeof useFrame>

/** `wide` keeps the desktop layout at any width, only scaled down. */
export function useFrame(mode: 'auto' | 'wide' = 'auto') {
  const fit = useRef<HTMLDivElement>(null)
  const win = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState({ scale: 1, narrow: false })
  const [visible, setVisible] = useState(false)

  useLayoutEffect(() => {
    const element = fit.current
    if (!element) return undefined
    const measure = () => {
      const width = element.clientWidth
      const narrow = mode === 'auto' && width < 520
      setLayout({ narrow, scale: width / (narrow ? narrowDesign : wideDesign).width })
    }
    measure()
    // Without the observer (an old browser, a test DOM) the first measure stands.
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [mode])

  useEffect(() => {
    const element = fit.current
    if (!element) return undefined
    // Without the observer nothing says the window is on screen, so it stays
    // on its first frame rather than running timers nobody may be watching.
    if (typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      threshold: 0.3,
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const design = layout.narrow ? narrowDesign : wideDesign
  return { design, fit, narrow: layout.narrow, scale: layout.scale, visible, win }
}

export function useTimeline(steps: Step[], playing: boolean): Timeline {
  const [index, setIndex] = useState(0)
  const [typed, setTyped] = useState(0)
  const [still, setStill] = useState(false)
  const step = steps[index] ?? fallbackStep

  useEffect(() => {
    if (!reducedMotion()) return
    const resting = steps.findIndex((s) => s.still)
    setStill(true)
    setIndex(resting < 0 ? steps.length - 1 : resting)
    setTyped(Number.MAX_SAFE_INTEGER)
  }, [steps])

  useEffect(() => {
    if (still || !playing) return undefined
    const ms = step.type ? step.type.length * typeMs + 400 : (step.ms ?? 1000) * pace
    const timer = window.setTimeout(() => {
      const next = (index + 1) % steps.length
      if (next === 0) setTyped(0)
      setIndex(next)
    }, ms)
    return () => window.clearTimeout(timer)
  }, [index, playing, step, steps.length, still])

  useEffect(() => {
    const text = step.type
    if (still || !text) return undefined
    setTyped(0)
    const timer = window.setInterval(() => setTyped((count) => Math.min(count + 1, text.length)), typeMs)
    return () => window.clearInterval(timer)
  }, [step, still])

  const past = (id: string) => {
    const at = steps.findIndex((s) => s.id === id)
    return at >= 0 && index >= at
  }
  return { index, past, step, still, typed }
}

/** A milestone named beside the window, ticked once its step has started. */
export type Beat = { step: string; text: string }

export type SceneProps = {
  playing: boolean
  /** `wide` keeps the desktop layout however narrow the column is. */
  layout?: 'auto' | 'wide'
  /** Told how many of the scene's beats have happened, as they happen. */
  onProgress?: (done: number) => void
  /** Told once each time the scene reaches its finished picture. */
  onFinish?: () => void
}

export function useScene(steps: Step[], { layout, onFinish, onProgress, playing }: SceneProps, beats: Beat[] = []) {
  const frame = useFrame(layout)
  const timeline = useTimeline(steps, playing && frame.visible)
  const done = beats.filter((beat) => timeline.past(beat.step)).length
  useEffect(() => {
    onProgress?.(done)
  }, [done, onProgress])
  // The finished picture is the step marked `still`; a reduced-motion reader
  // rests there for good, so it never counts as finishing.
  const finished = Boolean(timeline.step.still) && !timeline.still
  const finish = useRef(onFinish)
  finish.current = onFinish
  useEffect(() => {
    if (finished) finish.current?.()
  }, [finished])
  return { frame, timeline }
}

/**
 * The composer while a scene's request is typed: it holds the text from the
 * typing step until the step called `sent`, which posts it.
 */
export function composerFor(timeline: Timeline, text: string, placeholder: string) {
  const typing = timeline.past('typing') && !timeline.past('sent')
  return {
    focus: typing,
    placeholder,
    ready: typing && timeline.typed >= text.length,
    text: typing ? text.slice(0, timeline.typed) : undefined,
  }
}

/** How many of a run of steps named `${prefix}0`, `${prefix}1`… have started. */
export function countPast(timeline: Timeline, prefix: string, total: number) {
  let count = 0
  for (let i = 0; i < total; i += 1) if (timeline.past(`${prefix}${i}`)) count = i + 1
  return count
}
