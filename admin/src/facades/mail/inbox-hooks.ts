import { useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import {
  ConnectedMailAccountSummaryResponseSchema,
  ConnectedMailFoldersResponseSchema,
  ConnectedMailOrganiseInputSchema,
  ConnectedMailOrganiseResponseSchema,
  ConnectedMailSaveToDocsInputSchema,
  ConnectedMailSaveToDocsResponseSchema,
  ConnectedMailSourceSchema,
  ConnectedMailThreadSummarySchema,
  MailAccountUpdatedEventSchema,
  MailChangedEventSchema,
  MailSendSettledEventSchema,
  type ConnectedMailAccountRecord,
  type ConnectedMailAccountSummaryResponse,
  type ConnectedMailComposeInput,
  type ConnectedMailFolder,
  type ConnectedMailOrganiseInput,
  type ConnectedMailOrganiseResponse,
  type ConnectedMailSaveToDocsInput,
  type ConnectedMailSaveToDocsResponse,
  type ConnectedMailSource,
  type ConnectedMailThreadFilter,
  type ConnectedMailThreadSummary,
} from '@nessie/schemas'
import i18n from '../../i18n/i18n'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useEventStream } from '../realtime/event-stream'
import { mailReadRetryDelay, retryMailRead } from './mail-retry'
import { connectedMailKeys } from './keys'
import type { ConnectedMailDraftResult, ConnectedMailPage, MailAddress } from './hooks'

export type ConnectedMailDegradedAccount = {
  accountId: string
  label: string
  reason: string
  source: ConnectedMailSource
}

const ConnectedMailDegradedAccountSchema = z.object({
  accountId: z.string(),
  label: z.string(),
  reason: z.string(),
  source: ConnectedMailSourceSchema,
})

const ConnectedMailUnifiedPageSchema = z.object({
  degraded: z.array(ConnectedMailDegradedAccountSchema).default([]),
  items: z.array(ConnectedMailThreadSummarySchema),
  nextCursor: z.string().optional(),
})

export type ConnectedMailUnifiedPage = {
  degraded: ConnectedMailDegradedAccount[]
  items: ConnectedMailThreadSummary[]
  nextCursor?: string
}

export type ConnectedMailDraftDetail = ConnectedMailComposeInput & {
  contentFingerprint?: string
  id: string
  revision?: string
}

export type MailSendActionRecord = {
  actionId?: string
  connectionId?: string
  id: string
  messageId?: string | null
  sendAfter?: string | null
  sentAt?: string | null
  sentMessageId?: string | null
  source?: ConnectedMailSource
  state:
    | 'ready'
    | 'held'
    | 'sending'
    | 'dispatching'
    | 'sent'
    | 'delivery_unknown'
    | 'cancelled'
    | 'failed'
}

export type UnifiedMailThreadsQueryInput = {
  before?: string
  cursor?: string
  filter?: ConnectedMailThreadFilter
  from?: string
  pageSize?: number
  query?: string
  since?: string
  subject?: string
  to?: string
}

const mailAccountUrl = ({ accountId, source }: MailAddress, suffix: string): string =>
  `/api/v1/comms/mail/accounts/${source}/${encodeURIComponent(accountId)}${suffix}`

export const mailAttachmentsZipPath = (
  address: MailAddress,
  threadId: string,
  messageId: string,
): string =>
  `${mailAccountUrl(
    address,
    `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/attachments.zip`,
  )}${address.folder ? `?folder=${encodeURIComponent(address.folder)}` : ''}`

