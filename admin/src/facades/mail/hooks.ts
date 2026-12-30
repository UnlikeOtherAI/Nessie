import { useQueryClient } from '@tanstack/react-query'
import {
  ConnectedMailAccountRecordSchema,
  ConnectedMailConversationSchema,
  ConnectedMailPageSchema,
  ConnectedMailThreadSummarySchema,
  MailAccountUpdatedEventSchema,
  MailChangedEventSchema,
  MailSendSettledEventSchema,
  type ConnectedMailAccountRecord,
  type ConnectedMailboxSendInput,
  type ConnectedMailComposeInput,
  type ConnectedMailConversation,
  type ConnectedMailDraftCreateInput,
  type ConnectedMailMessage,
  type ConnectedMailSendInput,
  type ConnectedMailSource,
  type ConnectedMailThreadFilter,
  type ConnectedMailThreadSummary,
  type MailDelivery,
  type MailReplyMode,
} from '@nessie/schemas'
import i18n from '../../i18n/i18n'
import { parseSseEventData } from '../../lib/sse'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { accountKeys } from '../accounts/keys'
import type { GmailDraftActionStatus } from '../gmail/hooks'
import { gmailKeys } from '../gmail/keys'
import { mailboxConnectionKeys } from '../mailbox-connections/keys'
import { useEventStream } from '../realtime/event-stream'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { connectedMailKeys } from './keys'
import { mailReadRetryDelay, retryMailRead } from './mail-retry'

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

export const mailFolderSearch = (address: MailAddress): string =>
  address.folder && address.folder.toUpperCase() !== 'INBOX'
    ? `?folder=${encodeURIComponent(address.folder)}`
    : ''

export const mailPathWithFolder = (address: MailAddress): string => `${mailPath(address)}${mailFolderSearch(address)}`

const mailComposePath = (
  address: MailAddress,
  threadId: string,
  action: 'reply' | 'forward',
  messageId: string,
  replyAll = false,
) => {
  const thread = encodeURIComponent(threadId)
  const message = encodeURIComponent(messageId)
  const folder = address.folder ? `&folder=${encodeURIComponent(address.folder)}` : ''
  return `${mailPath(address)}/compose?threadId=${thread}&${action}=${message}${replyAll ? '&replyAll=1' : ''}${folder}`
}

export const mailReplyPath = (
  address: MailAddress,
  message: ConnectedMailMessage,
  mode: MailReplyMode = 'sender',
  threadIdOverride?: string,
) => mailComposePath(address, threadIdOverride ?? message.threadId, 'reply', message.id, mode === 'all')

export const mailForwardPath = (
  address: MailAddress,
  message: ConnectedMailMessage,
  threadIdOverride?: string,
) => mailComposePath(address, threadIdOverride ?? message.threadId, 'forward', message.id)

