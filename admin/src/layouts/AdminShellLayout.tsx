import { useEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useOutlet } from 'react-router-dom';
import { AgentDetailDrawer } from '../components/features/agents/AgentDetailDrawer';
import { DashboardRealtimeProvider } from '../components/features/dashboards/DashboardRealtimeProvider';
import { KnowledgeProvider } from '../components/features/knowledge/KnowledgeProvider';
import { isDesktopApp } from '../lib/desktop';
import { isReactNativeWebView } from '../lib/native-shell';
import {
  useMobileLayout,
  useNativeAndroidApp,
  useNativeLargePhoneLandscapeApp,
  useNativeIPadApp,
  useNativePhoneApp,
  useNavigationLayout,
} from '../navigation/mobile-shell';
import { MessageNotificationBridge } from '../bridges/MessageNotificationBridge';
import { AgentIdentityProvider } from '../providers/AgentIdentityProvider';
import { PresenceProvider } from '../providers/PresenceProvider';
import { PushSurfacePresenceHeartbeat } from '../bridges/PushSurfacePresenceHeartbeat';
import { AttentionDisplayManager } from '../bridges/AttentionDisplayManager';
import { ToastProvider } from '../providers/ToastProvider';
import { useAuthSession } from '../providers/AuthSessionProvider';
import { AdminSidebarNav } from './admin-shell/AdminSidebarNav';
import { CommsSidebarNav } from './admin-shell/CommsSidebarNav';
import { MobileNavDrawer } from './admin-shell/MobileNavDrawer';
import { LocalBackProvider } from '../navigation/LocalBackContext';
import { MobileTabBar } from './admin-shell/MobileTabBar';
import { MobileWebHomeHeader } from './admin-shell/MobileWebHomeHeader';
import { PhoneNavigationViewport } from './admin-shell/PhoneNavigationViewport';
import { PhoneContextualRoot } from './admin-shell/PhoneContextualRoot';
import { useAppViewport } from '../navigation/app-viewport';
import { SeededRoute, useShellRoutes } from '../navigation/SeededRoute';
import { SHELL_MAIN_ID, SkipToContentLink } from '../navigation/SkipToContentLink';
import {
  isPhoneTabRoot,
  phoneTabRootHasContextualList,
} from '../navigation/phone-navigation';
import { PhoneNavigationProvider } from './admin-shell/PhoneNavigationProvider';
import { NativeIPadToolbarBridge } from './admin-shell/NativeIPadToolbarBridge';
import { NativeCreationBridge } from './admin-shell/NativeCreationBridge';
import { NativeSearchOverlay } from './admin-shell/NativeSearchOverlay';
import { NativeChromeThemeBridge } from '../bridges/NativeChromeThemeBridge';
import { ProjectsSidebarNav } from './admin-shell/ProjectsSidebarNav';
import {
  ResizableSidebar,
  type SidebarSection,
} from './admin-shell/ResizableSidebar';
import { SettingsSidebarNav } from './admin-shell/SettingsSidebarNav';
import { SidebarDialogs } from './admin-shell/SidebarDialogs';
import { SidebarNav } from './admin-shell/SidebarNav';
import { SidebarRail } from './admin-shell/SidebarRail';
import { TopBar } from './admin-shell/TopBar';
import { TransientMenuProvider } from './admin-shell/TransientMenuContext';
import { useRecordRecentChannelVisits } from './admin-shell/topbar-navigation';
import { UserMenuTrigger } from './admin-shell/UserMenuTrigger';
import { useAdminShell } from './admin-shell/useAdminShell';
import { TeamSwitcher } from './admin-shell/TeamSwitcher';
import { useAttentionSummary } from '../facades/alerts/hooks';
import { useThreadActivity, useThreadActivityEvents } from '../facades/threads/activity-hooks';
import { useRealtimeGapRecovery } from '../facades/realtime/realtime-gap';
import { useDeepWaterRunEvents } from '../facades/deep-water/events';
import { useDeepCrmProductEvents } from '../facades/integrations/deep-crm-events';
import { useUnreadDirectMessages } from '../facades/threads/unread-direct-messages';
import { useFocusMode } from '../providers/FocusModeProvider';
import { AnnouncementStrip } from '../components/features/announcements/AnnouncementStrip';
import { NewsNotificationBridge } from '../components/features/announcements/NewsNotificationBridge';

