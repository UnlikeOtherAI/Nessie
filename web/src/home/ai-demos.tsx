import {
  faArrowRight,
  faCheck,
  faClock,
  faEnvelope,
  faHandshake,
  faHashtag,
  faListCheck,
  faPaperPlane,
  faPenNib,
  faChartLine,
  faReply,
  faShieldHalved,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useRef, useState, type ReactNode } from 'react'

// Six small replays for "Not bots. Real teammates.", one per card, each in
// the 16:9 box the coloured art used to fill. They step slowly while on
// screen; a reader who prefers reduced motion sees each one finished.

export type DemoId = 'mail' | 'handoff' | 'channel' | 'repeat' | 'approval' | 'cost'

const stepMs = 1400

function useDemoStep(count: number, delay = 0) {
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
    // The finished picture holds longest, so it can be read.
    // The first step waits a little longer per card, so the six do not
    // move in lockstep.
    const ms = step === count - 1 ? stepMs * 2.6 : step === 0 ? stepMs + delay : stepMs
    const timer = window.setTimeout(() => setStep((current) => (current + 1) % count), ms)
    return () => window.clearTimeout(timer)
  }, [count, delay, step, still, visible])

  return { ref, step }
}

type DemoProps = { delay: number }

const on = (shown: boolean, base: string) => (shown ? `${base} n-demo-on` : base)

function Tile({ icon, tone }: { icon: IconDefinition; tone: string }) {
  return <span className={`n-demo-tile n-demo-${tone}`}><FontAwesomeIcon icon={icon} /></span>
}

function Frame({ tone, step, children, demoRef }: {
  tone: string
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

/**
 * A customer writes straight to the agent's own address; it checks the order
 * and answers itself — nobody forwarded anything.
 */
function MailDemo({ delay }: DemoProps) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="green">
      <div className="n-demo-thread">
        <div className={on(step >= 1, 'n-demo-mail')}>
          <div className="n-demo-mail-to">
            <FontAwesomeIcon icon={faEnvelope} /> To <b>finn@unlikeotherai.com</b>
          </div>
          <div className="n-demo-mail-body">
            <span className="n-demo-face">HB</span>
            <span><b>Hannah Becker</b>Can we move Friday’s delivery to 10:00?</span>
          </div>
        </div>
        <div className={on(step >= 2, 'n-demo-working')}>
          <Tile icon={faHandshake} tone="green" />
          {step >= 3 ? 'Checked the order and the free slots' : 'Finn is checking order #4821…'}
          {step >= 3 && <FontAwesomeIcon className="n-demo-ok" icon={faCheck} />}
        </div>
        <div className={on(step >= 3, 'n-demo-mail n-demo-reply')}>
          <div className="n-demo-mail-body">
            <Tile icon={faHandshake} tone="green" />
            <span><b>Finn · Re: Friday’s delivery</b>Done — it arrives Friday at 10:00.</span>
          </div>
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faReply} /> Answered in 2 minutes
      </div>
    </Frame>
  )
}

/** A draft passes from agent to agent until it is sent. */
function HandoffDemo({ delay }: DemoProps) {
  const { ref, step } = useDemoStep(6, delay)
  const holder = Math.min(Math.max(step - 1, 0), 2)
  const agents = [
    { icon: faPenNib, label: 'Writes', tone: 'blue' },
    { icon: faChartLine, label: 'Checks', tone: 'green' },
    { icon: faPaperPlane, label: 'Sends', tone: 'pink' },
  ]
  return (
    <Frame demoRef={ref} step={step} tone="blue">
      <div className="n-demo-chain">
        <span className="n-demo-track" />
        {agents.map((agent, i) => (
          <span className={on(step >= 1 && holder === i, 'n-demo-agent')} key={agent.label}>
            <Tile icon={agent.icon} tone={agent.tone} />
            {agent.label}
          </span>
        ))}
        <span
          className={on(step >= 1, 'n-demo-doc')}
          style={{ left: `${12 + holder * 38}%` }}
        >
          <FontAwesomeIcon icon={step >= 4 ? faCheck : faEnvelope} />
        </span>
      </div>
      <div className={on(step >= 4, 'n-demo-chip n-demo-chip-center')}>
        <FontAwesomeIcon icon={faCheck} /> Drafted, checked and sent · one thread
      </div>
    </Frame>
  )
}

