import {
  MailboxTransferRecipientsSchema, MailboxTransferResultSchema, type EditableMailboxConnection,
} from '@nessie/schemas'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { useMutation } from '../../providers/useContentMutation'

import type {
  ApiClient,
  MailboxConnectionRecord,
  MailboxConnectionScope,
  MailboxDiscoveryResult,
  MailboxTransportSecurity,
} from '../../lib/api-client'
import { mailboxConnectionKeys } from './keys'
import { accountKeys } from '../accounts/keys'
import { connectedMailKeys } from '../mail/keys'
import { customerCommsKeys } from '../comms/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export type MailboxConnectionList = { connections: MailboxConnectionRecord[] }

/** The one read, shared with a doorway that needs the list only once it is pressed. */
export const fetchMailboxConnections = (apiClient: ApiClient): Promise<MailboxConnectionList> =>
  apiClient.get('/api/v1/comms/mailbox-connections')

/**
 * Connected SMTP/IMAP mailboxes. One list for both homes — the panel narrows by
 * scope rather than the API returning a different set per surface, so the two
 * surfaces cannot disagree about what exists.
 */
export const useMailboxConnections = () => {
  const apiClient = useApiClient()
  return useQuery<MailboxConnectionList>({
    placeholderData: keepPreviousData,
    queryFn: () => fetchMailboxConnections(apiClient),
    queryKey: mailboxConnectionKeys.list,
  })
}

/**
 * Every server field is optional, matching the route: the form sends what the
 * person has actually told it and the server resolves the rest by trying the
 * standard endpoints with the credential. Sending a field is an instruction, so
 * the form must leave one out rather than fill it with a guess of its own —
 * a placeholder port posted as a value is indistinguishable from a chosen one.
 */
export type ConnectMailboxInput = {
  scope: MailboxConnectionScope
  teamId?: string | null
  label: string
  address: string
  username?: string
  password: string
  /** One hostname for both legs. A leg's own host wins over it. */
  server?: string
  imapHost?: string
  imapPort?: number
  imapSecurity?: MailboxTransportSecurity
  smtpHost?: string
  smtpPort?: number
  smtpSecurity?: MailboxTransportSecurity
}

export const useConnectMailbox = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ConnectMailboxInput) =>
      apiClient.post<MailboxConnectionRecord>('/api/v1/comms/mailbox-connections', input),
    /**
     * The connect dialog is this mutation's failure surface, and the only
     * caller. It reads the per-leg diagnosis off the refusal and turns it into
     * the next question, so declaring the handler here keeps the app-wide
     * "Something went wrong" toast floor from firing as well: that floor checks
     * `useMutation`'s own `onError` and cannot see a per-call one, so without
     * this a generic toast lands on top of the sentence that says which of the
     * two servers we could not reach.
     */
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
    },
  })
}

/**
 * Finds a provider and safe connection strategy before the credential form can
 * render. Kept in the mailbox facade so components never carry `/api` paths or
 * knowledge of the discovery wire format.
 */
export const useDiscoverMailbox = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: DiscoverMailboxInput) =>
      apiClient.post<MailboxDiscoveryResult>(
        '/api/v1/comms/mailbox-connections/discover',
        mailboxDiscoveryRequest(input),
      ),
  })
}

export type DiscoverMailboxInput = {
  email: string
  scope: MailboxConnectionScope
  teamId?: string
}

/** Keeps optional team scope absent instead of serialising an invalid null UUID. */
export const mailboxDiscoveryRequest = ({ email, scope, teamId }: DiscoverMailboxInput) => ({
  email,
  scope,
  ...(teamId ? { teamId } : {}),
})

export const useTestMailboxConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.post<{
        ok: boolean
        detail: string
        failureCode?: 'CREDENTIAL_REJECTED' | 'INVALID_CERTIFICATE' | 'SERVER_UNAVAILABLE' | 'TEST_FAILED'
      }>(
        `/api/v1/comms/mailbox-connections/${connectionId}/test`,
        {},
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
    },
  })
}

