import { faCheck, faMicrophone, faPhone } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useAssistantCopy } from './content'
import { PersonPaths, RoughFilter } from './people-back'

// "Everyone gets an assistant": a call from the car, transcribed as it is
// spoken; each thing asked flies across to the card that does it, and the
// card shows the work done. Plays while on screen, then hangs up and starts
// again.

type Phase = 'ring' | 'talk' | 'fly' | 'land' | 'end'

const ringMs = 1600
const charMs = 34
const pauseMs = 350
const flyMs = 1150
// The card lights up a moment before the chip finishes fading into it.
const landMs = 900
const settleMs = 450
const endMs = 4800

type Script = ReturnType<typeof useAssistantCopy>['script']

function useCall(visible: boolean, lines: Script) {
  const [state, setState] = useState({ phase: 'ring' as Phase, line: 0, chars: 0, done: 0 })
  const [seconds, setSeconds] = useState(0)
  const [still, setStill] = useState(false)

  useEffect(() => {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setStill(true)
    setState({ chars: 0, done: lines.length, line: lines.length - 1, phase: 'end' })
    setSeconds(42)
  }, [lines.length])

  useEffect(() => {
    if (still || !visible) return undefined
    const { chars, line, phase } = state
    const text = lines[line]?.say ?? ''
    let timer = 0
    if (phase === 'ring') {
      timer = window.setTimeout(() => setState({ chars: 0, done: 0, line: 0, phase: 'talk' }), ringMs)
    } else if (phase === 'talk') {
      timer = chars < text.length
        ? window.setTimeout(() => setState((s) => ({ ...s, chars: s.chars + 1 })), charMs)
        : window.setTimeout(() => setState((s) => ({ ...s, phase: 'fly' })), pauseMs)
    } else if (phase === 'fly') {
      timer = window.setTimeout(() => setState((s) => ({ ...s, done: s.done + 1, phase: 'land' })), landMs)
    } else if (phase === 'land') {
      timer = window.setTimeout(() => setState((s) => (
        s.line + 1 < lines.length ? { ...s, chars: 0, line: s.line + 1, phase: 'talk' } : { ...s, phase: 'end' }
      )), settleMs)
    } else {
      timer = window.setTimeout(() => {
        setSeconds(0)
        setState({ chars: 0, done: 0, line: 0, phase: 'ring' })
      }, endMs)
    }
    return () => window.clearTimeout(timer)
  }, [lines, state, still, visible])

  // The call clock runs while connected.
  useEffect(() => {
    if (still || !visible || state.phase === 'ring' || state.phase === 'end') return undefined
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => window.clearInterval(timer)
  }, [state.phase, still, visible])

  return { ...state, seconds, still }
}

