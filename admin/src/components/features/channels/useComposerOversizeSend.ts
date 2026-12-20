import { useCallback, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentMention } from '../../shared/MentionInput'
import { useUploadAttachment } from '../../../facades/messages/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../lib/api-client'
import type { StagedAttachment } from './useComposerAttachments'

interface UseComposerOversizeSendParams {
  activeChannel: ChannelRecord | null
  deliverText: (
    rawText: string,
    agentMentions?: AgentMention[],
    extraAttachments?: StagedAttachment[],
    options?: {
      ownsSendLock?: boolean
      preserveDraftText?: boolean
    },
  ) => Promise<void>
  hasSendAttempt: boolean
  interceptSecret: (
    text: string,
    context: { agentMentions: AgentMention[]; replacementMode: 'file' | 'message' },
  ) => boolean
  isSendPending: boolean
  newClientMessageId: () => string
  sendInFlightRef: MutableRefObject<boolean>
  setOversizePaste: Dispatch<SetStateAction<string | null>>
  setSendError: (error: string | null) => void
}

/**
 * Oversize paste escape hatch: uploads pasted text as a `.txt` attachment and
 * posts it through the composer's standard send pipeline without discarding the
 * user's in-progress draft.
 */
export const useComposerOversizeSend = ({
  activeChannel,
  deliverText,
  hasSendAttempt,
  interceptSecret,
  isSendPending,
  newClientMessageId,
  sendInFlightRef,
  setOversizePaste,
  setSendError,
}: UseComposerOversizeSendParams) => {
  const { t } = useTranslation('channels')
  const uploadAttachment = useUploadAttachment()
  const [isSendingAsFile, setIsSendingAsFile] = useState(false)

  const sendAsFile = useCallback(
    async (rawText: string) => {
      if (
        !activeChannel
        || sendInFlightRef.current
        || hasSendAttempt
        || isSendPending
      ) {
        return
      }
      if (interceptSecret(rawText, { agentMentions: [], replacementMode: 'file' })) {
        setOversizePaste(null)
        return
      }
      setSendError(null)
      sendInFlightRef.current = true
      setIsSendingAsFile(true)
      try {
        const file = new File([rawText], 'pasted-text.txt', { type: 'text/plain' })
        const attachment = await uploadAttachment.mutateAsync(file)
        setOversizePaste(null)
        await deliverText(`Shared file: ${attachment.filename}`, [], [{
          attachmentId: attachment.id,
          clientId: newClientMessageId(),
          filename: attachment.filename,
          pct: 100,
          sizeBytes: file.size,
          status: 'done',
        }], { ownsSendLock: true, preserveDraftText: true })
      } catch (error) {
        setSendError(formErrorMessage(error, t('child.sendError')))
      } finally {
        setIsSendingAsFile(false)
        sendInFlightRef.current = false
      }
    },
    [
      activeChannel,
      deliverText,
      hasSendAttempt,
      interceptSecret,
      isSendPending,
      newClientMessageId,
      sendInFlightRef,
      setOversizePaste,
      setSendError,
      t,
      uploadAttachment,
    ],
  )

  return {
    isSendingAsFile,
    sendAsFile,
  }
}