import { teamsFromMe } from '../lib/teams';
import { buildShellItems } from './admin-shell/shell-items';
import { useRecentChannels } from './admin-shell/useRecentChannels';
import { ShellStateProvider, type ShellState } from './admin-shell/ShellStateContext';
export type { ShellActions } from './admin-shell/types';

// A phone has room for one primary decision at a time. Its tab root therefore
// renders the tab's existing contextual navigation as the page, while tablet
// and desktop keep that navigation beside the selected detail. The root set
// lives in phone-navigation (isPhoneTabRoot) next to the transition screen
// model and Back destinations so the three cannot drift.

export const AdminShellLayout = () => {
  const { t } = useTranslation('shell');
  const { me, sessionState } = useAuthSession();

  if (sessionState === 'bootstrap') {
    return <Navigate to="/bootstrap" replace />;
  }

  if (sessionState === 'loading') {
    return (
      <main
        className={[
          'flex min-h-screen items-center justify-center bg-[color:var(--main)]',
          'px-6 py-10 text-[color:var(--tx)]',
        ].join(' ')}
      >
        <div className="admin-card w-full max-w-xl p-8">{t('loadingTeam')}</div>
      </main>
    );
  }

  if (sessionState !== 'authenticated' || !me) {
    return <Navigate to="/login" replace />;
  }

  return (
    <LocalBackProvider>
      {/* One persistent provider for the whole authenticated shell: its
          route-history ledger, the shared Back doorway, the web tab bar, and
          the native phone bridge must never fork per-route state. */}
      <PhoneNavigationProvider>
        <AuthenticatedAdminShellLayout />
      </PhoneNavigationProvider>
    </LocalBackProvider>
  );
};

