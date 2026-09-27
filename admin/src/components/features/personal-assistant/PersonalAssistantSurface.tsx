import type { AgentRecord } from '../../../lib/api-client'
import { useTranslation } from 'react-i18next'
import { sidebarAriaCurrent } from '../../shared/row-a11y'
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
