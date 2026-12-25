import { useBillingAccess } from '../facades/billing/access'
import {
  BillingAccessHold, BillingAccessNotice, useBillingAccessReminder,
} from '../components/shared/BillingAccessNotice'
import { alertsBadgeCount } from '../facades/billing/access-view'
import { useSectionFeatures } from '../providers/useSectionFeatures'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useOutlet } from 'react-router-dom';
import { DashboardRealtimeProvider } from '../providers/DashboardRealtimeProvider';
import { KnowledgeProviderDoorway, ShellKnowledgeProvider } from './admin-shell/ShellKnowledgeProvider';
import { lazyDoorway, preloadWhenIdle } from '../hooks/lazy-doorway';
import { preloadConversationScreenCode } from '../navigation/screen-code';
import { isDesktopApp } from '../lib/desktop';
import { useMobileLayout, useNavigationLayout } from '../navigation/mobile-shell';
import { AgentIdentityProvider } from '../providers/AgentIdentityProvider';
import { PresenceProvider } from '../providers/PresenceProvider';
import { PushSurfacePresenceHeartbeat } from '../bridges/PushSurfacePresenceHeartbeat';
import { AttentionDisplayManager } from '../bridges/AttentionDisplayManager';
import { ToastProvider } from '../providers/ToastProvider';
import { useAuthSession } from '../providers/AuthSessionProvider';
import { MobileNavDrawer } from './admin-shell/MobileNavDrawer';
import { MobileTabBar } from './admin-shell/MobileTabBar';
import { AdminShellEntry } from './AdminShellEntry';
import { PhoneNavigationViewport } from './admin-shell/PhoneNavigationViewport';
import { useAppViewport } from '../navigation/app-viewport';
import { SeededRoute, useShellRoutes } from '../navigation/SeededRoute';
import { SHELL_MAIN_ID, SkipToContentLink } from '../navigation/SkipToContentLink';
import { isPhoneTabRoot, phoneTabRootHasContextualList } from '../navigation/phone-navigation';
import { NativeChromeThemeBridge } from '../bridges/NativeChromeThemeBridge';
import { ResizableSidebar } from './admin-shell/ResizableSidebar';
import { SidebarDialogs } from './admin-shell/SidebarDialogs';
import { SidebarRail } from './admin-shell/SidebarRail';
import { TopBar } from './admin-shell/TopBar';
import { TransientMenuProvider } from './admin-shell/TransientMenuContext';
import { useRecordRecentChannelVisits } from './admin-shell/topbar-navigation';
import { UserMenuTrigger } from './admin-shell/UserMenuTrigger';
import { useAdminShell } from './admin-shell/useAdminShell';
import { buildShellNavigation } from './admin-shell/AdminShellNavigation';
import { TeamSwitcher } from './admin-shell/TeamSwitcher';
import { useAttentionSummary } from '../facades/alerts/summary';
import { useThreadActivityEvents } from '../facades/threads/activity-hooks';
import { useRealtimeGapRecovery } from '../facades/realtime/realtime-gap';
import { useCommsRealtime } from '../facades/comms/realtime';
import { useDeepWaterRunEvents } from '../facades/deep-water/events';
import { useDeepCrmProductEvents } from '../facades/integrations/deep-crm-events';
import { useFocusMode } from '../providers/FocusModeProvider';
import { AnnouncementStrip } from '../components/shared/AnnouncementStrip';
import { teamsFromMe } from '../lib/teams';
import { buildShellItems } from './admin-shell/shell-items';
import { useRecentChannels } from './admin-shell/useRecentChannels';
import { ShellStateProvider, type ShellState } from '../providers/ShellStateContext';
import { SiteAgentFallbackRail } from '../components/shared/SiteAgentFallbackRail';
import { SiteAgentGlobalRail } from '../components/shared/SiteAgentGlobalRail';
export type { ShellActions } from './admin-shell/types';

// Defer quick look and the nonvisual bridges (docs/standards/admin/first-load.md).
const AgentDetailDrawer = lazyDoorway(() =>
  import('../components/features/agents/AgentDetailDrawer').then((module) => module.AgentDetailDrawer));
const MessageNotificationBridge = lazyDoorway(() =>
  import('../bridges/MessageNotificationBridge').then((module) => module.MessageNotificationBridge));
const NewsNotificationBridge = lazyDoorway(() =>
  import('../components/features/announcements/NewsNotificationBridge').then((module) => module.NewsNotificationBridge));
const DevSessionNotificationBridge = lazyDoorway(() =>
  import('../components/features/dev/DevSessionNotificationBridge').then((module) => module.DevSessionNotificationBridge));
const BillingAttentionRefresh = lazyDoorway(() =>
  import('../components/features/billing/BillingAttentionRefresh').then((module) => module.BillingAttentionRefresh));

