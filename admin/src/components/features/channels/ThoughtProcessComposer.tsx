import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import { useSteerRun } from '../../../facades/runs/hooks'
import type { ChannelRecord } from '../../../lib/api-client'
import { draftKey } from '../../../navigation/useDraft'
import { OversizePasteDialog } from '../../shared/OversizePasteDialog'
import { ChannelComposer } from './ChannelComposer'
import type { ThoughtSteerHandlers } from './feed-steering'
import { useChannelComposer } from './useChannelComposer'

type ThoughtProcessComposerProps = {
  activeChannel: ChannelRecord
  activeThreadId: string
  agentName: string
  currentUserId: string
  /** The run being read; its unsent steer is its own draft. */
  runId: string
  /** The dialog's rows for what this composer sends. */
  steers: ThoughtSteerHandlers
}

/**
 * Writes a thought steer: words for this one run, kept only in its thought
 * process and never in the chat (docs/standards/tech-and-run-budgets.md → "A
 * message reaches a working run"). It is the one composer, bare, with
 * everything but the send — the per-run draft, credential capture, the
 * oversize paste and the retry key, which becomes the steer's id — and the send
 * goes to the run's own route. It takes no files: a thought steer is words.
 */
export const ThoughtProcessComposer = ({
  activeChannel,
  activeThreadId,
  agentName,
  currentUserId,
  runId,
  steers,
}: ThoughtProcessComposerProps) => {
  const { t } = useTranslation('channels')
  const { mutateAsync: steerRun } = useSteerRun(activeThreadId)
  const deliver = useCallback(async ({ clientMessageId, content }: { clientMessageId: string; content: string }) => {
    steers.sending({ content, id: clientMessageId })
    try {
      await steerRun({ content, id: clientMessageId, runId })
    } catch (error) {
      // The run left `running` before the steer reached it: the words move to a
      // row of their own that offers the chat, and the composer empties.
      if (error instanceof ApiClientError && error.code === 'RUN_NOT_STEERABLE') {
        steers.refused({ content, id: clientMessageId })
        return
      }
      steers.failed(clientMessageId)
      throw error
    }
  }, [runId, steerRun, steers])
  const composer = useChannelComposer({
    activeChannel,
    activeThreadId,
    currentUserId,
    deliver,
    draftKey: draftKey('steer', runId),
  })
  // A pasted or dropped file is refused where it lands, with the reason.
  const [fileRefusal, setFileRefusal] = useState<string | null>(null)
  const attachments = useMemo(() => ({
    ...composer.attachments,
    addFiles: () => setFileRefusal(t('steering.thought.noFiles')),
    error: fileRefusal ?? composer.attachments.error,
  }), [composer.attachments, fileRefusal, t])
  const { setMessage } = composer
  const changeMessage = useCallback((value: string) => {
    setFileRefusal(null)
    setMessage(value)
  }, [setMessage])
  return (
    <>
      <ChannelComposer
        bare
        attachments={attachments}
        hasUnresolvedAttempt={composer.hasUnresolvedAttempt}
        inviteErrors={composer.inviteErrors}
        invitingAgentId={composer.invitingAgentId}
        isSendPending={composer.isSendPending}
        mentionEntities={[]}
        mentionInvite={composer.mentionInvite}
        mentionRef={composer.mentionRef}
        message={composer.message}
        pendingAgentInvites={composer.pendingAgentInvites}
        placeholder={t('steering.composer.thought', { agent: agentName })}
        secretCapture={composer.secretCapture}
        sendError={composer.sendError}
        onChangeMessage={changeMessage}
        onConfirmSecretCapture={composer.confirmSecretCapture}
        onDismissPendingAgent={composer.dismissPendingAgent}
        onDismissSecretCapture={composer.dismissSecretCapture}
        onInsertAtSign={() => composer.mentionRef.current?.insertAtSign()}
        onInsertEmoji={composer.insertEmoji}
        onInsertHashSign={() => composer.mentionRef.current?.insertHashSign()}
        onInvitePendingAgent={(agentId) => void composer.invitePendingAgent(agentId)}
        onOversizePaste={composer.setOversizePaste}
        onSubmitForm={(event) => void composer.sendMessageSubmit(event)}
        onSubmitText={(text, agentMentions) => void composer.sendText(text, agentMentions)}
      />
      {/* Trim or cancel; sending the paste as a file is a chat message's way. */}
      <OversizePasteDialog
        limit={CHAT_MESSAGE_MAX_CHARS}
        onCancel={() => composer.setOversizePaste(null)}
        onInsertTrimmed={(trimmed) => {
          composer.setOversizePaste(null)
          composer.mentionRef.current?.insertText(trimmed)
        }}
        open={composer.oversizePaste !== null}
        pastedText={composer.oversizePaste ?? ''}
      />
    </>
  )
}
