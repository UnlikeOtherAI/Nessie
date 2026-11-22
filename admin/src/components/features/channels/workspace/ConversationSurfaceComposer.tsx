import { WaitingOnYou } from '../WaitingOnYou'
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewport } from '../../../../hooks/useViewport'
import { useResearchComposerButton } from '../../deep-water/useResearchComposerButton'
import { AgentPersonalPlanUsage } from '../../local-inference/AgentPersonalPlanUsage'
import { ChannelComposer } from '../ChannelComposer'
import { useComposerPolicy } from '../composer-policy'
import type { ChannelConversationSurfaceProps } from './ChannelConversationSurface'

type ConversationSurfaceComposerProps = {
  surface: ChannelConversationSurfaceProps
  placeholder: string
  /** The row pointing at a working run's thread (`useFeedSteering`). */
  threadLink: ReactNode
  /** Standing in the middle of the agent home rather than at the bottom edge. */
  inline?: boolean
}

/**
 * The surface's message box: the one composer, for the conversation on screen
 * or — on an agent DM's home (`surface.sessionHome`) — for the first message of
 * one that does not exist yet. There it is the same box with the same draft,
 * files, mentions, dictation, credential capture and retry; its send opens the
 * conversation (`useAgentSessionHome` → `deliver`), and what needs a
 * conversation to exist first is not offered: a research brief, a run on a
 * computer, a browser, a lease.
 */
export const ConversationSurfaceComposer = ({
  inline = false,
  placeholder,
  surface,
  threadLink,
}: ConversationSurfaceComposerProps) => {
  const { t } = useTranslation('channels')
  const { t: homeT } = useTranslation('agentConversations')
  const {
    activeChannel, channelLiveness, composer, conversationAgent, executorLauncher, feedScroll, me,
    packageEditor = false,
  } = surface
  const home = surface.sessionHome ?? null
  const researchButton = useResearchComposerButton(composer.message)
  const plain = useComposerPolicy().plain
  const conversationTools = !packageEditor && !home && !plain

  // Someone arriving at the home on a computer can simply type. A touch screen
  // is left alone, where focus would raise the keyboard over the page, and so
  // is whatever a person is already writing in.
  const coarsePointer = useViewport().capabilities.coarsePointer
  const homeChannelId = home?.channelId
  const { mentionRef } = composer
  useEffect(() => {
    if (!homeChannelId || coarsePointer) return
    const held = document.activeElement
    if (held instanceof HTMLElement && (held.isContentEditable
      || held.matches('input, textarea, select') || held.closest('[aria-modal="true"]'))) return
    mentionRef.current?.focus()
  }, [coarsePointer, homeChannelId, mentionRef])

  // A conversation's feed follows what was just sent; the home has no feed.
  const sent = () => {
    if (home) return
    feedScroll.pinToBottom()
    channelLiveness.markSent()
  }

  return (
    <>
      {!home && activeChannel?.adminOnlyPosting && activeChannel.visibility === 'public'
        && !surface.isConversationSurface ? (
          <label className="flex items-center gap-2 px-5 pb-1 text-xs text-[color:var(--tx2)]">
            <input checked={composer.requiresConfirmation}
              className="accent-[var(--accent)]"
              disabled={composer.isSendPending || composer.hasUnresolvedAttempt}
              onChange={(event) => composer.setRequiresConfirmation(event.target.checked)}
              type="checkbox" />
            {t('overhaul.requiresConfirmation')}
          </label>
        ) : null}
      {home ? null : threadLink}
      {conversationAgent && activeChannel?.type === 'dm' && !activeChannel.isGroupDm
        && activeChannel.dmUserId === me.user.id ? <div className="px-5">
          <AgentPersonalPlanUsage agentId={conversationAgent.id} />
        </div> : null}
      {!home && activeChannel && surface.activeThreadId ? <WaitingOnYou channelId={activeChannel.id}
        threadId={surface.activeThreadId} onJump={({ messageId, rootMessageId }) => {
          if (rootMessageId) surface.replyThread.openThread(rootMessageId, { messageId })
          else surface.search.jumpToMessage(messageId)
        }} /> : null}
      <ChannelComposer canSetGoal={!packageEditor && !plain && Boolean(conversationAgent)}
        allowAttachments={!packageEditor}
        alwaysOpen={inline}
        attachments={composer.attachments}
        inviteErrors={composer.inviteErrors}
        invitingAgentId={composer.invitingAgentId}
        isSendPending={composer.isSendPending || Boolean(home?.busy)}
        hasUnresolvedAttempt={composer.hasUnresolvedAttempt}
        sendError={composer.sendError}
        mentionEntities={surface.mentionEntities}
        mentionRef={composer.mentionRef}
        message={composer.message}
        pendingAgentInvites={composer.pendingAgentInvites}
        pendingLabel={home ? homeT('starting') : undefined}
        placeholder={placeholder}
        onChangeMessage={composer.setMessage}
        onDismissPendingAgent={composer.dismissPendingAgent}
        onDismissSecretCapture={composer.dismissSecretCapture}
        mentionInvite={composer.mentionInvite}
        onInsertAtSign={() => composer.mentionRef.current?.insertAtSign()}
        onInsertEmoji={composer.insertEmoji}
        onInsertHashSign={() => composer.mentionRef.current?.insertHashSign()}
        onInvitePendingAgent={(agentId) => void composer.invitePendingAgent(agentId)}
        onConfirmSecretCapture={composer.confirmSecretCapture}
        researchButton={conversationTools ? researchButton : undefined}
        onOpenExecutorRun={conversationTools ? executorLauncher.open : undefined}
        executorLeaseIndicator={home || plain ? undefined : executorLauncher.leaseIndicator}
        kelpieControl={conversationTools ? surface.kelpieControl : undefined}
        onOversizePaste={composer.setOversizePaste}
        onSubmitForm={(event) => {
          sent()
          void composer.sendMessageSubmit(event)
        }}
        onSubmitText={(text, agentMentions, options) => {
          sent()
          void composer.sendText(text, agentMentions, options)
        }}
        secretCapture={composer.secretCapture}
      />
    </>
  )
}
