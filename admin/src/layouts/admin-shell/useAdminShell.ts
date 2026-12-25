import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useExecutorRealtime } from '../../facades/executors/realtime';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAgentRealtime } from '../../facades/agents/realtime';
import { countUnreadChannelMessages } from '../../facades/channels/unread-count';
import { useNavigateToDm } from '../../providers/useDirectConversationNavigation';
import { useSetFavorite } from '../../facades/favorites/hooks';
import { useProductSurfaces } from '../../facades/integrations/useProductSurfaces';
import {
  isPersonalAssistantChannel,
  usePersonalAssistant,
  usePersonalAssistantBootstrap,
} from '../../facades/personal-assistant/hooks';
import { useCurrentOrganization } from '../../facades/organization/hooks';
import type { ChannelRecord } from '../../lib/api-client';
import { newChannelComposeLocationState } from '../../lib/channel-compose-navigation';
import {
  parseChannelIdFromPath,
  parseChannelProjectIdFromPath,
  parseThreadIdFromPath,
} from '../../lib/channel-route';
import { useAuthSession } from '../../providers/AuthSessionProvider';
import { matchesAdminRoute, matchesSettingsRoute } from '../../navigation/nav-items';
import { projectSettingsPath } from '../../navigation/project-sections';
import { useAgentDmEntry } from './useAgentDmEntry';
import { useSidebarDms } from './useSidebarDms';
import { useSidebarTree } from './useSidebarTree';
import { useShellAgentLookup, useShellDirectoryReads } from './useShellDirectoryReads';
import { useStarredItems } from './useStarredItems';
import { useVisibleStarredEntries } from './useVisibleStarredEntries';
import {
  type CreateChannelTarget,
  type PreferenceStarredItem,
  type RevealedChannel,
  type StarredItem,
} from './types';

/**
 * Owns the admin shell's layout-local state, derived sidebar data, realtime
 * wiring, and navigation handlers. Composes useStarredItems and useSidebarTree.
 */
