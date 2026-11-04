import {
  faBell,
  faBolt,
  faBook,
  faCheck,
  faChevronLeft,
  faChevronRight,
  faClock,
  faCommentDots,
  faEnvelope,
  faFolder,
  faGear,
  faFlask,
  faHandshake,
  faHashtag,
  faListCheck,
  faLock,
  faMagnifyingGlass,
  faMessage,
  faPaperclip,
  faPaperPlane,
  faPlus,
  faScaleBalanced,
  faStar,
  faTableColumns,
  faUser,
  faVial,
  faWandMagicSparkles,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Fragment, useLayoutEffect, useState, type ReactNode } from 'react'
import { fillStory, useStoryCopy } from './copy-context'
import type { StoryTab } from './copy'
import type { Frame, Timeline } from './engine'

// The Nessie window every scene draws into, in the app's Blckwhte theme:
// title bar, section rail, sidebar, the main pane, the ping and the cursor.
// Scenes describe what is in it; this file only knows how it looks.

export const agents = {
  assistant: { icon: faWandMagicSparkles, tone: 'violet' },
  compliance: { icon: faScaleBalanced, tone: 'blue' },
  cto: { icon: faBolt, tone: 'yellow' },
  pm: { icon: faListCheck, tone: 'blue' },
  researcher: { icon: faFlask, tone: 'pink' },
  sales: { icon: faHandshake, tone: 'green' },
  tester: { icon: faVial, tone: 'green' },
} satisfies Record<string, { icon: IconDefinition; tone: string }>

export type AgentId = keyof typeof agents

export const people = {
  alex: { initials: 'AM', name: 'Alex Morgan' },
} satisfies Record<string, { initials: string; name: string }>

export type PersonId = keyof typeof people

export function AgentTile({ agent, large = false, ping = false }: { agent: AgentId; large?: boolean; ping?: boolean }) {
  const { icon, tone } = agents[agent]
  return (
    <span className={['n-win-agent', `n-win-tone-${tone}`, large ? 'n-win-agent-lg' : '', ping ? 'n-win-pinging' : ''].join(' ')}>
      <FontAwesomeIcon icon={icon} />
    </span>
  )
}

export function Avatar({ person, large = false }: { person: PersonId; large?: boolean }) {
  return <span className={large ? 'n-win-avatar n-win-avatar-lg' : 'n-win-avatar'}>{people[person].initials}</span>
}

/** Message text with @mentions drawn as mention chips. */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(@\p{L}+)/u).map((part, i) => (
        part.startsWith('@')
          ? <span className="n-win-mention" key={i}>{part}</span>
          : <Fragment key={i}>{part}</Fragment>
      ))}
    </>
  )
}

type MsgProps = {
  from: { person: PersonId } | { agent: AgentId }
  time: string
  text?: string
  status?: string
  ping?: boolean
  children?: ReactNode
}

export function Msg({ children, from, ping = false, status, text, time }: MsgProps) {
  const isAgent = 'agent' in from
  const { chrome } = useStoryCopy()
  return (
    <div className="n-win-msg n-win-rise">
      {isAgent ? <AgentTile agent={from.agent} large ping={ping} /> : <Avatar large person={from.person} />}
      <div className="n-win-msg-main">
        <div className="n-win-meta">
          <b>{isAgent ? chrome.agentNames[from.agent] : people[from.person].name}</b>
          {isAgent && <span className="n-win-badge">{chrome.agentBadge}</span>}
          <time>{time}</time>
          {status && <span className="n-win-status">{status}<span className="n-win-dots"><i /><i /><i /></span></span>}
        </div>
        {text && <p><Rich text={text} /></p>}
        {children}
      </div>
    </div>
  )
}

/** A checklist the agent works down: done rows get a tick, the current one spins. */
export function Steps({ lines, current }: { lines: string[]; current: number }) {
  return (
    <ul className="n-win-steps">
      {lines.map((line, i) => i <= current && (
        <li className={i < current ? 'n-win-step n-win-step-done' : 'n-win-step'} key={line}>
          <StepIcon done={i < current} />
          {line}
        </li>
      ))}
    </ul>
  )
}

