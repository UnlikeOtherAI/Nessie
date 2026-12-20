import {
  isAndroidNativePage, isReactNativeWebView, nativeTeamInterface, readNativeShellInfo, supportsNativeChat,
} from '../lib/native-shell'
import { canPresentNativeChatLocation } from './admin-shell/native-chat-location'
import { NativePhoneChat, isNativePhoneChatRoute, NativePhoneDestination } from './admin-shell/NativePhoneChat'
import { useBillingAccess } from '../facades/billing/access'
import {
  BillingAccessHold, BillingAccessNotice, useBillingAccessReminder,
} from '../components/shared/BillingAccessNotice'
import { alertsBadgeCount } from '../facades/billing/access-view'
import { SectionFeatureGate } from './admin-shell/SectionFeatureGate'
import { useSectionFeatures } from '../providers/useSectionFeatures'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useRedirect } from '../navigation/redirect'
import { HostedBrowserEntry } from './tenant/HostedBrowserEntry'
import { EntryHold, useEntryDeparting } from '../providers/EntryStageProvider'
import { openingTeamIdentity } from '../lib/opening-team'
import { AdminContentFrameProvider } from '../components/shared/AdminContentFrame';
import { CollapsedPickerPresentation } from '../components/primitives/ChannelPanelHost';
import { NativeChannelPanel } from '../components/shared/interface/NativeChannelPanel';
import { adminContentFrame } from './admin-shell/admin-content-frame';
import { TeamQueryProvider } from '../providers/TeamQueryProvider'
import { BrowserFloatProvider } from './admin-shell/BrowserFloatProvider'
import { NativeNavigationTabsBridge } from '../bridges/NativeNavigationTabsBridge'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, useLocation, useNavigationType, useOutlet } from 'react-router-dom';
import { useTeamInterface } from '../facades/team/interface';
import { DashboardRealtimeProvider } from '../providers/DashboardRealtimeProvider';
import { KnowledgeProviderDoorway, ShellKnowledgeProvider } from './admin-shell/ShellKnowledgeProvider';
import { lazyDoorway, preloadWhenIdle } from '../hooks/lazy-doorway';
import { preloadConversationScreenCode } from '../navigation/screen-code';
import { isDesktopApp } from '../lib/desktop';
import { useNativePadStack, useNativeSplitStack, useNativeStack, useNativeStackList } from '../navigation/native-stack';
import { NativeListColumn } from './admin-shell/NativeListColumn';
import { NativeTeamEntry } from './admin-shell/NativeTeamEntry';
import {
  useMobileLayout, useNativeAndroidApp, useNativeIPadApp, useNativeLargePhoneLandscapeApp,
  useNativePhoneApp, useNativeTabletSidebarApp, useNativeTabletToolbarApp, useNavigationLayout,
} from '../navigation/mobile-shell';
import { AgentIdentityProvider } from '../providers/AgentIdentityProvider';
import { PresenceProvider } from '../providers/PresenceProvider';
import { PushSurfacePresenceHeartbeat } from '../bridges/PushSurfacePresenceHeartbeat';
import { AttentionDisplayManager } from '../bridges/AttentionDisplayManager';
import { ToastProvider } from '../providers/ToastProvider';
import { useTeamContentContext } from '../providers/useTeamContentContext';
import { useAuthSession } from '../providers/AuthSessionProvider';
import { MobileNavDrawer } from './admin-shell/MobileNavDrawer';
import { LocalBackProvider } from '../navigation/LocalBackContext';
import { signInContinuationState } from '../lib/sign-in-continuation';
import { MobileTabBar } from './admin-shell/MobileTabBar';
const HelpPageTools = lazy(() => import('./admin-shell/HelpPageTools').then((m) => ({ default: m.HelpPageTools })));
const ClientsIntroGate = lazy(() => import('./admin-shell/ClientsIntroGate').then((m) => ({ default: m.ClientsIntroGate })));
import { PhoneNavigationViewport } from './admin-shell/PhoneNavigationViewport';
import { useAppViewport } from '../navigation/app-viewport';
import { SeededRoute, useShellRoutes } from '../navigation/SeededRoute';
import { SHELL_MAIN_ID, SkipToContentLink } from '../navigation/SkipToContentLink';
import { isPhoneTabRoot, phoneTabRootHasContextualList } from '../navigation/phone-navigation';
import { PhoneNavigationProvider } from './admin-shell/PhoneNavigationProvider';
import { NativeCreationBridge } from './admin-shell/NativeCreationBridge';
import { NativeSearchOverlay } from './admin-shell/NativeSearchOverlay';
import { NativeChromeThemeBridge } from '../bridges/NativeChromeThemeBridge';
import { DeviceTimeZoneBridge } from '../bridges/DeviceTimeZoneBridge';
import { PageOpenBridge } from '../bridges/PageOpenBridge';
import { MandatoryActionsDoorway } from './admin-shell/MandatoryActionsDoorway';
import { ResizableSidebar } from './admin-shell/ResizableSidebar';
import { SidebarDialogs } from './admin-shell/SidebarDialogs';
import { NativeProjectShortcuts } from '../bridges/NativeProjectShortcuts';
import { SidebarRail } from './admin-shell/SidebarRail';
import { TopBar } from './admin-shell/TopBar';
import { TransientMenuProvider } from './admin-shell/TransientMenuContext';
import { NativeScreenBarMenu } from './admin-shell/NativeScreenBarMenu';
import { NativeTabMenu } from './admin-shell/NativeTabMenu';
import { useRecordRecentChannelVisits } from './admin-shell/topbar-navigation';
import { UserMenuTrigger } from './admin-shell/UserMenuTrigger';
import { useAdminShell } from './admin-shell/useAdminShell';
import { buildShellNavigation } from './admin-shell/AdminShellNavigation';
import { buildShellBar } from './admin-shell/shell-bar';
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext';
import { useScreenBar } from '../navigation/useScreenBar';
import { SHELL_LAYER_KEY } from '@nessie/screen-bar';
import { TeamSwitcher } from './admin-shell/TeamSwitcher';
import { useAttentionSummary } from '../facades/alerts/summary';
import { useThreadActivity, useThreadActivityEvents } from '../facades/threads/activity-hooks';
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
import { SiteAgentHostProvider } from '../providers/SiteAgentHostProvider';
import { SiteAgentFallbackRail } from '../components/shared/SiteAgentFallbackRail';
import { SiteAgentGlobalRail } from '../components/shared/SiteAgentGlobalRail';
export type { ShellActions } from './admin-shell/types';

