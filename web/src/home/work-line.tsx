import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import type { Team } from './teams-content'

/**
 * One line of work, lit up stage by stage, with one sentence saying what it
 * adds up to. The homepage shows a line per department; an industry page
 * shows the lines of that trade. One component, so the two never drift.
 *
 * Lines are tabs (WAI-ARIA keyboard contract: arrows, Home, End), drawn as the
 * section's main control above the line they play. While the section is on
 * screen the selected line lights one stage at a time and holds on its last;
 * then the next tab takes over, and the last hands back to the first. A bar on
 * the playing tab fills over the whole line, so the change shows before it
 * comes. The line holds still while the reader's pointer moves over the tabs
 * and the line, or keyboard focus is inside them, and never plays off screen
 * or in a hidden page. Picking a tab or pressing a stage stops the rotation for
 * good: the reader's line replays while on screen and nothing else changes on
 * its own. Reduced motion shows every stage lit and never rotates. Focus moves
 * only with the reader's own arrow keys, never with the rotation.
 */

export const stageMs = 1500
export const holdMs = 4000

/** Which line is playing, which of its stages is lit, and whether the reader chose it. */
export type Play = { line: number; stage: number; chosen: boolean }

/** How long a stage stays lit before the next one: the last holds longer. */
export const stepMs = (stage: number, count: number) => (stage >= count - 1 ? holdMs : stageMs)

/** A line played once, first stage to the end of its hold: how long the playing tab's bar takes to fill. */
export const lineMs = (count: number) => Math.max(0, count - 1) * stageMs + holdMs

/**
 * What follows a step: the line's next stage; after its last stage the next
 * line from its start, the last line handing back to the first. A line the
 * reader chose, or the only line, replays instead.
 */
export function nextStep(play: Play, count: number, lineCount: number): Play {
  if (play.stage < count - 1) return { ...play, stage: play.stage + 1 }
  if (play.chosen || lineCount < 2) return { ...play, stage: 0 }
  return { line: (play.line + 1) % lineCount, stage: 0, chosen: false }
}

/**
 * Whether the line moves on by itself: on screen in a shown page, with motion
 * allowed, and not held by a reader's pointer or focus while it still rotates.
 * A line the reader chose plays on under their pointer, as it always has.
 */
export function moves({ still, onScreen, pageShown, rotating, held }: Record<
  'still' | 'onScreen' | 'pageShown' | 'rotating' | 'held',
  boolean
>) {
  return !still && onScreen && pageShown && !(rotating && held)
}