export function Assistant() {
  const [visible, setVisible] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const paTile = useRef<HTMLSpanElement>(null)
  const resultRefs = useRef<(HTMLParagraphElement | null)[]>([])
  const flyer = useRef<HTMLSpanElement>(null)
  const assistant = useAssistantCopy()
  const state = useCall(visible, assistant.script)

  useEffect(() => {
    const element = root.current
    if (!element) return undefined
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      threshold: 0.35,
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Once a task has been said, it flies out of the Personal Assistant, along
  // a gentle arc, to the spot in its card where the result appears.
  useLayoutEffect(() => {
    const chip = flyer.current
    const frame = root.current?.getBoundingClientRect()
    const from = paTile.current?.getBoundingClientRect()
    const to = resultRefs.current[state.line]?.getBoundingClientRect()
    if (state.phase !== 'fly' || !chip || !frame || !from || !to) return
    const start = { x: from.left - frame.left + from.width / 2 - 40, y: from.top - frame.top + from.height / 2 - 14 }
    const end = { x: to.left - frame.left, y: to.top - frame.top }
    const lift = Math.min(120, Math.abs(end.x - start.x) * 0.25 + 40)
    const control = { x: (start.x + end.x) / 2, y: Math.min(start.y, end.y) - lift }
    const point = (t: number) => ({
      x: (1 - t) ** 2 * start.x + 2 * (1 - t) * t * control.x + t ** 2 * end.x,
      y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * control.y + t ** 2 * end.y,
    })
    const frames = Array.from({ length: 13 }, (_, i) => {
      const t = i / 12
      const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
      const p = point(eased)
      return {
        offset: t,
        opacity: t < 0.08 ? t / 0.08 : t > 0.82 ? Math.max(0, (1 - t) / 0.18) : 1,
        transform: `translate(${p.x}px, ${p.y}px) scale(${t < 0.08 ? 0.8 + t * 2.5 : 1})`,
      }
    })
    chip.animate(frames, { duration: flyMs, fill: 'forwards' })
  }, [state.line, state.phase])

  const minutes = Math.floor(state.seconds / 60)
  const clock = `${minutes}:${String(state.seconds % 60).padStart(2, '0')}`
  const connected = state.phase !== 'ring'
  const ended = state.phase === 'end' && !state.still

  return (
    <section className="n-section n-assistant" id="assistant">
      <div className="n-container">
        <p className="n-kicker">{assistant.kicker}</p>
        <h2 className="n-h2">{assistant.title}</h2>
        <p className="n-lede">{assistant.text}</p>
        <div className="n-assistant-grid" ref={root}>
          <article className="n-call">
            <div aria-hidden="true" className="n-call-live">
              {/* Two ends of one line: you, on the phone, and your Personal Assistant. */}
              <div className="n-call-line">
                <figure className="n-call-end n-call-you">
                  <CallSketch ringing={!connected} talking={state.phase === 'talk'} />
                  <figcaption>{assistant.call.you}</figcaption>
                </figure>
                <div className={connected && !ended ? 'n-call-link n-call-link-on' : 'n-call-link'}>
                  <span className="n-call-status">
                    <FontAwesomeIcon icon={faPhone} />
                    {ended ? assistant.call.ended : connected ? clock : assistant.call.calling}
                  </span>
                  <span className="n-call-wire"><i /><i /><i /></span>
                  <span className={connected && !ended ? 'n-call-wave n-call-wave-on' : 'n-call-wave'}>
                    {Array.from({ length: 7 }, (_, i) => <i key={i} />)}
                  </span>
                </div>
                <figure className="n-call-end n-call-pa">
                  <span
                    className={[
                      'n-call-pa-tile',
                      connected ? '' : 'n-call-pa-ringing',
                      state.phase === 'fly' ? 'n-call-pa-sending' : '',
                    ].join(' ')}
                    ref={paTile}
                  >
                    <img alt="" src="/nessie-mark.svg" />
                  </span>
                  <figcaption>{assistant.call.assistant}</figcaption>
                </figure>
              </div>
              <div className="n-call-transcript">
                {assistant.script.map((line, i) => {
                  const spoken = i < state.line || (i === state.line && state.phase !== 'talk') || state.still
                  const speaking = i === state.line && state.phase === 'talk'
                  if (!spoken && !speaking) return null
                  return (
                    <p className={i < state.done ? 'n-call-said n-call-said-done' : 'n-call-said'} key={line.say}>
                      <FontAwesomeIcon icon={i < state.done ? faCheck : faMicrophone} />
                      <span>
                        “{speaking ? line.say.slice(0, state.chars) : line.say}
                        {speaking ? <i className="n-call-caret" /> : '”'}
                      </span>
                    </p>
                  )
                })}
              </div>
              <span className="n-call-flyer" ref={flyer}>
                <FontAwesomeIcon icon={faCheck} /> {assistant.script[state.line]?.chip}
              </span>
            </div>
          </article>
          <div className="n-assistant-cards">
            {assistant.cards.map((card, i) => {
              const done = i < state.done
              return (
                <article className={done ? 'n-assistant-card n-assistant-card-done' : 'n-assistant-card'} key={card.title}>
                  <h3>
                    <span className="n-assistant-icon"><FontAwesomeIcon icon={card.icon} /></span>
                    {card.title}
                  </h3>
                  {/* One line at a time: what it does, until the call gives it something to do. */}
                  <div className="n-assistant-line">
                    <p className="n-assistant-text">{card.text}</p>
                    <p aria-hidden="true" className="n-assistant-result" ref={(el) => { resultRefs.current[i] = el }}>
                      <FontAwesomeIcon icon={faCheck} />
                      <span>{assistant.script[i]?.result}</span>
                      {i === 2 && <span className="n-assistant-approve">{assistant.call.approve}</span>}
                    </p>
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * The person from "What your people get back", on the phone: an earbud in,
 * and while they speak the mouth moves and sound lines leave it.
 */
function CallSketch({ talking, ringing }: { talking: boolean; ringing: boolean }) {
  const filter = useId().replace(/:/g, '')
  return (
    <svg className="n-call-sketch n-pb-seen" viewBox="96 70 232 236">
      <defs>
        <RoughFilter id={filter} />
      </defs>
      <g filter={`url(#${filter})`}>
        <path className="n-pb-blob" d="M120 150 C 120 80, 200 60, 262 92 C 318 120, 300 214, 250 236 C 196 260, 120 222, 120 150 Z" />
        <PersonPaths talking={talking} />
        {/* The arm comes up from the shoulder; the hand holds the phone to the ear. */}
        <path className="n-pb-skin n-pb-ink" d="M304 306 C 300 268, 292 236, 280 214 L 256 218 C 262 246, 266 278, 266 306 Z" />
        <rect className="n-call-phone-body" height="44" rx="6" transform="rotate(14 262 172)" width="20" x="252" y="150" />
        <path className="n-call-phone-screen" d="M258 158 L 266 160" transform="rotate(14 262 172)" />
        <path className="n-pb-skin n-pb-ink" d="M250 206 C 246 192, 252 178, 264 178 C 278 178, 284 192, 282 206 C 280 218, 270 224, 262 222 C 254 220, 252 214, 250 206 Z" />
        <path className="n-pb-ink n-pb-thin" d="M256 190 Q 262 188 268 191 M255 198 Q 262 196 270 199" />
        <g className={talking ? 'n-call-sound n-call-sound-on' : 'n-call-sound'}>
          <path className="n-pb-ink n-pb-thin" d="M176 197 Q 168 206 176 215" />
          <path className="n-pb-ink n-pb-thin" d="M166 191 Q 154 206 166 221" />
        </g>
        {ringing && (
          <g className="n-call-ringing">
            <path className="n-pb-ink n-pb-thin" d="M290 150 Q 300 160 292 172 M300 140 Q 316 158 302 180" />
          </g>
        )}
      </g>
    </svg>
  )
}
