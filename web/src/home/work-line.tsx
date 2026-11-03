import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { Team } from './teams-content'

/**
 * One line of work, lit up stage by stage, with one sentence saying what it
 * adds up to. The homepage shows a line per department; an industry page
 * shows the lines of that trade. One component, so the two never drift.
 *
 * Lines are tabs (WAI-ARIA keyboard contract: arrows, Home, End). The line
 * replays while the section is on screen; the line never changes on its own,
 * because a reader picked it. A stage can be pressed to jump to it.
 */

const stageMs = 1500
const holdMs = 4000

export function WorkLine({ id, kicker, lines, tabsLabel }: {
  id: string
  kicker: string
  lines: Team[]
  tabsLabel: string
}) {
  const [team, setTeam] = useState(0)
  const [stage, setStage] = useState(0)
  const [visible, setVisible] = useState(false)
  const [still, setStill] = useState(false)
  const root = useRef<HTMLElement>(null)

  const current = lines[team] ?? lines[0]
  const count = current?.stages.length ?? 0

  useEffect(() => {
    setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    const element = root.current
    if (!element) return undefined
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      threshold: 0.3,
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (still || !visible) return undefined
    const finished = stage >= count - 1
    const timer = window.setTimeout(() => setStage(finished ? 0 : stage + 1), finished ? holdMs : stageMs)
    return () => window.clearTimeout(timer)
  }, [count, stage, still, visible])

  if (!current) return null

  const chooseTeam = (index: number) => {
    setTeam(index)
    setStage(0)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 }
    const move = moves[event.key]
    const next = move !== undefined
      ? (team + move + lines.length) % lines.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? lines.length - 1 : null
    if (next === null) return
    event.preventDefault()
    chooseTeam(next)
    document.getElementById(`${id}-tab-${lines[next]?.id}`)?.focus()
  }

  const reached = (i: number) => still || i <= stage
  // How far the line between the first and the last stage is lit.
  const fill = still ? 1 : stage / Math.max(1, count - 1)

  return (
    <section aria-labelledby={`${id}-title`} className="n-section n-dept" id={id} ref={root}>
      <div className="n-container">
        <p className="n-kicker">{kicker}</p>
        <h2 className="n-h2" id={`${id}-title`} key={`title-${current.id}`}>{current.title}</h2>

        {lines.length > 1 && (
          <div aria-label={tabsLabel} className="n-teams-tabs" onKeyDown={onKeyDown} role="tablist">
            {lines.map((t, i) => (
              <button
                aria-controls={`${id}-panel`}
                aria-selected={i === team}
                className="n-team-tab"
                id={`${id}-tab-${t.id}`}
                key={t.id}
                onClick={() => chooseTeam(i)}
                role="tab"
                tabIndex={i === team ? 0 : -1}
                type="button"
              >
                <span className="n-team-tab-icon"><FontAwesomeIcon icon={t.icon} /></span>
                {t.label}
              </button>
            ))}
          </div>
        )}

        <div
          aria-labelledby={lines.length > 1 ? `${id}-tab-${current.id}` : `${id}-title`}
          className="n-pipe"
          id={`${id}-panel`}
          key={`pipe-${current.id}`}
          role={lines.length > 1 ? 'tabpanel' : undefined}
          style={{ '--fill': fill } as CSSProperties}
        >
          <div className="n-pipe-line">
            <div aria-hidden="true" className="n-pipe-track"><span className="n-pipe-fill" /></div>
            <ol className="n-pipe-stages" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
              {current.stages.map((s, i) => (
                <li
                  className={[
                    'n-pipe-stage',
                    s.kind ? `n-pipe-${s.kind}` : '',
                    reached(i) ? 'n-pipe-on' : '',
                    !still && i === stage ? 'n-pipe-now' : '',
                  ].join(' ')}
                  key={s.label}
                >
                  <button className="n-pipe-node" onClick={() => setStage(i)} type="button">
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
    </section>
  )
}
