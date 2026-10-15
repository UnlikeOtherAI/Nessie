import { useEffect, useState } from 'react'
import { ChannelMessageFeed } from '../../src/components/features/channels/ChannelMessageFeed'
import { ChannelUserInfoDrawer } from '../../src/components/features/channels/ChannelUserInfoDrawer'
import type { MessageUserIdentity } from '../../src/components/features/channels/channel-participants'
import type { ThreadMessageRecord, UserRecord } from '../../src/lib/api-client'

export const HISTORICAL_AUTHOR = '74000000-0000-4000-8000-000000000001'
export const HISTORICAL_STALE = '74000000-0000-4000-8000-000000000002'
export const HISTORICAL_LOCAL = '74000000-0000-4000-8000-000000000003'
const viewerId = '10000000-0000-4000-8000-000000000001'
const noAction = () => undefined
const plain = (value: string) => value

/** Product feed and drawer; only the transport and author lifecycle are controlled. */
export const HistoricalAuthors = () => {
  const mode = new URLSearchParams(location.search).get('author') ?? 'active'
  const [available, setAvailable] = useState(mode === 'active')
  const [target, setTarget] = useState<MessageUserIdentity | null>(null)
  useEffect(() => {
    const revoke = () => setAvailable(false)
    window.addEventListener('historical-author-unavailable', revoke)
    return () => window.removeEventListener('historical-author-unavailable', revoke)
  }, [])
  const author = mode === 'local'
    ? { id: HISTORICAL_AUTHOR, displayName: 'Local author', avatarAttachmentId: HISTORICAL_LOCAL }
    : { id: HISTORICAL_AUTHOR, displayName: mode === 'named' ? 'Bývalý člen 🍵' : null,
        avatarAvailable: available, ...(available ? {} : { avatarAttachmentId: HISTORICAL_STALE,
          avatarUrl: 'https://stale-author.example/old.png' }) }
  const message = { id: '74000000-0000-4000-8000-000000000004', role: 'user', userId: HISTORICAL_AUTHOR,
    author, content: 'Historical human words.', createdAt: '2026-10-15T00:00:00Z', metadata: {},
    reactions: [], replyCount: 0, attachmentCount: 0 } as unknown as ThreadMessageRecord
  const users = [{ id: HISTORICAL_AUTHOR, displayName: mode === 'local' ? 'Local author' : 'Stale directory',
    email: 'stale-directory@example.test', avatarAttachmentId: mode === 'local' ? HISTORICAL_LOCAL : HISTORICAL_STALE,
    avatarUrl: mode === 'local' ? undefined : 'https://stale-author.example/directory.png' }] as UserRecord[]
  return <div className="h-full">
    {mode === 'active' ? <button onClick={() => setAvailable(false)}>Revoke author image</button> : null}
    <ChannelMessageFeed readOnly channelId={null} agentById={new Map()} agentMap={new Map()}
      feedItems={[{ kind: 'message', message }]} channelUsers={users} editingContent="" editingMessageId={null}
      isPersonalAssistantConversation={false} meAvatar={{ avatarAttachmentId: HISTORICAL_STALE }}
      meDisplayName="Viewer fixture" meUserId={viewerId} optimisticMessages={[]} pendingMessages={[]}
      onAddReaction={noAction} onCancelEdit={noAction} onChangeEditingContent={noAction} onConfirmDelete={noAction}
      onStartEdit={noAction} onSubmitEdit={noAction} onSelectUser={setTarget} renderContent={plain}
      token="audit-fixture" updatePending={false} />
    <ChannelUserInfoDrawer agents={[]} meAvatar={{ avatarAttachmentId: HISTORICAL_STALE }}
      authorMessages={[message]}
      meDisplayName="Viewer fixture" meUserId={viewerId} onClose={() => setTarget(null)} target={target}
      token="audit-fixture" users={users} />
  </div>
}
