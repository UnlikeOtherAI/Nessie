import { useEffect } from 'react';
import type { AgentRecord, ChannelRecord } from '../../lib/api-client';
import { NATIVE_LIST_SURFACE_EVENT } from '../../lib/native-chrome-theme';
import { useLocation } from 'react-router-dom';
import { useScrollMemory } from '../../hooks/useScrollMemory';
import { isReactNativeWebView } from '../../lib/native-shell';
import { SidebarChannelsSection } from './SidebarChannelsSection';
import { SidebarDmSection } from './SidebarDmSection';
import { SidebarProjectsSection } from './SidebarProjectsSection';
import { SidebarStarredSection } from './SidebarStarredSection';
import { SidebarTreePanel } from '../../components/primitives/SidebarTree';
import { renderUnreadCount } from './SidebarRow';
import { sidebarAriaCurrent } from '../../components/shared/row-a11y';
import { useTranslation } from 'react-i18next';
import type {
  CreateChannelTarget,
  RevealedChannel,
  SidebarAgentDm,
  SidebarGroupDm,
  SidebarMenu,
  SidebarPerson,
  SidebarProductAssistant,
  SidebarProject,
  StarredItem,
  VisibleStarredEntry,
} from './types';

type SidebarNavProps = {
  attentionCountByProjectId: Map<string, number>;
  activeDmChannelId?: string;
  channelsCollapsed: boolean;
  currentChannelId?: string;
  currentProjectId?: string;
  dmCollapsed: boolean;
  onNavigateAgent: (agentId: string) => void;
  onNavigateChannel: (channelId: string) => void;
  onNavigateThreads: () => void;
  onNavigateUnreadMessages: () => void;
  onNavigateDm: (userId: string) => void;
  onNavigateNewConversation: () => void;
  onNavigateProject: (projectId: string) => void;
  onOpenCreateChannel: (target?: CreateChannelTarget) => void;
  onOpenCreateProject: () => void;
  onOpenPersonalAssistant: () => void;
  onOpenProjectSettings: (projectId: string) => void;
  onToggleStar: (type: StarredItem['type'], id: string) => void;
  personalAssistantAgent: AgentRecord | null;
  personalAssistantBootstrapping: boolean;
  personalAssistantChannelId?: string;
  personalAssistantUnreadCount: number;
  projectsCollapsed: boolean;
  revealedChannel: RevealedChannel | null;
  setSidebarMenu: (updater: (current: SidebarMenu) => SidebarMenu) => void;
  sidebarAgentDms: SidebarAgentDm[];
  sidebarGroupDms: SidebarGroupDm[];
  sidebarMenu: SidebarMenu;
  sidebarProjects: SidebarProject[];
  sidebarProjectsLoaded: boolean;
  sidebarPeople: SidebarPerson[];
  sidebarProductAssistants: SidebarProductAssistant[];
  starredAgentIds: Set<string>;
  starredChannelIds: Set<string>;
  starredCollapsed: boolean;
  starredProjectIds: Set<string>;
  starredUserIds: Set<string>;
  teamIdByProjectId: Map<string, string>;
  toggleChannelsCollapsed: () => void;
  toggleDmCollapsed: () => void;
  toggleProjectsCollapsed: () => void;
  toggleStarredCollapsed: () => void;
  unreadCountByChannelId: Map<string, number>;
  visibleSidebarProjects: SidebarProject[];
  visibleStarredEntries: VisibleStarredEntry[];
  standaloneChannels: ChannelRecord[];
  threadsUnreadCount: number;
  unreadDirectMessageCount: number;
};

