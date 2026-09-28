import type { AgentRecord, ChannelRecord, ProjectRecord } from '../../lib/api-client'

export type FavoriteStarredItem = { type: 'agent' | 'channel' | 'user'; id: string }
export type PreferenceStarredItem = { type: 'channel' | 'project' | 'user'; id: string }
export type StarredItem = FavoriteStarredItem | { type: 'project'; id: string }
export type SidebarProject = ProjectRecord & { channels: ChannelRecord[] }
export type CreateChannelTarget = {
  projectName?: string
  projectId?: string
  scope?: 'standalone'
  teamId?: string
}
// The channel a create just produced, so the section holding it can open. The
// channel id rather than the project id alone: it changes on every create, so
// the sidebar hears about the second channel added to the same project.
export type RevealedChannel = {
  channelId: string
  projectId: string
}
export type SidebarMenu =
  | { type: 'channels' }
  | { type: 'project'; projectId: string }
  | null
export type SidebarPerson = {
  dmChannelId?: string
  id: string
  label: string
  avatarUrl?: string | null
  avatarAttachmentId?: string | null
  /** The signed-in person themselves: their own DM, pinned below the PA. */
  isViewer?: boolean
}
// The sidebar names an agent by its id and lets the agent identity directory
// resolve the picture. `agentId` is null for an external-agent channel with no
// local agent row, which is the one case that genuinely has no portrait.
export type SidebarAgentDm = {
  dmChannelId: string
  id: string
  agentId: string | null
  label: string
  displayIdentity?: Pick<AgentRecord, 'agentKind' | 'systemManaged' | 'systemSlug'>
}
export type SidebarGroupDm = {
  dmChannelId: string
  label: string
}
// A product-declared chat assistant (e.g. DeepSignal) pinned under the Personal
// Assistant. Derived from the surface registry joined to the resolved
// external-agent channel; `productSlug` keeps it traceable to its manifest.
export type SidebarProductAssistant = {
  dmChannelId: string
  agentId: string | null
  productSlug: string
  label: string
  iconGlyph?: string
}
export type VisibleStarredEntry =
  | { type: 'agent'; agent: AgentRecord }
  | { type: 'channel'; channel: ChannelRecord }
  | { type: 'project'; channels: ChannelRecord[]; project: SidebarProject; starred: boolean }
  | { type: 'user'; person: SidebarPerson }

// The shell actions a routed or seeded page may call — named for what it is
// now, not for the `useOutletContext` mechanism it replaced (the shell
// renders a captured route element, not a live `<Outlet>`; see
// `AdminShellLayout.tsx`'s own `useOutlet()`).
export type ShellActions = {
  onCreateAgent: () => void
  onCreateChannel: (target?: CreateChannelTarget) => void
  onSelectAgent: (agentId: string) => void
}
