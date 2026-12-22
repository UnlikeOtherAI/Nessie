import { NATIVE_UUID_RE } from '@nessie/screen-bar'
import * as Option from 'effect/Option'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { hasDeferredBody, threadItemContent } from '../../../components/features/executors/session/thread-item-content'
import { matchesT3Item, t3ProjectedItemKey, type T3ProjectedItem, type T3ThreadProjection, type T3TurnItem }
  from '../../../facades/executors/t3-session/original-types'
import type { T3ThreadPort } from '../../../facades/executors/t3-session/thread-port'
import { useSessionDetail } from '../../../facades/executors/t3-session/use-detail'
import { useT3Thread } from '../../../facades/executors/t3-session/use-thread'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { AdminContent } from './AdminContent'

export default function ComputerSession({ publish }: AdminPublisher) {
  const { t: executors } = useTranslation('executors')
  const { pathname, search } = useLocation()
  const source = new URLSearchParams(search).get('source')
  const parts = pathname.split('/')
  const session = decodeURIComponent(parts[5]!)
  const executor = parts[3]!
  const title = executors('session.title')
  // A legacy unqualified session can resolve to either source. Local T3 and the
  // other explicit providers have their own native Dev readers and admission.
  if (source === 't3' || (source === null && NATIVE_UUID_RE.test(session))) {
    return <Resolve key={pathname + search} publish={publish} title={title} executor={executor}
      session={session} source={source} />
  }
  return <AdminContent publish={publish} title={title} sessionView="detail" items={[]} />
}

function Resolve({ publish, title, executor, session, source }: AdminPublisher & {
  title: string; executor: string; session: string; source: string | null
}) {
  const { t } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { t: computers } = useTranslation('executors')
  const detail = useSessionDetail(executor, session, source)
  const thread = useT3Thread(detail)
  if (detail.result?.state === 'native') return <AdminContent publish={publish}
    title={title} sessionView="detail" items={[]} />
  const port = thread?.port
  const reason = detail.result?.state === 'unavailable' ? detail.result.reason : thread?.unavailable
  const projection = port && Option.getOrNull(port.state.data)
  const failed = detail.failed || thread?.failed || (port && Option.isSome(port.state.error))
  const items: AdminItem[] = reason || failed ? [
    { id: 'unavailable', kind: 'notice', tone: reason ? 'warning' : 'danger',
      label: reason ? t('detail.unavailable.' + reason) : computers('session.error') },
    { id: 'retry', kind: 'button', label: common('retry'), run: detail.retry },
  ] : [{ id: 'state', kind: port ? 'notice' : 'loading', label: t('detail.state.' + (port?.state.status ?? 'synchronizing')) }]
  if (!port || !projection || reason) return <AdminContent publish={publish} title={title} items={items} />
  return <History key={port.scopeKey} publish={publish} port={port} projection={projection}
    failed={!!thread?.historyFailed} items={items} />
}

type Loaded = { basis: T3TurnItem; item?: T3TurnItem; failed?: boolean }

function History({ publish, port, projection, items: initial, failed }: AdminPublisher & {
  port: T3ThreadPort; projection: T3ThreadProjection; items: AdminItem[]; failed: boolean
}) {
  const { t } = useTranslation('dev')
  const items = [...initial]
  const [loaded, setLoaded] = useState(new Map<string, Loaded>())
  const history = port.state.history
  const request = async (row: T3ProjectedItem, work: boolean) => {
    const key = t3ProjectedItemKey(row)
    const basis = row.item
    const update = (patch: Loaded) => setLoaded(previous => new Map(previous).set(key, patch))
    update({ basis })
    try {
      if (work) {
        const result = await port.loadEarlier(undefined, row.sourceItemId)
        update({ basis, item: basis, failed: result._tag === 'error' })
      } else {
        const input = { threadId: row.sourceThreadId, itemId: row.sourceItemId }
        const result = await port.readItem(input, port.signal)
        if (!matchesT3Item(input, result) || !result.item) throw new Error('T3_ITEM_IDENTITY_MISMATCH')
        update({ basis, item: result.item })
      }
    } catch { if (!port.signal.aborted) update({ basis, failed: true }) }
  }
  if (history.hasMoreHistory) items.push(history.historyCursor != null
    ? { id: 'older', kind: 'button', label: t(history.loading ? 'detail.loading' : 'detail.earlier'),
      disabled: history.loading, run: () => void port.loadEarlier().catch(() => undefined) }
    : { id: 'unavailable-older', kind: 'notice', label: t('detail.historyUnavailable') })
  if (failed || history.error !== null) items.push({ id: 'failed', kind: 'notice',
    tone: 'warning', label: t('detail.historyFailed') })
  for (const row of projection.visibleTurnItems) {
    const key = t3ProjectedItemKey(row)
    const value = loaded.get(key)
    const current = value?.basis === row.item ? value : undefined
    const item = current?.item ?? row.item
    const busy = !!current && !current.item && !current.failed
    items.push({ id: key, kind: 'row', label: item.title ?? t('detail.activity'),
      meta: row.visibility === 'inherited' ? t('detail.inherited') : undefined })
    threadItemContent(item, t).forEach((part, index) => {
      const id = key + ':' + index
      if (part.kind === 'steps') {
        for (const step of part.rows) items.push({ id: id + '-' + step.id, kind: 'row', label: step.label, meta: step.status })
      } else if (part.kind === 'markdown') items.push({ id, kind: 'markdown', value: part.text })
      else items.push({ id, kind: 'notice', label: part.text, tone: part.kind === 'error' ? 'danger' : undefined })
    })
    if (hasDeferredBody(item)) items.push(row.sourceThreadId !== port.identity.threadId
      ? { id: key + '-missing', kind: 'notice', label: t('detail.bodyUnavailable') }
      : { id: key + '-read', kind: 'button', label: t(busy ? 'detail.loading' : 'detail.loadItem'),
        disabled: busy, run: () => void request(row, false) })
    if (item.deferredWork) items.push({ id: key + '-work', kind: 'button',
      label: t(busy ? 'detail.loading' : 'detail.loadWork'), disabled: busy, run: () => void request(row, true) })
    if (current?.failed) items.push({ id: key + '-error', kind: 'notice', tone: 'warning', label: t('detail.historyFailed') })
  }
  if (!projection.visibleTurnItems.length && !history.hasMoreHistory) {
    items.push({ id: 'empty', kind: 'empty', label: t('chat.empty') })
  }
  items.push({ id: 'read-only', kind: 'notice', label: t('detail.readOnly') })
  return <AdminContent publish={publish} title={projection.thread.title} items={items} />
}