export function StepIcon({ done }: { done: boolean }) {
  return (
    <span className="n-win-step-icon">
      {done ? <FontAwesomeIcon icon={faCheck} /> : <span className="n-win-spin" />}
    </span>
  )
}

export function Chip({ children, tone = 'solid' }: { children: ReactNode; tone?: 'solid' | 'soft' | 'ok' }) {
  return (
    <span className={`n-win-chip n-win-chip-${tone} n-win-rise`}>
      <FontAwesomeIcon icon={tone === 'soft' ? faClock : faCheck} />
      {children}
    </span>
  )
}

/** The line an agent leaves when it passes the work to the next one. */
export function Handoff({ from, to, what }: { from: AgentId; to: AgentId; what: string }) {
  const { chrome } = useStoryCopy()
  return (
    <div className="n-win-handoff n-win-rise">
      <span />
      <AgentTile agent={from} />
      <FontAwesomeIcon icon={faChevronRight} />
      <AgentTile agent={to} />
      <em>{fillStory(chrome.handoff, { from: chrome.agentNames[from], to: chrome.agentNames[to], what })}</em>
      <span />
    </div>
  )
}

// ---------------------------------------------------------------- sidebar

export type SideItem =
  | { kind: 'link'; id: 'threads' | 'unread' }
  | { kind: 'head'; id: 'starred' | 'projects'; star?: boolean; plus?: boolean }
  | { kind: 'person'; person: PersonId; gold?: boolean }
  | { kind: 'agent'; agent: AgentId; selected?: boolean; chevron?: 'open' | 'closed' }
  | { kind: 'project'; label: string }
  | { kind: 'channel'; label: string; locked?: boolean; selected?: boolean; unread?: boolean }
  | { kind: 'node'; key: string; node: ReactNode }

function SideRow({ item }: { item: SideItem }) {
  const { chrome } = useStoryCopy()
  switch (item.kind) {
    case 'link':
      return <div className="n-win-side-row">{chrome.sidebar[item.id]}</div>
    case 'head':
      return (
        <div className="n-win-side-head">
          {item.star
            ? <FontAwesomeIcon className="n-win-star-outline" icon={faStar} />
            : <FontAwesomeIcon className="n-win-caret" icon={faChevronRight} />}
          {chrome.sidebar[item.id]}
          {item.plus && <FontAwesomeIcon className="n-win-side-plus" icon={faPlus} />}
        </div>
      )
    case 'person':
      return (
        <div className="n-win-side-row n-win-dm">
          <Avatar person={item.person} />
          {people[item.person].name}
          <FontAwesomeIcon className={item.gold ? 'n-win-star n-win-star-gold' : 'n-win-star'} icon={faStar} />
        </div>
      )
    case 'agent':
      return (
        <div className={item.selected ? 'n-win-side-row n-win-dm n-win-selected' : 'n-win-side-row n-win-dm'}>
          <AgentTile agent={item.agent} />
          {chrome.agentNames[item.agent]}
          <FontAwesomeIcon className="n-win-star" icon={faStar} />
          {item.chevron && (
            <span
              className={item.chevron === 'open' ? 'n-win-chevron n-win-chevron-open' : 'n-win-chevron'}
              data-aim={`${item.agent}-chevron`}
            >
              <FontAwesomeIcon icon={faChevronRight} />
            </span>
          )}
        </div>
      )
    case 'project':
      return <div className="n-win-side-row n-win-project"><FontAwesomeIcon icon={faFolder} /> {item.label}</div>
    case 'channel':
      return (
        <div
          className={[
            'n-win-side-row n-win-channel',
            item.selected ? 'n-win-selected' : '',
            item.unread ? 'n-win-channel-unread' : '',
          ].join(' ')}
        >
          <FontAwesomeIcon icon={item.locked ? faLock : faHashtag} /> {item.label}
        </div>
      )
    case 'node':
      return <>{item.node}</>
  }
}

function sideKey(item: SideItem, i: number) {
  return item.kind === 'node' ? item.key : `${item.kind}-${i}`
}

// ------------------------------------------------------------------ window

