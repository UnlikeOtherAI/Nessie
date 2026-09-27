import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../../lib/api-client'
import type { PendingStreamMessage } from '../../../../facades/threads/thinking'
import type { useReplyThread } from '../useReplyThread'
import { useFileDrop } from '../../../../hooks/useFileDrop'
import { useStickToBottom } from '../../../../hooks/useStickToBottom'
import { SidePanelShell } from '../side-panel/SidePanelShell'
import { DropZoneOverlay } from '../../../shared/DropZoneOverlay'
import { OversizePasteDialog } from '../../../shared/OversizePasteDialog'
import type { MentionEntity } from '../../../shared/MentionInput'
import type { AvatarSources } from '../../../shared/UserAvatar'
import { usePhoneLayout } from '../../../../navigation/mobile-shell'
import { PhoneBackButton } from '../../../../navigation/PhoneBackButton'
import { useNativeBarHeader } from '../../../../navigation/useNativeBarHeader'
import { ChannelComposer } from '../ChannelComposer'
import { ChannelMessageFeed } from '../ChannelMessageFeed'
import { buildFeedItems } from '../channel-feed'
import { useAgentLivenessHint } from '../useAgentLivenessHint'
import { replyComposerDraftKey } from '../composer-draft'
import { useChannelComposer } from '../useChannelComposer'
import { useResearchComposerButton } from '../../deep-water/useResearchComposerButton'
import { useChannelMessageActions } from '../useChannelMessageActions'
import { ExecutorLeaseIndicator } from '../../executors/ExecutorLeaseIndicator'

interface ThreadReplyPanelProps {
  activeChannel: ChannelRecord
  agentMap: Map<string, AgentRecord>
  channelUsers: UserRecord[]
  // Structural fact from the page: the channel has at least one agent that
  // could pick a reply up, so the ambient liveness hint is worth showing.
  hasRespondingAgent: boolean
  // The panel inherits the page's conversation kind so agent naming (e.g. the
  // Personal Assistant fallback) matches the main feed.
  isPersonalAssistantConversation: boolean
  isExternalAgentConversation: boolean
  meAvatar: AvatarSources
  meDisplayName: string
  meUserId: string
  mentionEntities: MentionEntity[]
  // Live agent runs whose reply will land in THIS reply thread — the page
  // filters the thread stream by anchor before handing them down.
  pendingMessages: PendingStreamMessage[]
  renderContent: (text: string) => ReactNode
  thread: ReturnType<typeof useReplyThread>
  token: string | null
}

// One arrow-key press on the thread separator steps the width by this much;
// Home/End jump to the widest/narrowest allowed widths.
const channelLabel = (channel: ChannelRecord): string =>
  channel.type === 'dm' ? channel.label : `#${channel.label}`

