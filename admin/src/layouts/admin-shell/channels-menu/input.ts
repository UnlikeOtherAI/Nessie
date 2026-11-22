import type { TFunction } from 'i18next'

import type { AgentRecord, ChannelRecord } from '../../../lib/api-client'
import type { NavigationStyle } from '../../../lib/navigation-style'
import type {
  CreateChannelTarget,
  SidebarAgentDm,
  SidebarGroupDm,
  SidebarPerson,
  SidebarProductAssistant,
  SidebarProject,
  StarredItem,
  VisibleStarredEntry,
} from '../types'

/** What the shell knows, as the Channels menu is built from it. */
export type ChannelsMenuInput = {
  activeDmChannelId?: string
  attentionCountByProjectId: Map<string, number>
  collapsedProjectIds: ReadonlySet<string>
  currentChannelId?: string
  currentProjectId?: string
  /** A person's status as it is now. */
  getPresence: (userId: string) => { statusEmoji: string | null; statusLabel: string | null } | null
  onNavigateAgent: (agentId: string) => void
  onNavigateChannel: (channelId: string) => void
  openFromMenu: (to: string, state: Record<string, unknown>) => void
  onNavigateDm: (userId: string) => void
  onNavigateNewConversation: () => void
  onNavigateProject: (projectId: string) => void
  /** Open the Calendar: its overview, or narrowed by the address's query (`?calendar=…`). */
  onNavigateCalendar: (search?: string) => void
  /**
   * The reader's Calendars: their own provider accounts and the calendars kept
   * in Nessie they may read, with the reader's own id (an account's row opens
   * their own week) and what the address on screen is narrowed to.
   */
  calendars?: {
    accounts: readonly { id: string; account: string }[]
    calendars: readonly { id: string; name: string | null }[]
    readerId: string | null
    search: string
  }
  onNavigateThreads: () => void
  onNavigateUnreadMessages: () => void
  onOpenCreateChannel: (target?: CreateChannelTarget) => void
  onOpenCreateProject: () => void
  onOpenPersonalAssistant: () => void
  onOpenProjectSettings: (projectId: string) => void
  onToggleStar: (type: StarredItem['type'], id: string) => void
  pathname: string
  personalAssistantAgent: AgentRecord | null
  personalAssistantBootstrapping: boolean
  personalAssistantChannelId?: string
  personalAssistantUnreadCount: number
  /** The size a picture is drawn at: the leading box's own. */
  picture: number
  /**
   * Where the reader wants an agent's conversations: `tree` lists them under
   * the agent's row here, `classic` leaves the row plain and the DM lists them
   * in its own column.
   */
  navigationStyle: NavigationStyle
  /** The conversation on screen, when the room on screen is showing one. */
  selectedThreadId: string | null
  sidebarAgentDms: SidebarAgentDm[]
  sidebarGroupDms: SidebarGroupDm[]
  sidebarPeople: SidebarPerson[]
  sidebarProductAssistants: SidebarProductAssistant[]
  standaloneChannels: ChannelRecord[]
  starredAgentIds: Set<string>
  starredChannelIds: Set<string>
  starredProjectIds: Set<string>
  starredUserIds: Set<string>
  t: {
    agents: TFunction<'agents'>
    common: TFunction<'common'>
    conversations: TFunction<'agentConversations'>
    shell: TFunction<'shell'>
  }
  teamIdByProjectId: Map<string, string>
  threadsUnreadCount: number
  token: string | null
  /** Inside the native shell, where a person's picture carries their presence. */
  touch: boolean
  unreadCountByChannelId: Map<string, number>
  unreadMessageCount: number
  visibleSidebarProjects: SidebarProject[]
  visibleStarredEntries: VisibleStarredEntry[]
}