export const useAdminShell = () => {
  const location = useLocation();
  const navigate = useOpenRoute();
  const { logout, me, sessionState, token } = useAuthSession();
  useExecutorRealtime(token, me?.context.organizationId, me?.user.id);
  const { channels, navigationChannels, projectsQuery, projects, teams, agents,
    systemAgents, favorites, navigationUsers, navigationAgents } = useShellDirectoryReads();
  const setFavorite = useSetFavorite();
  const isAdmin = me?.user.roleIds.includes('admin') ?? false;
  const isOwner = me?.user.roleIds.includes('owner') ?? false;
  const isSuperAdmin = me?.user.superAdmin ?? false;
  // UOA owns membership on an UnlikeOtherAI session, which changes who the
  // Members doorway belongs to (any active member reads the roster).
  const isUoaSession = me?.auth.providerType === 'uoa';
  const organization = useCurrentOrganization();
  const canManageOrganization = organization.data?.administration.status === 'allowed';
  const isSettingsRoute = matchesSettingsRoute(location.pathname);
  const isKnowledgeRoute = location.pathname.startsWith('/knowledge-base');
  const isCommsRoute = !matchesAdminRoute(location.pathname)
    && (location.pathname.startsWith('/comms') || location.pathname.startsWith('/mail')
      || location.pathname === '/calendar' || location.pathname.startsWith('/calendar/'));
  const isProjectsRoute = location.pathname.startsWith('/projects');
  const isFinanceRoute = location.pathname === '/finance' || location.pathname.startsWith('/finance/');
  const isDevRoute = location.pathname === '/dev' || location.pathname.startsWith('/dev/');
  const isFeedbackRoute = location.pathname.startsWith('/feedback');
  const isAdminRoute = matchesAdminRoute(location.pathname);
  const productSurfaces = useProductSurfaces();
  const currentChannelId = parseChannelIdFromPath(location.pathname);
  const currentChannelsProjectId = parseChannelProjectIdFromPath(location.pathname);
  const personalAssistantChannel = useMemo(
    () => navigationChannels.find(isPersonalAssistantChannel) ?? null,
    [navigationChannels],
  );
  const hasAgentFavorite = useMemo(
    () => favorites.some((favorite) => favorite.targetType === 'agent'),
    [favorites],
  );
  const { data: personalAssistantState } = usePersonalAssistant(
    Boolean(personalAssistantChannel || hasAgentFavorite),
  );
  const realtime = useAgentRealtime({
    channelId: currentChannelId,
    channelIds: personalAssistantChannel ? [personalAssistantChannel.id] : [],
    // The thread on screen: the conversation the route names, else the room's
    // own General thread (docs/plans/2026-09-08-agent-conversations.md).
    threadId: currentChannelId
      ? parseThreadIdFromPath(location.pathname)
        ?? channels.find((channel) => channel.id === currentChannelId)?.defaultThreadId
      : undefined,
  });
  const activeDmChannel = currentChannelId
      ? channels.find((c) => c.id === currentChannelId && c.type === 'dm')
    : undefined;
  const personalAssistantBootstrap = usePersonalAssistantBootstrap();
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [createChannelTarget, setCreateChannelTarget] = useState<CreateChannelTarget | null>(null);
  const [revealedChannel, setRevealedChannel] = useState<RevealedChannel | null>(null);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [createTicketOpen, setCreateTicketOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const initialStarred = useMemo<PreferenceStarredItem[]>(
    () => me?.user.preferences?.starred ?? [],
    [me?.user.preferences?.starred],
  );
  const {
    channelsCollapsed,
    dmCollapsed,
    expandChannels,
    expandProjects,
    projectsCollapsed,
    starredCollapsed,
    starred: preferenceStarred,
    toggleChannelsCollapsed,
    toggleDmCollapsed,
    toggleProjectsCollapsed,
    toggleStar: togglePreferenceStar,
    toggleStarredCollapsed,
  } = useStarredItems({ initialStarred });

  const favoriteStarred = useMemo<StarredItem[]>(
    () =>
      favorites.map((favorite) => ({
        id: favorite.targetId,
        type: favorite.targetType,
      })),
    [favorites],
  );

  const starred = useMemo<StarredItem[]>(() => {
    const entries: StarredItem[] = [];
    const seen = new Set<string>();
    const append = (item: StarredItem): void => {
      const key = `${item.type}:${item.id}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      entries.push(item);
    };

    preferenceStarred.forEach(append);
    favoriteStarred.forEach(append);
    return entries;
  }, [favoriteStarred, preferenceStarred]);

  const favoriteKeys = useMemo(
    () => new Set(favorites.map((favorite) => `${favorite.targetType}:${favorite.targetId}`)),
    [favorites],
  );
  const preferenceKeys = useMemo(
    () => new Set(preferenceStarred.map((item) => `${item.type}:${item.id}`)),
    [preferenceStarred],
  );
  const starredChannelIds = useMemo(
    () => new Set(starred.filter((item) => item.type === 'channel').map((item) => item.id)),
    [starred],
  );
  const starredAgentIds = useMemo(
    () => new Set(starred.filter((item) => item.type === 'agent').map((item) => item.id)),
    [starred],
  );
  const starredProjectIds = useMemo(
    () => new Set(starred.filter((item) => item.type === 'project').map((item) => item.id)),
    [starred],
  );
  const starredUserIds = useMemo(
    () => new Set(starred.filter((item) => item.type === 'user').map((item) => item.id)),
    [starred],
  );

  const toggleStar = useCallback((type: StarredItem['type'], id: string) => {
    if (type === 'project') {
      togglePreferenceStar(type, id);
      return;
    }

    const key = `${type}:${id}`;
    const favoriteExists = favoriteKeys.has(key);
    const preferenceExists = preferenceKeys.has(key);
    if (type !== 'agent' && preferenceExists) {
      togglePreferenceStar(type, id);
    }
    if (favoriteExists) {
      setFavorite.mutate({ favorite: false, targetId: id, targetType: type });
      return;
    }
    if (!preferenceExists) {
      setFavorite.mutate({ favorite: true, targetId: id, targetType: type });
    }
  }, [favoriteKeys, preferenceKeys, setFavorite, togglePreferenceStar]);

  const unreadCountByChannelId = useMemo(
    // A record without `unreadCount` was built for somebody outside the room,
    // so there is nothing unread for them and the map reads zero.
    () => new Map(channels.map((channel) => [channel.id, channel.unreadCount ?? 0])),
    [channels],
  );

  const {
    channelById,
    projectById,
    sidebarProjects,
    standardChannels,
    teamIdByProjectId,
    visibleSidebarProjects,
    standaloneChannels,
  } = useSidebarTree({
    channels: navigationChannels,
    projects,
    starredChannelIds,
    starredProjectIds,
    teams,
  });

  const currentProjectId = useMemo(
    () =>
      currentChannelsProjectId
      ?? standardChannels.find((channel) => channel.id === currentChannelId)?.projectId
      ?? undefined,
    [currentChannelId, currentChannelsProjectId, standardChannels],
  );

  // A guest's rooms are all in their projects: one made from no project lands in the project on screen, or the first.
  const guestProject = me?.context.standing === 'guest'
    ? sidebarProjects.find((project) => project.id === currentProjectId) ?? sidebarProjects[0] : undefined;
  const openCreateChannel = useCallback((target?: CreateChannelTarget) => {
    const placed = target?.projectId ? target : guestProject && {
      projectId: guestProject.id, projectName: guestProject.name, teamId: teamIdByProjectId.get(guestProject.id),
    };
    setCreateChannelTarget(placed ?? target ?? { scope: 'standalone' });
  }, [guestProject, teamIdByProjectId]);
  const closeCreateChannel = useCallback(() => setCreateChannelTarget(null), []);
  // A channel nobody can see is not a channel that was created. The dialog
  // navigates to it, which is what makes it the active row; this opens whatever
  // it landed inside so that row is on screen to be active. Keyed by the new
  // channel's own id so collapsing a section and creating a second channel
  // opens it again — a stable projectId alone would fire only once.
  const revealCreatedChannel = useCallback((channel: ChannelRecord) => {
    if (channel.scope === 'standalone') {
      expandChannels();
      return;
    }
    if (!channel.projectId || channel.scope === 'clients') return;
    expandProjects();
    setRevealedChannel({ channelId: channel.id, projectId: channel.projectId });
  }, [expandChannels, expandProjects]);
  const canCreateProject = me?.context.standing !== 'guest'
    && me?.context.allowedSections?.includes('projects') !== false;
  const openCreateProject = useCallback(() => {
    if (canCreateProject) setCreateProjectOpen(true);
    else void navigate('/projects');
  }, [navigate, canCreateProject]);
  const closeCreateProject = useCallback(() => setCreateProjectOpen(false), []);
  const openCreateTicket = useCallback(() => {
    setCreateTicketOpen(true);
  }, []);
  const closeCreateTicket = useCallback(() => setCreateTicketOpen(false), []);
  // A project's name, picture, visibility and people are its Settings' now,
  // not a dialog over the sidebar.
  const openProjectSettings = useCallback((projectId: string) => {
    void navigate(projectSettingsPath(projectId));
  }, [navigate]);
  const openMobileDrawer = useCallback(() => setMobileDrawerOpen(true), []);
  const closeMobileDrawer = useCallback(() => setMobileDrawerOpen(false), []);

  const navigateToProject = useCallback((projectId: string) => {
    // The one project overview. Opened from the Channels sidebar it is a push
    // across sections, so Back returns to the conversation it left
    // (docs/navigation/deep-links-and-headers.md §8).
    void navigate(`/projects/${projectId}`);
  }, [navigate]);

  const scopedAgents = agents;

  // The general agent list and the PA-state request resolve independently.
  // Prefer the purpose-built PA state, but retain the managed agent record from
  // the general list so the Direct-messages entry never falls back to its glyph
  // while its starred counterpart already has an uploaded/generated avatar.
  const personalAssistantAgent = useMemo(
    () => personalAssistantState?.agent
      ?? agents.find((agent) => agent.agentKind === 'personal_assistant')
      ?? null,
    [agents, personalAssistantState?.agent],
  );

  const selectedAgent = useMemo(
    () => agents.find((agent) => agent.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

  const agentById = useShellAgentLookup(navigationAgents, personalAssistantAgent);

  const selectAgent = useCallback((agentId: string) => {
    setSelectedAgentId(agentId);
  }, []);

  const closeAgentDrawer = useCallback(() => {
    setSelectedAgentId(null);
  }, []);

  const navigateToDm = useNavigateToDm();

  const navigateToThreads = useCallback(() => {
    void navigate('/threads');
  }, [navigate]);

  const navigateToUnreadMessages = useCallback(() => {
    void navigate('/unread-messages');
  }, [navigate]);

  const navigateToNewConversation = useCallback(() => {
    void navigate('/channels/new', {
      state: newChannelComposeLocationState(`${location.pathname}${location.search}${location.hash}`),
    });
  }, [location.hash, location.pathname, location.search, navigate]);

  // New agent carries its own visibility choice, so every "create an agent"
  // doorway opens it directly and it returns to wherever the person was.
  const navigateToNewAgent = useCallback(() => {
    void navigate('/admin/agents/new', {
      state: { returnTo: `${location.pathname}${location.search}${location.hash}` },
    });
  }, [location.hash, location.pathname, location.search, navigate]);

  const logoutAndRedirect = useCallback(() => {
    // Signing out of one of several accounts continues as the next one.
    void logout().then((outcome) =>
      navigate(outcome === 'switched' ? '/channels' : '/login', { replace: true }));
  }, [logout, navigate]);

  const {
    peopleDirectory,
    sidebarAgentDms,
    sidebarGroupDms,
    sidebarPeople,
    sidebarProductAssistants,
  } = useSidebarDms({
    agents,
    channels: navigationChannels,
    chatAssistants: productSurfaces.chatAssistants,
    currentChannelId,
    me,
    starredChannelIds,
    systemAgents,
    users: navigationUsers,
  });

  const visibleStarredEntries = useVisibleStarredEntries({
    agentById,
    channelById,
    projectById,
    // Starred resolution reads the whole directory: a person can be starred
    // before any message exists, and Direct messages lists only conversations.
    sidebarPeople: peopleDirectory,
    starred,
    starredProjectIds,
  });

  // The agent every agent DM on the sidebar is with, so its entry can land on
  // the latest conversation when its reader chose that (`useAgentDmEntry`).
  const agentIdByDmChannelId = useMemo(() => {
    const byChannel = new Map<string, string>();
    for (const agent of agents) {
      if (agent.homeChannelId) byChannel.set(agent.homeChannelId, agent.id);
    }
    for (const dm of [...sidebarAgentDms, ...sidebarProductAssistants]) {
      if (dm.agentId) byChannel.set(dm.dmChannelId, dm.agentId);
    }
    if (personalAssistantAgent && personalAssistantChannel) {
      byChannel.set(personalAssistantChannel.id, personalAssistantAgent.id);
    }
    return byChannel;
  }, [agents, personalAssistantAgent, personalAssistantChannel, sidebarAgentDms, sidebarProductAssistants]);

  const navigateToChannel = useAgentDmEntry({ agentIdByDmChannelId, currentChannelId });

  const openPersonalAssistant = useCallback(async () => {
    if (personalAssistantChannel) {
      navigateToChannel(personalAssistantChannel.id);
      return;
    }

    try {
      const response = await personalAssistantBootstrap.mutateAsync();
      void navigate(`/channels/${response.channel.id}`);
    } catch {
      // The backend can still be bootstrapped independently; keep the rail stable.
    }
  }, [navigate, navigateToChannel, personalAssistantBootstrap, personalAssistantChannel]);

  const navigateToAgent = useCallback((agentId: string) => {
    const agent = agentById.get(agentId);
    if (agent?.agentKind === 'personal_assistant') {
      void openPersonalAssistant();
      return;
    }
    setSelectedAgentId(agentId);
  }, [agentById, openPersonalAssistant]);

  useEffect(() => {
    setSelectedAgentId(null);
  }, [currentChannelId]);

  // Close the mobile nav drawer whenever the route changes (navigating from
  // inside the drawer should dismiss it).
  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (scopedAgents.length === 0 || !currentChannelId) {
      setSelectedAgentId(null);
      return;
    }

    if (selectedAgentId && !scopedAgents.some((agent) => agent.id === selectedAgentId)) {
      setSelectedAgentId(null);
    }
  }, [currentChannelId, scopedAgents, selectedAgentId]);

  return {
    activeDmChannelId: activeDmChannel?.id,
    // A ticket is made on a project's board, so the Create menu offers one only
    // to somebody with a project the create route admits them to — exactly the
    // list `GET /api/v1/tasks/projects` returns.
    canCreateTicket: projects.length > 0,
    channelsCollapsed,
    closeAgentDrawer,
    closeCreateChannel,
    closeCreateProject,
    closeCreateTicket,
    createChannelTarget,
    createProjectOpen,
    createTicketOpen,
    currentChannelId,
    revealCreatedChannel,
    revealedChannel,
    currentProjectId,
    canManageOrganization,
    dmCollapsed,
    isAdminRoute,
    isSettingsRoute,
    isFeedbackRoute,
    isKnowledgeRoute,
    isCommsRoute,
    isProjectsRoute,
    isDevRoute,
    isFinanceRoute,
    isOwner,
    isAdmin,
    isSuperAdmin,
    isUoaSession,
    logoutAndRedirect,
    me,
    mobileDrawerOpen,
    openMobileDrawer,
    closeMobileDrawer,
    navigateToAgent,
    navigateToChannel,
    navigateToThreads,
    navigateToUnreadMessages,
    navigateToDm,
    navigateToNewAgent,
    navigateToNewConversation,
    navigateToProject,
    openCreateChannel,
    openCreateProject,
    openCreateTicket,
    openPersonalAssistant,
    openProjectSettings,
    pathname: location.pathname,
    personalAssistantAgent,
    personalAssistantBootstrapping: personalAssistantBootstrap.isPending,
    personalAssistantChannelId: personalAssistantChannel?.id,
    defaultChannelId: navigationChannels[0]?.id,
    personalAssistantUnreadCount: personalAssistantChannel?.unreadCount ?? 0,
    projectsCollapsed,
    realtime,
    scopedAgents,
    selectAgent,
    selectedAgent,
    selectedAgentId,
    sessionState,
    sidebarAgentDms,
    sidebarGroupDms,
    sidebarProjects,
    sidebarProjectsLoaded: projectsQuery.isSuccess,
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
    toggleStar,
    toggleStarredCollapsed,
    unreadCountByChannelId,
    unreadMessageCount: countUnreadChannelMessages(channels),
    visibleSidebarProjects,
    visibleStarredEntries,
    standaloneChannels,
  };
};
