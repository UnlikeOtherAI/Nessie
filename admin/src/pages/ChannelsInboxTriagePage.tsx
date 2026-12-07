import { useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Icon } from '../components/primitives/icons'
import { TabBar } from '../components/primitives/TabBar'
import { EmptyState } from '../components/shared/EmptyState'
import { MailProviderMark } from '../components/shared/MailProviderMark'
import { ProjectAvatar } from '../components/shared/ProjectAvatar'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  useChannelsInboxUnread,
  useMarkChannelsInboxRead,
} from '../facades/channels/hooks'
import {
  mailAllInboxesPath,
  mailPath,
  useConnectedMailAccounts,
  useConnectedMailSummary,
} from '../facades/mail/hooks'
import { connectedMailSettingsPath } from '../facades/mail/settings-path'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { usePhoneLayout } from '../navigation/mobile-shell'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../navigation/usePersonalSettingsPath'
import { useTabParam } from '../navigation/useTabParam'

const UNREAD_SECTIONS = ['all', 'projects', 'direct', 'shared'] as const
type UnreadSection = (typeof UNREAD_SECTIONS)[number]

type SelectedUnreadChannel = {
  channelId: string
  groupLabel: string
  href: string
  label: string
  lastMessageAt: string
  preview: string
  unreadCount: number
}

