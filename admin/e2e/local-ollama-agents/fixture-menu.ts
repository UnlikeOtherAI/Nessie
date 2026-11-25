import { useTranslation } from 'react-i18next'
import { isReactNativeWebView } from '../../src/lib/native-shell'
import type { ChannelsMenuInput } from '../../src/layouts/admin-shell/channels-menu/input'

/** A complete shell input for the real Channels row builder in this fixture. */
export const useFixtureMenuInput = (): ChannelsMenuInput => {
  const touch = isReactNativeWebView()
  const { t: agents } = useTranslation('agents')
  const { t: common } = useTranslation('common')
  const { t: conversations } = useTranslation('agentConversations')
  const { t: inbox } = useTranslation('inbox')
  const { t: shell } = useTranslation('shell')
  return {
    attentionCountByProjectId: new Map(), collapsedProjectIds: new Set(),
    currentChannelId: 'local-chat', getPresence: () => null,
    markReadAction: () => ({
      disabled: true, icon: 'check', id: 'mark-all-read', label: inbox('markAllRead'), onPress: () => undefined,
    }),
    openFromMenu: () => undefined,
    onNavigateAgent: () => undefined, onNavigateChannel: () => undefined,
    onNavigateDm: () => undefined, onNavigateNewConversation: () => undefined,
    onNavigateProject: () => undefined, onNavigateThreads: () => undefined,
    onNavigateUnreadMessages: () => undefined, onOpenCreateChannel: () => undefined,
    onOpenCreateProject: () => undefined, onOpenPersonalAssistant: () => undefined,
    onOpenProjectSettings: () => undefined, onToggleStar: () => undefined,
    pathname: '/channels/local-chat', personalAssistantAgent: null,
    personalAssistantBootstrapping: false, personalAssistantUnreadCount: 0,
    picture: touch ? 22 : 20, navigationStyle: 'classic', selectedThreadId: null,
    sidebarAgentDms: [], sidebarGroupDms: [], sidebarPeople: [],
    sidebarProductAssistants: [], standaloneChannels: [],
    starredAgentIds: new Set(), starredChannelIds: new Set(),
    starredProjectIds: new Set(), starredUserIds: new Set(),
    t: { agents, common, conversations, shell }, teamIdByProjectId: new Map(),
    threadsUnreadCount: 0, token: null, touch, unreadCountByChannelId: new Map(),
    unreadMessageCount: 0, visibleSidebarProjects: [], visibleStarredEntries: [],
  }
}
