import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { useChannelsInboxUnread } from '../../../facades/channels/hooks'
import {
  mailAllInboxesPath,
  mailPath,
  type useConnectedMailAccounts,
  type useConnectedMailSummary,
} from '../../../facades/mail/hooks'
import { connectedMailSettingsPath } from '../../../facades/mail/settings-path'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Icon } from '../../primitives/icons'
import { MailProviderMark } from '../../shared/MailProviderMark'
import { ProjectAvatar } from '../../shared/ProjectAvatar'

export type SelectedUnreadChannel = {
  channelId: string
  groupLabel: string
  href: string
  label: string
  lastMessageAt: string
  preview: string
  unreadCount: number
}

type MailAccountRow = NonNullable<ReturnType<typeof useConnectedMailAccounts>['data']>[number]
type MailSummaryData = ReturnType<typeof useConnectedMailSummary>['data']
type InboxUnreadData = NonNullable<ReturnType<typeof useChannelsInboxUnread>['data']>
type UnreadChannelRow = InboxUnreadData['direct'][number]

export const formatInboxTimestamp = (iso: string, locale?: string): string => {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleString(locale || undefined, {
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
  })
}

export const ChannelsInboxMailSection = ({
  mailAccounts,
  mailAccountsError = false,
  mailAccountsPending = false,
  mailSummary,
  threadsUnreadTotal,
}: {
  mailAccounts: MailAccountRow[]
  mailAccountsError?: boolean
  mailAccountsPending?: boolean
  mailSummary: MailSummaryData
  threadsUnreadTotal?: number
}) => {
  const { t } = useTranslation(['inbox', 'mailConnections', 'shell'])
  const openRoute = useOpenRoute()
  const personalSettingsPath = usePersonalSettingsPath()

  return (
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
            {(threadsUnreadTotal ?? 0) > 0 ? (
              <span className="admin-badge admin-badge-neutral">{threadsUnreadTotal}</span>
            ) : null}
          </button>
        </div>
      </div>

      {mailAccounts.length === 0 ? (
        mailAccountsPending ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('mailConnections:mail.loadingAccounts')}</p>
        ) : mailAccountsError ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('mailConnections:mail.accountsError')}</p>
        ) : (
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
              onClick={() => void openRoute(personalSettingsPath('/settings/accounts'))}
              type="button"
            >
              {t('mailConnections:inbox.connectEmail')}
            </button>
          </div>
        )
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
  )
}

