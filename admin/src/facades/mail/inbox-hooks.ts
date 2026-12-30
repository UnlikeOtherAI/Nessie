import { useQueryClient } from '@tanstack/react-query'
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
  type MailDelivery,
} from '@nessie/schemas'
import i18n from '../../i18n/i18n'
import { parseSseEventData } from '../../lib/sse'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useEventStream } from '../realtime/event-stream'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type { ConnectedMailDraftResult, ConnectedMailPage, MailAddress } from './hooks'
import { connectedMailKeys } from './keys'
import { mailReadRetryDelay, retryMailRead } from './mail-retry'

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
  /** What became of it, and why it did not leave. Mailboxes connected by password only. */
  delivery?: MailDelivery
  id: string
  messageId?: string | null
  sendAfter?: string | null
  sentAt?: string | null
  sentMessageId?: string | null
  source?: ConnectedMailSource
  state: 'ready' | 'held' | 'sending' | 'dispatching' | 'sent' | 'delivery_unknown' | 'cancelled' | 'failed'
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

const parseFrame = <T>(
  frame: { data?: string },
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } },
): T | null => {
  const raw = parseSseEventData(frame as unknown as Event)
  if (raw === null) return null
  const parsed = schema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export const mailAttachmentsZipPath = (address: MailAddress, threadId: string, messageId: string): string =>
  withQueryParams(
    mailAccountUrl(
      address,
      `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/attachments.zip`,
    ),
    { folder: address.folder },
  )

export const useConnectedMailSummary = (enabled = true) => {
  const cache = useQueryClient()
  useEventStream({
    enabled,
    onFrame: (frame) => {
      if (frame.event === 'mail.changed') {
        if (parseFrame(frame, MailChangedEventSchema)) {
          void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        }
        return
      }
      if (frame.event === 'mail.account.updated') {
        const data = parseFrame(frame, MailAccountUpdatedEventSchema)
        if (!data) return
        void cache.invalidateQueries({ queryKey: connectedMailKeys.folders(data.source, data.accountId) })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
        return
      }
      if (frame.event === 'mail.send.settled') {
        const data = parseFrame(frame, MailSendSettledEventSchema)
        if (!data) return
        void cache.invalidateQueries({ queryKey: connectedMailKeys.sendActionById(data.actionId) })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
        void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      }
    },
  })

  return useApiQuery<ConnectedMailAccountSummaryResponse>({
    enabled,
    queryFn: async (api) =>
      ConnectedMailAccountSummaryResponseSchema.parse(await api.get('/api/v1/comms/mail/accounts/summary')),
    queryKey: connectedMailKeys.summary(),
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  })
}

export const useConnectedMailFolders = (
  address: Pick<MailAddress, 'accountId' | 'source'> | null,
  enabled = true,
) =>
  useApiQuery<ConnectedMailFolder[]>({
    enabled: Boolean(address && enabled),
    queryFn: async (api) => {
      if (!address) throw new Error(i18n.t('mailErrors.chooseMailbox', { ns: 'mailConnections' }))
      return ConnectedMailFoldersResponseSchema.parse(
        await api.get(`/api/v1/comms/mail/accounts/${address.source}/${encodeURIComponent(address.accountId)}/folders`),
      ).folders
    },
    queryKey: connectedMailKeys.folders(address?.source ?? 'gmail', address?.accountId ?? ''),
    retry: retryMailRead,
    retryDelay: mailReadRetryDelay,
    staleTime: 60_000,
  })

export const useConnectedMailUnifiedThreads = (input: UnifiedMailThreadsQueryInput, enabled = true) => {
  const cache = useQueryClient()
  useEventStream({
    enabled,
    onFrame: (frame) => {
      if (frame.event === 'mail.changed' || frame.event === 'mail.account.updated' || frame.event === 'mail.send.settled') {
        void cache.invalidateQueries({ queryKey: connectedMailKeys.unifiedThreadLists() })
      }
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

  return useApiQuery<ConnectedMailUnifiedPage>({
    enabled,
    queryFn: async (api) =>
      ConnectedMailUnifiedPageSchema.parse(
        await api.get(
          withQueryParams('/api/v1/comms/mail/inbox/threads', {
            pageSize: normalized.pageSize,
            cursor: normalized.cursor,
            query: normalized.query,
            filter: normalized.filter !== 'all' ? normalized.filter : undefined,
            from: normalized.from,
            to: normalized.to,
            subject: normalized.subject,
            since: normalized.since,
            before: normalized.before,
          }),
        ),
      ),
    queryKey: connectedMailKeys.unifiedThreads(normalized),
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
  if (input.action === 'archive' || input.action === 'trash' || input.action === 'move') return null
  if (input.action === 'mark_read') return unreadFilterActive ? null : { ...row, unread: false }
  if (input.action === 'mark_unread') return { ...row, unread: true }
  if (input.action === 'flag') return { ...row, flagged: true }
  if (input.action === 'unflag') return flaggedFilterActive ? null : { ...row, flagged: false }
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
    mutationFn: async ({ address, input }) =>
      ConnectedMailOrganiseResponseSchema.parse(
        await apiClient.post(
          mailAccountUrl(address, '/threads/organise'),
          ConnectedMailOrganiseInputSchema.parse({ folder: address.folder, ...input }),
        ),
      ),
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
      const previousUnifiedPages = cache.getQueriesData<ConnectedMailUnifiedPage>({ queryKey: unifiedPrefix })
      const previousAccounts = cache.getQueryData<ConnectedMailAccountRecord[]>(connectedMailKeys.accounts())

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
      for (const [key, page] of context.previousAccountPages) cache.setQueryData(key, page)
      for (const [key, page] of context.previousUnifiedPages) cache.setQueryData(key, page)
      if (context.previousAccounts) cache.setQueryData(connectedMailKeys.accounts(), context.previousAccounts)
    },
    onSettled: (_result, _error, { address }) => {
      void cache.invalidateQueries({ queryKey: connectedMailKeys.threadLists(address) })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.unifiedThreadLists() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.accounts() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.summary() })
      void cache.invalidateQueries({ queryKey: connectedMailKeys.folders(address.source, address.accountId) })
    },
  })
}

export const useConnectedMailDraftDetail = (
  address: MailAddress | null,
  draftId: string | undefined,
  enabled = true,
) =>
  useApiQuery<ConnectedMailDraftDetail>({
    enabled: Boolean(address && (address.source === 'gmail' || address.source === 'microsoft') && draftId && enabled),
    queryFn: (api) => {
      if (!address || !draftId) {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
      return api.get<ConnectedMailDraftDetail>(mailAccountUrl(address, `/drafts/${encodeURIComponent(draftId)}`))
    },
    queryKey: connectedMailKeys.draft(address?.source ?? 'gmail', address?.accountId ?? '', draftId ?? ''),
    staleTime: 0,
  })

export const useDeleteConnectedMailDraft = (address: MailAddress | null) =>
  useApiMutation({
    mutationFn: (api, draftId: string) => {
      if (!address || (address.source !== 'gmail' && address.source !== 'microsoft')) {
        throw new Error(i18n.t('mailErrors.draftUnavailable', { ns: 'mailConnections' }))
      }
      return api.delete<void>(mailAccountUrl(address, `/drafts/${encodeURIComponent(draftId)}`))
    },
    invalidate: () =>
      address ? [connectedMailKeys.summary(), connectedMailKeys.threadLists(address)] : [connectedMailKeys.summary()],
  })

const LIVE_SEND_STATES = new Set(['ready', 'held', 'sending', 'dispatching'])

export const useMailSendAction = (actionId: string | undefined) =>
  useApiQuery<MailSendActionRecord>({
    enabled: Boolean(actionId),
    queryFn: (api) => {
      if (!actionId) throw new Error(i18n.t('mailErrors.chooseSendAction', { ns: 'mailConnections' }))
      return api.get<MailSendActionRecord>(`/api/v1/comms/mail/send-actions/${encodeURIComponent(actionId)}`)
    },
    queryKey: connectedMailKeys.sendActionById(actionId),
    refetchInterval: (query) => (!query.state.data || LIVE_SEND_STATES.has(query.state.data.state) ? 1_500 : false),
    staleTime: 0,
  })

export const useUndoMailSendAction = () =>
  useApiMutation<{ actionId?: string; state: string }, { actionId: string; address?: MailAddress | null }>({
    invalidate: (_r, { actionId, address }) => [
      connectedMailKeys.sendActionById(actionId),
      connectedMailKeys.accounts(),
      connectedMailKeys.summary(),
      ...(address ? [connectedMailKeys.threadLists(address)] : []),
    ],
    mutationFn: (api, { actionId }) =>
      api.post<{ actionId?: string; state: string }>(`/api/v1/comms/mail/send-actions/${encodeURIComponent(actionId)}/undo`, {}),
  })

export const useSaveMailAttachmentToDocs = () =>
  useApiMutation<
    ConnectedMailSaveToDocsResponse,
    {
      address: MailAddress
      attachmentIndex: number
      input: ConnectedMailSaveToDocsInput
      messageId: string
      threadId: string
    }
  >({
    mutationFn: async (api, { address, attachmentIndex, input, messageId, threadId }) =>
      ConnectedMailSaveToDocsResponseSchema.parse(
        await api.post(
          mailAccountUrl(
            address,
            `/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/attachments/${attachmentIndex}/save-to-docs`,
          ),
          ConnectedMailSaveToDocsInputSchema.parse({ folder: address.folder, ...input }),
        ),
      ),
  })

export type { ConnectedMailDraftResult }
