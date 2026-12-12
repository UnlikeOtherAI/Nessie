import {
  faBoxesStacked,
  faCalendarCheck,
  faCheck,
  faComment,
  faGlobe,
  faLanguage,
  faMagnifyingGlass,
  faPaperPlane,
  faReply,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Frame, Tile, initials, on, useDemoStep, type DemoProps } from './core'

// Replays of the work an agent does on its own in a business: watching a
// source for new work, noticing stock that will run out, telling a list of
// customers something in their own languages, taking a booking, and keeping
// up with a social account. Every word comes from the page that shows it.

export type WatchCopy = {
  kind: 'watch'
  /** Where it looks, as a short source name shown in the browser bar. */
  source: string
  /** What it is looking for. */
  query: string
  /** Three things it found, in the order they appear. */
  found: [string, string, string]
  chip: string
}

/** A browser of its own, reading a source overnight and listing what it found. */
export function WatchDemo({ copy, delay }: DemoProps & { copy: WatchCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="blue">
      <div className="n-demo-panel">
        <div className="n-demo-head">
          <FontAwesomeIcon icon={faGlobe} /> {copy.source}
          <em><FontAwesomeIcon icon={faMagnifyingGlass} /> {copy.query}</em>
        </div>
        {copy.found.map((item, i) => (
          <div className={on(step > i, 'n-demo-fold')} key={item}>
            <div className="n-demo-task n-demo-on">
              <span className="n-demo-check"><FontAwesomeIcon icon={faCheck} /></span>
              {item}
            </div>
          </div>
        ))}
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type StockCopy = {
  kind: 'stock'
  system: string
  /** Three lines of stock; `level` is how full the bar starts, 0–1. */
  items: [{ label: string; level: number }, { label: string; level: number }, { label: string; level: number }]
  /** The question it asks a person once the stock is low. */
  ask: string
  chip: string
}

/** Stock drains while it watches; it asks before the shelf is empty. */
export function StockDemo({ copy, delay }: DemoProps & { copy: StockCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  const drain = Math.min(step, 3) / 3
  return (
    <Frame demoRef={ref} step={step} tone="yellow">
      <div className="n-demo-panel">
        <div className="n-demo-head"><FontAwesomeIcon icon={faBoxesStacked} /> {copy.system}</div>
        {copy.items.map((item) => {
          const level = Math.max(0.06, item.level - drain * item.level * 0.85)
          return (
            <div className="n-demo-stock" key={item.label}>
              <span>{item.label}</span>
              <span className="n-demo-bar"><i className={level < 0.3 ? 'n-demo-bar-low' : undefined} style={{ transform: `scaleX(${level})` }} /></span>
            </div>
          )
        })}
        <div className={on(step >= 3, 'n-demo-fold')}>
          <div className="n-demo-msg n-demo-stock-ask">
            <Tile icon={faTriangleExclamation} tone="yellow" />
            <span>{copy.ask}</span>
          </div>
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type BroadcastCopy = {
  kind: 'broadcast'
  /** The channel the message goes out on: WhatsApp, text message, email. */
  channel: string
  message: string
  /** The languages the same message leaves in, one per customer. */
  languages: [string, string, string]
  chip: string
}

/** One message, written once, leaves in each customer's own language. */
export function BroadcastDemo({ copy, delay }: DemoProps & { copy: BroadcastCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="green">
      <div className="n-demo-panel">
        <div className="n-demo-head"><FontAwesomeIcon icon={faPaperPlane} /> {copy.channel}</div>
        <div className="n-demo-ask">{copy.message}</div>
        <div className="n-demo-langs">
          {copy.languages.map((language, i) => (
            <span className={on(step > i, 'n-demo-lang')} key={language}>
              <FontAwesomeIcon icon={faLanguage} /> {language}
            </span>
          ))}
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type BookingCopy = {
  kind: 'booking'
  from: string
  ask: string
  /** Four slots it offers; the third is the one taken. */
  slots: [string, string, string, string]
  chip: string
}

/** A request arrives; the free slots show; one is booked. */
export function BookingDemo({ copy, delay }: DemoProps & { copy: BookingCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="violet">
      <div className="n-demo-panel n-demo-chat">
        <div className={on(step >= 1, 'n-demo-fold')}>
          <div className="n-demo-msg">
            <span className="n-demo-face">{initials(copy.from)}</span>
            <span><b>{copy.from}</b> {copy.ask}</span>
          </div>
        </div>
        <div className={on(step >= 2, 'n-demo-fold')}>
          <div className="n-demo-slots">
            {copy.slots.map((slot, i) => (
              <span className={step >= 3 && i === 2 ? 'n-demo-slot n-demo-slot-booked' : 'n-demo-slot'} key={slot}>
                {step >= 3 && i === 2 && <FontAwesomeIcon icon={faCalendarCheck} />} {slot}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type SocialCopy = {
  kind: 'social'
  network: string
  post: string
  person: string
  comment: string
  reply: string
  chip: string
}

/** A post goes out; a comment comes in; the agent answers it in your voice. */
export function SocialDemo({ copy, delay }: DemoProps & { copy: SocialCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="pink">
      <div className="n-demo-panel n-demo-chat">
        <div className="n-demo-head"><FontAwesomeIcon icon={faGlobe} /> {copy.network}</div>
        <div className={on(step >= 1, 'n-demo-fold')}>
          <div className="n-demo-msg n-demo-post">
            <Tile icon={faPaperPlane} tone="pink" />
            <span>{copy.post}</span>
          </div>
        </div>
        <div className={on(step >= 2, 'n-demo-fold')}>
          <div className="n-demo-msg">
            <span className="n-demo-face">{initials(copy.person)}</span>
            <span><FontAwesomeIcon icon={faComment} /> <b>{copy.person}</b> {copy.comment}</span>
          </div>
        </div>
        <div className={on(step >= 3, 'n-demo-fold')}>
          <div className="n-demo-msg">
            <Tile icon={faReply} tone="pink" />
            <span>{copy.reply}</span>
          </div>
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}
