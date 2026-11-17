import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChannelRecord } from '@nessie/schemas'

import { useStartChannelConversation } from '../../facades/channels/hooks'
import { useSendMessageToThread, useUploadAttachment } from '../../facades/messages/hooks'
import { usePersonalAssistant, usePersonalAssistantBootstrap } from '../../facades/personal-assistant/hooks'
import { useNessieRecruits } from '../../facades/recruits/hooks'
import { claimError } from '../../lib/claimed-errors'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { familyConversationPath } from '../helpers/useHelperChat'
import { photoHelper, type FamilyList } from './list-model'

export type PhotoState = 'idle' | 'sending' | 'failed'

/**
 * From a photo: the picture goes, as an ordinary chat attachment with one
 * prepared line, to the helper who keeps the lists, in that helper's own chat
 * with this person, and the chat opens where the reply will appear. The helper
 * reads the photo and changes the list with the tools it already holds;
 * nothing here writes to the list.
 */
export const usePhotoToList = (list: FamilyList) => {
  const { t } = useTranslation('family-lists')
  const recruits = useNessieRecruits()
  const assistant = usePersonalAssistant()
  const bootstrap = usePersonalAssistantBootstrap()
  const startConversation = useStartChannelConversation()
  const upload = useUploadAttachment()
  const send = useSendMessageToThread()
  const openRoute = useOpenRoute()
  const [state, setState] = useState<PhotoState>('idle')
  const helper = photoHelper(recruits.data?.recruits ?? [])

  const conversation = async (): Promise<ChannelRecord> => {
    if (helper.kind === 'helper') return startConversation.mutateAsync({ agentIds: [helper.agentId] })
    // The assistant's chat is its home; only a read that found none makes one.
    return assistant.data?.channel ?? (await bootstrap.mutateAsync()).channel
  }

  const sendPhoto = async (file: File) => {
    setState('sending')
    try {
      const [attachment, channel] = await Promise.all([upload.mutateAsync(file), conversation()])
      await send.mutateAsync({
        attachmentIds: [attachment.id],
        content: t('photo.line', { list: list.board.name }),
        threadId: channel.defaultThreadId,
      })
      setState('idle')
      void openRoute(familyConversationPath(channel.id))
    } catch (failure) {
      claimError(failure)
      setState('failed')
    }
  }

  return {
    // Which helper gets it is known only once the shelf and the assistant have answered.
    ready: recruits.isSuccess && assistant.isFetched,
    sendPhoto,
    state,
  }
}
