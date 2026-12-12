import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { SectionLabel } from '../primitives/SectionLabel'
import { useAdminContentFrame } from './AdminContentFrame'
import { PageArrival } from './PageArrival'

type PageBodyProps = {
  children: ReactNode
  /** Page layout classes; Admin content uses the shared full-width settings frame. */
  className?: string
}

/**
 * The scrolling content region of a page, below whatever header the page
 * renders.
 *
 * Non-Admin work surfaces stay full-width with the shared page gutter. Admin
 * settings content fills the available width and aligns with
 * the shared Admin header and SettingsPanel frame.
 *
 * This component owns the body and nothing above it. Page headers, their
 * action rows and the navigation chrome are another session's; a surface
 * composes `PageBody` underneath its existing header without touching it.
 *
 * It is **not** for a board, a canvas or a column browser: those are
 * fixed-height regions that scroll inside themselves and need an unbroken
 * `flex h-full min-h-0` chain that this component's scrolling wrapper would
 * sever. They keep their own shell.
 */
export const PageBody = ({ children, className }: PageBodyProps) => {
  const { pathname } = useLocation()
  const { isHome, owns, SectionLinks } = useAdminContentFrame()
  const isRegisteredAdminRoute = isHome(pathname)
  const isAdminOwnedRoute = owns(pathname)
  return (
    // The class carries no styling of its own here: it is the hook the installed
    // Android shell's bottom clearance hangs on (admin/src/styles.css), so a
    // page's last row stays above the dock floating over the WebView.
    <div className={`admin-page-body min-h-0 min-w-0 flex-1 overflow-y-auto ${isAdminOwnedRoute ? 'admin-content-page-body px-0' : 'px-[var(--page-gutter)]'} py-5`}>
      <PageArrival>
        <div className={['grid min-w-0 w-full grid-cols-1 gap-6', isAdminOwnedRoute ? 'admin-content-page-stack' : '', className ?? ''].filter(Boolean).join(' ')}>
          {children}
          {isRegisteredAdminRoute ? <SectionLinks pathname={pathname} /> : null}
        </div>
      </PageArrival>
    </div>
  )
}

/** Closing row outside the owning surface's content scroller. */
export const PageFooter = ({ children, className = '' }: { children: ReactNode; className?: string }) => {
  const { pathname } = useLocation()
  const isAdminOwnedRoute = useAdminContentFrame().owns(pathname)
  return (
    <div className={`admin-page-footer shrink-0 ${isAdminOwnedRoute ? 'admin-content-page-footer px-0' : 'px-[var(--page-gutter)]'} ${className}`}>
      {isAdminOwnedRoute
        ? <div className="admin-content-page-stack">{children}</div>
        : children}
    </div>
  )
}

type SectionProps = {
  /**
   * Controls that belong to this section rather than to the page — "Add
   * column", a count, a filter. They sit on the heading row's right edge.
   */
  actions?: ReactNode
  children: ReactNode
  className?: string
  /** A sentence under the heading. Body prose, so `--tx2`, not `--tx3`. */
  description?: ReactNode
  title: ReactNode
}

/**
 * A titled block of a page body — a heading, an optional sentence, and the
 * content — with **no frame of its own**.
 *
 * This is the default grouping, and it exists because wrapping every block in
 * a card is what produced the nested boxes the content system removes. A
 * `Card` is for something that must read as one object (a record in a list, a
 * stat, a form panel); a run of related controls under a heading is a
 * `Section`.
 */
export const Section = ({
  actions,
  children,
  className,
  description,
  title,
}: SectionProps) => (
  <section className={['grid min-w-0 grid-cols-1 gap-3', className ?? ''].filter(Boolean).join(' ')}>
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-4">
      <div className="grid min-w-0 gap-1">
        <SectionLabel as="h2" className="admin-section-heading" size="sm">
          {title}
        </SectionLabel>
        {description ? (
          <p className="text-sm text-[color:var(--tx2)]">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
    {children}
  </section>
)
