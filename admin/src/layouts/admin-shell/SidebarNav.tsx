import { useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SidebarMenu } from '../../components/shared/sidebar-menu';
import { useBulkRead } from '../../facades/threads/bulk-read';
import { useLockedChannelDoors } from '../../facades/channels/hooks';
import { useNavigationStyle } from '../../facades/auth/hooks';
import type { AgentRecord, ChannelRecord } from '../../lib/api-client';
import { parseThreadIdFromPath } from '../../lib/channel-route';
import { NATIVE_LIST_SURFACE_EVENT } from '../../lib/native-chrome-theme';
import { isReactNativeWebView } from '../../lib/native-shell';
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext';
import { useAuthSession } from '../../providers/AuthSessionProvider';
import { usePresenceLookup } from '../../providers/PresenceProvider';
import { ARCHIVED_CHANNELS_ROW_ID } from './channels-menu/archived-channels';
import { agentOfRoom, buildChannelsMenuModel } from './channels-menu/buildChannelsMenuModel';
import { useChannelsMenuExpansion } from './channels-menu/useChannelsMenuExpansion';
import type {
  CreateChannelTarget,
  RevealedChannel,
  SidebarAgentDm,
  SidebarGroupDm,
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
  sidebarAgentDms: SidebarAgentDm[];
  sidebarGroupDms: SidebarGroupDm[];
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
  unreadMessageCount: number;
};

/**
 * The Channels menu: what the shell knows, handed to the one sidebar menu as
 * a model. What the menu holds is `buildChannelsMenuModel`'s, what is open is
 * `useChannelsMenuExpansion`'s, and how a row is drawn is the component's.
 */
export const SidebarNav = (props: SidebarNavProps) => {
  const { t: inbox } = useTranslation('inbox');
  const bulkRead = useBulkRead();
  const { t: shell } = useTranslation('shell');
  const { t: agents } = useTranslation('agents');
  const { t: common } = useTranslation('common');
  const { t: conversations } = useTranslation('agentConversations');
  const { pathname } = useLocation();
  const { me, token } = useAuthSession();
  const navigationStyle = useNavigationStyle();
  const navigation = usePhoneNavigation();
  const getPresence = usePresenceLookup();
  const {
    channelsCollapsed,
    dmCollapsed,
    projectsCollapsed,
    revealedChannel,
    sidebarProjects,
    sidebarProjectsLoaded,
    starredCollapsed,
    toggleChannelsCollapsed,
    toggleDmCollapsed,
    toggleProjectsCollapsed,
    toggleStarredCollapsed,
    ...shown
  } = props;
  const nativeTouchShell = isReactNativeWebView();
  // The native creation control floats over this list and tints its sheet with
  // the list's own colours, which the chrome publisher reads when it posts. A
  // list that mounts after that post (a tab change) asks it to read again.
  useEffect(() => {
    if (nativeTouchShell) window.dispatchEvent(new Event(NATIVE_LIST_SURFACE_EVENT));
  }, [nativeTouchShell]);

  const groups = useMemo(() => ({
    channels: { collapsed: channelsCollapsed, toggle: toggleChannelsCollapsed },
    dms: { collapsed: dmCollapsed, toggle: toggleDmCollapsed },
    projects: { collapsed: projectsCollapsed, toggle: toggleProjectsCollapsed },
    starred: { collapsed: starredCollapsed, toggle: toggleStarredCollapsed },
  }), [
    channelsCollapsed,
    dmCollapsed,
    projectsCollapsed,
    starredCollapsed,
    toggleChannelsCollapsed,
    toggleDmCollapsed,
    toggleProjectsCollapsed,
    toggleStarredCollapsed,
  ]);
  const { collapsedProjectIds, controller, threadsUnreadCount } = useChannelsMenuExpansion({
    groups,
    pathname,
    revealedChannel,
    selectedAgentId: agentOfRoom(shown),
    sidebarProjects,
    sidebarProjectsLoaded,
  });

  const { data: lockedChannels } = useLockedChannelDoors();
  const model = buildChannelsMenuModel({
    ...shown,
    threadsUnreadCount,
    lockedChannels,
    markReadAction: (scope, count) => ({
      disabled: bulkRead.isPending || count === 0,
      icon: 'check',
      id: 'mark-all-read',
      label: inbox('markAllRead'),
      onPress: () => bulkRead.markAllRead(scope),
    }),
    onToggleArchivedChannels: () => controller.toggle(
      ARCHIVED_CHANNELS_ROW_ID, controller.isExpanded(ARCHIVED_CHANNELS_ROW_ID, false),
    ),
    openFromMenu: (to, state) => navigation?.openFromMenu(to, state),
    collapsedProjectIds,
    getPresence,
    guest: me?.context.standing === 'guest',
    navigationStyle,
    pathname,
    // A picture fills the box the menu keeps for it: 20px, 22px under a finger.
    picture: nativeTouchShell ? 22 : 20,
    selectedThreadId: parseThreadIdFromPath(pathname) ?? null,
    t: { agents, common, conversations, shell },
    token,
    touch: nativeTouchShell,
  });

  return <SidebarMenu expansion={controller} model={model} />;
};
