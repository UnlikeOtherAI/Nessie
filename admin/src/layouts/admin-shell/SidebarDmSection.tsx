import {
  PersonalAssistantSidebarEntry,
} from '../../components/features/personal-assistant/PersonalAssistantSurface';
import { UserAvatar } from '../../components/shared/UserAvatar';
import { AgentAvatar } from '../../components/shared/AgentAvatar';
import { IdentityTile } from '../../components/primitives/IdentityTile';
import { UserStatusEmoji } from '../../components/primitives/UserStatusEmoji';
import type { AgentRecord } from '../../lib/api-client';
import { isReactNativeWebView } from '../../lib/native-shell';
import { prewarmRowHandlers, usePrewarm } from '../../navigation/prewarm';
import { useAuthSession } from '../../providers/AuthSessionProvider';
import { usePresenceLookup } from '../../providers/PresenceProvider';
import { renderUnreadCount } from './SidebarRow';
import { sidebarAriaCurrent } from '../../components/shared/row-a11y';
import { SidebarMenuSection } from './SidebarMenuSection';
import { SidebarPlusIcon } from './SidebarPlusIcon';
import { GroupDmSidebarLabel } from './GroupDmSidebarLabel';
import { SidebarAgentSessions } from './SidebarAgentSessions';
import { useLocation } from 'react-router-dom';
import { parseThreadIdFromPath } from '../../lib/channel-route';
import { useTranslation } from 'react-i18next';
import { agentDisplayName } from '../../components/features/agents/agent-display-name';
import type {
  SidebarAgentDm,
  SidebarGroupDm,
  SidebarPerson,
  SidebarProductAssistant,
  StarredItem,
} from './types';

type SidebarDmSectionProps = {
  activeDmChannelId?: string;
  currentChannelId?: string;
  dmCollapsed: boolean;
  onNavigateChannel: (channelId: string) => void;
  onNavigateDm: (userId: string) => void;
  onStartNewConversation: () => void;
  onOpenPersonalAssistant: () => void;
  onToggleStar: (type: StarredItem['type'], id: string) => void;
  personalAssistantAgent: AgentRecord | null;
  personalAssistantBootstrapping: boolean;
  personalAssistantChannelId?: string;
  personalAssistantUnreadCount: number;
  sidebarAgentDms: SidebarAgentDm[];
  sidebarGroupDms: SidebarGroupDm[];
  sidebarPeople: SidebarPerson[];
  sidebarProductAssistants: SidebarProductAssistant[];
  starredAgentIds: Set<string>;
  starredChannelIds: Set<string>;
  starredUserIds: Set<string>;
  toggleDmCollapsed: () => void;
  unreadCountByChannelId: Map<string, number>;
};

const GroupDmMark = ({ size }: { size: number }) => (
  <svg
    aria-hidden="true"
    className="shrink-0"
    fill="none"
    height={Math.round(size * 0.72)}
    stroke="currentColor"
    strokeWidth="1.8"
    viewBox="0 0 24 24"
    width={Math.round(size * 0.72)}
  >
    <circle cx="9" cy="8" r="3" />
    <path d="M3.5 20c.5-3.4 2.3-5.1 5.5-5.1s5 1.7 5.5 5.1" />
    <path d="M16.1 5.6a3 3 0 010 5.1M17.1 14.9c2.1.5 3.2 2.2 3.4 5.1" />
  </svg>
);

