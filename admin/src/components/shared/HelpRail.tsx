import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useViewport } from '../../hooks/useViewport'
import { Icon } from '../primitives/icons'
import { SectionLabel } from '../primitives/SectionLabel'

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
  const [open, setOpenState] = useState<boolean>(() => initialOpen ?? readRemembered(page) ?? defaultOpen ?? wide)
  const setOpen = (next: boolean) => {
    setOpenState(next)
    remember(page, next)
  }
  return { open, setOpen, wide }
}

type HelpRailProps = {
  children: ReactNode
  /** Names the rail for assistive tech; the heading carries it. */
  id: string
  onClose: () => void
}

/** The rail itself: a "Help" heading with its close button, then the sections. */
export const HelpRail = ({ children, id, onClose }: HelpRailProps) => {
  const { t } = useTranslation('common')
  return (
    <aside aria-labelledby={id} className="grid content-start gap-6" data-testid="help-rail">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel as="h2" id={id} size="sm">{t('helpRail.title')}</SectionLabel>
        <button aria-label={t('helpRail.hide')} className="admin-button admin-button-secondary !px-2 !py-1"
          onClick={onClose} type="button">
          <Icon name="x" size="sm" />
        </button>
      </div>
      {children}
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
export const HelpRailLayout = ({ children, onClose, open, rail, wide }: HelpRailLayoutProps) => (
  <div className="flex h-full min-h-0 min-w-0">
    {/* The page keeps its own header, body scroller and footer. The rail is its sibling,
        so it reaches the same top edge and never takes width from a body's grid track. */}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    {wide ? (
      <div
        aria-hidden={!open}
        className={`min-h-0 shrink-0 overflow-hidden transition-[width,margin] duration-300 ease-out ${
          open ? 'ml-10' : 'ml-0'}`}
        style={{ width: open ? RAIL_WIDTH : 0 }}
      >
        <div className="h-full overflow-y-auto border-l border-[color:var(--sep)] pb-5 pl-8 pr-5 pt-5"
          style={{ width: RAIL_WIDTH }}>{rail}</div>
      </div>
    ) : null}
    {wide ? null : (
      <div className={`fixed inset-0 z-[var(--layer-sheet)] ${open ? '' : 'pointer-events-none'}`}>
        <div
          aria-hidden
          className={`absolute inset-0 bg-[color:var(--scrim)] transition-opacity duration-300 ${
            open ? 'opacity-100' : 'opacity-0'}`}
          onClick={onClose}
        />
        <div
          aria-hidden={!open}
          className={`absolute inset-y-0 right-0 w-[min(19rem,85vw)] overflow-y-auto bg-[color:var(--panel)] p-5 shadow-xl
            transition-transform duration-300 ease-out ${open ? 'translate-x-0' : 'translate-x-full'}`}
        >
          {rail}
        </div>
      </div>
    )}
  </div>
)