export const SidebarNav = (props: SidebarNavProps) => {
  const { t } = useTranslation('shell');
  const { pathname } = useLocation();
  const {
    attentionCountByProjectId,
    activeDmChannelId,
    channelsCollapsed,
    currentChannelId,
    currentProjectId,
    dmCollapsed,
    onNavigateAgent,
    onNavigateChannel,
    onNavigateThreads,
    onNavigateUnreadMessages,
    onNavigateDm,
    onNavigateNewConversation,
    onNavigateProject,
    onOpenCreateChannel,
    onOpenCreateProject,
    onOpenPersonalAssistant,
    onOpenProjectSettings,
    onToggleStar,
    personalAssistantAgent,
    personalAssistantBootstrapping,
    personalAssistantChannelId,
    personalAssistantUnreadCount,
    projectsCollapsed,
    revealedChannel,
    setSidebarMenu,
    sidebarAgentDms,
    sidebarGroupDms,
    sidebarMenu,
    sidebarProjects,
    sidebarProjectsLoaded,
    sidebarPeople,
    sidebarProductAssistants,
    starredAgentIds,
    starredChannelIds,
    starredCollapsed,
    starredProjectIds,
    starredUserIds,
    teamIdByProjectId,
    toggleChannelsCollapsed,
    toggleDmCollapsed,
    toggleProjectsCollapsed,
    toggleStarredCollapsed,
    unreadCountByChannelId,
    visibleSidebarProjects,
    visibleStarredEntries,
    standaloneChannels,
    threadsUnreadCount,
    unreadDirectMessageCount,
  } = props;
  const nativeTouchShell = isReactNativeWebView();
  // The native creation control floats over this list and tints its sheet with
  // the list's own colours, which the chrome publisher reads when it posts. A
  // list that mounts after that post (a tab change) asks it to read again.
  useEffect(() => {
    if (nativeTouchShell) window.dispatchEvent(new Event(NATIVE_LIST_SURFACE_EVENT));
  }, [nativeTouchShell]);
  // This one channel-list scroller is shared across every route in the
  // section (channel A -> B never remounts it), so its remembered position
  // only needs to survive it swapping out for another section's sidebar and
  // back — a constant key, not a per-route one (docs/navigation/overview.md §4.13).
  const channelListScroll = useScrollMemory('sidebar:channel-list');

  return (
    <aside
      className={[
        'admin-sidebar-nav flex h-full w-full flex-col overflow-hidden',
        'border-r border-[color:var(--sep)] bg-[color:var(--sb)]',
        nativeTouchShell ? 'touch-sidebar' : '',
      ].join(' ')}
    >
      <SidebarTreePanel className="min-h-0 flex-1 overflow-hidden">
        <div
          className="admin-sidebar-scroll min-h-0 h-full overflow-y-auto"
          data-phone-root-scroll
          onScroll={channelListScroll.onScroll}
          ref={channelListScroll.ref}
        >
        <button
          aria-current={sidebarAriaCurrent(pathname === '/threads')}
          className={`admin-sb-item sidebar-threads group ${pathname === '/threads' ? 'active' : ''}`}
          onClick={onNavigateThreads}
          type="button"
        >
          <span>{t('sidebar.threads')}</span>
          {renderUnreadCount(threadsUnreadCount)}
        </button>
        <button
          aria-current={sidebarAriaCurrent(pathname === '/unread-messages')}
          className={[
            'admin-sb-item sidebar-threads sidebar-unread-messages group',
            pathname === '/unread-messages' ? 'active' : '',
          ].join(' ')}
          onClick={onNavigateUnreadMessages}
          type="button"
        >
          <span>{t('sidebar.unreadMessages')}</span>
          {renderUnreadCount(unreadDirectMessageCount)}
        </button>

        <SidebarStarredSection
          activeDmChannelId={activeDmChannelId}
          currentChannelId={currentChannelId}
          currentProjectId={currentProjectId}
          entries={visibleStarredEntries}
          sidebarAgentDms={sidebarAgentDms}
          onNavigateAgent={onNavigateAgent}
          onNavigateChannel={onNavigateChannel}
          onNavigateDm={onNavigateDm}
          onNavigateProject={onNavigateProject}
          onToggleStar={onToggleStar}
          personalAssistantChannelId={personalAssistantChannelId}
          personalAssistantAgentId={personalAssistantAgent?.id}
          starredCollapsed={starredCollapsed}
          toggleStarredCollapsed={toggleStarredCollapsed}
          unreadCountByChannelId={unreadCountByChannelId}
        />

      <SidebarProjectsSection
        attentionCountByProjectId={attentionCountByProjectId}
          currentChannelId={currentChannelId}
          currentProjectId={currentProjectId}
          onNavigateChannel={onNavigateChannel}
          onNavigateProject={onNavigateProject}
          onOpenCreateChannel={onOpenCreateChannel}
          onOpenCreateProject={onOpenCreateProject}
          onOpenProjectSettings={onOpenProjectSettings}
          onToggleStar={onToggleStar}
          projectsCollapsed={projectsCollapsed}
          revealedChannel={revealedChannel}
          setSidebarMenu={setSidebarMenu}
          sidebarMenu={sidebarMenu}
          sidebarProjects={sidebarProjects}
          sidebarProjectsLoaded={sidebarProjectsLoaded}
          starredChannelIds={starredChannelIds}
          starredProjectIds={starredProjectIds}
          teamIdByProjectId={teamIdByProjectId}
          toggleProjectsCollapsed={toggleProjectsCollapsed}
          visibleSidebarProjects={visibleSidebarProjects}
        />

        <SidebarChannelsSection
          channelsCollapsed={channelsCollapsed}
          currentChannelId={currentChannelId}
          onNavigateChannel={onNavigateChannel}
          onOpenCreateChannel={onOpenCreateChannel}
          onToggleStar={onToggleStar}
          standaloneChannels={standaloneChannels}
          starredChannelIds={starredChannelIds}
          toggleChannelsCollapsed={toggleChannelsCollapsed}
        />

        <SidebarDmSection
          activeDmChannelId={activeDmChannelId}
          currentChannelId={currentChannelId}
          dmCollapsed={dmCollapsed}
          onNavigateDm={onNavigateDm}
          onNavigateChannel={onNavigateChannel}
          onStartNewConversation={onNavigateNewConversation}
          onOpenPersonalAssistant={onOpenPersonalAssistant}
          onToggleStar={onToggleStar}
          personalAssistantAgent={personalAssistantAgent}
          personalAssistantBootstrapping={personalAssistantBootstrapping}
          personalAssistantChannelId={personalAssistantChannelId}
          personalAssistantUnreadCount={personalAssistantUnreadCount}
          sidebarAgentDms={sidebarAgentDms}
          sidebarGroupDms={sidebarGroupDms}
          sidebarPeople={sidebarPeople}
          sidebarProductAssistants={sidebarProductAssistants}
          starredAgentIds={starredAgentIds}
          starredChannelIds={starredChannelIds}
          starredUserIds={starredUserIds}
          toggleDmCollapsed={toggleDmCollapsed}
          unreadCountByChannelId={unreadCountByChannelId}
        />
        </div>
      </SidebarTreePanel>
    </aside>
  );
};
