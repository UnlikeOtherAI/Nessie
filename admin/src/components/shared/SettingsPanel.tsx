import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { PageFooter } from './PageBody'
import { ScreenHeader } from './ScreenHeader'
import type { PageHeaderAction } from './ResponsivePageHeader'
import { useAdminContentFrame } from './AdminContentFrame'
import { PageArrival } from './PageArrival'

/**
 * A settings page that is one tab of a larger screen. The host owns the
 * screen: its tab strip, its name and eyebrow, and — for a record's page — its
 * Back. The page keeps its own header actions, subtitle and footer, because
 * those depend on the page's own state (Notifications' Save button is bound to
 * its form's hydration). Exactly one tab renders at a time, so there is still
 * exactly one header on screen, and it names the screen rather than the tab.
 */
export type SettingsTabHostProps = {
  backLabel?: string
  eyebrow?: string
  onBack?: () => void
  tabs?: ReactNode
  title?: string
}

interface SettingsPanelProps {
  /** The group the page sits in. A page reached from no group (Feedback) has none. */
  eyebrow?: string
  title: string
  actions?: PageHeaderAction[]
  /** A settings page pushed from another one: Status → one status. */
  backLabel?: string
  children: ReactNode
  /**
   * Pinned below the scroll area, outside it — where a paged list puts its
   * `PaginationFooter` so the control stays reachable without scrolling to the
   * end of the rows it pages, and the body above it does not grow and shrink
   * as pages change. This is the layout `AgentsList` already has. The gutter
   * is this frame's, so a caller passes the footer bare.
   */
  footer?: ReactNode
  /**
   * The screen hosting this page as one of its tabs. What it names wins over
   * the page's own eyebrow, title and Back; its tab strip is the header's.
   */
  host?: SettingsTabHostProps
  onBack?: () => void
  /**
   * The page is still deciding what its body is (a scope not yet resolved),
   * so the body is held like a first read (`PageArrival`) rather than shown
   * and then replaced.
   */
  pending?: boolean
  /** The header's own description line, not a paragraph inside the body. */
  subtitle?: ReactNode
  /** The page's `TabBar`, as the header's tabs slot rather than a second bar. */
  tabs?: ReactNode
}

/**
 * Shared frame for every admin settings sub-page: the shared page header
 * (eyebrow + title, optional Back, right-aligned actions, description and tab
 * strip) over a scrollable body, with an optional pinned footer. Mirrors the
 * layout of the governance pages (Audit, Approvals, …) so the admin area reads
 * as one coherent surface.
 */
export const SettingsPanel = ({
  actions,
  backLabel,
  children,
  eyebrow,
  footer,
  host,
  onBack,
  pending = false,
  subtitle,
  tabs,
  title,
}: SettingsPanelProps) => {
  const { pathname } = useLocation()
  const { isHome, owns, SectionLinks } = useAdminContentFrame()
  const isRegisteredAdminRoute = isHome(pathname)
  const isAdminOwnedRoute = owns(pathname)
  const back = host?.onBack ?? onBack
  const label = host?.onBack ? host.backLabel : backLabel
  return (
    <section className={`settings-page flex h-full min-h-0 flex-col${isAdminOwnedRoute ? ' admin-content-settings' : ''}`}>
      <ScreenHeader
        actions={actions}
        {...(label ? { backLabel: label } : {})}
        eyebrow={host?.eyebrow ?? eyebrow}
        {...(back ? { onBack: back } : {})}
        subtitle={typeof subtitle === 'string' ? subtitle : undefined}
      subtitleContent={typeof subtitle === 'string' ? undefined : subtitle}
        tabs={host?.tabs ?? tabs}
        title={host?.title ?? title}
      />
      <div className={`admin-page-body min-h-0 flex-1 overflow-y-auto ${isAdminOwnedRoute ? 'admin-content-page-body px-0' : 'px-[var(--page-gutter)]'} py-5`}>
        <PageArrival pending={pending}>
          <div className="settings-panel-content">
            {children}
            {isRegisteredAdminRoute ? <SectionLinks pathname={pathname} /> : null}
          </div>
        </PageArrival>
      </div>
      {footer ? <PageFooter>{footer}</PageFooter> : null}
    </section>
  )
}