// Keep data hooks behind the session, team and departure gates.
export const AdminShellLayout = () => (
  <AdminShellEntry><AuthenticatedAdminShellLayout /></AdminShellEntry>
);

const AuthenticatedAdminShellLayout = () => {
  const billingAccess = useBillingAccess();
  const billingReminder = useBillingAccessReminder(billingAccess);
  const [noticeTarget, setNoticeTarget] = useState<HTMLElement | null>(null);
  const sectionFeatures = useSectionFeatures();
  const { focusModeEnabled, toggleFocusMode, updating: focusUpdating } = useFocusMode();
  const { t: shellT } = useTranslation('shell');
  const { t: inboxT } = useTranslation('inbox');
  const { t: accountT } = useTranslation('accountMenu');
  const { me } = useAuthSession();
  const searchAllowed = me?.context.allowedSections?.includes('search') !== false;
  const navigate = useOpenRoute();
  const recents = useRecentChannels();
  // Portalled overlays live outside the shell and follow focus mode through the body.
  useEffect(() => {
    document.body.classList.toggle('overlays-focus-mode', focusModeEnabled);
    return () => document.body.classList.remove('overlays-focus-mode');
  }, [focusModeEnabled]);

  const shell = useAdminShell();
  // One press from every screen: an agent's name, Documents, and a conversation.
  useEffect(() => {
    preloadWhenIdle(AgentDetailDrawer, KnowledgeProviderDoorway, { preload: preloadConversationScreenCode });
  }, []);
  useRecordRecentChannelVisits();
  useAppViewport();
  const attention = useAttentionSummary();
  const alertsBadge = alertsBadgeCount(attention.data?.unreadCount ?? 0, billingReminder);
  useThreadActivityEvents();
  // One REST bootstrap per gap in the shared event stream.
  useRealtimeGapRecovery();
  useCommsRealtime();
  // One listener keeps research cards, lists and briefs in sync.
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
  const navigationLayout = useNavigationLayout();
  const shellRoutes = useShellRoutes(AdminShellLayout);
  const phoneLayout = navigationLayout === 'single';
  // The Tauri window takes the same chrome palette: it paints the empty frame a
  // reload leaves behind, and macOS draws its titlebar furniture in it.
  const desktopApp = isDesktopApp();
  const showPhoneTabRoot = phoneLayout && isPhoneTabRoot(shell.pathname);
  const rootHasContextualList = phoneTabRootHasContextualList(shell.pathname);
  // A contextual-list root is already the section menu. An outlet root such
  // as Search renders the work page, so its header menu still needs a drawer.
  const phoneRootUsesListAsPage = showPhoneTabRoot && rootHasContextualList;
  const closeMobileDrawer = shell.closeMobileDrawer;
  useEffect(() => {
    if (phoneRootUsesListAsPage) closeMobileDrawer();
  }, [closeMobileDrawer, phoneRootUsesListAsPage]);

  const isComposeRoute = shell.pathname === '/channels/new';
  const showWebTabBar = mobileLayout && !isComposeRoute;
  // Whenever the web bottom tab bar is present, drop the entire top bar.
  const hideTopBar = isComposeRoute || showWebTabBar;

  // Capture the matched route as a concrete element. The phone transition
  // keeps that element mounted while it leaves.
  const outlet = useOutlet();
  const shellItems = useMemo(() => buildShellItems({
    labels: {
      recents: shellT('recentChannels.title'), emptyRecents: shellT('recentChannels.empty'),
      alerts: inboxT('alerts.title'), account: accountT('accountMenu'),
      focus: shellT(focusModeEnabled ? 'focus.turnOff' : 'focus.turnOn'),
    },
    recents, unreadCount: alertsBadge, focusEnabled: focusModeEnabled, focusUpdating,
    onNavigate: navigate, onToggleFocus: toggleFocusMode,
    onAccount: () => undefined,
    onTeam: () => undefined,
  }), [
    accountT, alertsBadge, focusModeEnabled, focusUpdating, inboxT,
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
      shellItems,
      rootItemsEnabled: hideTopBar && phoneLayout,
      setNoticeTarget: hideTopBar ? setNoticeTarget : undefined,
      billingReminder,
      teamLabel,
      controls: {
        team: <TeamSwitcher variant="mobile-header" />,
        account: (
          <UserMenuTrigger
            className="inline-flex h-[var(--page-header-action-height)] w-[var(--page-header-action-height)] items-center justify-center"
            onLogout={shell.logoutAndRedirect}
            placement="topbar"
          />
        ),
      },
    }),
    [
      shell.logoutAndRedirect,
      shell.navigateToNewAgent,
      shell.openCreateChannel,
      shell.openMobileDrawer,
      shell.selectAgent,
      shellItems,
      billingReminder,
      hideTopBar,
      phoneLayout,
      teamLabel,
    ],
  );

  const { sidebarSection, secNavElement, drawerNavElement, rootListElement } = buildShellNavigation({
    shell, attentionCountByProjectId,
  });

  // A cold start seeds the screens beneath the landed route
  // (docs/navigation/overview.md §8): a root's page on a phone is the section's list;
  // anything else is the route table's page for that pathname.
  const seedScreen = (pathname: string): ReactNode =>
    isPhoneTabRoot(pathname) && phoneTabRootHasContextualList(pathname)
      ? rootListElement
      : <SeededRoute pathname={pathname} routes={shellRoutes} />;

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

  const phonePageContent = phoneRootUsesListAsPage ? rootListElement : mainContent;

  const contentRegion = phoneLayout ? (
    <>
      {!phoneRootUsesListAsPage ? (
        <MobileNavDrawer onClose={shell.closeMobileDrawer} open={shell.mobileDrawerOpen}>
          {drawerNavElement}
        </MobileNavDrawer>
      ) : null}
      <PhoneNavigationViewport pathname={shell.pathname} seed={seedScreen}>
        {phonePageContent}
      </PhoneNavigationViewport>
    </>
  ) : (
    <>
      {secNavElement ? (
        <ResizableSidebar section={sidebarSection}>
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
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <DashboardRealtimeProvider>
    <AgentIdentityProvider>
    <PresenceProvider>
      <AttentionDisplayManager />
      <Suspense fallback={null}><BillingAttentionRefresh /></Suspense>
      <PushSurfacePresenceHeartbeat />
      <ToastProvider>
        <Suspense fallback={null}><NewsNotificationBridge /></Suspense>
        <Suspense fallback={null}><MessageNotificationBridge /></Suspense>
        {sectionFeatures.enabled('dev') ? <Suspense fallback={null}><DevSessionNotificationBridge /></Suspense> : null}
        <TransientMenuProvider>
            <ShellStateProvider value={shellState}>
                <SiteAgentFallbackRail />
                <SkipToContentLink />
                <div className={frameClassName} data-navigation={navigationLayout}>
                  {desktopApp ? <NativeChromeThemeBridge /> : null}
                  <AnnouncementStrip />
                  {hideTopBar ? null : (
                    <TopBar
                      hideSearch={!searchAllowed}
                      onLogout={shell.logoutAndRedirect}
                      showAccountMenu={mobileLayout}
                    />
                  )}

                  {billingAccess.held && shell.pathname.startsWith('/admin/billing') ? (
                    <BillingAccessNotice query={billingAccess}
                      bannerTarget={hideTopBar ? noticeTarget : null} />
                  ) : null}
                  <div className="admin-shell">
                    {!mobileLayout && (
                      <SidebarRail
                        searchVisible={!hideTopBar}
                        showIdentityControls
                        onCreateAgent={shell.navigateToNewAgent}
                        onCreateChannel={() => shell.openCreateChannel()}
                        onCreateMessage={shell.navigateToNewConversation}
                        onCreateProject={shell.openCreateProject}
                        onCreateTicket={shell.canCreateTicket ? shell.openCreateTicket : undefined}
                        onLogout={shell.logoutAndRedirect}
                        pathname={shell.pathname}
                      />
                    )}

                    <SiteAgentGlobalRail>{billingAccess.held && !shell.pathname.startsWith('/admin/billing') ? (
                      <BillingAccessHold query={billingAccess} onLogout={shell.logoutAndRedirect} />
                    ) : shell.isKnowledgeRoute ? (
                      <ShellKnowledgeProvider>{contentRegion}</ShellKnowledgeProvider>
                    ) : (
                      contentRegion
                    )}</SiteAgentGlobalRail>
                  </div>
                </div>

                {showWebTabBar && <MobileTabBar />}

                <SidebarDialogs
                  createChannelTarget={shell.createChannelTarget}
                  createProjectOpen={shell.createProjectOpen}
                  createTicketOpen={shell.createTicketOpen}
                  onCloseCreateChannel={shell.closeCreateChannel}
                  onCloseCreateProject={shell.closeCreateProject}
                  onCloseCreateTicket={shell.closeCreateTicket}
                  onCreatedChannel={shell.revealCreatedChannel}
                />

                {shell.selectedAgent ? (
                  <Suspense fallback={null}>
                    <AgentDetailDrawer agent={shell.selectedAgent} onClose={shell.closeAgentDrawer} />
                  </Suspense>
                ) : null}
            </ShellStateProvider>
          </TransientMenuProvider>
      </ToastProvider>
    </PresenceProvider>
    </AgentIdentityProvider>
    </DashboardRealtimeProvider>
  );
};
