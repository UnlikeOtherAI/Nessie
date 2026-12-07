import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  MailChangedEventSchema,
  ConnectedMailAccountRecordSchema,
  ConnectedMailConversationSchema,
  ConnectedMailPageSchema,
  ConnectedMailThreadSummarySchema,
} from '@nessie/schemas'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailComposeInput,
  ConnectedMailboxSendInput,
  ConnectedMailDraftCreateInput,
  ConnectedMailConversation,
  ConnectedMailSource,
  ConnectedMailThreadSummary,
  ConnectedMailMessage,
  MailReplyMode,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useEventStream } from '../realtime/event-stream'
import { gmailKeys } from '../gmail/keys'
import { accountKeys } from '../accounts/keys'
import { mailboxConnectionKeys } from '../mailbox-connections/keys'
import type { GmailDraftActionStatus } from '../gmail/hooks'
import { connectedMailKeys } from './keys'
import { mailReadRetryDelay, retryMailRead } from './mail-retry'
import i18n from '../../i18n/i18n'

export type ConnectedMailPage<T> = {
  items: T[]
  nextCursor?: string
  previousCursor?: string
  estimate?: number
}

export type MailAddress = { accountId: string; source: ConnectedMailSource; folder?: string }

export const mailPath = ({ accountId, source }: MailAddress): string =>
  `/mail/${source}/${encodeURIComponent(accountId)}`

export const mailReplyPath = (address: MailAddress, message: ConnectedMailMessage, mode: MailReplyMode = 'sender') =>
  `${mailPath(address)}/compose?threadId=${encodeURIComponent(message.threadId)}&reply=${encodeURIComponent(message.id)}`
  + (mode === 'all' ? '&replyAll=1' : '') + (address.folder ? `&folder=${encodeURIComponent(address.folder)}` : '')

export const mailFolderSearch = (address: MailAddress): string =>
  address.folder ? `?folder=${encodeURIComponent(address.folder)}` : ''

/**
 * `enabled` matters here: the chat doorway chip mounts on every message row, so
 * an ungated observer made each row refetch the account list. Entitlement is
 * still read live — `staleTime: 0`, a focus refresh, and the explicit refetch before any open.
 */
export const useConnectedMailAccounts = (enabled = true) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  useEventStream({ enabled, onFrame: (frame) => {
    if (frame.event !== 'mail.changed' || typeof frame.data !== 'string') return
    let parsed
    try { parsed = MailChangedEventSchema.safeParse(JSON.parse(frame.data)) } catch { return }
    if (!parsed.success) return
    if (parsed.data.accessEnded) {
      const { source, accountId } = parsed.data
      cache.removeQueries({ queryKey: connectedMailKeys.all,
        predicate: ({ queryKey }) => queryKey[2] === source && queryKey[3] === accountId })
      cache.removeQueries({ queryKey: gmailKeys.all })
      void cache.invalidateQueries({ queryKey: accountKeys.all })
    }
    void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
    void cache.invalidateQueries({ queryKey: mailboxConnectionKeys.transfers })
  } })
  return useQuery<ConnectedMailAccountRecord[]>({
    enabled,
    queryKey: connectedMailKeys.accounts(),
    queryFn: async () => ConnectedMailAccountRecordSchema.array().parse(
      await apiClient.get('/api/mail/accounts'),
    ),
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
}

export const useConnectedMailThreads = (
  address: MailAddress | null,
  input: { cursor?: string; pageSize: number; query: string; unreadOnly: boolean },
) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  useEventStream({ enabled: Boolean(address), onFrame: (frame) => {
    if (frame.event !== 'mail.changed' || typeof frame.data !== 'string') return
    let parsed
    try { parsed = MailChangedEventSchema.safeParse(JSON.parse(frame.data)) } catch { return }
    if (!parsed.success || parsed.data.accountId !== address?.accountId || parsed.data.source !== address.source) return
    void cache.invalidateQueries({ queryKey: connectedMailKeys.all })
  } })
  return useQuery<ConnectedMailPage<ConnectedMailThreadSummary>>({
    retry: retryMailRead, retryDelay: mailReadRetryDelay,
    enabled: Boolean(address),
    queryKey: connectedMailKeys.threads(address ?? { accountId: '', source: 'gmail' }, input),
    queryFn: async () => {
      if (!address) throw new Error(i18n.t('mailErrors.chooseMailbox', { ns: 'mailConnections' }))
      const params = new URLSearchParams({ pageSize: String(input.pageSize) })
      if (address.folder) params.set('folder', address.folder)
      if (input.cursor) params.set('cursor', input.cursor)
      if (input.query) params.set('query', input.query)
      if (input.unreadOnly) params.set('unreadOnly', 'true')
      return ConnectedMailPageSchema(ConnectedMailThreadSummarySchema).parse(
        await apiClient.get(`/api/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/threads?${params}`),
      )
    },
  })
}

export const useConnectedMailConversation = (
  address: MailAddress | null,
  threadId: string | undefined,
  enabled = true,
) => {
  const apiClient = useApiClient()
  return useQuery<ConnectedMailConversation>({
    retry: retryMailRead, retryDelay: mailReadRetryDelay,
    enabled: Boolean(address && threadId && enabled),
    queryKey: connectedMailKeys.conversation(address ?? { accountId: '', source: 'gmail' }, threadId),
    queryFn: () => fetchConnectedMailConversation(apiClient, address, threadId),
  })
}