// Feature code the shell mounts but does not need for its first frame
// (docs/standards/admin/first-load.md): the agent quick look opens on a press,
// and the three bridges render nothing.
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

// A phone has room for one primary decision at a time. Its tab root therefore
// renders the tab's existing contextual navigation as the page, while tablet
// and desktop keep that navigation beside the selected detail. The root set
// lives in phone-navigation (isPhoneTabRoot) next to the transition screen
// model and Back destinations so the three cannot drift.

export const AdminShellLayout = () => {
  const { me, sessionState } = useAuthSession();
  const contentContext = useTeamContentContext();
  const location = useLocation();
  const departing = useEntryDeparting();
  const family = useTeamInterface() === 'family';
  // A document opened on a Documents address needs that section's provider for
  // its first frame, so it loads beside the session rather than after it.
  const opensDocuments = location.pathname.startsWith('/knowledge-base');
  useEffect(() => {
    if (opensDocuments) KnowledgeProviderDoorway.preload();
  }, [opensDocuments]);

  // The document is leaving for a team's own address (providers/EntryStageProvider.tsx).
  // The session it leaves with is already the destination's, so mounting the
  // shell here would read a whole team's data for a page nobody will see.
  if (departing) return null;

  if (sessionState === 'bootstrap') {
    return <Navigate to="/bootstrap" replace />;
  }

  if (sessionState === 'loading' || (sessionState === 'authenticated' && !contentContext.key)) {
    return <EntryHold identity={openingTeamIdentity({ me })} />;
  }

  if (sessionState !== 'authenticated' || !me) {
    // A program's sign-in link is carried through /login and back
    // (lib/sign-in-continuation.ts); every other arrival starts over.
    return <Navigate to="/login" replace state={signInContinuationState(location)} />;
  }

  // A remembered session can arrive from the other app. Resolve the correct
  // team before mounting its navigation, team queries or content.
  const appInterface = nativeTeamInterface();
  if (appInterface && appInterface !== (family ? 'family' : 'work')) {
    return <NativeTeamEntry key={appInterface} me={me} teamInterface={appInterface} />;
  }

  return (
    <SectionFeatureGate><HostedBrowserEntry>
    <TeamQueryProvider key={contentContext.generation}>
      <NativeNavigationTabsBridge />
    {/* A popped-out browser outlives the page it came from, within the team. */}
    <BrowserFloatProvider>
    <LocalBackProvider>
      {/* One persistent provider for the whole authenticated shell: its
          route-history ledger, the shared Back doorway, the web tab bar, and
          the native phone bridge must never fork per-route state. */}
      <PhoneNavigationProvider>
        {/* The shell owns the Admin menu, so it answers the shared page
            frame's questions about it (components/shared/AdminContentFrame). */}
        <AdminContentFrameProvider value={adminContentFrame}>
          {/* The person's time zone follows this device until they choose one (person-settings.md). */}
          <DeviceTimeZoneBridge />
          {/* A family's own frame is the family layout route (family/shell), with no Help rail. */}
          {!family && <MandatoryActionsDoorway />}
          {/* Takes the person to a page they asked an agent for (help-and-navigation.md). */}
          {!family && <PageOpenBridge />}
          {family ? <Outlet /> : <SiteAgentHostProvider>
            <AuthenticatedAdminShellLayout /><Suspense fallback={null}><HelpPageTools /></Suspense>
          </SiteAgentHostProvider>}
        </AdminContentFrameProvider>
      </PhoneNavigationProvider>
    </LocalBackProvider>
    </BrowserFloatProvider>
    </TeamQueryProvider>
    </HostedBrowserEntry></SectionFeatureGate>
  );
};

