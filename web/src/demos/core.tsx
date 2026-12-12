import type { IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useRef, useState, type ReactNode } from 'react'

// The clock and the frame every small replay shares. A replay steps slowly
// while on screen; a reader who prefers reduced motion sees it finished.

const stepMs = 1400

export function useDemoStep(count: number, delay = 0) {
  const ref = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState(0)
  const [visible, setVisible] = useState(false)
  const [still, setStill] = useState(false)

  useEffect(() => {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setStill(true)
    setStep(count - 1)
  }, [count])

  useEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      threshold: 0.4,
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (still || !visible) return undefined
    // The finished picture holds longest, so it can be read. The first step
    // waits a little longer per card, so cards side by side do not move in
    // lockstep.
    const ms = step === count - 1 ? stepMs * 2.6 : step === 0 ? stepMs + delay : stepMs
    const timer = window.setTimeout(() => setStep((current) => (current + 1) % count), ms)
    return () => window.clearTimeout(timer)
  }, [count, delay, step, still, visible])

  return { ref, step }
}

export type DemoProps = { delay: number }

export type Tone = 'green' | 'blue' | 'pink' | 'violet' | 'yellow'

export const on = (shown: boolean, base: string) => (shown ? `${base} n-demo-on` : base)

export function Tile({ icon, tone }: { icon: IconDefinition; tone: Tone }) {
  return <span className={`n-demo-tile n-demo-${tone}`}><FontAwesomeIcon icon={icon} /></span>
}

export function Frame({ tone, step, children, demoRef }: {
  tone: Tone
  step: number
  children: ReactNode
  demoRef: React.RefObject<HTMLDivElement | null>
}) {
  return (
    <div aria-hidden="true" className={`n-demo n-demo-glow-${tone}`} data-step={step} ref={demoRef}>
      {children}
    </div>
  )
}

/** Two initials for a person's face chip. */
export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('')
