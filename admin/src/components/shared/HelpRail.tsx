import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { useViewport } from '../../hooks/useViewport'
import { Icon } from '../primitives/icons'
import { SectionLabel } from '../primitives/SectionLabel'
import { TabBar } from '../primitives/TabBar'
import { Sheet } from '../overlays/Sheet'
import { useSiteAgentDrawer } from '../../providers/site-agent-context'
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
 * the one way back is {@link HelpButton} at the right end of the page's
 * tab-strip row, so the button is always drawn there while the rail is closed.
 *
 * The rail explains what the thing is for, who decides what, how it connects
 * and what the status words mean. It never repeats the page.
 */

const RAIL_WIDTH = '19rem'

const storageKey = (page: string): string => `nessie.help.${page}`

const readRemembered = (page: string): boolean | null => {
  try {
    const value = window.localStorage.getItem(storageKey(page))
    return value === 'closed' ? false : value === 'open' ? true : null
  } catch {
    return null
  }
}

const remember = (page: string, open: boolean): void => {
  try {
    window.localStorage.setItem(storageKey(page), open ? 'open' : 'closed')
  } catch {
    // A browser that refuses storage simply forgets; the rail still works.
  }
}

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
  const [open, setOpenState] = useState<boolean>(() => initialOpen ?? readRemembered(page) ?? defaultOpen ?? wide)
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next)
    remember(page, next)
  }, [page])
  const registerRail = agent?.registerRail
  useEffect(() => registerRail?.(`${path}:${page}`, { path, wide,
    show: () => setOpen(true), close: () => setOpen(false), open,
  }), [open, page, path, registerRail, setOpen, wide])
  return { open, setOpen, wide }
}

type HelpRailProps = {
  children: ReactNode
  /** Names the rail for assistive tech; the heading carries it. */
  id: string
  onClose: () => void
  global?: boolean
}

/** The rail itself: a "Help" heading with its close button, then the sections. */
export const HelpRail = ({ children, id, onClose, global = false }: HelpRailProps) => {
  const { t } = useTranslation('common')
  const agent = useSiteAgentDrawer()
  const path = useLocation().pathname
  const store = agent?.railStore
  const aside = useRef<HTMLElement>(null)
  const previousMode = useRef(agent?.mode)
  useLayoutEffect(() => {
    if (previousMode.current === 'chat' && agent?.mode === 'help') {
      aside.current?.querySelector<HTMLElement>(`[id="${id}-tab-help"]`)?.focus()
    }
    previousMode.current = agent?.mode
  }, [agent?.mode, id])
  useEffect(() => !global && store ? store.registerHelp(`${path}:${id}`, path, children) : undefined,
    [children, global, id, path, store])
  if (agent?.globalRail && !global) return null
  const chat = agent?.enabled && agent.mode === 'chat'
  return (
    <aside aria-labelledby={id} ref={aside} className="flex h-full min-h-0 flex-col gap-5" data-testid="help-rail"
      data-nessie-assistant-panel>
      <div className="flex items-center justify-between gap-2">
        <SectionLabel as="h2" id={id} size="sm">{t('helpRail.title')}</SectionLabel>
        <button aria-label={t('helpRail.hide')} className="admin-button admin-button-secondary !px-2 !py-1"
          onClick={onClose} type="button">
          <Icon name="x" size="sm" />
        </button>
      </div>
      {agent?.enabled ? <TabBar ariaLabel={t('siteAgent.tabs')} collapse="never" fullWidth idPrefix={id}
        items={[{ value: 'help', label: t('helpRail.title') }, { value: 'chat', label: t('siteAgent.chat') }]}
        onChange={agent.setMode} touchTarget value={agent.mode} /> : null}
      <div aria-labelledby={agent?.enabled ? `${id}-tab-help` : undefined} className="grid content-start gap-6"
        style={chat ? { display: 'none' } : undefined}
        hidden={Boolean(chat)} id={`${id}-tabpanel-help`} role={agent?.enabled ? 'tabpanel' : undefined}>
        {children}
      </div>
      {agent?.enabled ? <div aria-labelledby={`${id}-tab-chat`} className="flex min-h-0 flex-1 flex-col"
        hidden={!chat} id={`${id}-tabpanel-chat`} role="tabpanel" style={!chat ? { display: 'none' } : undefined}>
        <SiteAgentChatSurface />
      </div> : null}
    </aside>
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

/** The only way to reopen a closed rail: drawn at the right end of the tab-strip row. */
export const HelpButton = ({ onClick }: { onClick: () => void }) => {
  const { t } = useTranslation('common')
  return (
    <button aria-label={t('helpRail.show')} className="admin-button admin-button-secondary !px-2.5" onClick={onClick}
      title={t('helpRail.title')} type="button">
      <Icon name="circleHelp" size="md" />
    </button>
  )
}

type HelpRailLayoutProps = {
  children: ReactNode
  onClose: () => void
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
export const HelpRailLayout = ({ children, onClose, open, rail, wide }: HelpRailLayoutProps) => {
  const { t } = useTranslation('common')
  const agent = useSiteAgentDrawer()
  if (agent?.enabled && agent.globalRail) return <>
    {children}<div data-nessie-site-agent-ignore hidden>{rail}</div>
  </>
  return (
  <div className="flex h-full min-h-0 min-w-0">
    {/* The page keeps its own header, body scroller and footer. The rail is its sibling,
        so it reaches the same top edge and never takes width from a body's grid track. */}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    {wide ? (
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
    {wide ? null : (
      <Sheet onClose={onClose} open={open} side="right" size="auto" title={t('siteAgent.tabs')}>
        <div className="h-full w-[min(22rem,85vw)] overflow-y-auto bg-[color:var(--panel)] p-5 shadow-xl">
          {rail}
        </div>
      </Sheet>
    )}
  </div>
  )
}