// Keep authenticated data hooks out of the loading tree. In particular,
// useAdminShell starts several API queries; mounting it while an expired access
// token is being restored can create competing refresh-token rotations.
const AuthenticatedAdminShellLayout = () => {
  const location = useLocation();
  const navigationType = useNavigationType();
  const webChatPath = useRef<string | null>(null);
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
  // Overlays are portalled to the document (components/overlays/OverlayPortal.tsx),
  // so `.focus-mode > .admin-shell` — which is what repaints the work surface
  // monochrome — no longer reaches them. Mirror the mode onto the body so an
  // open dialog stays with the surface it was opened from.
  useEffect(() => {
    document.body.classList.toggle('overlays-focus-mode', focusModeEnabled);
    return () => document.body.classList.remove('overlays-focus-mode');
  }, [focusModeEnabled]);
  const shell = useAdminShell();
  // One press from every screen: an agent's name, Documents, and a conversation.
  // A phone on a section's list renders no lazy screen, so the router's own
  // idle preload of the conversation screen never runs there.
  useEffect(() => {
    const rest = supportsNativeChat() ? [] : [{ preload: preloadConversationScreenCode }];
    preloadWhenIdle(AgentDetailDrawer, KnowledgeProviderDoorway, ...rest);
  }, []);
  useRecordRecentChannelVisits();
  useAppViewport();
  const attention = useAttentionSummary();
  const alertsBadge = alertsBadgeCount(attention.data?.unreadCount ?? 0, billingReminder);
  const threadActivity = useThreadActivity();
  useThreadActivityEvents();
  // Mounted once for the whole shell: a `realtime.gap` frame says this
  // connection's replay was cut short, and the answer is one REST bootstrap for
  // every surface reading from it, not one per subscriber.
  useRealtimeGapRecovery();
  useCommsRealtime();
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
  // Tablets keep the section list pinned when their window has room.
  const navigationLayout = useNavigationLayout();
  const shellRoutes = useShellRoutes(AdminShellLayout);
  const phoneLayout = navigationLayout === 'single';
  // The iPad and wide iPhone Clients present the context list beside the web detail.
  const padStack = useNativePadStack() && !phoneLayout;
  const splitStack = useNativeSplitStack() && !phoneLayout;
  const [paintedAndroidRoute, setPaintedAndroidRoute] = useState<string | null>(null);
  const androidPage = isAndroidNativePage(shell.pathname + location.search);
  const nativeChatRoute = androidPage
    || ((phoneLayout || splitStack) && isNativePhoneChatRoute(shell.pathname + location.search));
  const showNativeChat = !billingAccess.held && nativeChatRoute
    && canPresentNativeChatLocation(shell.pathname, location, navigationType, webChatPath.current);
  useLayoutEffect(() => {
    webChatPath.current = nativeChatRoute && !showNativeChat ? location.pathname : null;
  }, [location.key, location.pathname, nativeChatRoute, showNativeChat]);
  // On an installed shell's own navigation stack a native conversation is
  // pushed over the web screen it was opened from, so that screen stays
  // mounted beneath it. A conversation the app starts on has nothing beneath.
  const nativeStack = useNativeStack() && (phoneLayout || splitStack);
  const webStackMounted = useRef(false);
  const keepWebStack = nativeStack && showNativeChat && webStackMounted.current;
  useLayoutEffect(() => {
    if (!phoneLayout && !splitStack) webStackMounted.current = false;
    else if (!showNativeChat) webStackMounted.current = true;
  }, [splitStack, phoneLayout, showNativeChat]);
  const nativeShell = isReactNativeWebView();
  // The Tauri window takes the same chrome palette: it paints the empty frame a
  // reload leaves behind, and macOS draws its titlebar furniture in it.
  const desktopApp = isDesktopApp();
  const nativeIPadApp = useNativeIPadApp();
  const tabletSidebar = useNativeTabletSidebarApp();
  const tabletToolbar = useNativeTabletToolbarApp();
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
  // Whenever a bottom tab bar is present — the web tab bar on mobile web, or the
  // native app's own tab bar on phone/iPad — drop the entire top bar. Navigation
  // lives in the bottom bar (which carries its own Search tab) and each page
  // supplies its own mobile header (hamburger + title).
  const hideTopBar = isComposeRoute || showWebTabBar
    || tabletToolbar || (nativeShell && !tabletSidebar && (nativePhoneApp || nativeIPadApp));

  // Capture the matched route as a concrete element. The phone transition
  // keeps that element mounted while it leaves; retaining a live <Outlet>
  // would resolve both layers against the new route and duplicate the incoming
  // page instead of preserving the outgoing one.
  const outlet = useOutlet();
  // The shell's actions, the mobile drawer's open callback, and the header
  // shared bars and control slots reach every page — routed or seeded — as one
  // memoised context value (07-F10: three single-purpose contexts collapsed
  // into one, so an unrelated shell re-render does not force every
  // `ResponsivePageHeader`/`PhoneNavigationButton` in the tree to re-render).
  const shellItems = useMemo(() => buildShellItems({
    labels: {
      recents: shellT('recentChannels.title'), emptyRecents: shellT('recentChannels.empty'),
      alerts: inboxT('alerts.title'), account: accountT('accountMenu'),
      focus: shellT(focusModeEnabled ? 'focus.turnOff' : 'focus.turnOn'),
    },
    recents, unreadCount: alertsBadge, focusEnabled: focusModeEnabled, focusUpdating,
    onNavigate: navigate, onToggleFocus: toggleFocusMode,
    onAccount: () => (window as Window & { __nessieToggleAccountMenu?: () => void }).__nessieToggleAccountMenu?.(),
    onTeam: (left) => (window as Window & { __nessieToggleTeamMenu?: (left?: number) => void })
      .__nessieToggleTeamMenu?.(left === undefined ? undefined : Number(left)),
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
      rootItemsEnabled: hideTopBar && phoneLayout && !tabletToolbar,
      setNoticeTarget: hideTopBar && !nativeShell ? setNoticeTarget : undefined,
      billingReminder,
      teamLabel,
      controls: { team: <TeamSwitcher variant="mobile-header" />, account: <UserMenuTrigger className="inline-flex h-[var(--page-header-action-height)] w-[var(--page-header-action-height)] items-center justify-center" onLogout={shell.logoutAndRedirect} placement="topbar" /> },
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
      nativeShell,
      phoneLayout,
      tabletToolbar,
      teamLabel,
    ],
  );

  const history = usePhoneNavigation()?.history;
  const shellBar = buildShellBar(teamLabel, shellItems, {
    showAccount: tabletToolbar || splitStack || shell.pathname === '/channels',
    canBack: history?.canBack ?? false, canForward: history?.canForward ?? false,
    labels: { back: shellT('history.back'), forward: shellT('history.forward'),
      search: shellT('navigation.search'), help: shellT('navigation.helpAndFeedback') },
    onBack: () => history?.goBack(), onForward: () => history?.goForward(),
    onSearch: searchAllowed ? () => window.dispatchEvent(new Event('nessie:open-search-overlay')) : undefined,
    onHelp: () => navigate('/feedback'),
  });
  useScreenBar(shellBar, {
    active: tabletToolbar || (navigationLayout === 'split' && nativeShell && !tabletSidebar),
    layerKey: SHELL_LAYER_KEY,
  });
  const { sidebarSection, secNavElement, drawerNavElement, rootListElement } = buildShellNavigation({
    shell, attentionCountByProjectId, threadUnreadCount: threadActivity.data?.unreadTotal ?? 0,
  });
  const nativeChannelsHome = supportsNativeChat() && readNativeShellInfo()?.channelsHome === 1;
  const nativePadChannelsHome = padStack && sidebarSection === 'channels' && nativeChannelsHome;
  const redirect = useRedirect();
  useEffect(() => {
    const firstChannelId = shell.personalAssistantChannelId ?? shell.defaultChannelId;
    if (nativePadChannelsHome && shell.pathname === '/channels' && firstChannelId) {
      redirect(`/channels/${firstChannelId}`);
    }
  }, [nativePadChannelsHome, redirect, shell.defaultChannelId, shell.pathname, shell.personalAssistantChannelId]);
  // The iPad's list column shows this section's list, or its sections when there is none.
  useNativeStackList(padStack ? (secNavElement ? sidebarSection : null) : undefined);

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
  // Android tablets use the wide web layout without an iOS split stack. Retire only
  // the covered detail once its owner paints. The sidebar still supplies live actions.
  const showWebDetail = androidPage && showNativeChat
    ? paintedAndroidRoute !== location.key
    : !splitStack || keepWebStack || (!showNativeChat && !(nativePadChannelsHome && shell.pathname === '/channels'));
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
      {/* A split stack opened on a native page has no web screen beneath it yet. */}
      {showWebDetail ? (
        <PhoneNavigationViewport frozen={splitStack && showNativeChat && !androidPage} layout="split"
          pathname={shell.pathname} seed={seedScreen}>
          {outlet}
        </PhoneNavigationViewport>
      ) : null}
    </main>
  );


  // Root content is the section's contextual list when one exists; /search
  // and /dashboards are full outlet pages with no secondary sidebar, so their
  // root page is the outlet itself rather than the channels fallback.
  const phonePageContent = phoneRootUsesListAsPage
    ? rootListElement
    : mainContent;

  const nativeChatAddress = `${location.pathname}${location.search}`;
  const contentRegion = phoneLayout ? (
    showNativeChat && !keepWebStack && (!androidPage || paintedAndroidRoute === location.key) ? null :
    <>
      {!phoneRootUsesListAsPage && !showNativeChat ? (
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
      <PhoneNavigationViewport frozen={showNativeChat && !androidPage} pathname={shell.pathname} seed={seedScreen}>
        {phonePageContent}
      </PhoneNavigationViewport>
    </>
  ) : (
    <>
      {secNavElement ? splitStack
        ? (nativePadChannelsHome ? null : <NativeListColumn>{secNavElement}</NativeListColumn>) : (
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
    <CollapsedPickerPresentation.Provider
      value={readNativeShellInfo()?.channelPanels === 1 ? NativeChannelPanel : null}
    >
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
                {(phoneLayout || padStack) && nativeChannelsHome &&
                  <NativePhoneChat path="/channels-home" logout={shell.logoutAndRedirect} />}
                {nativeShell && <NativePhoneDestination
                  kind={showNativeChat ? 'chat' : phoneRootUsesListAsPage && !billingAccess.held ? 'menu' : 'web'} />}
                {showNativeChat ? <NativePhoneChat path={nativeChatAddress} logout={shell.logoutAndRedirect}
                  onAndroidPage={androidPage ? setPaintedAndroidRoute : undefined} /> : null}
                <SiteAgentFallbackRail />
                {nativeShell ? <NativeScreenBarMenu key={`${me?.user.id}:${me?.context.teamId}`} /> : null}
                {nativePhoneApp ? <><NativeTabMenu /><NativeProjectShortcuts /></> : null}
                <SkipToContentLink />
                <div className={frameClassName} data-navigation={navigationLayout}>
                  {nativeShell || desktopApp ? <NativeChromeThemeBridge /> : null}
                  <AnnouncementStrip />
                  {hideTopBar ? null : (
                    <TopBar
                      hideSearch={!searchAllowed || (nativeIPadApp && !tabletSidebar)}
                      onLogout={shell.logoutAndRedirect}
                      showAccountMenu={mobileLayout}
                    />
                  )}

                  {billingAccess.held && shell.pathname.startsWith('/admin/billing') ? (
                    <BillingAccessNotice query={billingAccess}
                      bannerTarget={hideTopBar && !nativeShell ? noticeTarget : null} />
                  ) : null}
                  <div className="admin-shell">
                    {!mobileLayout && (
                      <SidebarRail
                        searchVisible={tabletToolbar || !hideTopBar}
                        showIdentityControls={!tabletToolbar}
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
                {/* Clients is behind its introduction until the trial is started
                    (ClientsIntroGate): one gate for every /comms route. Mail is a
                    person's own connected mailbox and stays open to them. */}
                {shell.isCommsRoute && shell.pathname.startsWith('/comms') ? <Suspense fallback={null}><ClientsIntroGate /></Suspense> : null}
                {(tabletToolbar || (!tabletSidebar && (nativeIPadApp || nativePhoneApp))) && <TeamSwitcher variant="native-bridge" />}
                {(tabletToolbar || (!tabletSidebar && (nativeIPadApp || nativePhoneApp))) ? (
                  <UserMenuTrigger
                    nativeShellBridge
                    onLogout={shell.logoutAndRedirect}
                    placement="topbar"
                  />
                ) : null}
                {/* Phone and older iPad builds reach creation through the native bridge. */}
                {!tabletSidebar && (nativeIPadApp || nativePhoneApp) ? (
                  <NativeCreationBridge
                    onCreateAgent={shell.navigateToNewAgent}
                    onCreateChannel={shell.openCreateChannel}
                    onCreateMessage={shell.navigateToNewConversation}
                    onCreateProject={me?.context.standing === 'guest' ? undefined : shell.openCreateProject}
                    onCreateTicket={shell.canCreateTicket ? shell.openCreateTicket : undefined}
                  />
                ) : null}
                {searchAllowed && nativeShell && navigationLayout === 'split' && <NativeSearchOverlay />}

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
    </CollapsedPickerPresentation.Provider>
  );
};