export const SidebarDmSection = ({
  activeDmChannelId,
  currentChannelId,
  dmCollapsed,
  onNavigateChannel,
  onNavigateDm,
  onStartNewConversation,
  onOpenPersonalAssistant,
  onToggleStar,
  personalAssistantAgent,
  personalAssistantBootstrapping,
  personalAssistantChannelId,
  personalAssistantUnreadCount,
  sidebarAgentDms,
  sidebarGroupDms,
  sidebarPeople,
  sidebarProductAssistants,
  starredAgentIds,
  starredChannelIds,
  starredUserIds,
  toggleDmCollapsed,
  unreadCountByChannelId,
}: SidebarDmSectionProps) => {
  const { t } = useTranslation('shell');
  const { t: agentT } = useTranslation('agents');
  const { token } = useAuthSession();
  const prewarm = usePrewarm();
  const getPresence = usePresenceLookup();
  const nativeTouchShell = isReactNativeWebView();
  const { pathname } = useLocation();
  const selectedSessionId = parseThreadIdFromPath(pathname);
  const avatarSize = nativeTouchShell ? 24 : 18;
  // The Personal Assistant is a fixed product blueprint, so its rendered name
  // follows the interface locale. Agent-authored names remain verbatim.
  const personalAssistantName = personalAssistantAgent
    ? agentDisplayName(personalAssistantAgent, agentT)
    : undefined;
  const personalAssistantDisplayAgent = personalAssistantAgent && personalAssistantName
    ? { ...personalAssistantAgent, name: personalAssistantName }
    : personalAssistantAgent;
  return (
    <SidebarMenuSection
      action={
        <button
          aria-label={t('sidebar.startNewChat')}
          className="admin-sidebar-plus"
          onClick={onStartNewConversation}
          title={t('sidebar.startNewChat')}
          type="button"
        >
          <SidebarPlusIcon />
        </button>
      }
      className="mt-2"
      id="sidebar-nav-direct-messages"
      isCollapsed={dmCollapsed}
      onToggle={toggleDmCollapsed}
      title={t('sidebar.directMessages')}
    >
      {!(
        (personalAssistantAgent && starredAgentIds.has(personalAssistantAgent.id))
        || (personalAssistantChannelId && starredChannelIds.has(personalAssistantChannelId))
      ) ? (
        personalAssistantAgent && personalAssistantChannelId ? <SidebarAgentSessions
          agentId={personalAssistantAgent.id}
          agentName={personalAssistantName ?? personalAssistantAgent.name}
          channelId={personalAssistantChannelId}
          currentChannelId={currentChannelId}
          pathname={pathname}
          entry={<PersonalAssistantSidebarEntry
          active={personalAssistantChannelId === currentChannelId}
          activeChild={Boolean(selectedSessionId && personalAssistantChannelId === currentChannelId)}
          agent={personalAssistantDisplayAgent}
          avatarSize={avatarSize}
          bootstrapping={personalAssistantBootstrapping}
          onClick={onOpenPersonalAssistant}
          onToggleStar={() => {
            if (personalAssistantAgent) {
              onToggleStar('agent', personalAssistantAgent.id);
            }
          }}
          starred={Boolean(
            personalAssistantAgent && starredAgentIds.has(personalAssistantAgent.id),
          )}
          token={token}
          unreadCount={personalAssistantUnreadCount}
          />}
        /> : <PersonalAssistantSidebarEntry
          active={personalAssistantChannelId === currentChannelId}
          agent={personalAssistantDisplayAgent}
          avatarSize={avatarSize}
          bootstrapping={personalAssistantBootstrapping}
          onClick={onOpenPersonalAssistant}
          onToggleStar={() => {
            if (personalAssistantAgent) onToggleStar('agent', personalAssistantAgent.id);
          }}
          starred={false}
          token={token}
          unreadCount={personalAssistantUnreadCount}
        />
      ) : null}
      {sidebarProductAssistants.map((assistant) => {
        if (starredChannelIds.has(assistant.dmChannelId)) return null;

        const unreadCount = unreadCountByChannelId.get(assistant.dmChannelId) ?? 0;
        const entry = (
          <button
            aria-current={sidebarAriaCurrent(currentChannelId === assistant.dmChannelId && !selectedSessionId)}
            key={assistant.productSlug}
            className={`admin-sb-item group ${unreadCount > 0 ? 'unread' : ''} ${currentChannelId === assistant.dmChannelId ? selectedSessionId ? 'active-parent' : 'active' : ''}`}
            onClick={() => onNavigateChannel(assistant.dmChannelId)}
            type="button"
            {...prewarmRowHandlers(prewarm, `/channels/${assistant.dmChannelId}`)}
          >
            <IdentityTile
              background="var(--accent-soft)"
              color="var(--thinking)"
              fallback={{
                kind: 'glyph',
                glyph: assistant.iconGlyph ?? assistant.label.slice(0, 1).toUpperCase(),
              }}
              imageUrl={null}
              label={assistant.label}
              size={avatarSize}
            />
            <span className="min-w-0 flex-1 truncate">{assistant.label}</span>
            {renderUnreadCount(unreadCount)}
          </button>
        );
        return assistant.agentId ? <SidebarAgentSessions
          agentId={assistant.agentId}
          agentName={assistant.label}
          channelId={assistant.dmChannelId}
          currentChannelId={currentChannelId}
          entry={entry}
          key={assistant.productSlug}
          pathname={pathname}
        /> : entry;
      })}
      {sidebarAgentDms.map((agent) => {
        if (starredAgentIds.has(agent.id) || starredChannelIds.has(agent.dmChannelId)) return null;

        const unreadCount = unreadCountByChannelId.get(agent.dmChannelId) ?? 0;
        const displayName = agentDisplayName({
          ...(agent.displayIdentity ?? {}),
          name: agent.label,
        }, agentT);
        const entry = (
          <button
            aria-current={sidebarAriaCurrent(currentChannelId === agent.dmChannelId && !selectedSessionId)}
            key={agent.id}
            className={`admin-sb-item group ${unreadCount > 0 ? 'unread' : ''} ${currentChannelId === agent.dmChannelId ? selectedSessionId ? 'active-parent' : 'active' : ''}`}
            onClick={() => onNavigateChannel(agent.dmChannelId)}
            type="button"
            {...prewarmRowHandlers(prewarm, `/channels/${agent.dmChannelId}`)}
          >
            <AgentAvatar
              agent={{ id: agent.id, name: displayName, role: '' }}
              agentId={agent.agentId}
              size={avatarSize}
              token={token}
            />
            <span className="min-w-0 flex-1 truncate">{displayName}</span>
            {renderUnreadCount(unreadCount)}
          </button>
        );
        return agent.agentId ? <SidebarAgentSessions
          agentId={agent.agentId}
          agentName={displayName}
          channelId={agent.dmChannelId}
          currentChannelId={currentChannelId}
          entry={entry}
          key={agent.id}
          pathname={pathname}
        /> : entry;
      })}
      {sidebarGroupDms.map((group) => {
        if (starredChannelIds.has(group.dmChannelId)) return null;

        const unreadCount = unreadCountByChannelId.get(group.dmChannelId) ?? 0;
        return (
          <button
            aria-current={sidebarAriaCurrent(currentChannelId === group.dmChannelId)}
            key={group.dmChannelId}
            className={`admin-sb-item group ${unreadCount > 0 ? 'unread' : ''} ${currentChannelId === group.dmChannelId ? 'active' : ''}`}
            onClick={() => onNavigateChannel(group.dmChannelId)}
            type="button"
            {...prewarmRowHandlers(prewarm, `/channels/${group.dmChannelId}`)}
          >
            <IdentityTile
              background="var(--overlay)"
              color="var(--tx2)"
              fallback={{ kind: 'icon', icon: <GroupDmMark size={avatarSize} /> }}
              imageUrl={null}
              label={group.label}
              size={avatarSize}
            />
            <GroupDmSidebarLabel label={group.label} />
            {renderUnreadCount(unreadCount)}
          </button>
        );
      })}
      {sidebarPeople.map((person) => {
        if (starredUserIds.has(person.id) || (person.dmChannelId && starredChannelIds.has(person.dmChannelId))) {
          return null;
        }

        const isStarredUser = starredUserIds.has(person.id);
        const unreadCount = person.dmChannelId
          ? unreadCountByChannelId.get(person.dmChannelId) ?? 0
          : 0;
        const presence = getPresence(person.id);
        return (
          <button
            aria-current={sidebarAriaCurrent(
              Boolean(person.dmChannelId && activeDmChannelId === person.dmChannelId),
            )}
            key={person.id}
            className={`admin-sb-item group ${unreadCount > 0 ? 'unread' : ''} ${person.dmChannelId && activeDmChannelId === person.dmChannelId ? 'active' : ''}`}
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
              <UserStatusEmoji
                statusEmoji={presence?.statusEmoji}
                statusLabel={presence?.statusLabel}
              />
            </span>
            {renderUnreadCount(unreadCount)}
            <span
              className={[
                'sidebar-row-star flex-shrink-0 cursor-pointer px-0.5 text-sm leading-none transition-opacity',
                isStarredUser
                  ? 'ml-1 text-[color:var(--warning-text)] opacity-100'
                  : 'ml-auto text-[color:var(--tx3)] opacity-0 group-hover:opacity-100',
              ].join(' ')}
              onClick={(e) => {
                e.stopPropagation();
                onToggleStar('user', person.id);
              }}
            >
              {isStarredUser ? '★' : '☆'}
            </span>
          </button>
        );
      })}
    </SidebarMenuSection>
  );
};
