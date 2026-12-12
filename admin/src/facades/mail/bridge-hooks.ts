import { useQueryClient } from '@tanstack/react-query'
import type { z } from 'zod'
import {
  CreateTicketFromMailInputSchema,
  MailCalendarRsvpInputSchema,
  ShareMailToChannelInputSchema,
} from '@nessie/schemas'
import { SendMailAttachmentToFinanceInputSchema } from '@nessie/schemas/finance-cash'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { channelKeys } from '../channels/keys'
import { connectedMailKeys } from './keys'
import type { MailAddress } from './hooks'

export type CreateTicketFromMailInput = z.input<typeof CreateTicketFromMailInputSchema>
export type SendMailAttachmentToFinanceInput = z.input<typeof SendMailAttachmentToFinanceInputSchema>
export type MailCalendarRsvpInput = z.input<typeof MailCalendarRsvpInputSchema>
export type ShareMailToChannelInput = z.input<typeof ShareMailToChannelInputSchema>

export type CreateTicketFromMailResponse = {
  projectId: string
  status: string
  taskId: string
  title: string
}

export type SendMailToFinanceResponse = {
  key: string
  path: string
  receiptId: string
}

export type MailCalendarRsvpResponse = {
  conflicts?: Array<{ end: string; start: string; title: string }>
  dispatchedVia: string
  status: string
}

export type ShareMailToChannelResponse = {
  channelId: string
  messageId: string
  path: string
  threadId: string
}

const mailThreadBridgeUrl = ({ accountId, source }: MailAddress, threadId: string, bridge: string): string =>
  `/api/v1/comms/mail/accounts/${source}/${encodeURIComponent(accountId)}/threads/${encodeURIComponent(threadId)}/${bridge}`

export const useCreateTicketFromMail = () => {
  const apiClient = useApiClient()
  return useMutation<
    CreateTicketFromMailResponse,
    Error,
    { address: MailAddress; body: CreateTicketFromMailInput; threadId: string }
  >({
    mutationFn: ({ address, body, threadId }) =>
      apiClient.post<CreateTicketFromMailResponse>(
        mailThreadBridgeUrl(address, threadId, 'create-ticket'),
        CreateTicketFromMailInputSchema.parse({ folder: address.folder, ...body }),
      ),
  })
}

export const useSendMailAttachmentToFinance = () => {
  const apiClient = useApiClient()
  return useMutation<
    SendMailToFinanceResponse,
    Error,
    { address: MailAddress; body: SendMailAttachmentToFinanceInput; threadId: string }
  >({
    mutationFn: ({ address, body, threadId }) =>
      apiClient.post<SendMailToFinanceResponse>(
        mailThreadBridgeUrl(address, threadId, 'send-to-finance'),
        SendMailAttachmentToFinanceInputSchema.parse({ folder: address.folder, ...body }),
      ),
  })
}

export const useRespondMailCalendarRsvp = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation<
    MailCalendarRsvpResponse,
    Error,
    { address: MailAddress; body: MailCalendarRsvpInput; threadId: string }
  >({
    mutationFn: ({ address, body, threadId }) =>
      apiClient.post<MailCalendarRsvpResponse>(
        mailThreadBridgeUrl(address, threadId, 'calendar-rsvp'),
        MailCalendarRsvpInputSchema.parse({ folder: address.folder, ...body }),
      ),
    onSuccess: (_result, { address, threadId }) => {
      void cache.invalidateQueries({ queryKey: connectedMailKeys.conversation(address, threadId) })
    },
  })
}

export const useShareMailInChannel = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation<
    ShareMailToChannelResponse,
    Error,
    { address: MailAddress; body: ShareMailToChannelInput; threadId: string }
  >({
    mutationFn: ({ address, body, threadId }) =>
      apiClient.post<ShareMailToChannelResponse>(
        mailThreadBridgeUrl(address, threadId, 'share-channel'),
        ShareMailToChannelInputSchema.parse({ folder: address.folder, ...body }),
      ),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: channelKeys.inboxUnread })
    },
  })
}