// Keep authenticated data hooks out of the loading tree. In particular,
// useAdminShell starts several API queries; mounting it while an expired access
// token is being restored can create competing refresh-token rotations.
const AuthenticatedAdminShellLayout = () => {
  const { focusModeEnabled, toggleFocusMode, updating: focusUpdating } = useFocusMode();
  const { t: shellT } = useTranslation('shell');
  const { t: inboxT } = useTranslation('inbox');
  const { t: accountT } = useTranslation('accountMenu');
  const { me } = useAuthSession();
  const navigate = useNavigate();
  const recents = useRecentChannels();
  // Overlays are portalled to the document (components/overlays/OverlayPortal.tsx),
  // so `.focus-mode > .admin-shell` — which is what repaints the work surface
  // monochrome — no longer reaches them. Mirror the mode onto the body so an
  // open dialog stays with the surface it was opened from.
  useEffect(() => {
    document.body.classList.toggle('overlays-focus-mode', focusModeEnabled);
    return () => document.body.classList.remove('overlays-focus-mode');
  }, [focusModeEnabled]);
  const shell = useAdminShell();
  useRecordRecentChannelVisits();
  useAppViewport();
  const attention = useAttentionSummary();
  const threadActivity = useThreadActivity();
  const unreadDirectMessages = useUnreadDirectMessages();
  useThreadActivityEvents();
  // Mounted once for the whole shell: a `realtime.gap` frame says this
  // connection's replay was cut short, and the answer is one REST bootstrap for
  // every surface reading from it, not one per subscriber.
  useRealtimeGapRecovery();
  // Once for the whole shell: a DeepWater research changed, so every card,
  // list row and brief showing it re-reads it for this viewer. Nothing polls.
  useDeepWaterRunEvents();
  // And a team's DeepCRM changed: an open Access tab or app page reads it again.
  useDeepCrmProductEvents();
  const attentionCountByProjectId = new Map<string, number>();
  for (const [projectId, count] of Object.entries(attention.data?.assignedWork.projects ?? {})) {
    attentionCountByProjectId.set(projectId, count);
  }
  for (const [projectId, count] of Object.entries(attention.data?.knowledge.projects ?? {})) {
    attentionCountByProjectId.set(projectId, (attentionCountByProjectId.get(projectId) ?? 0) + count);
  }
  const mobileLayout = useMobileLayout();
  // Phones get the hamburger drawer; tablets (iPad) keep the secondary sidebar
  // pinned even though they are "mobile" (their native tab bar replaces the rail).
  const navigationLayout = useNavigationLayout();
  const shellRoutes = useShellRoutes(AdminShellLayout);
  const phoneLayout = navigationLayout === 'single';
  const nativeShell = isReactNativeWebView();
  // The Tauri window takes the same chrome palette: it paints the empty frame a
  // reload leaves behind, and macOS draws its titlebar furniture in it.
  const desktopApp = isDesktopApp();
  const nativeIPadApp = useNativeIPadApp();
  const nativeAndroidApp = useNativeAndroidApp();
  const nativeLargePhoneLandscape = useNativeLargePhoneLandscapeApp();
  const nativePhoneApp = useNativePhoneApp();
  const showPhoneTabRoot = phoneLayout && isPhoneTabRoot(shell.pathname);
  const rootHasContextualList = phoneTabRootHasContextualList(shell.pathname);
  // A contextual-list root is already the section menu. An outlet root such
  // as Search renders the work page, so its header menu still needs a drawer.
  const phoneRootUsesListAsPage = showPhoneTabRoot && rootHasContextualList;
  // The callback, not `shell`: the shell object is rebuilt every render, so an
  // effect depending on it would close the drawer on every render.
  const closeMobileDrawer = shell.closeMobileDrawer;
  useEffect(() => {
    if (phoneRootUsesListAsPage) closeMobileDrawer();
  }, [closeMobileDrawer, phoneRootUsesListAsPage]);

  const isComposeRoute = shell.pathname === '/channels/new';
  // The web tab bar is only for mobile *web*; the native app draws its own
  // native glass tab bar around the WebView.
  const showWebTabBar = mobileLayout && !nativeShell && !isComposeRoute;
  const showNativePhoneTabBar = nativePhoneApp && !isComposeRoute;
  const showMobileWebHomeHeader = showWebTabBar && showPhoneTabRoot;
  // Whenever a bottom tab bar is present — the web tab bar on mobile web, or the
  // native app's own tab bar on phone/iPad — drop the entire top bar. Navigation
  // lives in the bottom bar (which carries its own Search tab) and each page
  // supplies its own mobile header (hamburger + title).
  const hideTopBar = isComposeRoute || showWebTabBar || (nativeShell && (nativePhoneApp || nativeIPadApp));

  // Capture the matched route as a concrete element. The phone transition
  // keeps that element mounted while it leaves; retaining a live <Outlet>
  // would resolve both layers against the new route and duplicate the incoming
  // page instead of preserving the outgoing one.
  const outlet = useOutlet();
  // The shell's actions, the mobile drawer's open callback, and the header
  // account-menu's visibility reach every page — routed or seeded — as one
  // memoised context value (07-F10: three single-purpose contexts collapsed
  // into one, so an unrelated shell re-render does not force every
  // `ResponsivePageHeader`/`PhoneNavigationButton` in the tree to re-render).
  const showHeaderAccountMenu = hideTopBar && mobileLayout && !nativeIPadApp && !nativePhoneApp;
  const shellItems = useMemo(() => buildShellItems({
    labels: {
      recents: shellT('recentChannels.title'), emptyRecents: shellT('recentChannels.empty'),
      alerts: inboxT('alerts.title'), account: accountT('accountMenu'),
      focus: shellT(focusModeEnabled ? 'focus.turnOff' : 'focus.turnOn'),
    },
    recents, unreadCount: attention.data?.unreadCount ?? 0, focusEnabled: focusModeEnabled, focusUpdating,
    onNavigate: navigate, onToggleFocus: toggleFocusMode,
    onAccount: () => (window as Window & { __nessieToggleAccountMenu?: () => void }).__nessieToggleAccountMenu?.(),
    onTeam: (left) => (window as Window & { __nessieToggleTeamMenu?: (left?: number) => void })
      .__nessieToggleTeamMenu?.(left === undefined ? undefined : Number(left)),
  }), [
    accountT, attention.data?.unreadCount, focusModeEnabled, focusUpdating, inboxT,
    navigate, recents, shellT, toggleFocusMode,
  ]);
  const teamLabel = teamsFromMe(me).find((team) => team.active || team.teamId === me?.context.teamId)?.label
    ?? shellT('teams.team');
  const shellState: ShellState = useMemo(
    () => ({
      onCreateAgent: shell.navigateToNewAgent,
      onCreateChannel: shell.openCreateChannel,
      onLogout: shell.logoutAndRedirect,
      onSelectAgent: shell.selectAgent,
      openDrawer: shell.openMobileDrawer,
      showHeaderAccountMenu,
      shellItems,
      rootItemsEnabled: hideTopBar && phoneLayout,
      teamLabel,
    }),
    [
      shell.logoutAndRedirect,
      shell.navigateToNewAgent,
      shell.openCreateChannel,
      shell.openMobileDrawer,
      shell.selectAgent,
      showHeaderAccountMenu,
      shellItems,
      hideTopBar,
      phoneLayout,
      teamLabel,
    ],
  );

  const sidebarNavElement = (
    <SidebarNav
      attentionCountByProjectId={attentionCountByProjectId}
      activeDmChannelId={shell.activeDmChannelId}
      channelsCollapsed={shell.channelsCollapsed}
      currentChannelId={shell.currentChannelId}
      currentProjectId={shell.currentProjectId}
      dmCollapsed={shell.dmCollapsed}
      onNavigateAgent={shell.navigateToAgent}
      onNavigateChannel={shell.navigateToChannel}
      onNavigateThreads={shell.navigateToThreads}
      onNavigateUnreadMessages={shell.navigateToUnreadMessages}
      onNavigateDm={shell.navigateToDm}
      onNavigateNewConversation={shell.navigateToNewConversation}
      onNavigateProject={shell.navigateToProject}
      onOpenCreateChannel={shell.openCreateChannel}
      onOpenCreateProject={shell.openCreateProject}
      onOpenPersonalAssistant={() => void shell.openPersonalAssistant()}
      onOpenProjectSettings={shell.openProjectSettings}
      onToggleStar={shell.toggleStar}
      personalAssistantAgent={shell.personalAssistantAgent}
      personalAssistantBootstrapping={shell.personalAssistantBootstrapping}
      personalAssistantChannelId={shell.personalAssistantChannelId}
      personalAssistantUnreadCount={shell.personalAssistantUnreadCount}
      projectsCollapsed={shell.projectsCollapsed}
      revealedChannel={shell.revealedChannel}
      sidebarAgentDms={shell.sidebarAgentDms}
      sidebarGroupDms={shell.sidebarGroupDms}
      sidebarProjects={shell.sidebarProjects}
      sidebarProjectsLoaded={shell.sidebarProjectsLoaded}
      sidebarPeople={shell.sidebarPeople}
      sidebarProductAssistants={shell.sidebarProductAssistants}
      starredAgentIds={shell.starredAgentIds}
      starredChannelIds={shell.starredChannelIds}
      starredCollapsed={shell.starredCollapsed}
      starredProjectIds={shell.starredProjectIds}
      starredUserIds={shell.starredUserIds}
      teamIdByProjectId={shell.teamIdByProjectId}
      toggleChannelsCollapsed={shell.toggleChannelsCollapsed}
      toggleDmCollapsed={shell.toggleDmCollapsed}
      toggleProjectsCollapsed={shell.toggleProjectsCollapsed}
      toggleStarredCollapsed={shell.toggleStarredCollapsed}
      unreadCountByChannelId={shell.unreadCountByChannelId}
      visibleSidebarProjects={shell.visibleSidebarProjects}
      visibleStarredEntries={shell.visibleStarredEntries}
      standaloneChannels={shell.standaloneChannels}
      threadsUnreadCount={threadActivity.data?.unreadTotal ?? 0}
      unreadDirectMessageCount={unreadDirectMessages.data?.length ?? 0}
    />
  );

  // Which section that column belongs to. Its width is persisted per section
  // (ResizableSidebar's SidebarSection), so this branch and secNavElement's
  // below have to keep agreeing on which section is active. Your settings
  // shares Admin's width: it is the same kind of page list, and the section
  // names travel to the native shell, which knows no sixth.
  const sidebarSection: SidebarSection = shell.isKnowledgeRoute
    ? 'knowledge'
    : shell.isCommsRoute
      ? 'comms'
    : shell.isProjectsRoute
      ? 'projects'
      : shell.isAdminRoute || shell.isSettingsRoute
        ? 'admin'
        : 'channels';

  // The contextual secondary nav for the active section. Knowledge needs the
  // KnowledgeProvider (wrapped below). Feedback has no
  // secondary column on desktop; everything else falls back to the
  // channels/DMs SidebarNav.
  const secNavElement = shell.isKnowledgeRoute ? (
    // Knowledge has no secondary sidebar any more: its own first column is the
    // root of the Documents Finder, and a navy picker in front of it was the
    // thing the redesign removed. Feedback is the other section with none.
    null
  ) : shell.isCommsRoute ? (
    <CommsSidebarNav />
  ) : shell.isProjectsRoute ? (
    <ProjectsSidebarNav
      onToggleStar={shell.toggleStar}
      pathname={shell.pathname}
      starredCollapsed={shell.starredCollapsed}
      starredProjectIds={shell.starredProjectIds}
      toggleStarredCollapsed={shell.toggleStarredCollapsed}
    />
  ) : shell.isAdminRoute ? (
    <AdminSidebarNav
      canManageOrganization={shell.canManageOrganization}
      isAdmin={shell.isAdmin}
      isOwner={shell.isOwner}
      isSuperAdmin={shell.isSuperAdmin}
      isUoaSession={shell.isUoaSession}
      pathname={shell.pathname}
    />
  ) : shell.isSettingsRoute ? (
    <SettingsSidebarNav pathname={shell.pathname} />
  ) : shell.isFeedbackRoute ? null : (
    sidebarNavElement
  );

  // On mobile the drawer always has content (fall back to SidebarNav) so the
  // hamburger is never a dead button.
  const drawerNavElement = secNavElement ?? sidebarNavElement;

  // The section's contextual list as a phone page: the root screen, and
  // what a cold start seeds beneath a section's details.
  const rootListElement = (
    <PhoneContextualRoot>
      {drawerNavElement}
    </PhoneContextualRoot>
  );

  // A cold start seeds the screens beneath the landed route
  // (docs/navigation/overview.md §8): a root's page on a phone is the section's list;
  // anything else is the route table's page for that pathname.
  const seedScreen = (pathname: string): ReactNode =>
    isPhoneTabRoot(pathname) && phoneTabRootHasContextualList(pathname)
      ? rootListElement
      : <SeededRoute pathname={pathname} routes={shellRoutes} />;

  // On `split` the pinned list column is the section's root, and the detail
  // column is its own navigation stack: a detail → nested push slides inside
  // this column with the detail retained beneath, exactly as on a phone.
  const mainContent = phoneLayout ? (
    <main
      className="min-w-0 flex-1 overflow-clip bg-[color:var(--main)]"
      id={SHELL_MAIN_ID}
      tabIndex={-1}
    >
      {outlet}
    </main>
  ) : (
    <main
      className="flex min-w-0 flex-1 overflow-clip bg-[color:var(--main)]"
      id={SHELL_MAIN_ID}
      tabIndex={-1}
    >
      <PhoneNavigationViewport layout="split" pathname={shell.pathname} seed={seedScreen}>
        {outlet}
      </PhoneNavigationViewport>
    </main>
  );


  // Root content is the section's contextual list when one exists; /search
  // and /dashboards are full outlet pages with no secondary sidebar, so their
  // root page is the outlet itself rather than the channels fallback.
  const phonePageContent = phoneRootUsesListAsPage
    ? rootListElement
    : mainContent;

  const contentRegion = phoneLayout ? (
    <>
      {!phoneRootUsesListAsPage ? (
        <MobileNavDrawer onClose={shell.closeMobileDrawer} open={shell.mobileDrawerOpen}>
          {drawerNavElement}
        </MobileNavDrawer>
      ) : null}
      {/*
        The surface registry is total, so every route a phone can stand on
        classifies and the viewport is mounted unconditionally. It used to be
        conditional because unclassified routes (/threads, /alerts, /feedback,
        /channels/new) would have made the stack throw; those now have rows,
        and rendering them outside the stack was itself the defect — they lost
        every retained screen beneath them.
      */}
      <PhoneNavigationViewport pathname={shell.pathname} seed={seedScreen}>
        {phonePageContent}
      </PhoneNavigationViewport>
    </>
  ) : (
    <>
      {secNavElement ? (
        <ResizableSidebar fixed={nativeLargePhoneLandscape} section={sidebarSection}>
          {secNavElement}
        </ResizableSidebar>
      ) : null}
      {mainContent}
    </>
  );

  const frameClassName = [
    'admin-frame',
    focusModeEnabled ? 'focus-mode' : '',
    showWebTabBar ? 'has-mobile-tabbar' : '',
    showNativePhoneTabBar ? 'has-native-phone-tabbar' : '',
    nativeAndroidApp ? 'has-native-android-shell' : '',
    nativeIPadApp ? 'has-native-ipad-shell' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <DashboardRealtimeProvider>
    <AgentIdentityProvider>
    <PresenceProvider>
      <AttentionDisplayManager />
      <PushSurfacePresenceHeartbeat />
      <ToastProvider>
        <NewsNotificationBridge />
        <MessageNotificationBridge>
          <TransientMenuProvider>
            <ShellStateProvider value={shellState}>
                <SkipToContentLink />
                <div className={frameClassName} data-navigation={navigationLayout}>
                  {nativeShell || desktopApp ? <NativeChromeThemeBridge /> : null}
                  <AnnouncementStrip />
                  {showMobileWebHomeHeader ? <MobileWebHomeHeader onLogout={shell.logoutAndRedirect} /> : null}
                  {hideTopBar ? null : (
                    <TopBar
                      hideSearch={nativeIPadApp}
                      onLogout={shell.logoutAndRedirect}
                      showAccountMenu={mobileLayout}
                    />
                  )}

                  <div className="admin-shell">
                    {!mobileLayout && (
                      <SidebarRail
                        onCreateAgent={shell.navigateToNewAgent}
                        onCreateChannel={() => shell.openCreateChannel()}
                        onCreateMessage={shell.navigateToNewConversation}
                        onCreateProject={shell.openCreateProject}
                        onCreateTicket={shell.canCreateTicket ? shell.openCreateTicket : undefined}
                        onLogout={shell.logoutAndRedirect}
                        pathname={shell.pathname}
                      />
                    )}

                    {shell.isKnowledgeRoute ? (
                      <KnowledgeProvider>{contentRegion}</KnowledgeProvider>
                    ) : (
                      contentRegion
                    )}
                  </div>
                </div>

                {showWebTabBar && <MobileTabBar />}
                {(nativeIPadApp || nativePhoneApp) && <TeamSwitcher variant="native-bridge" />}
                {(nativeIPadApp || nativePhoneApp) && !isComposeRoute && <NativeIPadToolbarBridge />}
                {(nativeIPadApp || nativePhoneApp) ? (
                  <UserMenuTrigger
                    nativeShellBridge
                    onLogout={shell.logoutAndRedirect}
                    placement="topbar"
                  />
                ) : null}
                {/* The iPad draws the same native creation control over its
                    channels column that the phone floats over its list, so
                    both reach the shell's create handlers through one bridge. */}
                {nativeIPadApp || nativePhoneApp ? (
                  <NativeCreationBridge
                    onCreateAgent={shell.navigateToNewAgent}
                    onCreateChannel={shell.openCreateChannel}
                    onCreateMessage={shell.navigateToNewConversation}
                    onCreateProject={shell.openCreateProject}
                    onCreateTicket={shell.canCreateTicket ? shell.openCreateTicket : undefined}
                  />
                ) : null}
                {nativeIPadApp && <NativeSearchOverlay />}

                <SidebarDialogs
                  createChannelTarget={shell.createChannelTarget}
                  createProjectOpen={shell.createProjectOpen}
                  createTicketOpen={shell.createTicketOpen}
                  onCloseCreateChannel={shell.closeCreateChannel}
                  onCloseCreateProject={shell.closeCreateProject}
                  onCloseCreateTicket={shell.closeCreateTicket}
                  onCreatedChannel={shell.revealCreatedChannel}
                />

                <AgentDetailDrawer
                  agent={shell.selectedAgent}
                  onClose={shell.closeAgentDrawer}
                />
            </ShellStateProvider>
          </TransientMenuProvider>
        </MessageNotificationBridge>
      </ToastProvider>
    </PresenceProvider>
    </AgentIdentityProvider>
    </DashboardRealtimeProvider>
  );
};
