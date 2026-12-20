import {
  MailboxTransferRecipientsSchema,
  MailboxTransferResultSchema,
  type EditableMailboxConnection,
} from '@nessie/schemas'
import { z } from 'zod'
import type {
  ApiClient,
  MailboxConnectionRecord,
  MailboxConnectionScope,
  MailboxDiscoveryResult,
  MailboxTransportSecurity,
} from '../../lib/api-client'
import { accountKeys } from '../accounts/keys'
import { customerCommsKeys } from '../comms/keys'
import { connectedMailKeys } from '../mail/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { mailboxConnectionKeys } from './keys'

export type MailboxConnectionList = { connections: MailboxConnectionRecord[] }

const MAILBOX_AND_ACCOUNTS = [
  mailboxConnectionKeys.list,
  accountKeys.all,
  connectedMailKeys.accounts(),
  connectedMailKeys.summary(),
] as const

export const fetchMailboxConnections = (apiClient: ApiClient): Promise<MailboxConnectionList> =>
  apiClient.get('/api/v1/comms/mailbox-connections')

export const useMailboxConnections = () =>
  useApiQuery<MailboxConnectionList>({
    keepPrevious: true,
    queryFn: fetchMailboxConnections,
    queryKey: mailboxConnectionKeys.list,
  })

export type ConnectMailboxInput = {
  scope: MailboxConnectionScope
  teamId?: string | null
  label: string
  address: string
  username?: string
  password: string
  server?: string
  imapHost?: string
  imapPort?: number
  imapSecurity?: MailboxTransportSecurity
  smtpHost?: string
  smtpPort?: number
  smtpSecurity?: MailboxTransportSecurity
}

export const useConnectMailbox = () =>
  useApiMutation({
    invalidate: MAILBOX_AND_ACCOUNTS,
    mutationFn: (api, input: ConnectMailboxInput) => api.post<MailboxConnectionRecord>('/api/v1/comms/mailbox-connections', input),
    onError: () => undefined,
    waitForInvalidation: true,
  })

export type DiscoverMailboxInput = {
  email: string
  scope: MailboxConnectionScope
  teamId?: string
}

export const mailboxDiscoveryRequest = ({ email, scope, teamId }: DiscoverMailboxInput) => ({
  email,
  scope,
  ...(teamId ? { teamId } : {}),
})

export const useDiscoverMailbox = () =>
  useApiMutation({
    mutationFn: (api, input: DiscoverMailboxInput) =>
      api.post<MailboxDiscoveryResult>('/api/v1/comms/mailbox-connections/discover', mailboxDiscoveryRequest(input)),
  })

export const useTestMailboxConnection = () =>
  useApiMutation({
    invalidate: MAILBOX_AND_ACCOUNTS,
    mutationFn: (api, connectionId: string) =>
      api.post<{
        ok: boolean
        detail: string
        failureCode?: 'CREDENTIAL_REJECTED' | 'INVALID_CERTIFICATE' | 'SERVER_UNAVAILABLE' | 'TEST_FAILED'
      }>(`/api/v1/comms/mailbox-connections/${connectionId}/test`, {}),
    waitForInvalidation: true,
  })

export const useAdoptClientsMailbox = () =>
  useApiMutation({
    invalidate: MAILBOX_AND_ACCOUNTS,
    mutationFn: (api, connectionId: string) =>
      api.post<MailboxConnectionRecord>(`/api/v1/comms/mailbox-connections/${connectionId}/adopt`, {}),
    onError: () => undefined,
    waitForInvalidation: true,
  })

export const useEditableMailbox = (connectionId: string) =>
  useApiQuery<EditableMailboxConnection>({
    path: `/api/v1/comms/mailbox-connections/${connectionId}`,
    queryKey: mailboxConnectionKeys.editable(connectionId),
    staleTime: 0,
  })

export type UpdateMailboxInput = {
  connectionId: string
  label?: string
  username?: string
  password?: string
  imapHost?: string
  imapPort?: number
  imapSecurity?: MailboxTransportSecurity
  smtpHost?: string
  smtpPort?: number
  smtpSecurity?: MailboxTransportSecurity
}

export const useUpdateMailbox = () =>
  useApiMutation({
    mutationFn: (api, { connectionId, ...changes }: UpdateMailboxInput) =>
      api.patch<MailboxConnectionRecord>(`/api/v1/comms/mailbox-connections/${connectionId}`, changes),
    invalidate: (connection) => [
      mailboxConnectionKeys.editable(connection.id),
      ...MAILBOX_AND_ACCOUNTS,
      customerCommsKeys.endpoints(),
    ],
    onError: () => undefined,
    waitForInvalidation: true,
  })

export const useDisconnectMailbox = () =>
  useApiMutation({
    invalidate: MAILBOX_AND_ACCOUNTS,
    mutationFn: (api, connectionId: string) => api.delete<void>(`/api/v1/comms/mailbox-connections/${connectionId}`),
    waitForInvalidation: true,
  })

export const useSetMailboxAgentAccess = () =>
  useApiMutation({
    invalidate: [mailboxConnectionKeys.list, accountKeys.all],
    mutationFn: (api, input: { connectionId: string; agentId: string; allowed: boolean }) =>
      api.post<MailboxConnectionRecord>(`/api/v1/comms/mailbox-connections/${input.connectionId}/agent-access`, {
        agentId: input.agentId,
        allowed: input.allowed,
      }),
    waitForInvalidation: true,
  })

const transferBase = (gmail?: boolean) => (gmail ? '/api/v1/comms/google' : '/api/v1/comms/mailbox-connections')

export const usePrivateMailboxRecipients = (connectionId: string, enabled: boolean, gmail = false) =>
  useApiQuery({
    enabled,
    queryFn: (api) => api.get(`${transferBase(gmail)}/${connectionId}/transfer-recipients`, MailboxTransferRecipientsSchema),
    queryKey: mailboxConnectionKeys.recipients(connectionId, gmail ? 'gmail' : 'mailbox'),
    staleTime: 0,
  })

export const useTransferPrivateMailbox = () =>
  useApiMutation({
    invalidate: MAILBOX_AND_ACCOUNTS,
    mutationFn: async (api, input: { connectionId: string; recipientUserId: string; gmail?: boolean }) => {
      const url = `${transferBase(input.gmail)}/${input.connectionId}/transfer`
      if (input.gmail) {
        await api.post(
          url,
          { recipientUserId: input.recipientUserId },
          undefined,
          z.object({ pending: z.literal(true) }),
        )
        return
      }
      await api.post(url, { recipientUserId: input.recipientUserId }, undefined, MailboxTransferResultSchema)
    },
    onError: () => undefined,
    onSuccess: (_d, _v, { queryClient }) => {
      queryClient.removeQueries({ queryKey: connectedMailKeys.all })
    },
  })

const transferList = z.object({
  transfers: z.array(z.object({
    id: z.string().uuid(),
    address: z.string(),
    expiresAt: z.string(),
    incoming: z.boolean(),
    sourceId: z.string().optional(),
  })),
})

export const useGmailTransfers = () =>
  useApiQuery({
    queryFn: (api) => api.get('/api/v1/comms/google/transfers', transferList),
    queryKey: mailboxConnectionKeys.transfers,
    staleTime: 0,
  })

export const useCancelGmailTransfer = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [mailboxConnectionKeys.transfers],
    mutationFn: (api, id: string) => api.post(`/api/v1/comms/google/transfers/${id}/cancel`, {}),
  })
