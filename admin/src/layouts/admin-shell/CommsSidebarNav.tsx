import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SidebarTreeChildren, SidebarTreePanel } from '../../components/primitives/SidebarTree'

const views = ['all', 'mine', 'unassigned'] as const

/** Communication's job menu. Destinations appear when they have a working surface. */
export const CommsSidebarNav = () => {
  const { pathname, search } = useLocation()
  const { t } = useTranslation('comms')
  const selectedView = new URLSearchParams(search).get('view') ?? 'all'
  return (
    <nav
      aria-label={t('navigation.section')}
      className="admin-sidebar-nav flex h-full w-full flex-col border-r border-[color:var(--sep)] bg-[color:var(--sb)] px-2 py-3"
    >
      <div className="px-3 pb-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
        {t('navigation.section')}
      </div>
      <SidebarTreePanel>
        <Link
          className={`admin-sb-item ${pathname.startsWith('/comms') ? 'active' : ''}`}
          to="/comms"
        >
          {t('navigation.inbox')}
        </Link>
        <SidebarTreeChildren>
          {views.map((view) => (
            <Link
              aria-current={pathname.startsWith('/comms') && selectedView === view ? 'page' : undefined}
              className={`admin-sb-item ${pathname.startsWith('/comms') && selectedView === view ? 'active' : ''}`}
              key={view}
              to={`/comms?view=${view}`}
            >
              {t(`views.${view}`)}
            </Link>
          ))}
        </SidebarTreeChildren>
      </SidebarTreePanel>
      <Link
        aria-current={pathname.startsWith('/mail') ? 'page' : undefined}
        className={`admin-sb-item ${pathname.startsWith('/mail') ? 'active' : ''}`}
        to="/mail"
      >
        {t('navigation.mailboxes')}
      </Link>
    </nav>
  )
}
