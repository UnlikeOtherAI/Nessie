import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SidebarTreeChildren, SidebarTreePanel } from '../../components/primitives/SidebarTree'
import { isReactNativeWebView } from '../../lib/native-shell'

const views = ['all', 'mine', 'unassigned'] as const

/** The Clients section menu. Destinations appear when they have a working surface. */
export const CommsSidebarNav = () => {
  const { pathname, search } = useLocation()
  const { t } = useTranslation('comms')
  const { t: tSaved } = useTranslation('commsSavedReplies')
  const selectedView = new URLSearchParams(search).get('view') ?? 'all'
  const isInbox = pathname === '/comms/inbox' || pathname.startsWith('/comms/conversations/')
  // On a phone this menu is the Clients tab's page. The scroller is the one
  // the native shells clear their tab bar and compose button below, as they
  // do the Channels list, so the pinned Settings rows stay reachable.
  return (
    <aside
      className={[
        'flex h-full w-full flex-col overflow-hidden',
        'border-r border-[color:var(--sep)] bg-[color:var(--sb)]',
        isReactNativeWebView() ? 'touch-sidebar' : '',
      ].join(' ')}
    >
      <div className="admin-sidebar-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-3" data-phone-root-scroll>
        <nav aria-label={t('navigation.section')} className="flex flex-1 flex-col">
          <div className="px-3 pb-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
            {t('navigation.section')}
          </div>
          <SidebarTreePanel>
            {/* A view below always carries the selection, so Inbox is only ever its parent. */}
            <Link className={`admin-sb-item ${isInbox ? 'active-parent' : ''}`} to="/comms/inbox">
              {t('navigation.inbox')}
            </Link>
            <SidebarTreeChildren>
              {views.map((view) => (
                <Link
                  aria-current={isInbox && selectedView === view ? 'page' : undefined}
                  className={`admin-sb-item ${isInbox && selectedView === view ? 'active' : ''}`}
                  key={view}
                  to={`/comms/inbox?view=${view}`}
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
      </div>
    </aside>
  )
}