export function WorkLine({ id, kicker, lines, tabsLabel }: {
  id: string
  kicker: string
  lines: Team[]
  tabsLabel: string
}) {
  const [play, setPlay] = useState<Play>({ line: 0, stage: 0, chosen: false })
  const [onScreen, setOnScreen] = useState(false)
  const [pageShown, setPageShown] = useState(true)
  const [still, setStill] = useState(false)
  const [pointer, setPointer] = useState(false)
  const [focus, setFocus] = useState(false)
  const root = useRef<HTMLElement>(null)
  // What was left of a step when it was held, so it resumes instead of starting over.
  const left = useRef<{ play: Play; ms: number } | null>(null)

  const current = lines[play.line] ?? lines[0]
  const count = current?.stages.length ?? 0
  const rotating = !still && !play.chosen && lines.length > 1
  const playing = moves({ still, onScreen, pageShown, rotating, held: pointer || focus })

  useEffect(() => {
    setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    const shown = () => setPageShown(document.visibilityState === 'visible')
    shown()
    document.addEventListener('visibilitychange', shown)
    const element = root.current
    const observer = new IntersectionObserver(([entry]) => setOnScreen(Boolean(entry?.isIntersecting)), {
      threshold: 0.3,
    })
    if (element) observer.observe(element)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', shown)
    }
  }, [])

  useEffect(() => {
    if (!playing) return undefined
    const wait = left.current?.play === play ? left.current.ms : stepMs(play.stage, count)
    const started = performance.now()
    const timer = window.setTimeout(() => setPlay(nextStep(play, count, lines.length)), wait)
    return () => {
      window.clearTimeout(timer)
      left.current = { play, ms: Math.max(0, wait - (performance.now() - started)) }
    }
  }, [count, lines.length, play, playing])

  if (!current) return null

  const choose = (line: number, stage = 0) => setPlay({ line, stage, chosen: true })

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 }
    const move = moves[event.key]
    const next = move !== undefined
      ? (play.line + move + lines.length) % lines.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? lines.length - 1 : null
    if (next === null) return
    event.preventDefault()
    choose(next)
    document.getElementById(`${id}-tab-${lines[next]?.id}`)?.focus()
  }

  // A touch is a press or a scroll, never a pause; a mouse or pen moving over the line is.
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') setPointer(true)
  }
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocus(false)
  }

  const reached = (i: number) => still || i <= play.stage
  // How far the line between the first and the last stage is lit.
  const fill = still ? 1 : play.stage / Math.max(1, count - 1)
  const tabbed = lines.length > 1
  // The playing tab's bar fills over the whole line and stops where the line holds.
  const bar: CSSProperties = {
    animationDuration: `${lineMs(count)}ms`,
    animationPlayState: playing ? 'running' : 'paused',
  }

  return (
    <section aria-labelledby={`${id}-title`} className="n-section n-dept" id={id} ref={root}>
      <div className="n-container">
        <p className="n-kicker">{kicker}</p>
        <div
          className="n-work"
          onBlur={onBlur}
          onFocus={() => setFocus(true)}
          onPointerLeave={() => setPointer(false)}
          onPointerMove={onPointerMove}
        >
          {tabbed && (
            <div aria-label={tabsLabel} className="n-teams-tabs" onKeyDown={onKeyDown} role="tablist">
              {lines.map((t, i) => (
                <button
                  aria-controls={`${id}-panel`}
                  aria-selected={i === play.line}
                  className="n-team-tab"
                  id={`${id}-tab-${t.id}`}
                  key={t.id}
                  onClick={() => choose(i)}
                  role="tab"
                  tabIndex={i === play.line ? 0 : -1}
                  type="button"
                >
                  <span className="n-team-tab-body">
                    <span className="n-team-tab-icon"><FontAwesomeIcon icon={t.icon} /></span>
                    <span className="n-team-tab-label">{t.label}</span>
                  </span>
                  {rotating && i === play.line && (
                    <span aria-hidden="true" className="n-team-tab-progress">
                      <span className="n-team-tab-fill" style={bar} />
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          <div
            aria-labelledby={tabbed ? `${id}-tab-${current.id}` : `${id}-title`}
            className="n-pipe"
            id={`${id}-panel`}
            key={`pipe-${current.id}`}
            role={tabbed ? 'tabpanel' : undefined}
            style={{ '--fill': fill } as CSSProperties}
          >
            <h2 className="n-h2" id={`${id}-title`}>{current.title}</h2>
            <div className="n-pipe-line">
              <div aria-hidden="true" className="n-pipe-track"><span className="n-pipe-fill" /></div>
              <ol className="n-pipe-stages" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
                {current.stages.map((s, i) => (
                  <li
                    className={[
                      'n-pipe-stage',
                      s.kind ? `n-pipe-${s.kind}` : '',
                      reached(i) ? 'n-pipe-on' : '',
                      !still && i === play.stage ? 'n-pipe-now' : '',
                    ].join(' ')}
                    key={s.label}
                  >
                    <button className="n-pipe-node" onClick={() => choose(play.line, i)} type="button">
                      <span className="n-pipe-dot"><FontAwesomeIcon icon={s.icon} /></span>
                      <span className="n-pipe-label">{s.label}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
            <p className="n-pipe-summary">{current.summary}</p>
          </div>
        </div>
      </div>
    </section>
  )
}