export const fetchConnectedMailConversation = async (
  apiClient: ReturnType<typeof useApiClient>,
  address: MailAddress | null,
  threadId: string | undefined,
): Promise<ConnectedMailConversation> => {
  if (!address || !threadId) throw new Error(i18n.t('mailErrors.chooseConversation', { ns: 'mailConnections' }))
  return ConnectedMailConversationSchema.parse(await apiClient.get(
    `/api/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/threads/${encodeURIComponent(threadId)}${address.folder ? `?folder=${encodeURIComponent(address.folder)}` : ''}`,
  ))
}

export type ConnectedMailDraftResult = {
  id: string
  actionId?: string
  contentFingerprint?: string
  sendAfter?: string
  status?: string
}
export type MailboxSendActionStatus = {
  id: string
  state: 'ready' | 'held' | 'dispatching' | 'sent' | 'delivery_unknown' | 'cancelled'
}

const mailMutationUrl = ({ accountId, source }: MailAddress, suffix: string): string =>
  `/api/mail/accounts/${source}/${encodeURIComponent(accountId)}${suffix}`

export const useConnectedMailDraft = (address: MailAddress | null) => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: ConnectedMailDraftCreateInput) => {
      if (!address) throw new Error(i18n.t('mailErrors.chooseMailbox', { ns: 'mailConnections' }))
      return apiClient.post<ConnectedMailDraftResult>(mailMutationUrl(address, '/drafts'), input)
    },
  })
}

export const useUpdateConnectedMailDraft = (address: MailAddress | null) => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: ({ draftId, input }: { draftId: string; input: ConnectedMailComposeInput }) => {
      if (!address || address.source !== 'gmail') throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      return apiClient.patch<ConnectedMailDraftResult>(
        mailMutationUrl(address, `/drafts/${encodeURIComponent(draftId)}`), input,
      )
    },
  })
}

export const useConnectedMailSend = (address: MailAddress | null) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ConnectedMailboxSendInput | { draftId: string; expectedFingerprint?: string }) => {
      if (!address) throw new Error(i18n.t('mailErrors.chooseMailbox', { ns: 'mailConnections' }))
      return apiClient.post<ConnectedMailDraftResult>(mailMutationUrl(address, '/send'), input)
    },
    // The action identity becomes ambiguous before the request crosses the
    // network. Seed the content-free status cache as locked, then replace it
    // with the server-held deadline on success. A lost response stays locked
    // and polls rather than exposing a resend doorway.
    onMutate: async (input) => {
      if (address?.source !== 'gmail' || !('draftId' in input)) return
      await queryClient.cancelQueries({ queryKey: gmailKeys.draftStatus(input.draftId) })
      queryClient.setQueryData<GmailDraftActionStatus>(gmailKeys.draftStatus(input.draftId), {
        id: input.draftId, sendAfter: null, state: 'dispatching',
      })
    },
    onSuccess: (data, input) => {
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      if (address?.source !== 'gmail' || !('draftId' in input)) return
      if (data.status === 'sending' && data.sendAfter) {
        queryClient.setQueryData<GmailDraftActionStatus>(gmailKeys.draftStatus(input.draftId), {
          id: input.draftId, sendAfter: data.sendAfter, state: 'sending',
        })
        return
      }
      if (data.status === 'sent') {
        queryClient.setQueryData<GmailDraftActionStatus>(gmailKeys.draftStatus(input.draftId), {
          id: input.draftId, sendAfter: null, state: 'sent',
        })
        return
      }
      void queryClient.invalidateQueries({ queryKey: gmailKeys.draftStatus(input.draftId) })
    },
  })
}

/** The durable SMTP action is content-free; this read never retains mail data. */
export const useMailboxSendActionStatus = (
  address: MailAddress | null,
  actionId: string | undefined,
) => {
  const apiClient = useApiClient()
  return useQuery<MailboxSendActionStatus>({
    enabled: Boolean(address?.source === 'mailbox' && actionId),
    queryKey: connectedMailKeys.sendAction(address, actionId),
    queryFn: async () => {
      if (!address || address.source !== 'mailbox' || !actionId) {
        throw new Error(i18n.t('mailErrors.chooseSendAction', { ns: 'mailConnections' }))
      }
      return apiClient.get<MailboxSendActionStatus>(
        mailMutationUrl(address, `/send-actions/${encodeURIComponent(actionId)}`),
      )
    },
    // A dispatch is a live durable action. Poll only while it remains live;
    // the server's stale-claim sweep terminalizes it as delivery_unknown, so
    // this cannot leave a recovered composer frozen on a success claim.
    refetchInterval: (query) => query.state.data?.state === 'dispatching' ? 2_000 : false,
    staleTime: 0,
  })
}

export const useConnectedMailUndo = (address: MailAddress | null) => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (draftId: string) => {
      if (!address || address.source !== 'gmail') throw new Error(i18n.t('mailErrors.undoUnavailable', { ns: 'mailConnections' }))
      return apiClient.post<{ state: string }>(`/api/gmail/drafts/${encodeURIComponent(draftId)}/undo`, {})
    },
  })
}
