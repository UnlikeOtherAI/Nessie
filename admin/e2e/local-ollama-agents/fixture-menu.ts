import { useTranslation } from 'react-i18next'
import type { ChannelsMenuInput } from '../../src/layouts/admin-shell/channels-menu/input'

/** A complete shell input for the real Channels row builder in this fixture. */
export const useFixtureMenuInput = (): ChannelsMenuInput => {
  const { t: agents } = useTranslation('agents')
  const { t: channels } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { t: conversations } = useTranslation('agentConversations')
  const { t: projects } = useTranslation('projects')
  const { t: shell } = useTranslation('shell')
  return {
    attentionCountByProjectId: new Map(), collapsedProjectIds: new Set(),
    currentChannelId: 'local-chat', getPresence: () => null,
    openFromMenu: () => undefined,
    onNavigateAgent: () => undefined, onNavigateChannel: () => undefined,
    onNavigateDm: () => undefined, onNavigateNewConversation: () => undefined,
    onNavigateProject: () => undefined, onNavigateThreads: () => undefined,
    onNavigateUnreadMessages: () => undefined, onOpenCreateChannel: () => undefined,
    onOpenCreateProject: () => undefined, onOpenPersonalAssistant: () => undefined,
    onOpenProjectSettings: () => undefined, onToggleStar: () => undefined,
    pathname: '/channels/local-chat', personalAssistantAgent: null,
    personalAssistantBootstrapping: false, personalAssistantUnreadCount: 0,
    picture: 20, navigationStyle: 'classic', selectedThreadId: null,
    sidebarAgentDms: [], sidebarGroupDms: [], sidebarPeople: [],
    sidebarProductAssistants: [], standaloneChannels: [],
    starredAgentIds: new Set(), starredChannelIds: new Set(),
    starredProjectIds: new Set(), starredUserIds: new Set(),
    t: { agents, channels, common, conversations, projects, shell }, teamIdByProjectId: new Map(),
    threadsUnreadCount: 0, token: null, touch: false, unreadCountByChannelId: new Map(),
    unreadDirectMessageCount: 0, visibleSidebarProjects: [], visibleStarredEntries: [],
  }
}
