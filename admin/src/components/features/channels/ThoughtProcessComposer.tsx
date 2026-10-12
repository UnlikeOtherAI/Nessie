import { useTranslation } from 'react-i18next'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import type { ChannelRecord } from '../../../lib/api-client'
import { draftKey } from '../../../navigation/useDraft'
import { OversizePasteDialog } from '../../shared/OversizePasteDialog'
import { ChannelComposer } from './ChannelComposer'
import { useChannelComposer } from './useChannelComposer'

type ThoughtProcessComposerProps = {
  activeChannel: ChannelRecord
  activeThreadId: string
  agentName: string
  currentUserId: string
  /** The run being read; its unsent message is its own draft. */
  runId: string
  /** What the conversation's own composer does on a send (pin, liveness). */
  onSend: () => void
}

/**
 * Writes to a working run from its thought process. It is the one composer,
 * bare: an ordinary top-level message the server hands the run at its next
 * step (docs/standards/tech-and-run-budgets.md → "A message reaches a working
 * run"), so it carries no toolbar extras that would make it drain alone.
 */
export const ThoughtProcessComposer = ({
  activeChannel,
  activeThreadId,
  agentName,
  currentUserId,
  runId,
  onSend,
}: ThoughtProcessComposerProps) => {
  const { t } = useTranslation('channels')
  const composer = useChannelComposer({
    activeChannel,
    activeThreadId,
    currentUserId,
    draftKey: draftKey('steer', runId),
  })
  return (
    <>
      <ChannelComposer
        bare
        attachments={composer.attachments}
        hasUnresolvedAttempt={composer.hasUnresolvedAttempt}
        inviteErrors={composer.inviteErrors}
        invitingAgentId={composer.invitingAgentId}
        isSendPending={composer.isSendPending}
        mentionEntities={[]}
        mentionInvite={composer.mentionInvite}
        mentionRef={composer.mentionRef}
        message={composer.message}
        pendingAgentInvites={composer.pendingAgentInvites}
        placeholder={t('channels.messageWorkingAgent', { recipient: agentName })}
        secretCapture={composer.secretCapture}
        sendError={composer.sendError}
        onChangeMessage={composer.setMessage}
        onConfirmSecretCapture={composer.confirmSecretCapture}
        onDismissPendingAgent={composer.dismissPendingAgent}
        onDismissSecretCapture={composer.dismissSecretCapture}
        onInsertAtSign={() => composer.mentionRef.current?.insertAtSign()}
        onInsertEmoji={composer.insertEmoji}
        onInsertHashSign={() => composer.mentionRef.current?.insertHashSign()}
        onInvitePendingAgent={(agentId) => void composer.invitePendingAgent(agentId)}
        onOversizePaste={composer.setOversizePaste}
        onSubmitForm={(event) => {
          onSend()
          void composer.sendMessageSubmit(event)
        }}
        onSubmitText={(text, agentMentions) => {
          onSend()
          void composer.sendText(text, agentMentions)
        }}
      />
      <OversizePasteDialog
        limit={CHAT_MESSAGE_MAX_CHARS}
        onCancel={() => composer.setOversizePaste(null)}
        onInsertTrimmed={(trimmed) => {
          composer.setOversizePaste(null)
          composer.mentionRef.current?.insertText(trimmed)
        }}
        onSendAsFile={async (text) => {
          onSend()
          await composer.sendAsFile(text)
        }}
        open={composer.oversizePaste !== null}
        pastedText={composer.oversizePaste ?? ''}
      />
    </>
  )
}
