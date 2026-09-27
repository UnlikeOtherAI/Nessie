import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantConfigSummary,
} from '../../../lib/api-client'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { isPersonalAssistantChannel } from '../../../facades/personal-assistant/hooks'
import { sidebarAriaCurrent } from '../../shared/row-a11y'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { IdentityTile } from '../../primitives/IdentityTile'

type PersonalAssistantSidebarEntryProps = {
  active?: boolean
  activeChild?: boolean
  agent?: AgentRecord | null
  /** Matches the rest of the Direct-messages rows. */
  avatarSize?: number
  bootstrapping?: boolean
  onClick: () => void
  onToggleStar: () => void
  starred?: boolean
  token: string | null
  unreadCount?: number
}

type PersonalAssistantConfigBannerProps = {
  agent?: AgentRecord | null
  channel?: ChannelRecord | null
  configSummary?: PersonalAssistantConfigSummary
}

// Drawn only before the assistant's own record has loaded. It is the same tile
// at the same size as the loaded state, so the row does not change shape as it
// resolves.
const AssistantMark = ({ size }: { size: number }) => (
  <svg
    fill="none"
    height={Math.round(size * 0.62)}
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="2"
    viewBox="0 0 24 24"
    width={Math.round(size * 0.62)}
  >
    <path d="M12 3v5" />
    <path d="M9 8h6" />
    <path d="M8 11a4 4 0 018 0v4a4 4 0 01-8 0z" />
  </svg>
)

const assistantPills = (
  t: TFunction,
  agent?: AgentRecord | null,
  channel?: ChannelRecord | null,
  configSummary?: PersonalAssistantConfigSummary,
) => {
  const pills: Array<string> = []

  if (agent?.systemManaged) {
    pills.push(t('personalAssistant.systemManaged'))
  }

  if (agent?.surfacePolicy) {
    pills.push(agent.surfacePolicy === 'dm_only' ? t('personalAssistant.dmOnly') : t('personalAssistant.sharedSurface'))
  } else if (isPersonalAssistantChannel(channel)) {
    pills.push(t('personalAssistant.dmOnly'))
  }

  if (agent?.delegationMode) {
    pills.push(
      agent.delegationMode === 'act_as_requesting_user'
        ? t('personalAssistant.actsAsUser')
        : t('personalAssistant.noDelegation'),
    )
  }

  const providerModel = [agent?.provider, agent?.model]
    .filter(Boolean)
    .join(' / ')
    || [configSummary?.provider, configSummary?.model].filter(Boolean).join(' / ')

  if (providerModel) {
    pills.push(providerModel)
  }

  return pills
}

export const PersonalAssistantSidebarEntry = ({
  active = false,
  activeChild = false,
  agent,
  avatarSize = 18,
  bootstrapping = false,
  onClick,
  onToggleStar,
  starred = false,
  token,
  unreadCount = 0,
}: PersonalAssistantSidebarEntryProps) => {
  const { t } = useTranslation('agents')
  return (
    <button
      aria-current={sidebarAriaCurrent(active && !activeChild)}
      className={`admin-sb-item group ${unreadCount > 0 ? 'unread' : ''} ${activeChild ? 'active-parent' : active ? 'active' : ''}`}
      onClick={onClick}
      type="button"
    >
      {agent ? (
        <AgentAvatar agent={agent} size={avatarSize} token={token} />
      ) : (
        <IdentityTile
          background="var(--accent-soft)"
          color="var(--thinking)"
          fallback={{ kind: 'icon', icon: <AssistantMark size={avatarSize} /> }}
          imageUrl={null}
          label={t('personalAssistant.title')}
          size={avatarSize}
        />
      )}
      <span className="min-w-0 flex-1 truncate text-current">
        {t('personalAssistant.title')}
      </span>
      {bootstrapping ? (
        <span className="ml-1 h-4 w-4 animate-spin rounded-full border border-[var(--overlay-strong)] border-t-[var(--on-accent)]" />
      ) : unreadCount > 0 ? (
        <span className="ml-1 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-[color:var(--accent)] text-[10px] font-bold text-[var(--on-accent)]">
          {unreadCount}
        </span>
      ) : null}
      {agent ? (
        <span
          className={[
            'sidebar-row-star flex-shrink-0 cursor-pointer px-0.5 text-sm leading-none transition-opacity',
            starred
              ? 'ml-1 text-[color:var(--warning-text)] opacity-100'
              : 'ml-auto text-[color:var(--tx3)] opacity-0 group-hover:opacity-100',
          ].join(' ')}
          onClick={(event) => {
            event.stopPropagation()
            onToggleStar()
          }}
        >
          {starred ? '★' : '☆'}
        </span>
      ) : null}
    </button>
  )
}

export const PersonalAssistantConfigBanner = ({
  agent,
  channel,
  configSummary,
}: PersonalAssistantConfigBannerProps) => {
  const { t, i18n } = useTranslation('agents')
  const { token } = useAuthSession()

  if (!isPersonalAssistantChannel(channel)) {
    return null
  }

  const pills = assistantPills(t, agent, channel, configSummary)

  return (
    <Notice className="mx-5 mt-3" padding="lg" radius="xl" tone="info">
      <div className="flex items-start gap-3">
        <AgentAvatar agent={agent} size="md" token={token} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-[var(--tx)]">
              {agent?.name ?? t('personalAssistant.title')}
            </span>
            <Pill radius="chip" size="sm" tone="muted">
              {t('personalAssistant.systemManaged')}
            </Pill>
          </div>
          <p className="mt-1 text-xs leading-5 text-[color:var(--tx2)]">
            {t('personalAssistant.privateDmNotice')}
          </p>
          {pills.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {pills.map((pill) => (
                <Pill key={pill} radius="capsule" size="sm" tone="info" uppercase={false}>
                  {pill}
                </Pill>
              ))}
            </div>
          )}
          {configSummary ? (
            <div className="mt-3 grid gap-2 text-xs leading-5 text-[color:var(--tx2)]">
              <div>
                <span className="font-semibold text-[var(--tx)]">{t('personalAssistant.promptPreview')}</span>{' '}
                {configSummary.systemPromptPreview?.trim() || t('personalAssistant.noCustomPrompt')}
              </div>
              <div>
                <span className="font-semibold text-[var(--tx)]">{t('personalAssistant.enabledTools')}</span>{' '}
                {configSummary.toolIds.length > 0 ? configSummary.toolIds.join(', ') : t('personalAssistant.noToolOverrides')}
              </div>
              <div>
                <span className="font-semibold text-[var(--tx)]">{t('personalAssistant.configUpdated')}</span>{' '}
                {new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
                  dateStyle: 'medium', timeStyle: 'short',
                }).format(new Date(configSummary.updatedAt))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Notice>
  )
}
