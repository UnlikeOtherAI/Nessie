import { useCallback, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentMention } from '../../shared/MentionInput'
import { useDiscardAttachment, useUploadAttachment } from '../../../facades/messages/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../lib/api-client'
import type { StagedAttachment } from './useComposerAttachments'
import type { OversizeSource } from './useComposerTextLimit'

interface UseComposerOversizeSendParams {
  activeChannel: ChannelRecord | null
  activeThreadId: string | undefined
  draftKey: string | null
  oversize: OversizeSource | null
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
  setOversizePaste: (text: string | null) => void
  setSendError: (error: string | null) => void
}

/**
 * Oversize paste escape hatch: uploads pasted text as a `.txt` attachment and
 * posts it through the composer's standard send pipeline without discarding the
 * user's in-progress draft.
 */
export const useComposerOversizeSend = ({
  activeChannel,
  activeThreadId,
  draftKey,
  oversize,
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
  const discard = useDiscardAttachment().mutateAsync
  const [isSendingAsFile, setIsSendingAsFile] = useState(false)
  const pending = useRef<{ uploading: boolean } | null>(null)

  // Cancel, Insert first, navigating to another draft or leaving the composer
  // retires only the upload. A post already handed off owns its normal retry.
  useLayoutEffect(() => () => {
    if (!pending.current?.uploading) return
    pending.current = null
    sendInFlightRef.current = false
    setIsSendingAsFile(false)
  }, [activeChannel?.id, activeThreadId, draftKey, oversize, sendInFlightRef])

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
      const request = { uploading: true }
      pending.current = request
      try {
        const file = new File([rawText], 'pasted-text.txt', { type: 'text/plain' })
        const attachment = await uploadAttachment.mutateAsync(file)
        if (pending.current !== request) {
          await discard(attachment.id).catch(() => undefined)
          return
        }
        request.uploading = false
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
        if (pending.current !== request) return
        if (request.uploading && oversize) throw error
        setSendError(formErrorMessage(error, t('child.sendError')))
      } finally {
        if (pending.current === request) {
          pending.current = null
          setIsSendingAsFile(false)
          sendInFlightRef.current = false
        }
      }
    },
    [
      activeChannel,
      deliverText,
      discard,
      hasSendAttempt,
      interceptSecret,
      isSendPending,
      newClientMessageId,
      oversize,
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
