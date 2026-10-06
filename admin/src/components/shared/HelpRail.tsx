import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../primitives/icons'
import { SectionLabel } from '../primitives/SectionLabel'
import { readHelpFolded, writeHelpFolded, type HelpRailContent, type HelpRailSection } from './help-rail-model'

/**
 * Whether a page's help rail is open, remembered per `pageId`. Open unless the
 * reader folded it on this page; folding it here leaves every other page's
 * rail as it was.
 */
export const useHelpRailOpen = (pageId: string): readonly [boolean, (open: boolean) => void] => {
  const [state, setState] = useState(() => ({ open: !readHelpFolded(pageId), pageId }))
  // A different page reads its own memory rather than inheriting this one's.
  const open = state.pageId === pageId ? state.open : !readHelpFolded(pageId)
  const setOpen = useCallback((next: boolean) => {
    writeHelpFolded(pageId, !next)
    setState({ open: next, pageId })
  }, [pageId])
  return [open, setOpen] as const
}

export type HelpRailProps = HelpRailContent & {
  /** Layout classes from the page frame, such as moving the rail first on a phone. */
  className?: string
  /** Given together by a frame that owns the fold, such as `PageWithHelp`; otherwise the rail keeps its own. */
  onToggle?: (open: boolean) => void
  open?: boolean
}

const SectionBody = ({ section }: { section: HelpRailSection }) => {
  if ('items' in section) {
    return (
      <ul className="grid gap-2.5">
        {section.items.map((item) => (
          <li className="flex items-start gap-2.5 text-sm text-[color:var(--tx2)]" key={item.text}>
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md
              bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]">
              <Icon name={item.icon} size="sm" />
            </span>
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    )
  }
  if ('paragraphs' in section) {
    return (
      <div className="grid gap-2">
        {section.paragraphs.map((text) => <p className="text-sm text-[color:var(--tx2)]" key={text}>{text}</p>)}
      </div>
    )
  }
  return (
    <dl className="grid gap-1.5 text-sm text-[color:var(--tx2)]">
      {section.glossary.map((entry) => (
        <div key={entry.term}>
          <dt className="inline font-medium text-[color:var(--tx)]">{entry.term}</dt>
          {' '}
          <dd className="inline">— {entry.meaning}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The help column every admin page shares: what the thing is for, who decides
 * what, and what its words mean, in the page's own sections. Open by default
 * and folded by the reader to one Help button, because a person on their
 * fifth visit does not need it and a person on their first does. It never
 * repeats the page; a page that needs its help to act belongs in the page.
 */
export const HelpRail = ({ className, guide, onToggle, open: givenOpen, pageId, sections }: HelpRailProps) => {
  const { t } = useTranslation('common')
  const headingId = useId()
  const [ownOpen, setOwnOpen] = useHelpRailOpen(pageId)
  const open = givenOpen ?? ownOpen
  const toggle = onToggle ?? setOwnOpen
  const frame = className ? ` ${className}` : ''

  if (!open) {
    return (
      <aside className={`lg:border-l lg:border-[color:var(--sep)] lg:pl-4${frame}`}>
        <button aria-expanded={false} className="admin-button admin-button-secondary inline-flex items-center gap-1.5"
          onClick={() => toggle(true)} type="button">
          <Icon name="circleHelp" size="sm" />
          {t('helpRail.title')}
        </button>
      </aside>
    )
  }
  return (
    <aside aria-labelledby={headingId}
      className={`grid content-start gap-6 lg:border-l lg:border-[color:var(--sep)] lg:pl-8${frame}`}>
      <div className="flex items-center justify-between gap-2">
        <SectionLabel as="h2" id={headingId} size="sm">{t('helpRail.title')}</SectionLabel>
        <button aria-expanded aria-label={t('helpRail.hide')} onClick={() => toggle(false)} type="button"
          className="admin-button admin-button-secondary !px-2 !py-1">
          <Icon name="x" size="sm" />
        </button>
      </div>
      {sections.map((section) => (
        <div className="grid gap-2.5" key={section.heading}>
          <SectionLabel as="div" size="sm">{section.heading}</SectionLabel>
          <SectionBody section={section} />
        </div>
      ))}
      {guide ? (
        <a className="inline-flex items-center gap-1.5 text-sm text-[color:var(--lnk)] hover:underline"
          href={guide.href} rel="noreferrer" target="_blank">
          {guide.label}
          <Icon name="arrowUpRight" size="sm" />
        </a>
      ) : null}
    </aside>
  )
}
