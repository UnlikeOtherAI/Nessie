import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChannelMessageFeed } from '../../src/components/features/channels/ChannelMessageFeed'
import { ChannelAgentInfoDrawer } from '../../src/components/features/channels/ChannelAgentInfoDrawer'
import { useChannelMentions } from '../../src/components/features/channels/workspace/useChannelMentions'
import { CurrentPersonalAssistantRow } from '../../src/components/shared/channel-members/MemberAgentRow'
import { MentionInput, type MentionInputHandle } from '../../src/components/shared/MentionInput'
import { SidebarMenu, nothingFolds, type SidebarMenuModel } from '../../src/components/shared/sidebar-menu'
import { useChannels, useStartChannelConversation } from '../../src/facades/channels/hooks'
import { resolvePeopleDirectory, resolvePeopleWithConversations } from '../../src/layouts/admin-shell/sidebar-dm-lists'
import { channelsMenuRows } from '../../src/layouts/admin-shell/channels-menu/rows'
import type { ChannelsMenuInput } from '../../src/layouts/admin-shell/channels-menu/input'
import type { AgentRecord, MeResponse, PersonalAssistantPresenceParticipant, ThreadMessageRecord, UserRecord } from '../../src/lib/api-client'

const SELF = '10000000-0000-4000-8000-000000000001'
const PEER = '77000000-0000-4000-8000-000000000001'
const AGENT = '77000000-0000-4000-8000-000000000002'
const BINDING = '77000000-0000-4000-8000-000000000003'
const noAction = () => undefined
const me = { auth: { providerType: 'uoa' }, user: { id: SELF, displayName: 'Current self' } } as MeResponse
const stale = [{ id: PEER, displayName: 'Stale directory', avatarUrl: 'https://stale-dm.example/photo.png',
  avatarAttachmentId: '77000000-0000-4000-8000-000000000099' }] as UserRecord[]

/** Actual sidebar rows, PA feed/member presentation and structured mention editor. */
export const DmPeople = () => {
  const { t: shell } = useTranslation('shell'), { t: common } = useTranslation('common')
  const { t: agentsT } = useTranslation('agents'), { t: conversations } = useTranslation('agentConversations')
  const query = useChannels(), start = useStartChannelConversation()
  const channels = query.data ?? []
  const [nullPresence, setNullPresence] = useState(false), [action, setAction] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const editor = useRef<MentionInputHandle>(null)
  const presence = { id: BINDING, agentId: AGENT, principalUserId: PEER, isPersonalAssistant: true,
    displayName: nullPresence ? null : 'Žofie – PA', mentionName: nullPresence ? null : 'Žofie – PA' } as PersonalAssistantPresenceParticipant
  const own = { ...presence, id: SELF, principalUserId: me.user.id, displayName: null, mentionName: null }
  const { mentionEntities, renderContent } = useChannelMentions({ agents: [], channels: [], mentionUsers: [],
    personalAssistantPresences: [presence, own] })
  const people = resolvePeopleDirectory(me, stale, channels)
  const listed = resolvePeopleWithConversations(people, channels)
  const row = channelsMenuRows({ picture: 24, selectedThreadId: null, token: 'audit-fixture', touch: false,
    canonicalPeople: true,
    activeDmChannelId: channels[0]?.id, currentChannelId: channels[0]?.id,
    unreadCountByChannelId: new Map(channels.map((channel) => [channel.id, channel.unreadCount ?? 0])),
    getPresence: () => null, sidebarPeople: [], sidebarAgentDms: [], sidebarProductAssistants: [],
    t: { shell, common, agents: agentsT, conversations },
    onNavigateDm: (id: string) => setAction(`dm:${id}`), onNavigateChannel: (id: string) => setAction(`channel:${id}`),
    onToggleStar: (type: string, id: string) => setAction(`star:${type}:${id}`) } as unknown as ChannelsMenuInput)
  const group = channels.find((channel) => channel.isGroupDm)
  const quiet = channels.find((channel) => channel.dmUserId === PEER)
  const model: SidebarMenuModel = { frame: 'aside', id: 'channels', label: 'Direct messages', groups: [
    { id: 'people', header: { label: 'Direct messages' }, items: { status: 'ready',
      items: listed.map((person) => row.personRow(person, false)) } },
    { id: 'starred', header: { label: 'Starred' }, items: { status: 'ready', items: [
      ...(quiet ? [row.starredEntry({ type: 'channel', channel: quiet })] : []),
      ...(group ? [row.starredEntry({ type: 'channel', channel: group })] : []),
    ] } },
  ] }
  const message = { id: BINDING, role: 'assistant', agentId: AGENT, onBehalfOfUserId: PEER,
    content: 'Research update.', createdAt: '2026-10-15T00:00:00Z', metadata: {}, reactions: [],
    replyCount: 0, attachmentCount: 0 } as unknown as ThreadMessageRecord
  const agentMap = new Map([[AGENT, { id: AGENT, name: 'Stale agent owner', role: 'Assistant' } as AgentRecord]])
  return <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
    <div className="min-h-72"><SidebarMenu expansion={nothingFolds} model={model} /></div>
    <div className="grid min-w-0 gap-4">
      <button onClick={() => start.mutate({ userIds: [PEER] })}>Open conversation</button>
      <button onClick={() => { setNullPresence(true); void query.refetch() }}>Refresh canonical people</button>
      <output aria-label="Channel labels">{channels.map((channel) => channel.label).join(' | ')}</output>
      <output aria-label="Last action">{action}</output>
      <section aria-label="Personal Assistant feed">
        <ChannelMessageFeed readOnly channelId={null} agentById={agentMap} agentMap={agentMap}
          feedItems={[{ kind: 'message', message }]} editingContent="" editingMessageId={null}
          isPersonalAssistantConversation={false} meAvatar={{}} meDisplayName="Current self" meUserId={SELF}
          optimisticMessages={[]} pendingMessages={[]} personalAssistantPresences={[presence, own]}
          onAddReaction={noAction} onCancelEdit={noAction} onChangeEditingContent={noAction} onConfirmDelete={noAction}
          onStartEdit={noAction} onSubmitEdit={noAction} renderContent={renderContent}
          token="audit-fixture" updatePending={false} />
      </section>
      <CurrentPersonalAssistantRow currentUserId={SELF} presence={presence} removePending={false} onRemove={noAction} />
      <button onClick={() => setDrawerOpen(true)}>Open PA participant</button>
      <p aria-label="PA text rendering">{renderContent('@Žofie – PA reviewed the task.')}</p>
      <MentionInput entities={mentionEntities} onSubmit={(_text, mentions) => setAction(JSON.stringify(mentions))}
        placeholder="Address a participant" ref={editor} />
      <button onClick={() => setAction(JSON.stringify(editor.current?.getAgentMentions()))}>
        Read mention address
      </button>
      {drawerOpen ? <ChannelAgentInfoDrawer activeChannel={channels[0] ?? null} activeThreadId={SELF}
        agent={presence} agents={[...agentMap.values()]} meAvatar={{}} meDisplayName="Current self" meUserId={SELF}
        mentionEntities={mentionEntities} onClose={() => setDrawerOpen(false)} onOpenActivity={noAction}
        pendingMessages={[]} renderContent={renderContent} threadMessages={[]}
        threadMessageHistory={{ hasOlder: false, isLoadingOlder: false, olderLoadFailed: false, retryOlder: noAction }}
        threadMessageLoader={{ failed: false, hasMore: false, isLoading: false, itemCount: 0,
          pageCount: 0, loadMore: async () => undefined }} token="audit-fixture" /> : null}
    </div>
  </div>
}
