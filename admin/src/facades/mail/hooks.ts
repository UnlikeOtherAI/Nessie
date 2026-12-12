import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  MailAccountUpdatedEventSchema,
  MailChangedEventSchema,
  MailSendSettledEventSchema,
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
  ConnectedMailSendInput,
  ConnectedMailSource,
  ConnectedMailThreadFilter,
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

export const mailAllInboxesPath = '/channels/inbox/all'

export const mailPath = ({ accountId, source }: MailAddress): string =>
  `/channels/inbox/mail/${source}/${encodeURIComponent(accountId)}`

export const mailPathWithFolder = (address: MailAddress): string =>
  `${mailPath(address)}${mailFolderSearch(address)}`

export const mailReplyPath = (
  address: MailAddress,
  message: ConnectedMailMessage,
  mode: MailReplyMode = 'sender',
  threadIdOverride?: string,
) =>
  `${mailPath(address)}/compose?threadId=${encodeURIComponent(threadIdOverride ?? message.threadId)}&reply=${encodeURIComponent(message.id)}`
  + (mode === 'all' ? '&replyAll=1' : '') + (address.folder ? `&folder=${encodeURIComponent(address.folder)}` : '')

export const mailForwardPath = (
  address: MailAddress,
  message: ConnectedMailMessage,
  threadIdOverride?: string,
) =>
  `${mailPath(address)}/compose?threadId=${encodeURIComponent(threadIdOverride ?? message.threadId)}&forward=${encodeURIComponent(message.id)}`
  + (address.folder ? `&folder=${encodeURIComponent(address.folder)}` : '')

export const mailFolderSearch = (address: MailAddress): string =>
  address.folder && address.folder.toUpperCase() !== 'INBOX'
    ? `?folder=${encodeURIComponent(address.folder)}`
    : ''

/**
 * `enabled` matters here: the chat doorway chip mounts on every message row, so
 * an ungated observer made each row refetch the account list. Entitlement is
 * still read live — `staleTime: 0`, a focus refresh, and the explicit refetch before any open.
 */
