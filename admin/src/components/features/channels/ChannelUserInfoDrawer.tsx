import { userDisplayLabel } from '../../../lib/user-display-label'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpenDm } from '../../../facades/channels/hooks'
import { useThreadMessages, useThreadStream } from '../../../facades/threads/hooks'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../lib/api-client'
import type { AvatarSources } from '../../shared/UserAvatar'
import { UserAvatar } from '../../shared/UserAvatar'
import { Sheet } from '../../overlays/Sheet'
import type { MentionEntity } from '../../shared/MentionInput'
import { ChannelComposer } from './ChannelComposer'
import { ChannelMessageFeed } from './ChannelMessageFeed'
import { buildFeedItems } from './channel-feed'
import { type MessageUserIdentity } from './channel-participants'
import { channelComposerDraftKey } from './composer-draft'
import {
  composerCoreProps,
  ComposerOversizePasteDialog,
  ConversationScrollPane,
  feedActionProps,
  InfoDrawerFrame,
} from './ConversationPane'
import { useChannelComposer } from './useChannelComposer'
import { useChannelMessageActions } from './useChannelMessageActions'
import { useStickToBottom } from '../../../hooks/useStickToBottom'
import { useResearchComposerButton } from '../deep-water/useResearchComposerButton'

type ChannelUserInfoDrawerProps = {
  agents: AgentRecord[]
  meAvatar: AvatarSources
  meDisplayName: string
  meUserId: string
  onClose: () => void
  target: MessageUserIdentity | null
  token: string | null
  users: UserRecord[]
}

const emptyMentions: MentionEntity[] = []

const toAvatarSources = (user: MessageUserIdentity | UserRecord): AvatarSources => ({
  avatarAttachmentId: user.avatarAttachmentId ?? undefined,
  avatarUrl: user.avatarUrl ?? undefined,
  userId: user.id,
})

