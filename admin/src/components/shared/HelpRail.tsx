import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { useViewport } from '../../hooks/useViewport'
import { useHelpRailPreference } from '../../hooks/useHelpRailPreference'
import { Icon } from '../primitives/icons'
import { SectionLabel } from '../primitives/SectionLabel'
import { TabBar } from '../primitives/TabBar'
import { Sheet } from '../overlays/Sheet'
import { siteAgentRailMode, useSiteAgentDrawer, type SiteAgentMode } from '../../providers/site-agent-context'
import { useTabParam } from '../../navigation/useTabParam'
import { PageAssistantSurface, usePageAssistantContribution, type PageAssistantDefinition } from './PageAssistantSurface'
import { HelpRailHeaderContext } from './HelpRailHeaderContext'
import { SiteAgentChatSurface } from './SiteAgentChatSurface'

/**
 * The help rail of an admin page (skills/ui-design/SKILL.md § 4, and
 * docs/standards/design-system.md → "The help rail").
 *
 * On a wide screen it stands beside the whole page, from the top of the screen
 * header to the footer, and pushes the content when it slides in and out.
 * Below the `lg` breakpoint the page
 * cannot give up the width, so the same rail slides over the content as a
 * drawer with a scrim. Closing it is remembered per page; when it is closed,
 * the screen header owns one Help action at the far right of its title row.
 * The same action opens the shared Help and chat rail when it is available.
 *
 * The rail explains what the thing is for, who decides what, how it connects
 * and what the status words mean. It never repeats the page.
 */

const RAIL_WIDTH = '19rem'


/**
 * Open or closed, for one page. The first visit opens the rail beside the
 * content on a wide screen and keeps it closed where it would be a drawer; a
 * person's last choice on this page wins after that. `initialOpen` pins the
 * start for a fixture; `defaultOpen` is a page's own first-visit answer where
 * the wide-screen default would take width from the page's real explanation.
 */
export const useHelpRail = (page: string, initialOpen?: boolean, defaultOpen?: boolean) => {
  const wide = useViewport().atLeast.lg
  const agent = useSiteAgentDrawer()
  const path = useLocation().pathname
  const { open, setOpen } = useHelpRailPreference(page, initialOpen, defaultOpen ?? wide)
  const registerRail = agent?.registerRail
  useEffect(() => registerRail?.(`${path}:${page}`, { path, wide,
    show: () => setOpen(true), close: () => setOpen(false), open,
  }), [open, page, path, registerRail, setOpen, wide])
  return { open, setOpen, wide }
}

type HelpRailProps = {
  children?: ReactNode
  hasHelp?: boolean
  assistant?: PageAssistantDefinition
  /** Names the rail for assistive tech; the heading carries it. */
  id: string
  onClose: () => void
  global?: boolean
}

/** The rail itself: a "Help" heading with its close button, then the sections. */
export const HelpRail = ({ children, id, onClose, global = false, hasHelp = true, assistant }: HelpRailProps) => {
  const { t } = useTranslation('common')
  const agent = useSiteAgentDrawer()
  const path = useLocation().pathname
  const store = agent?.railStore
  const { contribution, portal } = usePageAssistantContribution(id, path, assistant, !global ? store : undefined)
  const pageAssistant = global ? store?.pageAssistant(path) : contribution
  const [localMode, setLocalMode] = useTabParam('assistant', ['help', 'chat', 'page'] as const, assistant ? 'page' : 'help')
  const requestedMode = agent?.enabled ? agent.mode : localMode === 'chat' ? 'help' : localMode
  const mode = siteAgentRailMode(requestedMode, hasHelp, Boolean(pageAssistant))
  const selectMode = agent?.enabled ? agent.setMode : setLocalMode
  const chat = Boolean(agent?.enabled && mode === 'chat')
  const page = mode === 'page'
  const compact = global && (chat || Boolean(pageAssistant))
  const aside = useRef<HTMLElement>(null)
  const previousMode = useRef<SiteAgentMode>(mode)
  useLayoutEffect(() => {
    if (previousMode.current !== mode && aside.current?.contains(document.activeElement)) {
      aside.current.querySelector<HTMLElement>(`[id="${id}-tab-${mode}"]`)?.focus()
    }
    previousMode.current = mode
  }, [id, mode])
  useEffect(() => !global && store && hasHelp ? store.registerHelp(`${path}:${id}`, path, children) : undefined,
    [children, global, hasHelp, id, path, store])
  if (agent?.globalRail && !global) return portal
  const items = [
    ...(hasHelp ? [{ value: 'help' as const, label: t('helpRail.title') }] : []),
    ...(agent?.enabled ? [{ value: 'chat' as const, label: t('siteAgent.chat') }] : []),
    ...(pageAssistant ? [{ value: 'page' as const, label: pageAssistant.label, tone: 'primary' as const }] : []),
  ]
  const tabs = items.length > 1
  return (
    <>{portal}
    <aside aria-labelledby={id} ref={aside}
      className={`flex h-full min-h-0 flex-col ${compact ? '' : `gap-5 ${global ? 'overflow-y-auto p-5' : ''}`}`}
      data-testid="help-rail"
      data-nessie-assistant-panel>
      <div className={`flex shrink-0 items-center justify-between gap-2 ${compact ? 'p-3' : ''}`}>
        <SectionLabel as="h2" id={id} size="sm">{page ? pageAssistant?.label
          : t(chat ? 'siteAgent.pageAssistant' : 'helpRail.title')}</SectionLabel>
        <button aria-label={t(hasHelp ? 'helpRail.hide' : 'close')} className="admin-button admin-button-secondary !px-2 !py-1"
          onClick={onClose} type="button">
          <Icon name="x" size="sm" />
        </button>
      </div>
      {tabs ? <div className={compact ? 'shrink-0 px-3 pb-3' : undefined}><TabBar ariaLabel={t('siteAgent.tabs')}
        collapse={pageAssistant ? 'auto' : 'never'} fullWidth idPrefix={id}
        items={items} onChange={selectMode} size="xs" touchTarget={Boolean(pageAssistant)} value={mode} /></div> : null}
      {hasHelp ? <div aria-labelledby={tabs ? `${id}-tab-help` : undefined}
        className={`grid content-start gap-6${compact ? ' min-h-0 flex-1 overflow-y-auto p-5' : ''}`}
        style={mode !== 'help' ? { display: 'none' } : undefined}
        hidden={mode !== 'help'} id={`${id}-tabpanel-help`} role={tabs ? 'tabpanel' : undefined}>
        {children}
      </div> : null}
      {agent?.enabled ? <div aria-labelledby={tabs ? `${id}-tab-chat` : id} className="flex min-h-0 flex-1 flex-col"
        hidden={!chat} id={`${id}-tabpanel-chat`} role={tabs ? 'tabpanel' : undefined} style={!chat ? { display: 'none' } : undefined}>
        <SiteAgentChatSurface />
      </div> : null}
      {pageAssistant ? <div aria-labelledby={tabs ? `${id}-tab-page` : id}
        className="flex min-h-0 flex-1 flex-col" hidden={!page} id={`${id}-tabpanel-page`}
        role={tabs ? 'tabpanel' : undefined} style={!page ? { display: 'none' } : undefined}>
        <PageAssistantSurface assistant={pageAssistant} />
      </div> : null}
    </aside>
    </>
  )
}

