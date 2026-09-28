import { useTranslation } from 'react-i18next';
import { UserAvatar } from '../../components/shared/UserAvatar';
import { UserStatusEmoji } from '../../components/primitives/UserStatusEmoji';
import { sidebarAriaCurrent } from '../../components/shared/row-a11y';
import { isReactNativeWebView } from '../../lib/native-shell';
import { prewarmRowHandlers, usePrewarm } from '../../navigation/prewarm';
import { useAuthSession } from '../../providers/AuthSessionProvider';
import { usePresenceLookup } from '../../providers/PresenceProvider';
import { renderUnreadCount } from './SidebarRow';
import type { SidebarPerson } from './types';

type SidebarPersonRowProps = {
  activeDmChannelId?: string;
  onNavigateDm: (userId: string) => void;
  onToggleStar: (userId: string) => void;
  person: SidebarPerson;
  starred: boolean;
  unreadCount: number;
};

/**
 * A person's DM row, shared by Starred and Direct messages so the two never
 * drift. The viewer's own row carries a muted "you" after the name.
 */
export const SidebarPersonRow = ({
  activeDmChannelId,
  onNavigateDm,
  onToggleStar,
  person,
  starred,
  unreadCount,
}: SidebarPersonRowProps) => {
  const { t } = useTranslation('shell');
  const { token } = useAuthSession();
  const prewarm = usePrewarm();
  const getPresence = usePresenceLookup();
  const nativeTouchShell = isReactNativeWebView();
  const avatarSize = nativeTouchShell ? 24 : 18;
  const presence = getPresence(person.id);
  const active = Boolean(person.dmChannelId && activeDmChannelId === person.dmChannelId);
  return (
    <button
      aria-current={sidebarAriaCurrent(active)}
      className={`admin-sb-item group ${unreadCount > 0 ? 'unread' : ''} ${active ? 'active' : ''}`}
      onClick={() => onNavigateDm(person.id)}
      type="button"
      // A person with no DM channel yet has nothing to warm: opening
      // the conversation creates it, so there is no id to fetch.
      {...(person.dmChannelId
        ? prewarmRowHandlers(prewarm, `/channels/${person.dmChannelId}`)
        : {})}
    >
      <UserAvatar
        avatarAttachmentId={person.avatarAttachmentId ?? undefined}
        avatarUrl={person.avatarUrl ?? undefined}
        displayName={person.label}
        presenceRingWidth={nativeTouchShell ? 3 : undefined}
        ringColor={nativeTouchShell ? 'var(--sb)' : undefined}
        showPresence={nativeTouchShell}
        showStatus={false}
        size={avatarSize}
        token={token}
        userId={person.id}
      />
      <span className="min-w-0 flex flex-1 items-center gap-1 overflow-hidden">
        <span className="truncate">{person.label}</span>
        {person.isViewer ? (
          <span className="flex-shrink-0 text-[color:var(--tx3)]">{t('sidebar.you')}</span>
        ) : null}
        <UserStatusEmoji
          statusEmoji={presence?.statusEmoji}
          statusLabel={presence?.statusLabel}
        />
      </span>
      {renderUnreadCount(unreadCount)}
      <span
        className={[
          'sidebar-row-star flex-shrink-0 cursor-pointer px-0.5 text-sm leading-none transition-opacity',
          starred
            ? 'ml-1 text-[color:var(--warning-text)] opacity-100'
            : 'ml-auto text-[color:var(--tx3)] opacity-0 group-hover:opacity-100',
        ].join(' ')}
        onClick={(e) => {
          e.stopPropagation();
          onToggleStar(person.id);
        }}
      >
        {starred ? '★' : '☆'}
      </span>
    </button>
  );
};
