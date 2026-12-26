import type {
  ChannelsInboxMarkReadInput,
  ChannelsInboxUnreadResponse,
  ConnectedMailAccountRecord,
  ConnectedMailAccountSummaryResponse,
  ConnectedMailSource,
} from '@nessie/schemas'
import type { SidebarMenuAction } from '../../../components/shared/sidebar-menu/model'
import type { BulkReadScope } from '../../../facades/threads/bulk-read'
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

export type LiveInboxActiveRoute = {
  accountId?: string
  allInboxes: boolean
  direct?: boolean
  folder?: string
  inboxOverview: boolean
  projectId?: string
  section?: string
  shared?: boolean
  source?: ConnectedMailSource
  threads: boolean
  unread: boolean
}

export type LiveInboxMenuContext = {
  activeRoute: LiveInboxActiveRoute
  mailAccounts: ConnectedMailAccountRecord[]
  mailAccountsError?: boolean
  mailAccountsPending?: boolean
  mailSummary: ConnectedMailAccountSummaryResponse | undefined
  markInboxPending: boolean
  markInboxScopeRead: (input: ChannelsInboxMarkReadInput) => void
  onComposeMail: (account: ConnectedMailAccountRecord) => void
  onOpenMailConnections: () => void
  onOpenPath: (path: string) => void
  onReconnectMail: (account: ConnectedMailAccountRecord) => void
  tMail: TFunction<'mailConnections'>
  unread: ChannelsInboxUnreadResponse | undefined
}

/** What the shell knows, as the Channels menu is built from it. */
export type ChannelsMenuInput = {
  inbox?: LiveInboxMenuContext
  activeDmChannelId?: string
  attentionCountByProjectId: Map<string, number>
  collapsedProjectIds: ReadonlySet<string>
  currentChannelId?: string
  currentProjectId?: string
  /** A person's status as it is now. */
  getPresence: (userId: string) => { statusEmoji: string | null; statusLabel: string | null } | null
  /** A guest of the team: every room they have is in a project, so the team's shared rooms are not listed. */
  guest?: boolean
  markReadAction: (scope: BulkReadScope, count: number) => SidebarMenuAction
  onNavigateAgent: (agentId: string) => void
  onNavigateChannel: (channelId: string) => void
  openFromMenu: (to: string, state: Record<string, unknown>) => void
  onNavigateDm: (userId: string) => void
  onNavigateNewConversation: () => void
  onNavigateProject: (projectId: string) => void
  onNavigateThreads: () => void
  onNavigateUnreadMessages: () => void
  onOpenCreateChannel: (target?: CreateChannelTarget) => void
  onOpenCreateProject: () => void
  onOpenPersonalAssistant: () => void
  onOpenProjectSettings: (projectId: string) => void
  /** Open or close the Archived channels row. */
  onToggleArchivedChannels: () => void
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
  lockedChannels?: import('@nessie/schemas').LockedChannelDoor[]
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