/** One titled passage of a rail. */
export const HelpRailSection = ({ children, title }: { children: ReactNode; title: string }) => (
  <div className="grid gap-2">
    <SectionLabel as="div" size="sm">{title}</SectionLabel>
    {typeof children === 'string'
      ? <p className="text-sm text-[color:var(--tx2)]">{children}</p>
      : children}
  </div>
)

/** "What the words mean": each status word with its meaning in a sentence. */
export const HelpRailTerms = ({ terms }: { terms: ReadonlyArray<{ meaning: string; term: string }> }) => (
  <dl className="grid gap-1.5 text-sm text-[color:var(--tx2)]">
    {terms.map((entry) => (
      <div key={entry.term}>
        <dt className="inline font-medium text-[color:var(--tx)]">{entry.term}</dt>{' '}
        <dd className="inline">— {entry.meaning}</dd>
      </div>
    ))}
  </dl>
)

/** The rail's closing link to the written guide. */
export const HelpRailGuideLink = ({ href }: { href: string }) => {
  const { t } = useTranslation('common')
  return (
    <a className="inline-flex items-center gap-1.5 text-sm text-[color:var(--lnk)] hover:underline" href={href}
      rel="noreferrer" target="_blank">
      {t('helpRail.guide')}
      <Icon name="arrowUpRight" size="sm" />
    </a>
  )
}

type HelpRailLayoutProps = {
  children: ReactNode
  onClose: () => void
  onOpen: () => void
  open: boolean
  rail: ReactNode
  /** From {@link useHelpRail}: beside the content, or a drawer over it. */
  wide: boolean
}

/**
 * The whole page (header, scrolling body and footer) with its own scrolling
 * rail beside it on a wide screen, or a drawer over it on a narrow screen.
 * A page must wrap its full-height shell here, not mount the rail inside the
 * body scroller: that leaves an empty strip above Help and scrolls it away.
 * The rail is rendered once, in whichever home the viewport gives it.
 */
export const HelpRailLayout = ({ children, onClose, onOpen, open, rail, wide }: HelpRailLayoutProps) => {
  const { t } = useTranslation('common')
  const agent = useSiteAgentDrawer()
  const globalRail = Boolean(agent?.enabled && agent.globalRail)
  return (
  <div className="flex h-full min-h-0 min-w-0">
    {/* Keep this bounded column when Help moves to the shared site-agent rail:
        the page body's own scrolling depends on it. */}
    <HelpRailHeaderContext.Provider value={{ open, show: onOpen, close: onClose }}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </HelpRailHeaderContext.Provider>
    {globalRail ? <div data-nessie-site-agent-ignore hidden>{rail}</div> : wide ? (
      <div
        aria-hidden={!open}
        inert={!open}
        className={`min-h-0 shrink-0 overflow-hidden transition-[width,margin] duration-300 ease-out ${
          open ? 'ml-10' : 'ml-0'}`}
        style={{ width: open ? RAIL_WIDTH : 0 }}
      >
        <div className="h-full overflow-y-auto border-l border-[color:var(--sep)] pb-5 pl-8 pr-5 pt-5"
          style={{ width: RAIL_WIDTH }}>{rail}</div>
      </div>
    ) : null}
    {globalRail || wide ? null : (
      <Sheet onClose={onClose} open={open} side="right" size="auto" title={t('siteAgent.tabs')}>
        <div className="h-full w-[min(22rem,85vw)] overflow-y-auto bg-[color:var(--panel)] p-5 shadow-xl">
          {rail}
        </div>
      </Sheet>
    )}
  </div>
  )
}
