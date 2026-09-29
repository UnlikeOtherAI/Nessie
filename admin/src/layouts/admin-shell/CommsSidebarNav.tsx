import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SidebarTreeChildren, SidebarTreePanel } from '../../components/primitives/SidebarTree'
import { Icon } from '../../components/primitives/icons'
import { CommsProviderMark } from '../../components/features/comms/CommsProviderMark'
import { useContactCounts } from '../../facades/comms-contacts/hooks'
import { useCommsCounts, useCommsOverviewLifecycle } from '../../facades/comms/overview'
import { useCommsTeams, type CommsTeam } from '../../facades/comms/teams'
import { isReactNativeWebView } from '../../lib/native-shell'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import {
  commsInboxPath,
  type CommsInboxCriteria,
} from '../../components/features/comms/inbox-criteria'
import {
  commsContactsPath,
  commsMenuExpanded,
  commsMenuSection,
  isCommsContactsRowActive,
  isCommsInboxRowActive,
  type CommsContactsRow,
} from './comms-menu'
import {
  allConversationsIcon,
  contactsIcon,
  customerRecordsIcon,
  dashboardIcon,
  inboxIcon,
  mailboxesIcon,
  personIcon,
  savedRepliesIcon,
  settingsIcon,
  teamsIcon,
  unassignedIcon,
} from './nav-icons'
import { SidebarNavLink } from './SidebarNavLink'

const VIEWS = ['all', 'mine', 'unassigned'] as const
const VIEW_ICONS = { all: allConversationsIcon, mine: personIcon, unassigned: unassignedIcon }

const SubmenuHeading = ({ children }: { children: string }) => (
  <div className="sidebar-submenu-heading">{children}</div>
)

/** A team's own row, so each team's count is its own read. */
const TeamRow = ({ team, pathname, search }: { team: CommsTeam; pathname: string; search: string }) => {
  const { t } = useTranslation('comms')
  const counts = useCommsCounts(team.id)
  const criteria: CommsInboxCriteria = { view: 'all', team: team.id }
  const open = counts.data?.all ?? 0
  return (
    <SidebarNavLink
      active={isCommsInboxRowActive(criteria, pathname, search)}
      child
      count={{ value: open, label: t('menu.openCount', { count: open }) }}
      icon={teamsIcon}
      label={team.name}
      to={commsInboxPath(criteria)}
    />
  )
}

/**
 * Contacts' submenu (contact-identities/surfaces.md §1): All and Merge
 * suggestions with their counts, then the lifecycle stages of the one team
 * whose CRM the lifecycle read answers for — named by the list's `?team=`, or
 * the only team with a CRM. Several teams and no choice is no group: a stage
 * count across two CRMs is not one number.
 */
const ContactsChildren = ({ pathname, search }: { pathname: string; search: string }) => {
  const { t } = useTranslation('comms')
  const onContacts = pathname === '/comms/customers'
  const team = onContacts ? new URLSearchParams(search).get('team') ?? '' : ''
  const counts = useContactCounts()
  const lifecycle = useCommsOverviewLifecycle(team)
  const stages = lifecycle.data?.state === 'ready' ? lifecycle.data : null
  const row = (target: CommsContactsRow, label: string, icon: ReactNode, count: number, countLabel: string) => (
    <SidebarNavLink
      active={isCommsContactsRowActive(target, pathname, search)}
      child
      count={{ value: count, label: countLabel }}
      icon={icon}
      key={`${target.view}:${target.stage ?? ''}`}
      label={label}
      to={commsContactsPath(target)}
    />
  )
  return (
    <SidebarTreeChildren className="sidebar-icon-children">
      {row({ view: 'all' }, t('navigation.contactsAll'), <Icon name="users" />, counts.data?.all ?? 0,
        t('menu.contactCount', { count: counts.data?.all ?? 0 }))}
      {row({ view: 'suggestions' }, t('navigation.mergeSuggestions'), <Icon name="merge" />, counts.data?.suggestions ?? 0,
        t('menu.suggestionCount', { count: counts.data?.suggestions ?? 0 }))}
      {stages && stages.stages.length ? (
        <>
          <SubmenuHeading>{t('navigation.lifecycle')}</SubmenuHeading>
          {stages.stages.map((stage) => row(
            { view: 'all', stage: stage.key, team: stages.teamId },
            stage.label, <Icon name="lifecycleStage" />, stage.count, t('menu.stageCount', { count: stage.count }),
          ))}
        </>
      ) : null}
    </SidebarTreeChildren>
  )
}

/**
 * The Clients menu (docs/plans/2026-09-28-comms/dashboard.md §3): Dashboard,
 * Inbox, Contacts and Settings, one after another — nothing is pinned to the
 * foot of the menu, where a row is a long way from the rows it belongs with.
 * Every row carries its line icon, the submenu rows included. A wide layout
 * opens only the active section's submenu; on a phone this menu is the
 * Clients tab's page, and every row shows at once.
 */