const parseMailFrame = <T>(
  frame: { data?: string },
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
): T | null => {
  const raw = parseSseEventData(frame as unknown as Event)
  if (raw === null) return null
  const parsed = schema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export const useConnectedMailAccounts = (enabled = true) => {
  const cache = useQueryClient()
  useEventStream({
    enabled,
    onFrame: (frame) => {
      if (frame.event === 'mail.changed') {
        const data = parseMailFrame(frame, MailChangedEventSchema)
        if (!data) return
        if (data.accessEnded) {
          cache.removeQueries({
            queryKey: connectedMailKeys.all,
            predicate: ({ queryKey }) => queryKey[2] === data.source && queryKey[3] === data.accountId,
          })
          cache.removeQueries({ queryKey: gmailKeys.all })
          void cache.invalidateQueries({ queryKey: accountKeys.all })
        }
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        void cache.invalidateQueries({ queryKey: mailboxConnectionKeys.transfers })
        return
      }
      if (frame.event === 'mail.account.updated') {
        if (!parseMailFrame(frame, MailAccountUpdatedEventSchema)) return
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        return
      }
      if (frame.event === 'mail.send.settled') {
        const data = parseMailFrame(frame, MailSendSettledEventSchema)
        if (!data) return
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.sendActionById(data.actionId) })
        void cache.invalidateQueries({
          queryKey: connectedMailKeys.threadLists({ accountId: data.accountId, source: data.source }),
        })
      }
    },
  })
  return useApiQuery<ConnectedMailAccountRecord[]>({
    enabled,
    queryFn: async (api) => ConnectedMailAccountRecordSchema.array().parse(await api.get('/api/v1/comms/mail/accounts')),
    queryKey: connectedMailKeys.accounts(),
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
  const cache = useQueryClient()
  useEventStream({
    enabled: Boolean(address),
    onFrame: (frame) => {
      if (!address) return
      if (frame.event === 'mail.changed') {
        const data = parseMailFrame(frame, MailChangedEventSchema)
        if (data && data.accountId === address.accountId && data.source === address.source) {
          void cache.invalidateQueries({ queryKey: connectedMailKeys.all })
        }
        return
      }
      if (frame.event === 'mail.send.settled' || frame.event === 'mail.account.updated') {
        const schema = frame.event === 'mail.send.settled' ? MailSendSettledEventSchema : MailAccountUpdatedEventSchema
        const data = parseMailFrame<Pick<MailAddress, 'accountId' | 'source'>>(frame, schema)
        if (data && data.accountId === address.accountId && data.source === address.source) {
          void cache.invalidateQueries({ queryKey: connectedMailKeys.threadLists(address) })
        }
      }
    },
  })
  return useApiQuery<ConnectedMailPage<ConnectedMailThreadSummary>>({
    enabled: Boolean(address),
    queryFn: async (api) => {
      if (!address) throw new Error(i18n.t('mailErrors.chooseMailbox', { ns: 'mailConnections' }))
      const path = withQueryParams(
        `/api/v1/comms/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/threads`,
        {
          pageSize: input.pageSize,
          folder: address.folder || 'INBOX',
          cursor: input.cursor,
          query: input.query,
          unreadOnly: input.unreadOnly,
          filter: input.filter && input.filter !== 'all' ? input.filter : undefined,
          from: input.from,
          to: input.to,
          subject: input.subject,
          since: input.since,
          before: input.before,
        },
      )
      return ConnectedMailPageSchema(ConnectedMailThreadSummarySchema).parse(await api.get(path))
    },
    queryKey: connectedMailKeys.threads(address ?? { accountId: '', source: 'gmail' }, input),
    retry: retryMailRead,
    retryDelay: mailReadRetryDelay,
  })
}

export const fetchConnectedMailConversation = async (
  apiClient: ReturnType<typeof useApiClient>,
  address: MailAddress | null,
  threadId: string | undefined,
): Promise<ConnectedMailConversation> => {
  if (!address || !threadId) throw new Error(i18n.t('mailErrors.chooseConversation', { ns: 'mailConnections' }))
  return ConnectedMailConversationSchema.parse(
    await apiClient.get(
      withQueryParams(
        `/api/v1/comms/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/threads/${encodeURIComponent(threadId)}`,
        { folder: address.folder },
      ),
    ),
  )
}

export const useConnectedMailConversation = (
  address: MailAddress | null,
  threadId: string | undefined,
  enabled = true,
) =>
  useApiQuery<ConnectedMailConversation>({
    enabled: Boolean(address && threadId && enabled),
    queryFn: (api) => fetchConnectedMailConversation(api, address, threadId),
    queryKey: connectedMailKeys.conversation(address ?? { accountId: '', source: 'gmail' }, threadId),
    retry: retryMailRead,
    retryDelay: mailReadRetryDelay,
  })

export type ConnectedMailDraftResult = {
  id: string
  actionId?: string
  contentFingerprint?: string
  sendAfter?: string
  status?: string
}

export type MailboxSendActionStatus = {
  /** What became of it, and why it did not leave. */
  delivery?: MailDelivery
  id: string
  state: 'ready' | 'held' | 'dispatching' | 'sent' | 'delivery_unknown' | 'cancelled'
}

const mailMutationUrl = ({ accountId, source }: MailAddress, suffix: string): string =>
  `/api/v1/comms/mail/accounts/${source}/${encodeURIComponent(accountId)}${suffix}`

export const useConnectedMailDraft = (address: MailAddress | null) =>
  useApiMutation({
    mutationFn: (api, input: ConnectedMailDraftCreateInput) => {
      if (!address || address.source === 'mailbox') {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
      return api.post<ConnectedMailDraftResult>(mailMutationUrl(address, '/drafts'), input)
    },
  })

export const useUpdateConnectedMailDraft = (address: MailAddress | null) =>
  useApiMutation({
    mutationFn: (api, { draftId, input }: { draftId: string; input: ConnectedMailComposeInput }) => {
      if (!address || (address.source !== 'gmail' && address.source !== 'microsoft')) {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
      return api.patch<ConnectedMailDraftResult>(mailMutationUrl(address, `/drafts/${encodeURIComponent(draftId)}`), input)
    },
  })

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
    onMutate: async (input) => {
      if (address?.source !== 'gmail' || !('draftId' in input)) return
      await queryClient.cancelQueries({ queryKey: gmailKeys.draftStatus(input.draftId) })
      queryClient.setQueryData<GmailDraftActionStatus>(gmailKeys.draftStatus(input.draftId), {
        id: input.draftId,
        sendAfter: null,
        state: 'dispatching',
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
          id: input.draftId,
          sendAfter: data.sendAfter,
          state: 'sending',
        })
        return
      }
      if (data.status === 'sent') {
        queryClient.setQueryData<GmailDraftActionStatus>(gmailKeys.draftStatus(input.draftId), {
          id: input.draftId,
          sendAfter: null,
          state: 'sent',
        })
        return
      }
      void queryClient.invalidateQueries({ queryKey: gmailKeys.draftStatus(input.draftId) })
    },
  })
}