const tabIcons: Record<StoryTab, IconDefinition> = {
  agent: faUser,
  board: faTableColumns,
  docs: faBook,
  files: faPaperclip,
  messages: faCommentDots,
  triggers: faClock,
}

export type MainPane = {
  title: ReactNode
  sub?: ReactNode
  tabs: StoryTab[]
  tab: StoryTab
  body: ReactNode
  composer?: { placeholder: string; text?: string; focus?: boolean; ready?: boolean }
}

type AppWindowProps = {
  frame: Frame
  timeline: Timeline
  sidebar: SideItem[]
  main: MainPane
  /** On a phone only one pane fits: false shows the sidebar instead. */
  mainShown?: boolean
  toast?: { shown: boolean; title: string; text: string; mail?: boolean }
  clock?: ReactNode
  fading?: boolean
}

export function AppWindow(props: AppWindowProps) {
  const { clock, fading = false, frame, main, mainShown = true, sidebar, timeline, toast } = props
  const { design, narrow, scale } = frame
  const { step } = timeline
  const { chrome } = useStoryCopy()
  const [cursor, setCursor] = useState({ x: design.width * 0.7, y: design.height * 0.75 })

  // The cursor aims at the centre of whatever the current step names.
  useLayoutEffect(() => {
    const win = frame.win.current
    if (!win || !step.aim) return
    const target = win.querySelector<HTMLElement>(`[data-aim="${step.aim}"]`)
    if (!target) return
    // Aim in design coordinates: screen rectangles have already been scaled
    // and projected by the tour's perspective, which would displace the cursor.
    let x = target.offsetWidth / 2
    let y = target.offsetHeight / 2
    for (let element: HTMLElement | null = target; element && element !== win;
      element = element.offsetParent as HTMLElement | null) {
      x += element.offsetLeft
      y += element.offsetTop
    }
    for (let element = target.parentElement; element && element !== win; element = element.parentElement) {
      x -= element.scrollLeft
      y -= element.scrollTop
    }
    setCursor({ x, y })
  }, [frame.win, scale, step.aim, narrow])

  const composer = main.composer
  return (
    <div className="n-win-fit" ref={frame.fit} style={{ height: design.height * scale }}>
      <div
        aria-hidden="true"
        className={['n-win', narrow ? 'n-win-narrow' : '', fading ? 'n-win-fading' : ''].join(' ')}
        ref={frame.win}
        style={{ height: design.height, transform: `scale(${scale})`, width: design.width }}
      >
        <div className="n-win-titlebar">
          <span className="n-win-lights"><i /><i /><i /></span>
          <FontAwesomeIcon className="n-win-nav" icon={faChevronLeft} />
          <FontAwesomeIcon className="n-win-nav n-win-nav-off" icon={faChevronRight} />
          <FontAwesomeIcon className="n-win-nav" icon={faClock} />
          {clock}
          <span className="n-win-search">
            <FontAwesomeIcon icon={faMagnifyingGlass} />
            {chrome.search}
          </span>
        </div>

        <div className="n-win-body">
          <nav className="n-win-rail">
            <span className="n-win-org"><i /><i /><i /><i /></span>
            <RailItem active icon={faCommentDots} label={chrome.rail.channels} />
            <RailItem icon={faMessage} label={chrome.rail.clients} />
            <RailItem icon={faFolder} label={chrome.rail.projects} />
            <RailItem icon={faBook} label={chrome.rail.docs} />
            <RailItem icon={faGear} label={chrome.rail.admin} />
          </nav>

          <div className="n-win-side">
            {sidebar.map((item, i) => <SideRow item={item} key={sideKey(item, i)} />)}
          </div>

          <div className={mainShown ? 'n-win-main n-win-main-in' : 'n-win-main'}>
            <div className="n-win-main-head">
              {narrow && <FontAwesomeIcon className="n-win-back" icon={faChevronLeft} />}
              {main.title}
              {main.sub && <span className="n-win-main-sub">{main.sub}</span>}
            </div>
            <div className="n-win-tabs">
              {main.tabs.map((tab) => (
                <span className={tab === main.tab ? 'n-win-tab n-win-tab-on' : 'n-win-tab'} data-aim={`tab-${tab}`} key={tab}>
                  <FontAwesomeIcon icon={tabIcons[tab]} /> {chrome.tabs[tab]}
                </span>
              ))}
            </div>
            <div className="n-win-thread">{main.body}</div>
            {composer && (
              <div className={composer.focus ? 'n-win-composer n-win-composer-focus' : 'n-win-composer'}>
                <span className="n-win-input">
                  {composer.text
                    ? <span><Rich text={composer.text} />{composer.focus && <span className="n-win-caret-blink" />}</span>
                    : <span className="n-win-placeholder">{composer.placeholder}{composer.focus && <span className="n-win-caret-blink" />}</span>}
                </span>
                <span className={composer.ready ? 'n-win-send n-win-send-ready' : 'n-win-send'} data-aim="send">
                  <FontAwesomeIcon icon={faPaperPlane} />
                </span>
              </div>
            )}
          </div>
        </div>

        {toast && (
          <div className={toast.shown && !fading ? 'n-win-toast n-win-toast-in' : 'n-win-toast'}>
            <span className="n-win-toast-icon">
              <span className="n-win-ring" />
              <span className="n-win-ring n-win-ring-late" />
              <FontAwesomeIcon icon={toast.mail ? faEnvelope : faBell} />
            </span>
            <span className="n-win-toast-text">
              <b>{toast.title}</b>
              {toast.text}
            </span>
          </div>
        )}

        <svg
          className={[
            'n-win-cursor',
            step.aim ? 'n-win-cursor-on' : '',
            step.click ? 'n-win-cursor-click' : '',
          ].join(' ')}
          key={step.click ? `click-${step.id}` : 'cursor'}
          style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }}
          viewBox="0 0 24 24"
        >
          <circle className="n-win-cursor-ripple" cx="3" cy="3" r="10" />
          <path d="M3 2.5 L3 19 L7.6 14.8 L10.6 21.4 L13.6 20.1 L10.7 13.6 L17 13.4 Z" />
        </svg>
      </div>
    </div>
  )
}