export const CommsSidebarNav = () => {
  const { pathname, search } = useLocation()
  const { t } = useTranslation('comms')
  const { t: tSaved } = useTranslation('commsSavedReplies')
  const single = useNavigationLayout() === 'single'
  const section = commsMenuSection(pathname)
  const counts = useCommsCounts()
  const { endpoints, teams } = useCommsTeams()
  const inboxOpen = commsMenuExpanded('inbox', pathname, single)
  const contactsOpen = commsMenuExpanded('contacts', pathname, single)
  const contactsChildActive = [{ view: 'all' as const }, { view: 'suggestions' as const }]
    .some((row) => isCommsContactsRowActive(row, pathname, search))
    || (pathname === '/comms/customers' && new URLSearchParams(search).has('stage'))
  const onMail = pathname === '/mail' || pathname.startsWith('/mail/')
  const viewRows = VIEWS.map((view) => ({ view, active: isCommsInboxRowActive({ view }, pathname, search) }))
  const teamRowActive = teams.some((team) =>
    isCommsInboxRowActive({ view: 'all', team: team.id }, pathname, search))
  const accounts = endpoints.filter((endpoint) => endpoint.canRead)
  const accountRowActive = accounts.some((endpoint) =>
    isCommsInboxRowActive({ view: 'all', endpoint: endpoint.id }, pathname, search))
  const inboxChildActive = onMail || teamRowActive || accountRowActive || viewRows.some((row) => row.active)
  const openCount = (value: number | undefined) => ({
    value: value ?? 0, label: t('menu.openCount', { count: value ?? 0 }),
  })
  // On a phone this menu is the Clients tab's page. The scroller is the one
  // the native shells clear their tab bar and compose button below, as they
  // do the Channels list, so its last rows stay reachable.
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
          <SidebarNavLink
            active={section === 'dashboard'}
            icon={dashboardIcon}
            label={t('navigation.dashboard')}
            to="/comms/dashboard"
          />
          <SidebarTreePanel>
            <SidebarNavLink
              active={section === 'inbox' && !inboxChildActive}
              activeParent={section === 'inbox' && inboxChildActive}
              count={openCount(counts.data?.all)}
              icon={inboxIcon}
              label={t('navigation.inbox')}
              to={commsInboxPath({ view: 'all' })}
            />
            {inboxOpen ? (
              <SidebarTreeChildren className="sidebar-icon-children">
                {viewRows.map(({ view, active }) => (
                  <SidebarNavLink
                    active={active}
                    child
                    count={openCount(counts.data?.[view])}
                    icon={VIEW_ICONS[view]}
                    key={view}
                    label={t(`views.${view}`)}
                    to={commsInboxPath({ view })}
                  />
                ))}
                {teams.length > 1 ? (
                  <>
                    <SubmenuHeading>{t('navigation.teams')}</SubmenuHeading>
                    {teams.map((team) => (
                      <TeamRow key={team.id} pathname={pathname} search={search} team={team} />
                    ))}
                  </>
                ) : null}
                {accounts.length > 0 ? (
                  <>
                    <SubmenuHeading>{t('navigation.accounts')}</SubmenuHeading>
                    {accounts.map((endpoint) => (
                      <SidebarNavLink
                        active={isCommsInboxRowActive({ view: 'all', endpoint: endpoint.id }, pathname, search)}
                        child
                        icon={<CommsProviderMark provider={endpoint.provider} />}
                        key={endpoint.id}
                        label={endpoint.label}
                        to={commsInboxPath({ view: 'all', endpoint: endpoint.id })}
                      />
                    ))}
                  </>
                ) : null}
                <SidebarNavLink
                  active={onMail}
                  child
                  icon={mailboxesIcon}
                  label={t('navigation.mailboxes')}
                  to="/mail"
                />
              </SidebarTreeChildren>
            ) : null}
          </SidebarTreePanel>
          <SidebarTreePanel>
            <SidebarNavLink
              active={section === 'contacts' && !contactsChildActive}
              activeParent={section === 'contacts' && contactsChildActive}
              icon={contactsIcon}
              label={t('navigation.contacts')}
              to="/comms/customers"
            />
            {contactsOpen ? <ContactsChildren pathname={pathname} search={search} /> : null}
          </SidebarTreePanel>
          <SidebarTreePanel>
            <SidebarNavLink
              active={pathname.startsWith('/comms/accounts')}
              icon={settingsIcon}
              label={t('navigation.settings')}
              to="/comms/accounts"
            />
            <SidebarTreeChildren className="sidebar-icon-children">
              <SidebarNavLink
                active={pathname === '/comms/saved-replies'}
                child
                icon={savedRepliesIcon}
                label={tSaved('title')}
                to="/comms/saved-replies"
              />
              <SidebarNavLink
                active={pathname === '/comms/crm-settings'}
                child
                icon={customerRecordsIcon}
                label={t('navigation.crmSettings')}
                to="/comms/crm-settings"
              />
            </SidebarTreeChildren>
          </SidebarTreePanel>
        </nav>
      </div>
    </aside>
  )
}