export const useConnectedMailSummary = (enabled = true) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()

  useEventStream({
    enabled,
    onFrame: (frame) => {
      if (typeof frame.data !== 'string') return
      if (frame.event === 'mail.changed') {
        try {
          const parsed = MailChangedEventSchema.safeParse(JSON.parse(frame.data))
          if (!parsed.success) return
        } catch {
          return
        }
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        return
      }
      if (frame.event === 'mail.account.updated') {
        try {
          const parsed = MailAccountUpdatedEventSchema.safeParse(JSON.parse(frame.data))
          if (!parsed.success) return
          void cache.invalidateQueries({
            queryKey: connectedMailKeys.folders(parsed.data.source, parsed.data.accountId),
          })
        } catch {
          return
        }
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
        return
      }
      if (frame.event === 'mail.send.settled') {
        try {
          const parsed = MailSendSettledEventSchema.safeParse(JSON.parse(frame.data))
          if (!parsed.success) return
          void cache.invalidateQueries({
            queryKey: connectedMailKeys.sendActionById(parsed.data.actionId),
          })
        } catch {
          return
        }
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      }
    },
  })

  return useQuery<ConnectedMailAccountSummaryResponse>({
    enabled,
    queryKey: connectedMailKeys.summary(),
    queryFn: async () =>
      ConnectedMailAccountSummaryResponseSchema.parse(
        await apiClient.get('/api/v1/comms/mail/accounts/summary'),
      ),
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  })
}

export const useConnectedMailFolders = (
  address: Pick<MailAddress, 'accountId' | 'source'> | null,
  enabled = true,
) => {
  const apiClient = useApiClient()
  return useQuery<ConnectedMailFolder[]>({
    enabled: Boolean(address && enabled),
    queryKey: connectedMailKeys.folders(address?.source ?? 'gmail', address?.accountId ?? ''),
    queryFn: async () => {
      if (!address) throw new Error(i18n.t('mailErrors.chooseMailbox', { ns: 'mailConnections' }))
      const parsed = ConnectedMailFoldersResponseSchema.parse(
        await apiClient.get(
          `/api/v1/comms/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/folders`,
        ),
      )
      return parsed.folders
    },
    retry: retryMailRead,
    retryDelay: mailReadRetryDelay,
    staleTime: 60_000,
  })
}

export const useConnectedMailUnifiedThreads = (
  input: UnifiedMailThreadsQueryInput,
  enabled = true,
) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()

  useEventStream({
    enabled,
    onFrame: (frame) => {
      if (
        frame.event !== 'mail.changed'
        && frame.event !== 'mail.account.updated'
        && frame.event !== 'mail.send.settled'
      ) {
        return
      }
      void cache.invalidateQueries({ queryKey: connectedMailKeys.unifiedThreadLists() })
    },
  })

  const normalized = {
    before: input.before,
    cursor: input.cursor,
    filter: input.filter ?? 'all',
    from: input.from,
    pageSize: input.pageSize ?? 25,
    query: input.query ?? '',
    since: input.since,
    subject: input.subject,
    to: input.to,
  }

  return useQuery<ConnectedMailUnifiedPage>({
    enabled,
    queryKey: connectedMailKeys.unifiedThreads(normalized),
    queryFn: async () => {
      const params = new URLSearchParams({ pageSize: String(normalized.pageSize) })
      if (normalized.cursor) params.set('cursor', normalized.cursor)
      if (normalized.query) params.set('query', normalized.query)
      if (normalized.filter && normalized.filter !== 'all') params.set('filter', normalized.filter)
      if (normalized.from) params.set('from', normalized.from)
      if (normalized.to) params.set('to', normalized.to)
      if (normalized.subject) params.set('subject', normalized.subject)
      if (normalized.since) params.set('since', normalized.since)
      if (normalized.before) params.set('before', normalized.before)
      return ConnectedMailUnifiedPageSchema.parse(
        await apiClient.get(`/api/v1/comms/mail/inbox/threads?${params.toString()}`),
      )
    },
    retry: retryMailRead,
    retryDelay: mailReadRetryDelay,
  })
}