const UnreadChannelCard = ({
  channels,
  groupLabel,
  icon,
  markPending,
  onMarkChannelRead,
  onMarkSectionRead,
  onOpenOrPreview,
  prefixHash,
  selectedChannelId,
  title,
  totalUnread,
}: {
  channels: UnreadChannelRow[]
  groupLabel: string
  icon: ReactNode
  markPending: boolean
  onMarkChannelRead: (channelId: string) => void
  onMarkSectionRead: () => void
  onOpenOrPreview: (item: SelectedUnreadChannel) => void
  prefixHash: boolean
  selectedChannelId?: string
  title: string
  totalUnread?: number
}) => {
  const { i18n, t } = useTranslation(['inbox'])
  const locale = i18n.resolvedLanguage ?? i18n.language
  return (
    <div className="rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)]">
      <div className="flex items-center justify-between gap-3 border-b border-[color:var(--sep)] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {icon}
          <span className="truncate text-sm font-semibold text-[color:var(--tx)]">{title}</span>
          <span className="admin-badge admin-badge-neutral">{totalUnread}</span>
        </div>
        <button
          className="admin-button admin-button-secondary text-xs"
          disabled={markPending}
          onClick={onMarkSectionRead}
          type="button"
        >
          {t('inbox:markAllRead')}
        </button>
      </div>
      <ul className="divide-y divide-[color:var(--sep)]">
        {channels.map((ch) => (
          <li
            className={`flex items-center justify-between gap-3 px-4 py-2.5 ${
              selectedChannelId === ch.channelId ? 'bg-[color:var(--surface)]' : ''
            }`}
            key={ch.channelId}
          >
            <button
              className="min-w-0 flex-1 text-left"
              onClick={() => onOpenOrPreview({ ...ch, groupLabel })}
              type="button"
            >
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium text-[color:var(--tx)]">
                  {prefixHash ? `#${ch.label}` : ch.label}
                </span>
                <span className="text-xs text-[color:var(--tx3)]">
                  {formatInboxTimestamp(ch.lastMessageAt, locale)}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-[color:var(--tx2)]">{ch.preview}</p>
            </button>
            <div className="flex shrink-0 items-center gap-2">
              <span className="admin-badge admin-badge-accent">{ch.unreadCount}</span>
              <button
                className="admin-button admin-button-secondary text-xs"
                disabled={markPending}
                onClick={() => onMarkChannelRead(ch.channelId)}
                type="button"
              >
                {t('inbox:unread.markRead')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export const ChannelsInboxUnreadGroups = ({
  directUnreadTotal,
  markPending,
  onMarkChannelRead,
  onMarkProjectRead,
  onMarkScopeRead,
  onOpenOrPreview,
  selectedChannelId,
  sharedUnreadTotal,
  visibleDirect,
  visibleProjects,
  visibleShared,
}: {
  directUnreadTotal?: number
  markPending: boolean
  onMarkChannelRead: (channelId: string) => void
  onMarkProjectRead: (projectId: string) => void
  onMarkScopeRead: (scope: 'direct' | 'shared') => void
  onOpenOrPreview: (item: SelectedUnreadChannel) => void
  selectedChannelId?: string
  sharedUnreadTotal?: number
  visibleDirect: UnreadChannelRow[]
  visibleProjects: InboxUnreadData['projects']
  visibleShared: UnreadChannelRow[]
}) => {
  const { t } = useTranslation(['inbox', 'mailConnections'])
  const { token } = useAuthSession()

  return (
    <div className="grid grid-cols-1 gap-4">
      {visibleProjects.map((project) => (
        <UnreadChannelCard
          channels={project.channels}
          groupLabel={project.name}
          icon={project.icon
            ? <ProjectAvatar avatarEmoji={project.icon} size={18} token={token} />
            : <Icon name="folder" size="sm" />}
          key={project.projectId}
          markPending={markPending}
          onMarkChannelRead={onMarkChannelRead}
          onMarkSectionRead={() => onMarkProjectRead(project.projectId)}
          onOpenOrPreview={onOpenOrPreview}
          prefixHash
          selectedChannelId={selectedChannelId}
          title={project.name}
          totalUnread={project.unreadCount}
        />
      ))}

      {visibleDirect.length > 0 ? (
        <UnreadChannelCard
          channels={visibleDirect}
          groupLabel={t('mailConnections:inbox.direct')}
          icon={<Icon name="message" size="sm" />}
          markPending={markPending}
          onMarkChannelRead={onMarkChannelRead}
          onMarkSectionRead={() => onMarkScopeRead('direct')}
          onOpenOrPreview={onOpenOrPreview}
          prefixHash={false}
          selectedChannelId={selectedChannelId}
          title={t('mailConnections:inbox.direct')}
          totalUnread={directUnreadTotal}
        />
      ) : null}

      {visibleShared.length > 0 ? (
        <UnreadChannelCard
          channels={visibleShared}
          groupLabel={t('mailConnections:inbox.shared')}
          icon={<Icon name="channel" size="sm" />}
          markPending={markPending}
          onMarkChannelRead={onMarkChannelRead}
          onMarkSectionRead={() => onMarkScopeRead('shared')}
          onOpenOrPreview={onOpenOrPreview}
          prefixHash
          selectedChannelId={selectedChannelId}
          title={t('mailConnections:inbox.shared')}
          totalUnread={sharedUnreadTotal}
        />
      ) : null}
    </div>
  )
}

export const ChannelsInboxPreviewPane = ({
  markPending,
  onClearSelection,
  onMarkChannelRead,
  selectedChannel,
}: {
  markPending: boolean
  onClearSelection: () => void
  onMarkChannelRead: (channelId: string) => void
  selectedChannel: SelectedUnreadChannel | null
}) => {
  const { i18n, t } = useTranslation(['inbox'])
  const openRoute = useOpenRoute()
  const locale = i18n.resolvedLanguage ?? i18n.language

  if (!selectedChannel) return null

  return (
    <aside className="hidden w-96 shrink-0 flex-col bg-[color:var(--panel)] p-5 md:flex">
      <div className="flex flex-1 flex-col justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[color:var(--tx3)]">
            {selectedChannel.groupLabel}
          </p>
          <h3 className="mt-1 text-base font-semibold text-[color:var(--tx)]">
            {selectedChannel.label}
          </h3>
          <p className="mt-0.5 text-xs text-[color:var(--tx3)]">
            {formatInboxTimestamp(selectedChannel.lastMessageAt, locale)}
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
            disabled={markPending}
            onClick={() => {
              onMarkChannelRead(selectedChannel.channelId)
              onClearSelection()
            }}
            type="button"
          >
            {t('inbox:unread.markRead')}
          </button>
        </div>
      </div>
    </aside>
  )
}