export const ChannelsInboxTriagePage = () => {
  const { t } = useTranslation(['inbox', 'mailConnections', 'shell'])
  const { pathname } = useLocation()
  const single = usePhoneLayout()
  const openRoute = useOpenRoute()
  const personalSettingsPath = usePersonalSettingsPath()
  const { token } = useAuthSession()

  const isUnreadOnlyPage = pathname === '/channels/inbox/unread'
  const [section, setSection] = useTabParam<UnreadSection>('section', UNREAD_SECTIONS, 'all')

  const inboxUnreadQuery = useChannelsInboxUnread()
  const markRead = useMarkChannelsInboxRead()
  const mailAccountsQuery = useConnectedMailAccounts()
  const mailSummaryQuery = useConnectedMailSummary()

  const [selectedChannel, setSelectedChannel] = useState<SelectedUnreadChannel | null>(null)

  const mailAccounts = mailAccountsQuery.data ?? []
  const mailSummary = mailSummaryQuery.data
  const unread = inboxUnreadQuery.data

  const unreadItemsCount = useMemo(() => {
    if (!unread) return 0
    return unread.projectsUnreadTotal + unread.directUnreadTotal + unread.sharedUnreadTotal
  }, [unread])

  const formatTimestamp = (iso: string): string => {
    const parsed = new Date(iso)
    if (Number.isNaN(parsed.getTime())) return ''
    return parsed.toLocaleString(undefined, {
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      month: 'short',
    })
  }

  const openOrPreviewChannel = (item: SelectedUnreadChannel) => {
    if (single) {
      void openRoute(item.href)
      return
    }
    setSelectedChannel(item)
  }

  const showProjects = section === 'all' || section === 'projects'
  const showDirect = section === 'all' || section === 'direct'
  const showShared = section === 'all' || section === 'shared'

  const visibleProjects = showProjects ? (unread?.projects ?? []) : []
  const visibleDirect = showDirect ? (unread?.direct ?? []) : []
  const visibleShared = showShared ? (unread?.shared ?? []) : []
  const hasVisibleUnreadChannels =
    visibleProjects.length > 0 || visibleDirect.length > 0 || visibleShared.length > 0

  return (
    <section className="flex h-full min-h-0 flex-col bg-[color:var(--main)]">
      <ScreenHeader
        actions={[
          ...(unread?.threadsUnreadTotal
            ? [{
                collapse: 'never' as const,
                id: 'open-threads',
                label: t('shell:sidebar.threads'),
                onSelect: () => void openRoute('/channels/inbox/threads'),
                priority: 60,
              }]
            : []),
          ...(unreadItemsCount > 0 && (section === 'direct' || section === 'shared')
            ? [{
                collapse: 'never' as const,
                disabled: markRead.isPending,
                id: 'mark-section-read',
                label: t('markAllRead'),
                onSelect: () => markRead.mutate({ scope: section }),
                priority: 70,
              }]
            : []),
        ]}
        title={isUnreadOnlyPage ? t('inbox:unread.title') : t('shell:sidebar.inbox')}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className={`min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5 ${
          !single ? 'md:border-r md:border-[color:var(--sep)]' : ''
        }`}>
          <div className="mx-auto flex max-w-4xl flex-col gap-6">
            {!isUnreadOnlyPage ? (
              <section className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-[0.06em] text-[color:var(--tx3)]">
                    {t('mailConnections:inbox.connectedMailHeading')}
                  </h2>
                  <div className="flex items-center gap-2">
                    {mailAccounts.length >= 2 ? (
                      <button
                        className="admin-button admin-button-secondary text-xs"
                        onClick={() => void openRoute(mailAllInboxesPath)}
                        type="button"
                      >
                        <Icon name="mailboxes" size="xs" />
                        <span>{t('mailConnections:inbox.allInboxes')}</span>
                        {(mailSummary?.totalUnread ?? 0) > 0 ? (
                          <span className="admin-badge admin-badge-neutral">{mailSummary?.totalUnread}</span>
                        ) : null}
                      </button>
                    ) : null}
                    <button
                      className="admin-button admin-button-secondary text-xs"
                      onClick={() => void openRoute('/channels/inbox/threads')}
                      type="button"
                    >
                      <Icon name="conversations" size="xs" />
                      <span>{t('shell:sidebar.threads')}</span>
                      {(unread?.threadsUnreadTotal ?? 0) > 0 ? (
                        <span className="admin-badge admin-badge-neutral">{unread?.threadsUnreadTotal}</span>
                      ) : null}
                    </button>
                  </div>
                </div>

                {mailAccounts.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[color:var(--tx)]">
                        {t('mailConnections:inbox.noConnectedAccounts')}
                      </p>
                      <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
                        {t('mailConnections:inbox.connectEmailHelp')}
                      </p>
                    </div>
                    <button
                      className="admin-button admin-button-primary"
                      onClick={() => void openRoute(personalSettingsPath('accounts'))}
                      type="button"
                    >
                      {t('mailConnections:inbox.connectEmail')}
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {mailAccounts.map((account) => {
                      const summary = mailSummary?.accounts.find(
                        (entry) => entry.accountId === account.id && entry.source === account.source,
                      )
                      const status = summary?.status ?? (
                        account.status === 'needs_reauthorization'
                          ? 'needs_reauthorization'
                          : account.status === 'active'
                            ? 'ok'
                            : 'degraded'
                      )
                      const count = summary?.unreadCount ?? 0
                      return (
                        <div
                          className="flex items-center justify-between gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-3.5"
                          key={`${account.source}:${account.id}`}
                        >
                          <button
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            onClick={() => void openRoute(mailPath({ accountId: account.id, source: account.source }))}
                            type="button"
                          >
                            <MailProviderMark address={account.address} size={22} source={account.source} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-[color:var(--tx)]">
                                  {account.label || account.address}
                                </span>
                                {account.scope === 'personal' ? (
                                  <span
                                    className="inline-flex items-center gap-1 rounded bg-[color:var(--surface)] px-1.5 py-0.5 text-[11px] text-[color:var(--tx3)]"
                                    title={t('mailConnections:inbox.onlyYou')}
                                  >
                                    <Icon name="lock" size="xs" />
                                    {t('mailConnections:inbox.onlyYou')}
                                  </span>
                                ) : null}
                              </div>
                              <p className="truncate text-xs text-[color:var(--tx3)]">{account.address}</p>
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-2">
                            {count > 0 ? (
                              <span className="admin-badge admin-badge-accent">{count}</span>
                            ) : null}
                            {status !== 'ok' ? (
                              <button
                                className="admin-button admin-button-secondary text-xs"
                                onClick={() => void openRoute(connectedMailSettingsPath(account))}
                                type="button"
                              >
                                {t('mailConnections:mail.reconnect')}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            ) : null}

            <section className="grid gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xs font-semibold uppercase tracking-[0.06em] text-[color:var(--tx3)]">
                  {t('inbox:unread.channelsHeading')}
                </h2>
                {isUnreadOnlyPage ? (
                  <TabBar
                    ariaLabel={t('inbox:unread.filterBySection')}
                    items={[
                      { label: t('mailConnections:mail.filters.all'), value: 'all' },
                      { label: t('mailConnections:inbox.projects'), value: 'projects' },
                      { label: t('mailConnections:inbox.direct'), value: 'direct' },
                      { label: t('mailConnections:inbox.shared'), value: 'shared' },
                    ]}
                    onChange={setSection}
                    size="sm"
                    value={section}
                  />
                ) : (
                  <button
                    className="text-xs font-medium text-[color:var(--lnk)] hover:underline"
                    onClick={() => void openRoute('/channels/inbox/unread')}
                    type="button"
                  >
                    {t('inbox:unread.openTriage')}
                  </button>
                )}
              </div>

              <QueryState
                errorLabel={t('inbox:unread.loadError')}
                loadingLabel={t('inbox:unread.loading')}
                query={inboxUnreadQuery}
              >
                {() =>
                  !hasVisibleUnreadChannels ? (
                    <EmptyState title={t('inbox:unread.allCaughtUp')}>
                      {t('inbox:unread.emptyDescription')}
                    </EmptyState>
                  ) : (
                    <div className="grid gap-4">
                      {visibleProjects.map((project) => (
                        <div
                          className="rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)]"
                          key={project.projectId}
                        >
                          <div className="flex items-center justify-between gap-3 border-b border-[color:var(--sep)] px-4 py-2.5">
                            <div className="flex min-w-0 items-center gap-2">
                              {project.icon ? (
                                <ProjectAvatar avatarEmoji={project.icon} size={18} token={token} />
                              ) : (
                                <Icon name="folder" size="sm" />
                              )}
                              <span className="truncate text-sm font-semibold text-[color:var(--tx)]">
                                {project.name}
                              </span>
                              <span className="admin-badge admin-badge-neutral">{project.unreadCount}</span>
                            </div>
                            <button
                              className="admin-button admin-button-secondary text-xs"
                              disabled={markRead.isPending}
                              onClick={() => markRead.mutate({ projectId: project.projectId, scope: 'project' })}
                              type="button"
                            >
                              {t('inbox:markAllRead')}
                            </button>
                          </div>
                          <ul className="divide-y divide-[color:var(--sep)]">
                            {project.channels.map((ch) => {
                              const selected = selectedChannel?.channelId === ch.channelId
                              return (
                                <li
                                  className={`flex items-center justify-between gap-3 px-4 py-2.5 ${
                                    selected ? 'bg-[color:var(--surface)]' : ''
                                  }`}
                                  key={ch.channelId}
                                >
                                  <button
                                    className="min-w-0 flex-1 text-left"
                                    onClick={() => openOrPreviewChannel({ ...ch, groupLabel: project.name })}
                                    type="button"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="truncate text-sm font-medium text-[color:var(--tx)]">
                                        #{ch.label}
                                      </span>
                                      <span className="text-xs text-[color:var(--tx3)]">
                                        {formatTimestamp(ch.lastMessageAt)}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 truncate text-xs text-[color:var(--tx2)]">{ch.preview}</p>
                                  </button>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <span className="admin-badge admin-badge-accent">{ch.unreadCount}</span>
                                    <button
                                      className="admin-button admin-button-secondary text-xs"
                                      disabled={markRead.isPending}
                                      onClick={() => markRead.mutate({ channelId: ch.channelId, scope: 'channel' })}
                                      type="button"
                                    >
                                      {t('inbox:unread.markRead')}
                                    </button>
                                  </div>
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      ))}

                      {visibleDirect.length > 0 ? (
                        <div className="rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)]">
                          <div className="flex items-center justify-between gap-3 border-b border-[color:var(--sep)] px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <Icon name="message" size="sm" />
                              <span className="text-sm font-semibold text-[color:var(--tx)]">
                                {t('mailConnections:inbox.direct')}
                              </span>
                              <span className="admin-badge admin-badge-neutral">{unread?.directUnreadTotal}</span>
                            </div>
                            <button
                              className="admin-button admin-button-secondary text-xs"
                              disabled={markRead.isPending}
                              onClick={() => markRead.mutate({ scope: 'direct' })}
                              type="button"
                            >
                              {t('inbox:markAllRead')}
                            </button>
                          </div>
                          <ul className="divide-y divide-[color:var(--sep)]">
                            {visibleDirect.map((ch) => (
                              <li
                                className={`flex items-center justify-between gap-3 px-4 py-2.5 ${
                                  selectedChannel?.channelId === ch.channelId ? 'bg-[color:var(--surface)]' : ''
                                }`}
                                key={ch.channelId}
                              >
                                <button
                                  className="min-w-0 flex-1 text-left"
                                  onClick={() =>
                                    openOrPreviewChannel({
                                      ...ch,
                                      groupLabel: t('mailConnections:inbox.direct'),
                                    })
                                  }
                                  type="button"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-sm font-medium text-[color:var(--tx)]">
                                      {ch.label}
                                    </span>
                                    <span className="text-xs text-[color:var(--tx3)]">
                                      {formatTimestamp(ch.lastMessageAt)}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 truncate text-xs text-[color:var(--tx2)]">{ch.preview}</p>
                                </button>
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="admin-badge admin-badge-accent">{ch.unreadCount}</span>
                                  <button
                                    className="admin-button admin-button-secondary text-xs"
                                    disabled={markRead.isPending}
                                    onClick={() => markRead.mutate({ channelId: ch.channelId, scope: 'channel' })}
                                    type="button"
                                  >
                                    {t('inbox:unread.markRead')}
                                  </button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      {visibleShared.length > 0 ? (
                        <div className="rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)]">
                          <div className="flex items-center justify-between gap-3 border-b border-[color:var(--sep)] px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <Icon name="channel" size="sm" />
                              <span className="text-sm font-semibold text-[color:var(--tx)]">
                                {t('mailConnections:inbox.shared')}
                              </span>
                              <span className="admin-badge admin-badge-neutral">{unread?.sharedUnreadTotal}</span>
                            </div>
                            <button
                              className="admin-button admin-button-secondary text-xs"
                              disabled={markRead.isPending}
                              onClick={() => markRead.mutate({ scope: 'shared' })}
                              type="button"
                            >
                              {t('inbox:markAllRead')}
                            </button>
                          </div>
                          <ul className="divide-y divide-[color:var(--sep)]">
                            {visibleShared.map((ch) => (
                              <li
                                className={`flex items-center justify-between gap-3 px-4 py-2.5 ${
                                  selectedChannel?.channelId === ch.channelId ? 'bg-[color:var(--surface)]' : ''
                                }`}
                                key={ch.channelId}
                              >
                                <button
                                  className="min-w-0 flex-1 text-left"
                                  onClick={() =>
                                    openOrPreviewChannel({
                                      ...ch,
                                      groupLabel: t('mailConnections:inbox.shared'),
                                    })
                                  }
                                  type="button"
                                >
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-sm font-medium text-[color:var(--tx)]">
                                      #{ch.label}
                                    </span>
                                    <span className="text-xs text-[color:var(--tx3)]">
                                      {formatTimestamp(ch.lastMessageAt)}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 truncate text-xs text-[color:var(--tx2)]">{ch.preview}</p>
                                </button>
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="admin-badge admin-badge-accent">{ch.unreadCount}</span>
                                  <button
                                    className="admin-button admin-button-secondary text-xs"
                                    disabled={markRead.isPending}
                                    onClick={() => markRead.mutate({ channelId: ch.channelId, scope: 'channel' })}
                                    type="button"
                                  >
                                    {t('inbox:unread.markRead')}
                                  </button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  )
                }
              </QueryState>
            </section>
          </div>
        </div>

        {!single ? (
          <aside className="hidden w-96 shrink-0 flex-col bg-[color:var(--panel)] p-5 md:flex">
            {selectedChannel ? (
              <div className="flex flex-1 flex-col justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[color:var(--tx3)]">
                    {selectedChannel.groupLabel}
                  </p>
                  <h3 className="mt-1 text-base font-semibold text-[color:var(--tx)]">
                    {selectedChannel.label}
                  </h3>
                  <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
                    {formatTimestamp(selectedChannel.lastMessageAt)}
                  </p>
                  <div className="mt-4 rounded-xl border border-[color:var(--sep)] bg-[color:var(--main)] p-4 text-sm text-[color:var(--tx2)]">
                    {selectedChannel.preview}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    className="admin-button admin-button-primary flex-1"
                    onClick={() => void openRoute(selectedChannel.href)}
                    type="button"
                  >
                    {t('inbox:unread.openConversation')}
                  </button>
                  <button
                    className="admin-button admin-button-secondary"
                    disabled={markRead.isPending}
                    onClick={() => {
                      markRead.mutate({ channelId: selectedChannel.channelId, scope: 'channel' })
                      setSelectedChannel(null)
                    }}
                    type="button"
                  >
                    {t('inbox:unread.markRead')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center text-center text-sm text-[color:var(--tx3)]">
                {t('inbox:unread.selectPreview')}
              </div>
            )}
          </aside>
        ) : null}
      </div>
    </section>
  )
}