export const ChannelUserInfoDrawer = ({
  agents,
  meAvatar,
  meDisplayName,
  meUserId,
  onClose,
  target,
  token,
  users,
}: ChannelUserInfoDrawerProps) => {
  const { t, i18n } = useTranslation('channels')
  const { mutate: openDirectMessage } = useOpenDm()
  const [opened, setOpened] = useState<{ userId: string; channel: ChannelRecord } | null>(null)
  // The drawer stays mounted. Never put the previous person's conversation
  // under a new name, even on the render before the open effect runs.
  const dmChannel = opened && opened.userId === target?.id ? opened.channel : null
  const [openError, setOpenError] = useState<string | null>(null)

  const user = useMemo(() => {
    if (!target) return null
    const fullUser = users.find((entry) => entry.id === target.id)
    return {
      ...target,
      activeStatus: fullUser?.activeStatus,
      avatarAttachmentId: fullUser?.avatarAttachmentId ?? target.avatarAttachmentId,
      avatarUrl: fullUser?.avatarUrl ?? target.avatarUrl,
      email: fullUser?.email,
      role: fullUser?.role,
      displayName: fullUser?.displayName ?? target.displayName,
    }
  }, [target, users])

  useEffect(() => {
    if (!target) {
      setOpened(null)
      setOpenError(null)
      return
    }
    let cancelled = false
    setOpened(null)
    setOpenError(null)
    openDirectMessage(target.id, {
      onError: () => {
        if (!cancelled) setOpenError(t('userInfo.conversationUnavailable'))
      },
      onSuccess: (channel) => {
        if (!cancelled) setOpened({ userId: target.id, channel })
      },
    })
    return () => {
      cancelled = true
    }
  }, [openDirectMessage, t, target])

  const messageHistory = useThreadMessages(dmChannel?.defaultThreadId)
  const threadMessages = useMemo(() => messageHistory.isPlaceholderData ? [] : messageHistory.data ?? [],
    [messageHistory.data, messageHistory.isPlaceholderData])
  const { pendingMessages } = useThreadStream(dmChannel?.defaultThreadId)
  const feedItems = useMemo(() => buildFeedItems(threadMessages, i18n.language), [threadMessages, i18n.language])
  const agentMap = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const renderContent = useCallback((text: string) => text, [])
  const canPost = Boolean(target && dmChannel && dmChannel.viewerCanPost !== false)
  const composer = useChannelComposer({
    activeChannel: canPost ? dmChannel : null,
    activeThreadId: dmChannel?.defaultThreadId,
    currentUserId: meUserId,
    draftKey: channelComposerDraftKey(dmChannel?.id),
    loadedMessages: messageHistory.isPlaceholderData ? undefined : threadMessages,
  })
  const { message } = composer
  const messageActions = useChannelMessageActions(canPost ? dmChannel?.defaultThreadId : undefined, target?.id)

  const drawerScroll = useStickToBottom(dmChannel?.id, true, {
    failed: messageHistory.isFetchNextPageError,
    hasMore: Boolean(messageHistory.hasNextPage),
    isLoading: messageHistory.isFetchingNextPage,
    itemCount: threadMessages.length,
    loadMore: () => messageHistory.fetchNextPage({ cancelRefetch: false }),
    pageCount: messageHistory.pageCount,
  })

  const researchButton = useResearchComposerButton(message, {
    origin: dmChannel?.defaultThreadId
      ? { channelId: dmChannel.id, kind: 'thread', threadId: dmChannel.defaultThreadId }
      : null,
  })

  if (!user) return null

  const activeStatus = user.activeStatus?.activeNow ? user.activeStatus : null
  const displayName = userDisplayLabel(user.displayName)

  return (
    <>
      <Sheet onClose={onClose} open side="right" size="md" title={t('userInfo.title', { name: displayName })}>
        <InfoDrawerFrame
          closeLabel={t('userInfo.close')}
          headerContent={(
            <div className="flex min-w-0 items-center gap-3">
              <UserAvatar
                {...toAvatarSources(user)}
                displayName={displayName}
                ringColor="var(--main)"
                showPresence
                showStatus
                size={46}
                token={token}
              />
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold text-[var(--tx)]">{displayName}</h2>
                {user.email ? <div className="truncate text-xs text-[color:var(--tx3)]">{user.email}</div> : null}
                {activeStatus ? (
                  <div className="mt-1 flex items-center gap-1 text-xs text-[color:var(--tx2)]">
                    {activeStatus.emoji ? <span>{activeStatus.emoji}</span> : null}
                    <span className="truncate">{activeStatus.label}</span>
                  </div>
                ) : null}
              </div>
            </div>
          )}
          onClose={onClose}
        >
          <ConversationScrollPane scroll={drawerScroll} testId="user-info-drawer-messages">
            {openError ? (
              <div className="px-5 py-4 text-sm text-[color:var(--danger-text)]">{openError}</div>
            ) : null}
            {!dmChannel && !openError ? (
              <div className="px-5 py-4 text-sm text-[color:var(--tx3)]">{t('userInfo.opening')}</div>
            ) : null}
            {dmChannel ? (
              <ChannelMessageFeed
                {...feedActionProps(messageActions)}
                readOnly={!canPost}
                agentById={agentMap}
                agentMap={agentMap}
                channelId={dmChannel.id}
                feedItems={feedItems}
                historyStatus={{
                  hasOlder: Boolean(messageHistory.hasNextPage),
                  isLoadingOlder: messageHistory.isFetchingNextPage,
                  olderLoadFailed: messageHistory.isFetchNextPageError,
                  retryOlder: drawerScroll.loadOlder,
                }}
                isPersonalAssistantConversation={false}
                meAvatar={meAvatar}
                meDisplayName={meDisplayName}
                meUserId={meUserId}
                optimisticMessages={composer.optimisticMessages}
                pendingMessages={pendingMessages}
                renderContent={renderContent}
                token={token}
              />
            ) : null}
          </ConversationScrollPane>

          {canPost ? (
            <ChannelComposer
              {...composerCoreProps(composer)}
              mentionEntities={emptyMentions}
              onConfirmSecretCapture={composer.confirmSecretCapture}
              onDismissSecretCapture={composer.dismissSecretCapture}
              onSubmitForm={(event) => {
                drawerScroll.pinToBottom()
                void composer.sendMessageSubmit(event)
              }}
              onSubmitText={(text, agentMentions) => {
                drawerScroll.pinToBottom()
                void composer.sendText(text, agentMentions)
              }}
              placeholder={t('userInfo.messagePlaceholder', { name: displayName })}
              researchButton={researchButton}
              secretCapture={composer.secretCapture}
            />
          ) : null}
        </InfoDrawerFrame>
      </Sheet>

      {messageActions.deleteConfirm}
      {canPost ? <ComposerOversizePasteDialog composer={composer} /> : null}
    </>
  )
}