export const useConnectedMailAccounts = (enabled = true) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  useEventStream({ enabled, onFrame: (frame) => {
    if (typeof frame.data !== 'string') return
    if (frame.event === 'mail.changed') {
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
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void cache.invalidateQueries({ queryKey: mailboxConnectionKeys.transfers })
      return
    }
    if (frame.event === 'mail.account.updated') {
      try {
        if (!MailAccountUpdatedEventSchema.safeParse(JSON.parse(frame.data)).success) return
      } catch { return }
      void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      return
    }
    if (frame.event === 'mail.send.settled') {
      let parsed
      try { parsed = MailSendSettledEventSchema.safeParse(JSON.parse(frame.data)) } catch { return }
      if (!parsed.success) return
      void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.sendActionById(parsed.data.actionId) })
      void cache.invalidateQueries({
        queryKey: connectedMailKeys.threadLists({
          accountId: parsed.data.accountId,
          source: parsed.data.source,
        }),
      })
    }
  } })
  return useQuery<ConnectedMailAccountRecord[]>({
    enabled,
    queryKey: connectedMailKeys.accounts(),
    queryFn: async () => ConnectedMailAccountRecordSchema.array().parse(
      await apiClient.get('/api/v1/comms/mail/accounts'),
    ),
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
}

export const useConnectedMailThreads = (
  address: MailAddress | null,
  input: {
    before?: string
    cursor?: string
    filter?: ConnectedMailThreadFilter
    from?: string
    pageSize: number
    query: string
    since?: string
    subject?: string
    to?: string
    unreadOnly: boolean
  },
) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  useEventStream({ enabled: Boolean(address), onFrame: (frame) => {
    if (typeof frame.data !== 'string') return
    if (frame.event === 'mail.changed') {
      let parsed
      try { parsed = MailChangedEventSchema.safeParse(JSON.parse(frame.data)) } catch { return }
      if (
        !parsed.success
        || parsed.data.accountId !== address?.accountId
        || parsed.data.source !== address.source
      ) return
      void cache.invalidateQueries({ queryKey: connectedMailKeys.all })
      return
    }
    if (frame.event === 'mail.send.settled' || frame.event === 'mail.account.updated') {
      const schema = frame.event === 'mail.send.settled' ? MailSendSettledEventSchema : MailAccountUpdatedEventSchema
      let parsed
      try { parsed = schema.safeParse(JSON.parse(frame.data)) } catch { return }
      if (
        !parsed.success
        || !address
        || parsed.data.accountId !== address.accountId
        || parsed.data.source !== address.source
      ) return
      void cache.invalidateQueries({ queryKey: connectedMailKeys.threadLists(address) })
    }
  } })
  return useQuery<ConnectedMailPage<ConnectedMailThreadSummary>>({
    retry: retryMailRead, retryDelay: mailReadRetryDelay,
    enabled: Boolean(address),
    queryKey: connectedMailKeys.threads(address ?? { accountId: '', source: 'gmail' }, input),
    queryFn: async () => {
      if (!address) throw new Error(i18n.t('mailErrors.chooseMailbox', { ns: 'mailConnections' }))
      const params = new URLSearchParams({ pageSize: String(input.pageSize) })
      params.set('folder', address.folder || 'INBOX')
      if (input.cursor) params.set('cursor', input.cursor)
      if (input.query) params.set('query', input.query)
      if (input.unreadOnly) params.set('unreadOnly', 'true')
      if (input.filter && input.filter !== 'all') params.set('filter', input.filter)
      if (input.from) params.set('from', input.from)
      if (input.to) params.set('to', input.to)
      if (input.subject) params.set('subject', input.subject)
      if (input.since) params.set('since', input.since)
      if (input.before) params.set('before', input.before)
      return ConnectedMailPageSchema(ConnectedMailThreadSummarySchema).parse(
        await apiClient.get(`/api/v1/comms/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/threads?${params}`),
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
    `/api/v1/comms/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/threads/${encodeURIComponent(threadId)}${address.folder ? `?folder=${encodeURIComponent(address.folder)}` : ''}`,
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
  `/api/v1/comms/mail/accounts/${source}/${encodeURIComponent(accountId)}${suffix}`

export const useConnectedMailDraft = (address: MailAddress | null) => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: ConnectedMailDraftCreateInput) => {
      if (!address || address.source === 'mailbox') {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
      return apiClient.post<ConnectedMailDraftResult>(mailMutationUrl(address, '/drafts'), input)
    },
  })
}

export const useUpdateConnectedMailDraft = (address: MailAddress | null) => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: ({ draftId, input }: { draftId: string; input: ConnectedMailComposeInput }) => {
      if (!address || (address.source !== 'gmail' && address.source !== 'microsoft')) {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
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
    mutationFn: (
      input:
        | ConnectedMailboxSendInput
        | ConnectedMailSendInput
        | { draftId: string; expectedFingerprint?: string; holdMs?: number },
    ) => {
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
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.unifiedThreadLists() })
      if (data.actionId) {
        void queryClient.invalidateQueries({ queryKey: connectedMailKeys.sendActionById(data.actionId) })
      }
      if (address?.source !== 'gmail' || !('draftId' in input)) return
      if ((data.status === 'sending' || data.status === 'held') && data.sendAfter) {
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
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (target: string | { actionId?: string; draftId?: string }) => {
      if (typeof target !== 'string' && target.actionId) {
        return apiClient.post<{ actionId?: string; state: string }>(
          `/api/v1/comms/mail/send-actions/${encodeURIComponent(target.actionId)}/undo`,
          {},
        )
      }
      const draftId = typeof target === 'string' ? target : target.draftId
      if (!address || address.source !== 'gmail' || !draftId) {
        throw new Error(i18n.t('mailErrors.undoUnavailable', { ns: 'mailConnections' }))
      }
      return apiClient.post<{ state: string }>(`/api/v1/comms/gmail/drafts/${encodeURIComponent(draftId)}/undo`, {})
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      void queryClient.invalidateQueries({ queryKey: connectedMailKeys.summary() })
    },
  })
}

export * from './inbox-hooks'
export * from './bridge-hooks'
