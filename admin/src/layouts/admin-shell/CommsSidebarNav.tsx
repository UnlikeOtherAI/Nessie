import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SidebarTreeChildren, SidebarTreePanel } from '../../components/primitives/SidebarTree'

const views = ['all', 'mine', 'unassigned'] as const

/** The Clients section menu. Destinations appear when they have a working surface. */
export const CommsSidebarNav = () => {
  const { pathname, search } = useLocation()
  const { t } = useTranslation('comms')
  const { t: tSaved } = useTranslation('commsSavedReplies')
  const selectedView = new URLSearchParams(search).get('view') ?? 'all'
  const isInbox = pathname === '/comms' || pathname.startsWith('/comms/conversations/')
  return (
    <nav
      aria-label={t('navigation.section')}
      className="admin-sidebar-nav flex h-full w-full flex-col border-r border-[color:var(--sep)] bg-[color:var(--sb)] px-2 py-3"
    >
      <div className="px-3 pb-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
        {t('navigation.section')}
      </div>
      <SidebarTreePanel>
        {/* A view below always carries the selection, so Inbox is only ever its parent. */}
        <Link className={`admin-sb-item ${isInbox ? 'active-parent' : ''}`} to="/comms">
          {t('navigation.inbox')}
        </Link>
        <SidebarTreeChildren>
          {views.map((view) => (
            <Link
              aria-current={isInbox && selectedView === view ? 'page' : undefined}
              className={`admin-sb-item ${isInbox && selectedView === view ? 'active' : ''}`}
              key={view}
              to={`/comms?view=${view}`}
            >
              {t(`views.${view}`)}
            </Link>
          ))}
        </SidebarTreeChildren>
      </SidebarTreePanel>
      <Link
        aria-current={pathname.startsWith('/comms/customers') ? 'page' : undefined}
        className={`admin-sb-item ${pathname.startsWith('/comms/customers') ? 'active' : ''}`}
        to="/comms/customers"
      >
        {t('navigation.customers')}
      </Link>
      <Link
        aria-current={pathname.startsWith('/mail') ? 'page' : undefined}
        className={`admin-sb-item ${pathname.startsWith('/mail') ? 'active' : ''}`}
        to="/mail"
      >
        {t('navigation.mailboxes')}
      </Link>
      <SidebarTreePanel className="mt-auto">
        <Link
          aria-current={pathname.startsWith('/comms/accounts') ? 'page' : undefined}
          className={`admin-sb-item ${pathname.startsWith('/comms/accounts') ? 'active' : ''}`}
          to="/comms/accounts"
        >
          {t('navigation.settings')}
        </Link>
        <SidebarTreeChildren>
          <Link
            aria-current={pathname === '/comms/saved-replies' ? 'page' : undefined}
            className={`admin-sb-item ${pathname === '/comms/saved-replies' ? 'active' : ''}`}
            to="/comms/saved-replies"
          >
            {tSaved('title')}
          </Link>
          <Link
            aria-current={pathname === '/comms/crm-settings' ? 'page' : undefined}
            className={`admin-sb-item ${pathname === '/comms/crm-settings' ? 'active' : ''}`}
            to="/comms/crm-settings"
          >
            {t('navigation.crmSettings')}
          </Link>
        </SidebarTreeChildren>
      </SidebarTreePanel>
    </nav>
  )
}
