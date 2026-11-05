import { useEffect, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { OutboxMessageSchema, type OutboxItemRecord } from '@nessie/schemas'
import { OutboxScreen } from '../../components/features/comms/outbox/OutboxScreen'
import { nextOutboxItem, outboxCriteria, outboxItemPath, outboxPath,
  type OutboxItem, type OutboxMessage, type OutboxJustSent } from '../../components/features/comms/outbox/outbox-model'
import { Notice } from '../../components/primitives/Notice'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useOutboxAction, useOutboxItem, useOutboxItems } from '../../facades/comms/outbox'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { isSmsCreditRefusal } from '../../facades/sms/errors'
import { useNow } from '../../hooks/useNow'
import { draftKey, useDraft } from '../../navigation/useDraft'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useRedirect } from '../../navigation/redirect'

type Draft = { id: string; baseRevision: number; message: OutboxMessage }
const sameMessage = (left: OutboxMessage, right: OutboxMessage) =>
  left.body === right.body && (left.subject ?? '') === (right.subject ?? '')

export const CommsOutboxPage = () => {
  const { itemId } = useParams()
  const { pathname, search } = useLocation()
  const criteria = outboxCriteria(search)
  const list = useOutboxItems(criteria)
  const selected = useOutboxItem(itemId)
  const mutation = useOutboxAction()
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const { t } = useTranslation('commsOutbox')
  const now = useNow(60_000)
  const [error, setError] = useState<string | null>(null)
  const activeItem = useRef(itemId)
  activeItem.current = itemId
  useEffect(() => { setError(null) }, [itemId])
  const [busy, setBusy] = useState(false)
  const [justSent, setJustSent] = useState<{ path: string; receipt: OutboxJustSent }>()
  useEffect(() => {
    setJustSent(current => current?.path === pathname + search ? current : undefined)
  }, [pathname, search])
  const selectedStatus = selected.data?.status
  useEffect(() => {
    if (!busy && itemId && criteria.view === 'with_agent' && selectedStatus === 'to_review') {
      redirect(outboxItemPath(itemId, { view: selectedStatus, request: criteria.request }))
    }
  }, [busy, criteria.request, criteria.view, itemId, redirect, selectedStatus])
  const explainRefusal = (cause: unknown) => {
    const code = cause instanceof ApiClientError ? cause.code : undefined
    if (code === 'OUTBOX_CHANGED') return t('errors.changed')
    if (code === 'OUTBOX_REWRITE_PRIVATE') return t('errors.private')
    if (code === 'OUTBOX_AGENT_UNAVAILABLE') return t('errors.agent')
    if (code === 'CONVERSATION_HELD') return t('errors.held')
    return formErrorMessage(cause, t('errors.action'))
  }
  const saved = useRef(new Map<string, OutboxItemRecord>())
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  const controls = useRef<{
    readDraft: () => Draft; clear: (value: Draft) => void; setDraft: (value: Draft) => void
  } | null>(null)
  const save = (value: Draft): Promise<OutboxItemRecord> => {
    const next = saving.current.catch(() => undefined).then(async () => {
      const previous = saved.current.get(value.id)
      if (previous && sameMessage(previous.message, value.message)) return previous
      const item = await mutation.mutateAsync({ id: value.id, action: 'edit',
        body: { expectedRevision: previous?.revision ?? value.baseRevision,
          message: OutboxMessageSchema.parse(value.message) } })
      saved.current.set(value.id, item)
      const live = controls.current?.readDraft()
      if (live?.id === value.id) {
        const updated = { ...live, baseRevision: item.revision }
        if (sameMessage(live.message, value.message)) controls.current?.clear(updated)
        else controls.current?.setDraft(updated)
      }
      return item
    })
    void next.catch(cause => { if (activeItem.current === value.id) setError(explainRefusal(cause)) })
    saving.current = next
    return next
  }
  const initial: Draft = { id: selected.data?.id ?? '', baseRevision: selected.data?.revision ?? 0,
    message: selected.data?.message ?? { body: '' } }
  const draft = useDraft<Draft>(draftKey('clients-outbox', selected.data?.id), {
    initial, local: { debounceMs: 200 }, server: { debounceMs: 800, save: async value => { await save(value) } },
    revive: value => {
      if (!value || typeof value !== 'object') return null
      const stored = value as Draft
      return stored.id === selected.data?.id && Number.isInteger(stored.baseRevision)
        && stored.message && typeof stored.message.body === 'string' ? stored : null
    },
  })
  controls.current = draft
  const { clear: clearDraft, readDraft } = draft
  const lastRead = useRef(new Map<string, OutboxItemRecord>())
  useEffect(() => {
    const item = selected.data
    if (!item) return
    const previous = lastRead.current.get(item.id)
    const local = readDraft()
    if (previous && local.id === item.id && (sameMessage(local.message, previous.message)
      || sameMessage(local.message, item.message))) {
      clearDraft({ id: item.id, baseRevision: item.revision, message: item.message })
    }
    lastRead.current.set(item.id, item)
  }, [selected.data, clearDraft, readDraft])
  const rows = list.data?.pages.flatMap(page => page.items) ?? []
  const liveSelected = selected.data
  const items: OutboxItem[] = rows.map(row => row.id === liveSelected?.id ? liveSelected : row)
  if (liveSelected && !items.some(row => row.id === liveSelected.id)) items.push(liveSelected)
  const shown = items.map(item => item.id === draft.draft.id && item.status === 'to_review'
    ? { ...item, message: draft.draft.message } : item)
  const requestRows = list.data?.pages.flatMap(page => page.requests) ?? []
  const requests = [...new Map(requestRows.map(request => [request.id, request])).values()]
  const answer = async (item: OutboxItem, action: 'send' | 'skip' | 'restore' | 'send-back' | 'retry-rewrite',
    note?: string, everyWaiting = false) => {
    if (busy) return false
    setBusy(true)
    setError(null)
    setJustSent(undefined)
    try {
      await saving.current.catch(() => undefined)
      let current = selected.data!
      const local = draft.readDraft()
      if (item.status === 'to_review' && local.id === item.id && !sameMessage(local.message, current.message)) {
        current = await save(local)
      } else current = saved.current.get(item.id) ?? current
      const next = nextOutboxItem(items, criteria, item.id)
      const result = await mutation.mutateAsync({ id: item.id, action, body: {
        expectedRevision: current.revision, ...(action === 'send-back' ? { note, everyWaiting } : {}),
      } })
      if (action === 'retry-rewrite') return true
      if (result.delivery) return false
      draft.clear({ id: result.id, baseRevision: result.revision, message: result.message })
      saved.current.delete(item.id)
      const destination = action === 'restore' ? outboxItemPath(item.id, { ...criteria, view: 'to_review' })
        : next && !(action === 'send-back' && everyWaiting) ? outboxItemPath(next.id, criteria) : outboxPath(criteria)
      if (action === 'send') setJustSent({ path: destination, receipt: {
        name: item.recipient.business ?? item.recipient.name, conversationHref: result.sent?.conversationHref,
      } })
      await navigate(destination, { replace: action !== 'restore' })
      return true
    } catch (cause) {
      if (action === 'send') {
        saved.current.delete(item.id)
        const latest = (await selected.refetch()).data
        if (latest?.delivery) return false
      }
      if (!isSmsCreditRefusal(cause)) setError(explainRefusal(cause))
      return false
    } finally { setBusy(false) }
  }
  if (list.isPending || (itemId && selected.isPending)) return <ScreenHeader title={t('title')} />
  if (list.isError || (itemId && selected.isError)) return (
    <div><ScreenHeader title={t('title')} /><Notice tone="danger">{t('errors.load')}
      <button className="admin-button admin-button-secondary"
        onClick={() => { void list.refetch(); void selected.refetch() }} type="button">
        {t('errors.retry')}
      </button></Notice></div>
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      {error ? <Notice tone="danger">{error}
        <button className="admin-button admin-button-secondary ml-2" onClick={async () => {
          const latest = (await selected.refetch()).data
          if (latest) {
            saved.current.delete(latest.id)
            draft.clear({ id: latest.id, baseRevision: latest.revision, message: latest.message })
            setError(null)
          }
        }} type="button">{t('errors.useSaved')}</button>
      </Notice> : null}
      <OutboxScreen criteria={criteria} items={shown} requests={requests} selectedId={itemId} now={now}
        justSent={justSent?.path === pathname + search ? justSent.receipt : undefined}
        hasAny={list.data?.pages[0]?.hasAny} totalCount={list.data?.pages[0]?.total}
        hasMore={list.hasNextPage} onLoadMore={() => { void list.fetchNextPage() }}
        onBack={() => { void navigate(outboxPath(criteria)) }}
        onClearRequest={() => { void navigate(outboxPath({ view: criteria.view })) }}
        actionsFor={item => ({ busy, error, onChange: message => draft.setDraft({ id: item.id,
          baseRevision: item.revision ?? 0, message }),
          onSend: () => { void answer(item, 'send') }, onSkip: () => { void answer(item, 'skip') },
          onRestore: () => { void answer(item, 'restore') },
          onRetryRewrite: () => { void answer(item, 'retry-rewrite') },
          onSendBack: (note, every) => answer(item, 'send-back', note, every),
        })} />
    </div>
  )
}
