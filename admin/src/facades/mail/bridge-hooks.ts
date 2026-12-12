import type { z } from 'zod'
import {
  CreateTicketFromMailInputSchema,
  MailCalendarRsvpInputSchema,
  ShareMailToChannelInputSchema,
} from '@nessie/schemas'
import { SendMailAttachmentToFinanceInputSchema } from '@nessie/schemas/finance-cash'
import { channelKeys } from '../channels/keys'
import { useApiMutation } from '../shared/api-hooks'
import type { MailAddress } from './hooks'
import { connectedMailKeys } from './keys'

export type CreateTicketFromMailInput = z.input<typeof CreateTicketFromMailInputSchema>
export type SendMailAttachmentToFinanceInput = z.input<typeof SendMailAttachmentToFinanceInputSchema>
export type MailCalendarRsvpInput = z.input<typeof MailCalendarRsvpInputSchema>
export type ShareMailToChannelInput = z.input<typeof ShareMailToChannelInputSchema>

export type CreateTicketFromMailResponse = { projectId: string; status: string; taskId: string; title: string }
export type SendMailToFinanceResponse = { key: string; path: string; receiptId: string }
export type MailCalendarRsvpResponse = {
  conflicts?: Array<{ end: string; start: string; title: string }>
  dispatchedVia: string
  status: string
}
export type ShareMailToChannelResponse = { channelId: string; messageId: string; path: string; threadId: string }

const mailThreadBridgeUrl = ({ accountId, source }: MailAddress, threadId: string, bridge: string): string =>
  `/api/v1/comms/mail/accounts/${source}/${encodeURIComponent(accountId)}/threads/${encodeURIComponent(threadId)}/${bridge}`

export const useCreateTicketFromMail = () =>
  useApiMutation<
    CreateTicketFromMailResponse,
    { address: MailAddress; body: CreateTicketFromMailInput; threadId: string }
  >({
    mutationFn: (api, { address, body, threadId }) =>
      api.post<CreateTicketFromMailResponse>(
        mailThreadBridgeUrl(address, threadId, 'create-ticket'),
        CreateTicketFromMailInputSchema.parse({ folder: address.folder, ...body }),
      ),
  })

export const useSendMailAttachmentToFinance = () =>
  useApiMutation<
    SendMailToFinanceResponse,
    { address: MailAddress; body: SendMailAttachmentToFinanceInput; threadId: string }
  >({
    mutationFn: (api, { address, body, threadId }) =>
      api.post<SendMailToFinanceResponse>(
        mailThreadBridgeUrl(address, threadId, 'send-to-finance'),
        SendMailAttachmentToFinanceInputSchema.parse({ folder: address.folder, ...body }),
      ),
  })

export const useRespondMailCalendarRsvp = () =>
  useApiMutation<MailCalendarRsvpResponse, { address: MailAddress; body: MailCalendarRsvpInput; threadId: string }>({
    invalidate: (_r, { address, threadId }) => [connectedMailKeys.conversation(address, threadId)],
    mutationFn: (api, { address, body, threadId }) =>
      api.post<MailCalendarRsvpResponse>(
        mailThreadBridgeUrl(address, threadId, 'calendar-rsvp'),
        MailCalendarRsvpInputSchema.parse({ folder: address.folder, ...body }),
      ),
  })

export const useShareMailInChannel = () =>
  useApiMutation<
    ShareMailToChannelResponse,
    { address: MailAddress; body: ShareMailToChannelInput; threadId: string }
  >({
    invalidate: [channelKeys.inboxUnread],
    mutationFn: (api, { address, body, threadId }) =>
      api.post<ShareMailToChannelResponse>(
        mailThreadBridgeUrl(address, threadId, 'share-channel'),
        ShareMailToChannelInputSchema.parse({ folder: address.folder, ...body }),
      ),
  })
