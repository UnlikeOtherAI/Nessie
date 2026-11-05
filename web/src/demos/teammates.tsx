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
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { fill, useCopy } from '../i18n/catalog'
import { Rich } from '../i18n/rich'
import { Frame, Tile, initials, on, useDemoStep, type DemoProps } from './core'

// The six replays behind "Not bots. Real teammates.", each written as a
// story told from props, so an industry page can replay the same mechanism
// with its own customer, its own order and its own reply.

export type MailCopy = {
  kind: 'mail'
  /** The agent's own address the customer writes to. */
  to: string
  from: string
  ask: string
  /** What the agent is doing while it works, then what it has done. */
  working: string
  checked: string
  agent: string
  subject: string
  reply: string
  chip: string
}

/** A customer writes straight to the agent's own address; it answers itself. */
export function MailDemo({ copy, delay }: DemoProps & { copy: MailCopy }) {
  const words = useCopy('demos').mail
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="green">
      <div className="n-demo-thread">
        <div className={on(step >= 1, 'n-demo-mail')}>
          <div className="n-demo-mail-to">
            <FontAwesomeIcon icon={faEnvelope} /> <Rich text={fill(words.to, { address: copy.to })} />
          </div>
          <div className="n-demo-mail-body">
            <span className="n-demo-face">{initials(copy.from)}</span>
            <span><b>{copy.from}</b>{copy.ask}</span>
          </div>
        </div>
        <div className={on(step >= 2, 'n-demo-working')}>
          <Tile icon={faHandshake} tone="green" />
          {step >= 3 ? copy.checked : copy.working}
          {step >= 3 && <FontAwesomeIcon className="n-demo-ok" icon={faCheck} />}
        </div>
        <div className={on(step >= 3, 'n-demo-mail n-demo-reply')}>
          <div className="n-demo-mail-body">
            <Tile icon={faHandshake} tone="green" />
            <span><b>{fill(words.replyHeading, { agent: copy.agent, subject: copy.subject })}</b>{copy.reply}</span>
          </div>
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faReply} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type HandoffCopy = {
  kind: 'handoff'
  /** Three agents the draft passes through, in order: writes, checks, sends. */
  agents: [string, string, string]
  chip: string
}

/** A draft passes from agent to agent until it is sent. */
export function HandoffDemo({ copy, delay }: DemoProps & { copy: HandoffCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  const holder = Math.min(Math.max(step - 1, 0), 2)
  const agents = [
    { icon: faPenNib, label: copy.agents[0], tone: 'blue' as const },
    { icon: faChartLine, label: copy.agents[1], tone: 'green' as const },
    { icon: faPaperPlane, label: copy.agents[2], tone: 'pink' as const },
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
        <span className={on(step >= 1, 'n-demo-doc')} style={{ left: `${12 + holder * 38}%` }}>
          <FontAwesomeIcon icon={step >= 4 ? faCheck : faEnvelope} />
        </span>
      </div>
      <div className={on(step >= 4, 'n-demo-chip n-demo-chip-center')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type ChannelCopy = {
  kind: 'channel'
  channel: string
  members: string
  person: string
  agent: string
  ask: string
  reply: string
  chip: string
}

/** Mentioned in a channel, the agent picks the job up. */
export function ChannelDemo({ copy, delay }: DemoProps & { copy: ChannelCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="yellow">
      <div className="n-demo-panel n-demo-chat">
        <div className="n-demo-head"><FontAwesomeIcon icon={faHashtag} /> {copy.channel} <em>{copy.members}</em></div>
        <div className={on(step >= 1, 'n-demo-fold')}>
          <div className="n-demo-msg">
            <span className="n-demo-face">{initials(copy.person)}</span>
            <span><b>{copy.person}</b> <span className="n-demo-mention">@{copy.agent}</span> {copy.ask}</span>
          </div>
        </div>
        <div className={on(step >= 2, 'n-demo-fold')}>
          <div className="n-demo-msg">
            <Tile icon={faListCheck} tone="violet" />
            {step >= 3
              ? <span><b>{copy.agent}</b> {copy.reply}</span>
              : <span className="n-demo-typing"><i /><i /><i /></span>}
          </div>
        </div>
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type RepeatCopy = { kind: 'repeat'; when: string; chores: [string, string, string]; chip: string }

/** The recurring chores tick themselves off, every time. */
export function RepeatDemo({ copy, delay }: DemoProps & { copy: RepeatCopy }) {
  const { ref, step } = useDemoStep(6, delay)
  return (
    <Frame demoRef={ref} step={step} tone="pink">
      <div className="n-demo-panel">
        <div className="n-demo-head">
          <span className="n-demo-clock" style={{ transform: `rotate(${step * 60}deg)` }}><FontAwesomeIcon icon={faClock} /></span>
          {copy.when}
        </div>
        {copy.chores.map((chore, i) => (
          <div className={on(step > i, 'n-demo-task')} key={chore}>
            <span className="n-demo-check"><FontAwesomeIcon icon={faCheck} /></span>
            {chore}
          </div>
        ))}
      </div>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type ApprovalCopy = { kind: 'approval'; ask: string; chip: string }

/** Anything consequential waits for a person to press Approve. */
export function ApprovalDemo({ copy, delay }: DemoProps & { copy: ApprovalCopy }) {
  const words = useCopy('demos').approval
  const { ref, step } = useDemoStep(6, delay)
  const approved = step >= 3
  return (
    <Frame demoRef={ref} step={step} tone="green">
      <div className={approved ? 'n-demo-panel n-demo-approval n-demo-approved' : 'n-demo-panel n-demo-approval'}>
        <div className="n-demo-head"><FontAwesomeIcon icon={faShieldHalved} /> {words.waiting}</div>
        <div className="n-demo-ask">{copy.ask}</div>
        <div className="n-demo-buttons">
          <span className={step === 2 ? 'n-demo-btn n-demo-btn-press' : 'n-demo-btn'}>
            {approved ? <><FontAwesomeIcon icon={faCheck} /> {words.approved}</> : words.approve}
          </span>
          {!approved && <span className="n-demo-btn n-demo-btn-ghost">{words.decline}</span>}
        </div>
      </div>
      <svg className={on(step >= 1 && step <= 2, 'n-demo-cursor')} viewBox="0 0 24 24">
        <path d="M3 2.5 L3 19 L7.6 14.8 L10.6 21.4 L13.6 20.1 L10.7 13.6 L17 13.4 Z" />
      </svg>
      <div className={on(step >= 4, 'n-demo-chip')}>
        <FontAwesomeIcon icon={faArrowRight} /> {copy.chip}
      </div>
    </Frame>
  )
}

export type CostCopy = { kind: 'cost'; actions: [[string, number], [string, number], [string, number]]; chip: string }

/** Each action lands in the audit log with what it cost. */
export function CostDemo({ copy, delay }: DemoProps & { copy: CostCopy }) {
  const words = useCopy('demos').cost
  const { ref, step } = useDemoStep(6, delay)
  const shown = Math.min(step, 3)
  const total = copy.actions.slice(0, shown).reduce((sum, [, cost]) => sum + cost, 0)
  return (
    <Frame demoRef={ref} step={step} tone="blue">
      <div className="n-demo-panel">
        <div className="n-demo-head">
          {words.auditLog}
          <b className="n-demo-total" key={total}>€{total.toFixed(2)}</b>
        </div>
        {copy.actions.map(([label, cost], i) => (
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
        <FontAwesomeIcon icon={faCheck} /> {copy.chip}
      </div>
    </Frame>
  )
}