const patchThreadRowForOrganise = (
  row: ConnectedMailThreadSummary,
  input: ConnectedMailOrganiseInput,
  unreadFilterActive: boolean,
  flaggedFilterActive: boolean,
): ConnectedMailThreadSummary | null => {
  if (!input.threadIds.includes(row.id)) return row
  if (input.action === 'archive' || input.action === 'trash' || input.action === 'move') {
    return null
  }
  if (input.action === 'mark_read') {
    if (unreadFilterActive) return null
    return { ...row, unread: false }
  }
  if (input.action === 'mark_unread') {
    return { ...row, unread: true }
  }
  if (input.action === 'flag') {
    return { ...row, flagged: true }
  }
  if (input.action === 'unflag') {
    if (flaggedFilterActive) return null
    return { ...row, flagged: false }
  }
  return row
}

export const useOrganiseConnectedMailThreads = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()

  return useMutation<
    ConnectedMailOrganiseResponse,
    Error,
    { address: MailAddress; input: ConnectedMailOrganiseInput },
    {
      previousAccountPages: Array<[readonly unknown[], ConnectedMailPage<ConnectedMailThreadSummary> | undefined]>
      previousAccounts?: ConnectedMailAccountRecord[]
      previousUnifiedPages: Array<[readonly unknown[], ConnectedMailUnifiedPage | undefined]>
    }
  >({
    mutationFn: async ({ address, input }) => {
      const payload = ConnectedMailOrganiseInputSchema.parse({
        folder: address.folder,
        ...input,
      })
      return ConnectedMailOrganiseResponseSchema.parse(
        await apiClient.post(mailAccountUrl(address, '/threads/organise'), payload),
      )
    },
    onMutate: async ({ address, input }) => {
      const accountPrefix = connectedMailKeys.threadLists(address)
      const unifiedPrefix = connectedMailKeys.unifiedThreadLists()
      await Promise.all([
        cache.cancelQueries({ queryKey: accountPrefix }),
        cache.cancelQueries({ queryKey: unifiedPrefix }),
      ])
      const previousAccountPages = cache.getQueriesData<ConnectedMailPage<ConnectedMailThreadSummary>>({
        queryKey: accountPrefix,
      })
      const previousUnifiedPages = cache.getQueriesData<ConnectedMailUnifiedPage>({
        queryKey: unifiedPrefix,
      })
      const previousAccounts = cache.getQueryData<ConnectedMailAccountRecord[]>(
        connectedMailKeys.accounts(),
      )

      for (const [key, page] of previousAccountPages) {
        if (!page) continue
        const filterMeta = key[5] as { filter?: ConnectedMailThreadFilter; unreadOnly?: boolean } | undefined
        const unreadOnly = Boolean(filterMeta?.unreadOnly || filterMeta?.filter === 'unread')
        const flaggedOnly = filterMeta?.filter === 'flagged'
        cache.setQueryData(key, {
          ...page,
          items: page.items.flatMap((row) => {
            const next = patchThreadRowForOrganise(row, input, unreadOnly, flaggedOnly)
            return next ? [next] : []
          }),
        })
      }

      for (const [key, page] of previousUnifiedPages) {
        if (!page) continue
        const filterMeta = key[2] as { filter?: ConnectedMailThreadFilter } | undefined
        const unreadOnly = filterMeta?.filter === 'unread'
        const flaggedOnly = filterMeta?.filter === 'flagged'
        cache.setQueryData(key, {
          ...page,
          items: page.items.flatMap((row) => {
            if (
              row.accountRef
              && (row.accountRef.accountId !== address.accountId || row.accountRef.source !== address.source)
            ) {
              return [row]
            }
            const next = patchThreadRowForOrganise(row, input, unreadOnly, flaggedOnly)
            return next ? [next] : []
          }),
        })
      }

      return { previousAccountPages, previousAccounts, previousUnifiedPages }
    },
    onError: (_error, _variables, context) => {
      if (!context) return
      for (const [key, page] of context.previousAccountPages) {
        cache.setQueryData(key, page)
      }
      for (const [key, page] of context.previousUnifiedPages) {
        cache.setQueryData(key, page)
      }
      if (context.previousAccounts) {
        cache.setQueryData(connectedMailKeys.accounts(), context.previousAccounts)
      }
    },
    onSettled: (_result, _error, { address }) => {
      void cache.invalidateQueries({ queryKey: connectedMailKeys.threadLists(address) })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.unifiedThreadLists() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void cache.invalidateQueries({
        queryKey: connectedMailKeys.folders(address.source, address.accountId),
      })
    },
  })
}

