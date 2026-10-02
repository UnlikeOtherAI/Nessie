import { useEffect, useRef, useState } from 'react'
import { love } from './content'

// "What your people get back.": a hand-drawn bust with what it gains drawn
// around it — time, focus, ideas and clients. The lines draw themselves in
// once, then everything moves only a little: the person breathes and blinks,
// the clock runs, the bulb glows. The four gains take turns being pointed out.

const turnMs = 3600
// Which doodle belongs to which fact, by the fact's headline.
const doodleFor: Record<string, string> = { Clients: 'clients', Focus: 'focus', Ideas: 'ideas', Time: 'time' }

export function PeopleBack() {
  const [active, setActive] = useState(0)
  const [seen, setSeen] = useState(false)
  const [visible, setVisible] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = root.current
    if (!element) return undefined
    const observer = new IntersectionObserver(([entry]) => {
      const on = Boolean(entry?.isIntersecting)
      setVisible(on)
      if (on) setSeen(true)
    }, { threshold: 0.3 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
    const timer = window.setTimeout(() => setActive((i) => (i + 1) % love.facts.length), turnMs)
    return () => window.clearTimeout(timer)
  }, [active, visible])

  const activeDoodle = doodleFor[love.facts[active]?.value ?? ''] ?? ''
  // Time and Focus on the left; Ideas (above the head) and Clients on the right.
  const left = [love.facts[0], love.facts[1]]
  const right = [love.facts[3], love.facts[2]]

  const fact = (item: (typeof love.facts)[number] | undefined) => item && (
    <button
      className={item.value === love.facts[active]?.value ? 'n-pb-fact n-pb-fact-on' : 'n-pb-fact'}
      key={item.value}
      onMouseEnter={() => setActive(love.facts.indexOf(item))}
      onFocus={() => setActive(love.facts.indexOf(item))}
      type="button"
    >
      <strong><span className={`n-pb-mark n-pb-mark-${doodleFor[item.value]}`} />{item.value}</strong>
      <span>{item.label}</span>
    </button>
  )

  return (
    <section className="n-section n-pb" id="people">
      <div className="n-container">
        <h2 className="n-h2 n-center">{love.title}</h2>
        <div className={seen ? 'n-pb-grid n-pb-seen' : 'n-pb-grid'} ref={root}>
          <div className="n-pb-side">{left.map(fact)}</div>
          <Bust active={activeDoodle} />
          <div className="n-pb-side n-pb-side-right">{right.map(fact)}</div>
        </div>
        <p className="n-rating n-placeholder">{love.ratingPlaceholder}</p>
      </div>
    </section>
  )
}