const BackArrow = () => (
  <svg
    aria-hidden="true"
    fill="none"
    height="18"
    stroke="currentColor"
    strokeWidth="2"
    viewBox="0 0 24 24"
    width="18"
  >
    <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

// Right-hand reply-thread panel (#233): one component whose classes adapt at
// the breakpoints — in-flow third pane at >=1280px (drag-resizable via the
// left-edge separator), fixed overlay with scrim at 900–1279px, full-screen
// below 900px. The width comes from a CSS variable so the inline style never
// fights the full-screen class.
export const ThreadReplyPanel = ({
  activeChannel,
  agentMap,
  channelUsers,
  hasRespondingAgent,
  isPersonalAssistantConversation,
  isExternalAgentConversation,
  meAvatar,
  meDisplayName,
  meUserId,
  mentionEntities,
  pendingMessages,
  renderContent,
  thread,
  token,
}: ThreadReplyPanelProps) => {
  const { t, i18n } = useTranslation('channels')
  const phoneLayout = usePhoneLayout()
  const {
    activeThreadId,
    closeThread,
    isClosing,
    openRootMessageId,
    panelWidth,
    persistPanelWidth,
    repliesQuery,
    resizePanel,
    resizePanelWithKeyboard,
    rootQuery,
    viewportWidth,
  } = thread
  const root = rootQuery.data?.message ?? null
  const replies = useMemo(() => repliesQuery.data ?? [], [repliesQuery.data])
  const [alsoSendToChannel, setAlsoSendToChannel] = useState(false)

  const getSendExtras = useCallback(
    () => ({ alsoSendToChannel, rootMessageId: openRootMessageId ?? undefined }),
    [alsoSendToChannel, openRootMessageId],
  )
  const {
    message,
    setMessage,
    optimisticMessages,
    oversizePaste,
    setOversizePaste,
    mentionRef,
    isSendPending,
    sendError,
    attachments,
    insertEmoji,
    sendText,
    sendMessageSubmit,
    sendAsFile,
    pendingAgentInvites,
    invitingAgentId,
    inviteErrors,
    invitePendingAgent,
    dismissPendingAgent,
    confirmSecretCapture,
    dismissSecretCapture,
    mentionInvite,
    secretCapture,
  } = useChannelComposer({
    activeChannel,
    // The container thread the reply hangs off — `useReplyThread` already
    // resolves it from the route, so a reply inside a conversation posts into
    // that conversation rather than into the room's General thread.
    activeThreadId,
    threadMessages: replies,
    currentUserId: meUserId,
    // A reply thread is its own conversation, so its draft is keyed by the root
    // message — closing the panel keeps the half-written reply.
    draftKey: replyComposerDraftKey(openRootMessageId),
    getSendExtras,
  })
  // The panel is its own drop target in every responsive mode (in-flow pane,
  // overlay, full screen) — files land on the reply composer, not the channel.
  // Disabled while there is no composer to stage them in.
  const replyDrop = useFileDrop(attachments.addFiles,
    !root || Boolean(root.deletedAt) || root.requiresConfirmation === true
    || activeChannel.viewerCanPost === false)
  const {
    addReaction,
    cancelEdit,
    changeEditingContent,
    confirmDelete,
    deleteConfirm,
    editingContent,
    editingMessageId,
    startEdit,
    submitEdit,
    updatePending,
  } = useChannelMessageActions(activeThreadId)

  // Escape closes the panel — except while typing in the composer, where
  // Escape belongs to the input/mention menu.
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) {
        return
      }
      closeThread()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [closeThread])

  // Render the root and replies as one continuous conversation. Rendering them
  // as separate feeds created a reply-count separator directly above the date
  // separator, even for a simple one-message reply.
  const threadMessages = useMemo(
    () => (root ? [root, ...replies] : []),
    [replies, root],
  )
  const threadFeedItems = useMemo(() => buildFeedItems(threadMessages, i18n.language), [threadMessages, i18n.language])
  // Same ambient hint as the channel feed, scoped to this reply thread: the
  // page already filtered `pendingMessages` to runs replying here, so a bubble
  // in this panel hides the hint instead of stacking with it.
  const liveness = useAgentLivenessHint({
    hasRespondingAgent,
    meUserId,
    messages: threadMessages,
    pendingMessages,
    surfaceKey: openRootMessageId ?? undefined,
  })
  const markReplySent = liveness.markSent

  // Same stick-to-bottom behaviour as the channel feed: the panel opens on the
  // newest reply and follows growing rows until the reader scrolls up.
  // Research started here comes back under this reply thread's root.
  const researchButton = useResearchComposerButton(message, { rootMessageId: openRootMessageId })
  const threadScroll = useStickToBottom(openRootMessageId, true, {
    failed: repliesQuery.isFetchNextPageError,
    hasMore: Boolean(repliesQuery.hasNextPage),
    isLoading: repliesQuery.isFetchingNextPage,
    itemCount: replies.length,
    loadMore: () => repliesQuery.fetchNextPage({ cancelRefetch: false }),
    pageCount: repliesQuery.pageCount,
  })

  const rootDeleted = Boolean(root?.deletedAt)
  // A room's local-apps launch carries into its own reply thread, so this is
  // the composer its holder keeps using: their lease sits in its toolbar,
  // exactly as the main composer's does. The server answers anyone else with
  // nothing, and the indicator keeps only the lease launched at this root (or
  // one covering the whole thread).
  const leaseAgents = useMemo(() => [...agentMap.values()], [agentMap])
  const executorLeaseIndicator = activeThreadId && openRootMessageId ? (
    <ExecutorLeaseIndicator agents={leaseAgents} rootMessageId={openRootMessageId} threadId={activeThreadId} />
  ) : null

  // A real depth-2 route drawn as a full-screen overlay over the conversation's
  // own layer, so on the iOS shell it publishes over the conversation's bar and
  // stops drawing its own header — otherwise the bar would keep naming the
  // channel underneath, with the channel's actions attached to it.
  const { hidden: nativeBarOwnsHeader } = useNativeBarHeader({
    actions: [],
    back: { label: 'Back to channel', onBack: closeThread },
    title: root?.requiresConfirmation ? 'Announcement' : 'Thread',
  })

  return (
    <>
      <SidePanelShell
        ariaLabel={root?.requiresConfirmation ? 'Announcement' : 'Thread'}
        containerProps={replyDrop.dropHandlers}
        isClosing={isClosing}
        onClose={closeThread}
        panelWidth={panelWidth}
        persistPanelWidth={persistPanelWidth}
        resizePanel={resizePanel}
        resizePanelWithKeyboard={resizePanelWithKeyboard}
        viewportWidth={viewportWidth}
      >
        {nativeBarOwnsHeader ? (
          // The subtitle is content, not chrome, and the native bar has no lane
          // for it: it stays with the page.
          <div className="flex-shrink-0 truncate px-4 pb-2 pt-3 text-xs text-[color:var(--tx3)]">
            {channelLabel(activeChannel)}
          </div>
        ) : (
        <header className="flex flex-shrink-0 items-center gap-2 border-b border-[color:var(--sep)] px-4 py-3">
          {phoneLayout ? (
            // The route-level control sits behind this full-screen overlay, so
            // the thread itself owns the shared phone Back doorway.
            <PhoneBackButton label={t('thread.backToChannel')} onBack={closeThread} />
          ) : (
            <button
              aria-label={t('thread.backToChannel')}
              className="admin-button admin-button-secondary flex h-8 w-8 shrink-0 items-center justify-center px-0"
              onClick={closeThread}
              title={t('thread.backToChannel')}
              type="button"
            >
              <BackArrow />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--tx)]">
              {root?.requiresConfirmation ? 'Announcement' : 'Thread'}
            </h2>
            <div className="truncate text-xs text-[color:var(--tx3)]">
              {channelLabel(activeChannel)}
            </div>
          </div>
        </header>
        )}

        {rootQuery.isLoading ? (
          <div className="p-5 text-sm text-[color:var(--tx3)]">{t('thread.loading')}</div>
        ) : rootQuery.isError || !root ? (
          <div className="flex flex-col items-start gap-3 p-5">
            <p className="text-sm text-[color:var(--tx2)]">
              {t('thread.loadError')}
            </p>
            <button
              className="admin-button admin-button-secondary h-8 px-3 text-xs"
              onClick={closeThread}
              type="button"
            >
              {t('thread.backToChannel')}
            </button>
          </div>
        ) : (
          <>
            <div
              className="min-h-0 flex-1 overflow-y-auto"
              data-testid="thread-panel-replies"
              ref={threadScroll.containerRef}
            >
              <div ref={threadScroll.contentRef}>
                {rootDeleted ? (
                  <div className="mx-4 mt-3 rounded-lg border border-dashed border-[color:var(--sep)] px-3 py-2 text-xs text-[color:var(--tx3)]">
                    {t('thread.deletedRoot')}
                  </div>
                ) : null}
                <ChannelMessageFeed
                  channelAdminOnlyPosting={activeChannel.adminOnlyPosting}
                  viewerCanConfigureAnnouncements={activeChannel.viewerCanConfigureAnnouncements}
                  channelId={activeChannel.id}
                  agentById={agentMap}
                  agentMap={agentMap}
                  channelUsers={channelUsers}
                  personalAssistantPresences={activeChannel.personalAssistantPresences}
                  editingContent={editingContent}
                  editingMessageId={editingMessageId}
                  feedItems={threadFeedItems}
                  historyStatus={{
                    hasOlder: Boolean(repliesQuery.hasNextPage),
                    isLoadingOlder: repliesQuery.isFetchingNextPage,
                    olderLoadFailed: repliesQuery.isFetchNextPageError,
                    retryOlder: threadScroll.loadOlder,
                  }}
                  isExternalAgentConversation={isExternalAgentConversation}
                  isPersonalAssistantConversation={isPersonalAssistantConversation}
                  meAvatar={meAvatar}
                  meDisplayName={meDisplayName}
                  meUserId={meUserId}
                  optimisticMessages={optimisticMessages}
                  pendingMessages={pendingMessages}
                  renderContent={renderContent}
                  showLivenessHint={liveness.visible}
                  thinkingSurface="thread"
                  threadId={activeThreadId}
                  token={token}
                  updatePending={updatePending}
                  onAddReaction={addReaction}
                  onCancelEdit={cancelEdit}
                  onChangeEditingContent={changeEditingContent}
                  onConfirmDelete={confirmDelete}
                  onStartEdit={startEdit}
                  onSubmitEdit={(messageId) => void submitEdit(messageId)}
                />
              </div>
            </div>

            {rootDeleted ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {t('thread.deletedReply')}
              </div>
            ) : root.requiresConfirmation ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                Confirm this announcement above. Replies are turned off.
              </div>
            ) : activeChannel.viewerCanPost === false ? (
              <div className="flex-shrink-0 px-5 pb-[14px] text-xs text-[color:var(--tx3)]">
                {activeChannel.adminOnlyPosting
                  ? 'Only administrators can reply in this read-only channel.'
                  : 'Join this channel to reply.'}
              </div>
            ) : (
              <>
                <label className="flex flex-shrink-0 items-center gap-2 px-5 pb-1 text-xs text-[color:var(--tx2)]">
                  <input
                    checked={alsoSendToChannel}
                    className="accent-[var(--accent)]"
                    onChange={(event) => setAlsoSendToChannel(event.target.checked)}
                    type="checkbox"
                  />
                  {t('thread.alsoSendTo', { channel: channelLabel(activeChannel) })}
                </label>
                <ChannelComposer
                  attachments={attachments}
                  executorLeaseIndicator={executorLeaseIndicator}
                  isSendPending={isSendPending}
                  sendError={sendError}
                  mentionEntities={mentionEntities}
                  mentionRef={mentionRef}
                  message={message}
                  placeholder={t('thread.replyPlaceholder')}
                  onChangeMessage={setMessage}
                  onInsertAtSign={() => mentionRef.current?.insertAtSign()}
                  onInsertEmoji={insertEmoji}
                  onInsertHashSign={() => mentionRef.current?.insertHashSign()}
                  onOversizePaste={(paste) => setOversizePaste(paste)}
                  onConfirmSecretCapture={confirmSecretCapture}
                  onDismissSecretCapture={dismissSecretCapture}
                  mentionInvite={mentionInvite}
                  onSubmitForm={(event) => {
                    threadScroll.pinToBottom()
                    markReplySent()
                    void sendMessageSubmit(event)
                  }}
                  onSubmitText={(text, agentMentions) => {
                    threadScroll.pinToBottom()
                    markReplySent()
                    void sendText(text, agentMentions)
                  }}
                  pendingAgentInvites={pendingAgentInvites}
                  invitingAgentId={invitingAgentId}
                  inviteErrors={inviteErrors}
                  onInvitePendingAgent={(agentId) => void invitePendingAgent(agentId)}
                  onDismissPendingAgent={dismissPendingAgent}
                  researchButton={researchButton}
                  secretCapture={secretCapture}
                />
              </>
            )}
          </>
        )}

        <DropZoneOverlay active={replyDrop.isDragging} label={t('thread.dropFiles')} />
      </SidePanelShell>

      {deleteConfirm}

      <OversizePasteDialog
        limit={CHAT_MESSAGE_MAX_CHARS}
        onCancel={() => setOversizePaste(null)}
        onInsertTrimmed={(trimmed) => {
          setOversizePaste(null)
          mentionRef.current?.insertText(trimmed)
        }}
        onSendAsFile={(text) => sendAsFile(text)}
        open={oversizePaste !== null}
        pastedText={oversizePaste ?? ''}
      />
    </>
  )
}