/** Take an address connected for Clients only as the person's private mailbox, from what is stored. */
export const useAdoptClientsMailbox = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.post<MailboxConnectionRecord>(`/api/v1/comms/mailbox-connections/${connectionId}/adopt`, {}),
    // The connect dialog shows the refusal.
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
    },
  })
}

/** The connection an edit form starts from; the server answers only for people who may save it. */
export const useEditableMailbox = (connectionId: string) => {
  const apiClient = useApiClient()
  return useQuery({
    queryFn: () => apiClient.get<EditableMailboxConnection>(`/api/v1/comms/mailbox-connections/${connectionId}`),
    queryKey: mailboxConnectionKeys.editable(connectionId),
    // A form must open on what is stored now: every opening reads again, and
    // the dialog waits for that read rather than showing a remembered copy.
    staleTime: 0,
  })
}

/**
 * What an edit sends: only what the person changed. A field left out keeps its
 * stored value, and an absent password keeps the stored one.
 */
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

export const useUpdateMailbox = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ connectionId, ...changes }: UpdateMailboxInput) =>
      apiClient.patch<MailboxConnectionRecord>(`/api/v1/comms/mailbox-connections/${connectionId}`, changes),
    // The edit form is this mutation's failure surface: it says what refused
    // and why, so the app-wide toast must not land on top of it.
    onError: () => undefined,
    onSuccess: (connection) => {
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.editable(connection.id) })
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      // In Clients the mailbox is listed by its channel, which carries the same name.
      void queryClient.invalidateQueries({ queryKey: customerCommsKeys.endpoints() })
    },
  })
}

export const useDisconnectMailbox = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.delete<void>(`/api/v1/comms/mailbox-connections/${connectionId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
    },
  })
}

export const useSetMailboxAgentAccess = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { connectionId: string; agentId: string; allowed: boolean }) =>
      apiClient.post<MailboxConnectionRecord>(
        `/api/v1/comms/mailbox-connections/${input.connectionId}/agent-access`,
        { agentId: input.agentId, allowed: input.allowed },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

const transferBase = (gmail?: boolean) => gmail ? '/api/v1/comms/google' : '/api/v1/comms/mailbox-connections'

export const usePrivateMailboxRecipients = (connectionId: string, enabled: boolean, gmail = false) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled,
    staleTime: 0,
    queryFn: () => apiClient.get(`${transferBase(gmail)}/${connectionId}/transfer-recipients`,
      MailboxTransferRecipientsSchema),
    queryKey: mailboxConnectionKeys.recipients(connectionId, gmail ? 'gmail' : 'mailbox'),
  })
}

export const useTransferPrivateMailbox = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { connectionId: string; recipientUserId: string; gmail?: boolean }) => {
      const url = `${transferBase(input.gmail)}/${input.connectionId}/transfer`
      if (input.gmail) {
        await apiClient.post(url, { recipientUserId: input.recipientUserId }, undefined,
          z.object({ pending: z.literal(true) }))
        return
      }
      await apiClient.post(url, {
        recipientUserId: input.recipientUserId,
      }, undefined, MailboxTransferResultSchema)
    },
    onError: () => undefined,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mailboxConnectionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      // A former owner's message pages must not survive an ownership change.
      queryClient.removeQueries({ queryKey: connectedMailKeys.all })
    },
  })
}

const transferList = z.object({ transfers: z.array(z.object({
  id: z.string().uuid(), address: z.string(), expiresAt: z.string(), incoming: z.boolean(),
  sourceId: z.string().optional(),
})) })

export const useGmailTransfers = () => {
  const client = useApiClient()
  return useQuery({ queryKey: mailboxConnectionKeys.transfers,
    queryFn: () => client.get('/api/v1/comms/google/transfers', transferList), staleTime: 0 })
}

export const useCancelGmailTransfer = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: (id: string) => client.post(`/api/v1/comms/google/transfers/${id}/cancel`, {}),
    onSuccess: () => cache.invalidateQueries({ queryKey: mailboxConnectionKeys.transfers }) })
}