function Bust({ active }: { active: string }) {
  const doodle = (id: string) => (active === id ? 'n-pb-doodle n-pb-doodle-on' : 'n-pb-doodle')
  return (
    <svg aria-hidden="true" className="n-pb-art" viewBox="0 0 400 360">
      <defs>
        <RoughFilter id="n-pb-rough" />
      </defs>

      <g filter="url(#n-pb-rough)">
        {/* Marker blob behind the head */}
        <path className="n-pb-blob" d="M120 150 C 120 80, 200 60, 262 92 C 318 120, 300 214, 250 236 C 196 260, 120 222, 120 150 Z" />

        <PersonPaths />

        {/* Time: a clock that runs, two hours handed back */}
        <g className={doodle('time')}>
          <circle className="n-pb-glow n-pb-glow-time" cx="78" cy="96" r="34" />
          <circle className="n-pb-paper n-pb-ink n-pb-draw" cx="78" cy="96" r="25" />
          <path className="n-pb-ink n-pb-hand n-pb-hand-hour" d="M78 96 L78 82" />
          <path className="n-pb-ink n-pb-hand n-pb-hand-minute" d="M78 96 L92 96" />
          <text className="n-pb-note" x="56" y="146">+2h</text>
        </g>

        {/* Ideas: a bulb above the head that glows */}
        <g className={doodle('ideas')}>
          <circle className="n-pb-glow n-pb-glow-ideas" cx="318" cy="70" r="36" />
          <path className="n-pb-paper n-pb-ink n-pb-draw" d="M318 42 C 336 42, 346 56, 342 72 C 340 82, 330 86, 328 96 L308 96 C 306 86, 296 82, 294 72 C 290 56, 300 42, 318 42 Z" />
          <path className="n-pb-ink n-pb-thin" d="M309 102 L327 102 M311 108 L325 108 M312 84 Q 318 74 324 84" />
          <path className="n-pb-ink n-pb-rays" d="M318 24 L318 32 M350 36 L344 42 M362 68 L354 68 M286 36 L292 42 M274 68 L282 68" />
        </g>

        {/* Focus: rings with an arrow in the middle */}
        <g className={doodle('focus')}>
          <circle className="n-pb-glow n-pb-glow-focus" cx="70" cy="256" r="34" />
          <circle className="n-pb-paper n-pb-ink n-pb-draw" cx="70" cy="256" r="25" />
          <circle className="n-pb-ink n-pb-ring" cx="70" cy="256" r="15" />
          <circle className="n-pb-bull" cx="70" cy="256" r="5" />
          <path className="n-pb-ink n-pb-arrow" d="M114 212 L74 252 M114 212 L104 214 M114 212 L112 222" />
        </g>

        {/* Clients: two people and a heart between them */}
        <g className={doodle('clients')}>
          <circle className="n-pb-glow n-pb-glow-clients" cx="330" cy="262" r="36" />
          <circle className="n-pb-paper n-pb-ink n-pb-draw" cx="314" cy="256" r="9" />
          <path className="n-pb-ink n-pb-draw" d="M298 290 C 300 274, 328 274, 330 290" />
          <circle className="n-pb-paper n-pb-ink n-pb-draw" cx="346" cy="256" r="9" />
          <path className="n-pb-ink n-pb-draw" d="M330 290 C 332 274, 360 274, 362 290" />
          <path className="n-pb-heart" d="M330 236 C 330 232, 324 228, 321 232 C 318 236, 322 240, 330 246 C 338 240, 342 236, 339 232 C 336 228, 330 232, 330 236 Z" />
        </g>
      </g>
    </svg>
  )
}

/** A little wobble on every line, so it reads as drawn by hand. */
export function RoughFilter({ id }: { id: string }) {
  return (
    <filter height="130%" id={id} width="130%" x="-15%" y="-15%">
      <feTurbulence baseFrequency="0.035" numOctaves="2" result="noise" seed="4" type="fractalNoise" />
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.2" />
    </filter>
  )
}

/**
 * The hand-drawn person, shared by this section and the assistant's call.
 * Drawn in the 400×360 space of the bust; while `talking`, the mouth moves.
 */
export function PersonPaths({ talking = false }: { talking?: boolean }) {
  return (
    <g className="n-pb-person">
      <path className="n-pb-ink n-pb-draw" d="M86 352 C 96 284, 146 262, 200 262 C 254 262, 304 284, 314 352" />
      <path className="n-pb-ink n-pb-draw" d="M182 226 L180 262 M218 226 L220 262" />
      <path className="n-pb-ink n-pb-draw" d="M174 268 L200 298 L226 268" />
      <path className="n-pb-skin n-pb-ink n-pb-draw" d="M200 110 C 232 110, 252 136, 252 170 C 252 206, 230 232, 200 232 C 170 232, 148 206, 148 170 C 148 136, 168 110, 200 110 Z" />
      <path className="n-pb-hair" d="M148 164 C 142 120, 174 98, 204 102 C 238 104, 258 128, 252 164 C 242 140, 222 132, 200 136 C 178 138, 158 148, 148 164 Z" />
      <path className="n-pb-ink n-pb-draw" d="M149 168 C 138 166, 136 188, 151 190 M251 168 C 262 166, 264 188, 249 190" />
      <path className="n-pb-ink n-pb-thin" d="M173 158 Q 182 153 191 158 M209 158 Q 218 153 227 158" />
      <g className="n-pb-eyes">
        <circle cx="182" cy="172" r="3.4" />
        <circle cx="218" cy="172" r="3.4" />
      </g>
      <path className="n-pb-ink n-pb-thin" d="M200 176 Q 195 190 203 192" />
      {talking
        ? <ellipse className="n-pb-mouth" cx="200" cy="205" rx="8" ry="5" />
        : <path className="n-pb-ink n-pb-smile" d="M185 202 Q 200 213 215 202" />}
      <circle className="n-pb-cheek" cx="170" cy="194" r="7" />
      <circle className="n-pb-cheek" cx="230" cy="194" r="7" />
    </g>
  )
}
