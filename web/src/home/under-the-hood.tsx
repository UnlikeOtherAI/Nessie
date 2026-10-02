import { faGithub } from '@fortawesome/free-brands-svg-icons'
import { faArrowRight, faBook } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { docsUrl, underTheHood } from './content'

// "Under the hood", for the people who read the source first: a terminal
// that types the real commands from the docs, and the stack in a few lines,
// each linking to the page that documents it.

const charMs = 22
const outputMs = 380
const holdMs = 4200

type Session = (typeof underTheHood.sessions)[number]
const firstSession = underTheHood.sessions[0] as Session

/** How far into a session the terminal has got: whole lines, then a partial one. */
function useTyping(session: Session, playing: boolean, onDone: () => void) {
  const [line, setLine] = useState(0)
  const [chars, setChars] = useState(0)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    setLine(0)
    setChars(0)
  }, [session])

  useEffect(() => {
    if (!playing) return undefined
    const current = session.lines[line]
    if (!current) {
      const timer = window.setTimeout(() => done.current(), holdMs)
      return () => window.clearTimeout(timer)
    }
    const isCommand = current.startsWith('$ ')
    if (isCommand && chars < current.length) {
      const timer = window.setTimeout(() => setChars((c) => c + 1), charMs)
      return () => window.clearTimeout(timer)
    }
    const timer = window.setTimeout(() => {
      setLine((l) => l + 1)
      setChars(0)
    }, isCommand ? outputMs : 90)
    return () => window.clearTimeout(timer)
  }, [chars, line, playing, session])

  return { chars, line }
}

export function UnderTheHood() {
  const [tab, setTab] = useState(0)
  const [visible, setVisible] = useState(false)
  const [still, setStill] = useState(false)
  const root = useRef<HTMLElement>(null)
  const session = underTheHood.sessions[tab] ?? firstSession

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

  const next = () => setTab((t) => (t + 1) % underTheHood.sessions.length)
  const typing = useTyping(session, visible && !still, next)
  const shownLines = still ? session.lines.length : typing.line

  return (
    <section className="n-section n-hood" id="resources" ref={root}>
      <div className="n-container">
        <div className="n-hood-head">
          <div>
            <p className="n-hood-kicker">~/nessie <span>$</span> {underTheHood.kicker}</p>
            <h2 className="n-h2">{underTheHood.title}</h2>
            <p className="n-lede">{underTheHood.text}</p>
          </div>
          <div className="n-hood-ctas">
            <a className="n-hood-cta n-hood-cta-dark" href={docsUrl}>
              <FontAwesomeIcon icon={faGithub} /> Source on GitHub
            </a>
            <Link className="n-hood-cta" to="/docs/installation">
              <FontAwesomeIcon icon={faBook} /> Read the docs
            </Link>
          </div>
        </div>

        <div className="n-hood-grid">
          <div className="n-term">
            <div className="n-term-bar">
              <span className="n-term-lights"><i /><i /><i /></span>
              <div className="n-term-tabs" role="tablist" aria-label="Terminal sessions">
                {underTheHood.sessions.map((s, i) => (
                  <button
                    aria-selected={i === tab}
                    className="n-term-tab"
                    key={s.id}
                    onClick={() => setTab(i)}
                    role="tab"
                    type="button"
                  >
                    {s.id}
                  </button>
                ))}
              </div>
              <span className="n-term-host">alex@nessie</span>
            </div>
            <pre className="n-term-body" key={session.id}>
              <span className="n-term-comment"># {session.note}</span>
              {'\n'}
              {session.lines.map((text, i) => {
                if (i > shownLines) return null
                const isCommand = text.startsWith('$ ')
                const partial = i === shownLines && !still
                const visibleText = partial ? (isCommand ? text.slice(0, typing.chars) : '') : text
                if (partial && !isCommand) return null
                return (
                  <span
                    className={isCommand ? 'n-term-line n-term-cmd' : 'n-term-line n-term-out'}
                    key={`${session.id}-${i}`}
                  >
                    {isCommand ? <><span className="n-term-prompt">$</span>{visibleText.slice(1)}</> : visibleText}
                    {partial && <span className="n-term-cursor" />}
                    {'\n'}
                  </span>
                )
              })}
              {shownLines >= session.lines.length && (
                <span className="n-term-line"><span className="n-term-prompt">$</span> <span className="n-term-cursor" /></span>
              )}
            </pre>
          </div>

          <dl className="n-spec">
            {underTheHood.spec.map((row) => (
              <div className="n-spec-row" key={row.key}>
                <dt>{row.key}</dt>
                <dd>
                  {row.href.startsWith('http')
                    ? <a href={row.href}>{row.value} <FontAwesomeIcon icon={faArrowRight} /></a>
                    : <Link to={row.href}>{row.value} <FontAwesomeIcon icon={faArrowRight} /></Link>}
                  <span>{row.detail}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  )
}
