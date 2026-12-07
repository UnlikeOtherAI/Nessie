import { FinanceSidebarNav } from './FinanceSidebarNav'
import { AdminSidebarNav } from './AdminSidebarNav'
import { lazy, Suspense } from 'react'
import { Skeleton } from '../../components/primitives/Skeleton'
import { DevSidebarNav } from './DevSidebarNav'
import { PhoneContextualRoot } from './PhoneContextualRoot'
import { ProjectsSidebarNav } from './ProjectsSidebarNav'
import type { SidebarSection } from './ResizableSidebar'
import { SettingsSidebarNav } from './SettingsSidebarNav'
import type { useAdminShell } from './useAdminShell'

const SidebarNav = lazy(() => import('./SidebarNav').then(module => ({ default: module.SidebarNav })))
const CommsSidebarNav = lazy(() => import('./CommsSidebarNav').then(module => ({ default: module.CommsSidebarNav })))
const sidebarPlaceholder = <Skeleton variant="list" count={9} />

type ShellNavigationOptions = {
  shell: ReturnType<typeof useAdminShell>
  attentionCountByProjectId: Map<string, number>
  threadUnreadCount: number
}

/** One section selection supplies the pinned column, phone root and drawer. */
export const buildShellNavigation = ({
  shell, attentionCountByProjectId, threadUnreadCount,
}: ShellNavigationOptions) => {
  const sidebarNavElement = (
    <Suspense fallback={sidebarPlaceholder}>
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
        threadsUnreadCount={threadUnreadCount}
        unreadMessageCount={shell.unreadMessageCount}
      />
    </Suspense>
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
    : shell.isFinanceRoute
      ? 'finance'
    : shell.isDevRoute
      ? 'dev'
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
    <Suspense fallback={sidebarPlaceholder}><CommsSidebarNav /></Suspense>
  ) : shell.isFinanceRoute ? (
    <FinanceSidebarNav />
  ) : shell.isDevRoute ? (
    <DevSidebarNav pathname={shell.pathname} />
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

  return { sidebarSection, secNavElement, drawerNavElement, rootListElement }
}