/** Mentioned in a channel, the agent picks the job up. */
function ChannelDemo({ delay }: DemoProps) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="yellow">
      <div className="n-demo-panel n-demo-chat">
        <div className="n-demo-head"><FontAwesomeIcon icon={faHashtag} /> support <em>6 people · 1 agent</em></div>
        <div className={on(step >= 1, 'n-demo-fold')}>
          <div className="n-demo-msg">
            <span className="n-demo-face">TN</span>
            <span><b>Tomas</b> <span className="n-demo-mention">@Triage</span> can you take #4821?</span>
          </div>
        </div>
        <div className={on(step >= 2, 'n-demo-fold')}>
          <div className="n-demo-msg">
            <Tile icon={faListCheck} tone="violet" />
            {step >= 3
              ? <span><b>Triage</b> On it. Refund is ready for approval.</span>
              : <span className="n-demo-typing"><i /><i /><i /></span>}
          </div>
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> Picked up in 40 seconds
      </div>
    </Frame>
  )
}

/** The weekly chores tick themselves off, every week. */
function RepeatDemo({ delay }: DemoProps) {
  const { ref, step } = useDemoStep(6, delay)
  const chores = ['Weekly report to #leadership', 'Chase unpaid invoices', 'Update the roadmap doc']
  return (
    <Frame demoRef={ref} step={step} tone="pink">
      <div className="n-demo-panel">
        <div className="n-demo-head">
          <span className="n-demo-clock" style={{ transform: `rotate(${step * 60}deg)` }}><FontAwesomeIcon icon={faClock} /></span>
          Every Monday · 08:00
        </div>
        {chores.map((chore, i) => (
          <div className={on(step > i, 'n-demo-task')} key={chore}>
            <span className="n-demo-check"><FontAwesomeIcon icon={faCheck} /></span>
            {chore}
          </div>
        ))}
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> Done for week 38 · next run in 7 days
      </div>
    </Frame>
  )
}

/** Anything consequential waits for a person to press Approve. */
function ApprovalDemo({ delay }: DemoProps) {
  const { ref, step } = useDemoStep(6, delay)
  const approved = step >= 3
  return (
    <Frame demoRef={ref} step={step} tone="green">
      <div className={approved ? 'n-demo-panel n-demo-approval n-demo-approved' : 'n-demo-panel n-demo-approval'}>
        <div className="n-demo-head"><FontAwesomeIcon icon={faShieldHalved} /> Waiting for your approval</div>
        <div className="n-demo-ask">Refund €39.00 to order #4821</div>
        <div className="n-demo-buttons">
          <span className={step === 2 ? 'n-demo-btn n-demo-btn-press' : 'n-demo-btn'}>
            {approved ? <><FontAwesomeIcon icon={faCheck} /> Approved</> : 'Approve'}
          </span>
          {!approved && <span className="n-demo-btn n-demo-btn-ghost">Decline</span>}
        </div>
      </div>
      <svg className={on(step >= 1 && step <= 2, 'n-demo-cursor')} viewBox="0 0 24 24">
        <path d="M3 2.5 L3 19 L7.6 14.8 L10.6 21.4 L13.6 20.1 L10.7 13.6 L17 13.4 Z" />
      </svg>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faArrowRight} /> Approved by Alena · refund sent
      </div>
    </Frame>
  )
}

/** Each action lands in the audit log with what it cost. */
function CostDemo({ delay }: DemoProps) {
  const { ref, step } = useDemoStep(6, delay)
  const actions: [string, number][] = [['Read 3 emails', 0.01], ['Drafted a reply', 0.03], ['Updated the CRM', 0.01]]
  const shown = Math.min(step, 3)
  const total = actions.slice(0, shown).reduce((sum, [, cost]) => sum + cost, 0)
  return (
    <Frame demoRef={ref} step={step} tone="blue">
      <div className="n-demo-panel">
        <div className="n-demo-head">
          Audit log
          <b className="n-demo-total" key={total}>€{total.toFixed(2)}</b>
        </div>
        {actions.map(([label, cost], i) => (
          <div className={on(shown > i, 'n-demo-fold')} key={label}>
            <div className="n-demo-log">
              <span className="n-demo-time">10:1{4 + i}</span>
              {label}
              <span className="n-demo-cost">€{cost.toFixed(2)}</span>
            </div>
          </div>
        ))}
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> Every action audited · every token counted
      </div>
    </Frame>
  )
}

const demos: Record<DemoId, (props: DemoProps) => ReactNode> = {
  approval: ApprovalDemo,
  channel: ChannelDemo,
  cost: CostDemo,
  handoff: HandoffDemo,
  mail: MailDemo,
  repeat: RepeatDemo,
}

export function AiDemo({ id, index }: { id: DemoId; index: number }) {
  const Demo = demos[id]
  return <Demo delay={index * 450} />
}