export const useConnectedMailDraftDetail = (
  address: MailAddress | null,
  draftId: string | undefined,
  enabled = true,
) => {
  const apiClient = useApiClient()
  const supportsServerDraft = Boolean(
    address && (address.source === 'gmail' || address.source === 'microsoft') && draftId && enabled,
  )
  return useQuery<ConnectedMailDraftDetail>({
    enabled: supportsServerDraft,
    queryKey: connectedMailKeys.draft(
      address?.source ?? 'gmail',
      address?.accountId ?? '',
      draftId ?? '',
    ),
    queryFn: () => {
      if (!address || !draftId) {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
      return apiClient.get<ConnectedMailDraftDetail>(
        mailAccountUrl(address, `/drafts/${encodeURIComponent(draftId)}`),
      )
    },
    staleTime: 0,
  })
}

export const useDeleteConnectedMailDraft = (address: MailAddress | null) => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (draftId: string) => {
      if (!address || (address.source !== 'gmail' && address.source !== 'microsoft')) {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
      return apiClient.delete<void>(mailAccountUrl(address, `/drafts/${encodeURIComponent(draftId)}`))
    },
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      if (address) {
        void cache.invalidateQueries({ queryKey: connectedMailKeys.threadLists(address) })
      }
    },
  })
}

const LIVE_SEND_STATES = new Set(['ready', 'held', 'sending', 'dispatching'])

export const useMailSendAction = (actionId: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery<MailSendActionRecord>({
    enabled: Boolean(actionId),
    queryKey: connectedMailKeys.sendActionById(actionId),
    queryFn: () => {
      if (!actionId) {
        throw new Error(i18n.t('mailErrors.chooseSendAction', { ns: 'mailConnections' }))
      }
      return apiClient.get<MailSendActionRecord>(
        `/api/v1/comms/mail/send-actions/${encodeURIComponent(actionId)}`,
      )
    },
    refetchInterval: (query) =>
      query.state.data && LIVE_SEND_STATES.has(query.state.data.state) ? 1_500 : false,
    staleTime: 0,
  })
}

export const useUndoMailSendAction = () => {
  const apiClient = useApiClient()
  const cache = useQueryClient()
  return useMutation<
    { actionId?: string; state: string },
    Error,
    { actionId: string; address?: MailAddress | null }
  >({
    mutationFn: ({ actionId }) =>
      apiClient.post<{ actionId?: string; state: string }>(
        `/api/v1/comms/mail/send-actions/${encodeURIComponent(actionId)}/undo`,
        {},
      ),
    onSuccess: (_result, { actionId, address }) => {
      void cache.invalidateQueries({ queryKey: connectedMailKeys.sendActionById(actionId) })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      if (address) {
        void cache.invalidateQueries({ queryKey: connectedMailKeys.threadLists(address) })
      }
    },
  })
}

export const useSaveMailAttachmentToDocs = () => {
  const apiClient = useApiClient()
  return useMutation<
    ConnectedMailSaveToDocsResponse,
    Error,
    {
      address: MailAddress
      attachmentIndex: number
      input: ConnectedMailSaveToDocsInput
      messageId: string
      threadId: string
    }
  >({
    mutationFn: async ({ address, attachmentIndex, input, messageId, threadId }) => {
      const payload = ConnectedMailSaveToDocsInputSchema.parse({
        folder: address.folder,
        ...input,
      })
      return ConnectedMailSaveToDocsResponseSchema.parse(
        await apiClient.post(
          mailAccountUrl(
            address,
            `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/attachments/${attachmentIndex}/save-to-docs`,
          ),
          payload,
        ),
      )
    },
  })
}

export type { ConnectedMailDraftResult }