export const useMailboxSendActionStatus = (address: MailAddress | null, actionId: string | undefined) =>
  useApiQuery<MailboxSendActionStatus>({
    enabled: Boolean(address?.source === 'mailbox' && actionId),
    queryFn: async (api) => {
      if (!address || address.source !== 'mailbox' || !actionId) {
        throw new Error(i18n.t('mailErrors.chooseSendAction', { ns: 'mailConnections' }))
      }
      return api.get<MailboxSendActionStatus>(mailMutationUrl(address, `/send-actions/${encodeURIComponent(actionId)}`))
    },
    queryKey: connectedMailKeys.sendAction(address, actionId),
    refetchInterval: (query) => (query.state.data?.state === 'dispatching' ? 2_000 : false),
    staleTime: 0,
  })

export const useConnectedMailUndo = (address: MailAddress | null) =>
  useApiMutation({
    invalidate: [connectedMailKeys.accounts(), connectedMailKeys.summary()],
    mutationFn: (api, target: string | { actionId?: string; draftId?: string }) => {
      if (typeof target !== 'string' && target.actionId) {
        return api.post<{ actionId?: string; state: string }>(
          `/api/v1/comms/mail/send-actions/${encodeURIComponent(target.actionId)}/undo`,
          {},
        )
      }
      const draftId = typeof target === 'string' ? target : target.draftId
      if (!address || address.source !== 'gmail' || !draftId) {
        throw new Error(i18n.t('mailErrors.undoUnavailable', { ns: 'mailConnections' }))
      }
      return api.post<{ state: string }>(`/api/v1/comms/gmail/drafts/${encodeURIComponent(draftId)}/undo`, {})
    },
    onSuccess: async (_result, target, { queryClient }) => {
      if (address?.source !== 'gmail') return
      const id = typeof target === 'string' ? target : target.draftId ?? target.actionId
      if (!id) return
      const queryKey = gmailKeys.draftStatus(id)
      // An earlier poll must not put the cancelled send back on screen. Reset
      // the content too: a failed refetch otherwise retains the pre-send body.
      await queryClient.cancelQueries({ exact: true, queryKey })
      void queryClient.resetQueries({ exact: true, queryKey: gmailKeys.draft(id) })
      queryClient.setQueryData<GmailDraftActionStatus>(queryKey, { id, sendAfter: null, state: 'draft' })
    },
  })

export * from './inbox-hooks'
export * from './bridge-hooks'