function RailItem({ active = false, icon, label }: { active?: boolean; icon: IconDefinition; label: string }) {
  return (
    <span className={active ? 'n-win-rail-item n-win-rail-on' : 'n-win-rail-item'}>
      <span className="n-win-rail-icon"><FontAwesomeIcon icon={icon} /></span>
      {label}
    </span>
  )
}

// The sidebar every scene shares, so the window reads as one workspace while
// the scenes change; a scene marks what is selected and may open the CTO.
export function workspaceSidebar({
  selected,
  ctoOpen = false,
  ctoChildren,
}: {
  /** An agent id, or "project/channel" since both projects have a #general. */
  selected?: string
  ctoOpen?: boolean
  ctoChildren?: ReactNode
}): SideItem[] {
  const ch = (project: string, label: string, extra: { locked?: boolean; unread?: boolean } = {}): SideItem => ({
    kind: 'channel',
    label,
    selected: selected === `${project}/${label}`,
    ...extra,
  })
  const agent = (id: AgentId, chevron?: 'open' | 'closed'): SideItem => ({
    kind: 'agent',
    agent: id,
    chevron,
    selected: selected === id,
  })
  return [
    { kind: 'link', id: 'threads' },
    { kind: 'link', id: 'unread' },
    { kind: 'head', id: 'starred', star: true },
    { kind: 'person', person: 'alex', gold: true },
    agent('cto', ctoOpen ? 'open' : 'closed'),
    ...(ctoChildren ? [{ kind: 'node', key: 'cto-children', node: ctoChildren } satisfies SideItem] : []),
    agent('assistant'),
    agent('compliance'),
    { kind: 'head', id: 'projects', plus: true },
    { kind: 'project', label: 'UnlikeOtherAI' },
    ch('uoa', 'general'),
    ch('uoa', 'engineering', { unread: true }),
    ch('uoa', 'sales'),
    ch('uoa', 'leadership', { locked: true }),
    { kind: 'project', label: 'Smart Gate' },
    ch('gate', 'general'),
  ]
}
