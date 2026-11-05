import {
  faCheck,
  faEnvelope,
  faGlobe,
  faLock,
  faMagnifyingGlassChart,
  faShieldHalved,
  faTerminal,
  faWater,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'
import { AgentTile, StepIcon, type AgentId } from './chrome'
import { fillStory, useStoryCopy } from './copy-context'

// The richer cards an agent leaves in a conversation — a browser it drives,
// a DeepWater research, an email, approvals, the board and a machine's
// terminal — drawn as they look in the app, at the window's design size.

/** The private browser an agent drives; the page scrolls while it reads. */
export function BrowserCard({ url, title, lines = 6 }: { url: string; title: string; lines?: number }) {
  const { widgets } = useStoryCopy()
  return (
    <div className="n-win-browser n-win-rise">
      <div className="n-win-browser-bar">
        <span className="n-win-browser-dots"><i /><i /><i /></span>
        <span className="n-win-browser-url" key={url}>
          <FontAwesomeIcon icon={faLock} /> {url}
        </span>
        <span className="n-win-browser-live"><FontAwesomeIcon icon={faGlobe} /> {widgets.agentBrowsing}</span>
      </div>
      <div className="n-win-browser-page" key={title}>
        <div className="n-win-browser-scroll">
          <b>{title}</b>
          {Array.from({ length: lines * 2 }, (_, i) => <span className="n-win-skel" key={i} style={{ width: `${62 + ((i * 37) % 36)}%` }} />)}
        </div>
      </div>
    </div>
  )
}

/** A DeepWater research run: its question, how far it got and what it found. */
export function ResearchCard({ question, progress, sources, findings }: {
  question: string
  progress: number
  sources: number
  findings: string[]
}) {
  const done = progress >= 100
  const { research } = useStoryCopy().widgets
  return (
    <div className="n-win-research n-win-rise">
      <div className="n-win-research-head">
        <FontAwesomeIcon icon={faWater} />
        <b>{research.title}</b>
        <span>{fillStory(done ? research.done : research.reading, { sources })}</span>
      </div>
      <p className="n-win-research-q">{question}</p>
      <span className="n-win-progress"><i style={{ transform: `scaleX(${progress / 100})` }} /></span>
      {findings.length > 0 && (
        <ul className="n-win-findings">
          {findings.map((finding) => (
            <li className="n-win-rise" key={finding}>
              <FontAwesomeIcon icon={faMagnifyingGlassChart} /> {finding}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** An email as it reached an agent's own mailbox. */
export function MailCard({ from, address, to, subject, snippet }: {
  from: string
  address: string
  to: string
  subject: string
  snippet: string
}) {
  const { widgets } = useStoryCopy()
  return (
    <div className="n-win-mail n-win-rise">
      <div className="n-win-mail-head">
        <FontAwesomeIcon icon={faEnvelope} />
        <span>{widgets.mailTo} <b>{to}</b></span>
      </div>
      <div className="n-win-mail-from"><b>{from}</b> &lt;{address}&gt;</div>
      <div className="n-win-mail-subject">{subject}</div>
      <p>{snippet}</p>
    </div>
  )
}

export type Draft = { to: string; subject: string }

/** Email drafts waiting for a person; sent once approved. */
export function DraftList({ drafts, sent, aim }: { drafts: Draft[]; sent: boolean; aim?: string }) {
  const { draft: words } = useStoryCopy().widgets
  return (
    <div className="n-win-drafts n-win-rise">
      {drafts.map((draft) => (
        <div className="n-win-draft" key={draft.subject}>
          <FontAwesomeIcon icon={faEnvelope} />
          <span className="n-win-draft-text"><b>{draft.to}</b>{draft.subject}</span>
          <span className={sent ? 'n-win-pill n-win-pill-ok' : 'n-win-pill'}>{sent ? words.sent : words.draft}</span>
        </div>
      ))}
      {!sent && (
        <div className="n-win-actions">
          <span className="n-win-button n-win-button-primary" data-aim={aim}>{drafts.length > 1 ? words.approveAndSendAll : words.approveAndSend}</span>
          <span className="n-win-button">{words.edit}</span>
        </div>
      )}
    </div>
  )
}

/** An approval gate: what is asked, who decides, and the answer once given. */
export function ApprovalCard({ title, detail, approver, approved, aim }: {
  title: string
  detail: string
  approver: string
  approved: boolean
  aim: string
}) {
  const { approval } = useStoryCopy().widgets
  return (
    <div className={approved ? 'n-win-approval n-win-approval-done n-win-rise' : 'n-win-approval n-win-rise'}>
      <div className="n-win-approval-head">
        <FontAwesomeIcon icon={faShieldHalved} />
        <b>{title}</b>
        <span>{fillStory(approved ? approval.approved : approval.waiting, { name: approver })}</span>
      </div>
      <p>{detail}</p>
      {!approved && (
        <div className="n-win-actions">
          <span className="n-win-button n-win-button-primary" data-aim={aim}>{approval.approve}</span>
          <span className="n-win-button">{approval.askForChanges}</span>
        </div>
      )}
    </div>
  )
}

/** A question with two answers; the chosen one stays, pressed. */
export function Choice({ yes, no, chosen, aim }: { yes: string; no: string; chosen: boolean; aim: string }) {
  return (
    <div className="n-win-actions n-win-rise">
      <span className={chosen ? 'n-win-button n-win-button-primary n-win-button-pressed' : 'n-win-button n-win-button-primary'} data-aim={aim}>
        {chosen && <FontAwesomeIcon icon={faCheck} />} {yes}
      </span>
      {!chosen && <span className="n-win-button">{no}</span>}
    </div>
  )
}

export function DayDivider({ label }: { label: string }) {
  return <div className="n-win-day n-win-rise"><span />{label}<span /></div>
}

export type Ticket = { key: string; title: string; column: number; owner?: AgentId }

/** The project's Main Board: tickets sit in the column their state names. */
export function Board({ tickets }: { tickets: Ticket[] }) {
  const { board } = useStoryCopy().widgets
  const columns = [board.columns.todo, board.columns.progress, board.columns.testing, board.columns.done]
  return (
    <div className="n-win-board n-win-rise">
      <div className="n-win-board-name">{fillStory(board.summary, { count: tickets.length, name: board.name })}</div>
      <div className="n-win-board-cols">
        {columns.map((column, c) => (
          <div className="n-win-board-col" key={column}>
            <div className="n-win-board-head">{column}<span>{tickets.filter((t) => t.column === c).length}</span></div>
            {tickets.filter((t) => t.column === c).map((ticket) => (
              <div className="n-win-card n-win-rise" key={`${ticket.key}-${c}`}>
                <span className="n-win-card-top">
                  <span className="n-win-card-key">{ticket.key}</span>
                  {ticket.owner && <AgentTile agent={ticket.owner} />}
                </span>
                <span className="n-win-card-title">{ticket.title}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Ticket rows as the PM posts them after writing them into the board. */
export function TicketList({ tickets }: { tickets: Ticket[] }) {
  const { board } = useStoryCopy().widgets
  return (
    <div className="n-win-tickets">
      {tickets.map((ticket) => (
        <div className="n-win-ticket n-win-rise" key={ticket.key}>
          <span className="n-win-card-key">{ticket.key}</span>
          <span className="n-win-ticket-title">{ticket.title}</span>
          <span className="n-win-pill">{board.ticketPill}</span>
        </div>
      ))}
    </div>
  )
}

/** A terminal session on a paired machine, as the agent sees it. */
export function Terminal({ machine, lines, current }: { machine: string; lines: string[]; current: number }) {
  return (
    <div className="n-win-term n-win-rise">
      <div className="n-win-term-head"><FontAwesomeIcon icon={faTerminal} /> {machine}</div>
      {lines.map((line, i) => i <= current && (
        <div className={i < current ? 'n-win-term-line n-win-term-done' : 'n-win-term-line'} key={line}>
          <StepIcon done={i < current} /> {line}
        </div>
      ))}
    </div>
  )
}

/** A row of labelled findings, each with a severity pill. */
export function Findings({ items }: { items: { level: 'high' | 'medium' | 'low'; text: string }[] }) {
  const { severity } = useStoryCopy().widgets
  return (
    <div className="n-win-report">
      {items.map((item) => (
        <div className="n-win-report-row n-win-rise" key={item.text}>
          <span className={`n-win-sev n-win-sev-${item.level}`}>{severity[item.level]}</span>
          {item.text}
        </div>
      ))}
    </div>
  )
}

/** A small key–value analysis card, as the sales agent writes it up. */
export function Analysis({ rows, children }: { rows: [string, ReactNode][]; children?: ReactNode }) {
  return (
    <div className="n-win-analysis n-win-rise">
      {rows.map(([label, value]) => (
        <div className="n-win-analysis-row" key={label}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
      {children}
    </div>
  )
}
