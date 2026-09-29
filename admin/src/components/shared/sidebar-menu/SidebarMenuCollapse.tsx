import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * How long a list takes to open or close. It is the stylesheet's
 * `--menu-collapse`, and it is what a list is kept clipped or mounted for
 * once it has moved.
 */
const COLLAPSE_MS = 180

/**
 * `closed` is not drawn. `entering` is drawn shut for one frame, so the height
 * has somewhere to open from; `opening` is on its way to its own height and
 * `leaving` on its way to none. `open` is at rest: drawn at its own height and
 * no longer clipped, so a focus ring is not cut off at the list's edge.
 */
type Phase = 'closed' | 'entering' | 'leaving' | 'open' | 'opening'

/**
 * Opens and closes what hangs under a chevron: a row's children, a fold's, a
 * section's rows. The height goes between none and its own without being
 * measured (`grid-template-rows` in the stylesheet), so a list that grows
 * while it opens — its rows arriving late — is followed rather than cut.
 *
 * A list leaving is kept mounted until it is out of sight, and is drawn from
 * what it held when it was last open. A surface answers "closed" with an empty
 * list (the Documents tree does), which would otherwise close an empty box.
 * What is mounted only while its row is open still is: a branch's adapter
 * fetches on open, and stops when the list has left.
 *
 * Nothing moves on first paint: a list that is open when the menu appears is
 * simply there.
 */
export const SidebarMenuCollapse = ({ children, open }: { children: ReactNode; open: boolean }) => {
  const [phase, setPhase] = useState<Phase>(open ? 'open' : 'closed')
  const held = useRef(children)
  const box = useRef<HTMLDivElement>(null)
  if (open) held.current = children

  // The phase follows the prop in the same render, so a list is never drawn
  // for a frame in the wrong state.
  if (open && phase === 'closed') setPhase('entering')
  else if (open && phase === 'leaving') setPhase('opening')
  else if (!open && (phase === 'open' || phase === 'opening' || phase === 'entering')) setPhase('leaving')

  // Drawn shut and measured, and only then opened: the browser has seen the
  // starting height, so the change is a transition and not a jump.
  useLayoutEffect(() => {
    if (phase !== 'entering') return
    void box.current?.getBoundingClientRect()
    setPhase('opening')
  }, [phase])

  useEffect(() => {
    if (phase !== 'opening' && phase !== 'leaving') return undefined
    const next: Phase = phase === 'opening' ? 'open' : 'closed'
    const timer = window.setTimeout(() => setPhase(next), COLLAPSE_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  if (phase === 'closed') return null
  const leaving = phase === 'leaving'
  return (
    <div
      className="sidebar-menu-collapse"
      data-phase={phase}
      // What is on its way out cannot be reached: not by Tab, not by a reader.
      inert={leaving}
      ref={box}
    >
      <div className="sidebar-menu-collapse-inner">{leaving ? held.current : children}</div>
    </div>
  )
}
