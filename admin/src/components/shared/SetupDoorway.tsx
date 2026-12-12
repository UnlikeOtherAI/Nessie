import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../navigation/useOpenRoute'
import { Icon } from '../primitives/icons'
import { EmptyState } from './EmptyState'
import { GuideLink } from './GuideLink'

/**
 * A page whose whole body is a doorway centres it: the first goes on the
 * page's column, the second on its `PageBody`.
 */
export const SETUP_DOORWAY_PAGE_CLASS = '[&_.page-arrival]:h-full [&_.page-arrival-content]:h-full'
export const SETUP_DOORWAY_BODY_CLASS = 'h-full'

type SetupDoorwayProps = {
  /**
   * Only for a thing that is already set up and needs attention there
   * (“Manage GitHub connection”). A first-time doorway never sets it: its
   * button says “Set up in” and the home's name.
   */
  actionLabel?: string
  /** What is missing and what it is, in one or two sentences a first-time person can follow. */
  children: ReactNode
  /** The written guide for the thing, on nessie.works. */
  guide?: { href: string; label?: string }
  /**
   * Where the thing is set up: its home's address, and the home's name as the
   * menus spell it, outermost first (`['Admin', 'Computers']`). The button
   * says the name, so a person knows they are leaving this section.
   */
  home: { place: readonly string[]; to: string; state?: unknown }
  /** The thing's own mark, as its home draws it. */
  mark: ReactNode
  testId?: string
  /** What this section needs before it has anything to show. */
  title: string
}

/**
 * A section that has nothing to show until something is connected somewhere
 * else: what is missing, what it is, and one button to the place that sets it
 * up. It never repeats that place's steps, downloads or code fields; the
 * connecting happens in one home and every other surface only points at it
 * (docs/standards/setup-flows.md).
 */
export const SetupDoorway = ({ actionLabel, children, guide, home, mark, testId, title }: SetupDoorwayProps) => {
  const { t } = useTranslation('common')
  const openRoute = useOpenRoute()
  return (
    <div className="mx-auto my-auto w-full max-w-[608px] px-5 py-8 text-center" data-setup-doorway data-testid={testId}>
      <EmptyState
        action={(
          // A place's name can be long ("Admin › Apps and connections"): it wraps inside the card on a phone.
          <button className="admin-button admin-button-primary inline-flex min-h-11 max-w-full items-center gap-2 text-balance"
            style={{ height: 'auto', paddingBlock: 8, whiteSpace: 'normal' }} type="button"
            onClick={() => openRoute(home.to, { state: home.state })}>
            {actionLabel ?? t('setupDoorway.action', { place: home.place.join(' › ') })}
            <Icon className="shrink-0" name="arrowRight" size="sm" />
          </button>
        )}
        className="w-full"
        hint={guide ? <GuideLink href={guide.href}>{guide.label}</GuideLink> : undefined}
        illustration={mark}
        title={<h2 className="text-xl font-semibold">{title}</h2>}
      >
        {children}
      </EmptyState>
    </div>
  )
}
