import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  matchesT3Item, t3ProjectedItemKey, type T3ItemInput, type T3ItemResult,
  type T3DetailSource, type T3HistoryWindow, type T3ProjectedItem, type T3ThreadProjection, type T3TurnItem,
} from '../../../../facades/executors/t3-session/original-types'
import { MessageMarkdown } from '../../../shared/MessageMarkdown'
import { Notice } from '../../../primitives/Notice'

export type T3ItemReader = (input: T3ItemInput, signal: AbortSignal) => Promise<T3ItemResult>
const Markdown = ({ text }: { text: string }) => <MessageMarkdown allowRemoteImages={false}
  renderInlineText={(value) => value}>{text}</MessageMarkdown>
const Output = ({ text }: { text: string }) =>
  <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">{text}</pre>

/** Never serialize arbitrary tool/request payloads into the DOM. Their owning viewers handle them. */
const ItemBody = ({ item }: { item: T3TurnItem }) => {
  const { t } = useTranslation('dev')
  switch (item.type) {
    case 'user_message': case 'assistant_message': case 'reasoning':
      return <Markdown text={item.text} />
    case 'proposed_plan': return <Markdown text={item.markdown} />
    case 'todo_list': return <ol className="grid gap-2">{item.steps.map((step) =>
      <li key={step.id} className="flex flex-wrap gap-2">
        <span>{step.text}</span><span className="text-[color:var(--tx3)]">{t(`detail.step.${step.status}`)}</span>
      </li>)}</ol>
    case 'command_execution': return <>
      <Output text={item.input} />
      {item.output !== undefined ? <Output text={item.output} /> : null}
    </>
    case 'file_change': return <>
      <p className="break-all">{item.fileName}</p>
      {item.diffStr !== undefined ? <Output text={item.diffStr} /> : null}
    </>
    case 'system_notice': case 'run_interrupt_request': case 'run_interrupt_result':
      return <Markdown text={item.message} />
    case 'error': return <Notice tone="danger">{item.failure.message}</Notice>
    case 'compaction': case 'handoff': return item.summary ? <Markdown text={item.summary} /> : null
    case 'subagent': return <>
      <Markdown text={item.prompt} />
      {item.progress ? <Markdown text={item.progress} /> : null}
      {item.result ? <Markdown text={item.result} /> : null}
    </>
    case 'approval_request': return <>
      {item.prompt ? <Markdown text={item.prompt} /> : null}
      {item.reason ? <Markdown text={item.reason} /> : null}
      <p>{t('detail.requestUnavailable')}</p>
    </>
    case 'user_input_request': return <>
      {item.questions.map((question) => <p key={question.id}>{question.question}</p>)}
      <p>{t('detail.requestUnavailable')}</p>
    </>
    case 'secret_request': return <><p>{item.label}</p><p>{t('detail.requestUnavailable')}</p></>
    case 'link_request': return <p>{item.reason}</p>
    default: return <p className="text-[color:var(--tx3)]">{t('detail.viewerUnavailable')}</p>
  }
}

const hasDeferredBody = (item: T3TurnItem): boolean =>
  ('textOmitted' in item && item.textOmitted === true)
  || ('outputOmitted' in item && item.outputOmitted === true)
  || ('promptOmitted' in item && item.promptOmitted === true)
  || ('resultOmitted' in item && item.resultOmitted === true)

const HistoryItem = ({ row, readItem, loadWork }: {
  row: T3ProjectedItem; readItem?: T3ItemReader; loadWork?: (anchor: string) => Promise<void>
}) => {
  const { t } = useTranslation('dev')
  const [loaded, setLoaded] = useState<{ basis: T3TurnItem; item: T3TurnItem }>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    setBusy(false)
    setFailed(false)
    return () => pending.current?.abort()
  }, [row.item])
  const item = loaded?.basis === row.item ? loaded.item : row.item
  const read = async () => {
    if (!readItem || busy) return
    const controller = new AbortController()
    pending.current = controller
    const input: T3ItemInput = { threadId: row.sourceThreadId, itemId: row.sourceItemId }
    setBusy(true)
    setFailed(false)
    try {
      const result = await readItem(input, controller.signal)
      if (controller.signal.aborted) return
      if (!matchesT3Item(input, result) || !result.item) throw new Error('T3_ITEM_IDENTITY_MISMATCH')
      setLoaded({ basis: row.item, item: result.item })
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const deferred = hasDeferredBody(item)
  return <li className="min-w-0 break-words" data-source-item={t3ProjectedItemKey(row)}>
    <p className="mb-2 text-xs font-semibold text-[color:var(--tx2)]">
      {item.title ?? t('detail.activity')}
      {row.visibility === 'inherited' ? ` · ${t('detail.inherited')}` : ''}
    </p>
    <ItemBody item={item} />
    {deferred ? readItem ? <button type="button" className="admin-button admin-button-secondary mt-2"
      disabled={busy} onClick={() => void read()}>{t(busy ? 'detail.loading' : 'detail.loadItem')}</button>
      : <p>{t('detail.bodyUnavailable')}</p> : null}
    {item.deferredWork && loadWork ? <button type="button"
      className="admin-button admin-button-secondary mt-2 min-h-11" disabled={busy}
      onClick={() => {
        setBusy(true)
        void loadWork(row.sourceItemId).catch(() => setFailed(true)).finally(() => setBusy(false))
      }}>{t(busy ? 'detail.loading' : 'detail.loadWork')}</button> : null}
    {failed ? <Notice role="alert" tone="warning">{t('detail.historyFailed')}</Notice> : null}
  </li>
}

/**
 * Presentation over the original reducer's projection. The source client owns bounded snapshots,
 * inherited/lazy history merging, sequence replay and reconnect; this component never merges events.
 * Both detail doorways use this presentation through the admitted original browser host.
 */
export const T3SessionHistory = ({
  source, projection, history, loading, failed, loadEarlier, readItem, loadWork, itemReadThreadId,
}: {
  source: T3DetailSource
  projection: T3ThreadProjection
  history: T3HistoryWindow
  loading: boolean
  failed: boolean
  loadEarlier?: (cursor: string) => void
  readItem?: T3ItemReader
  loadWork?: (anchor: string) => Promise<void>
  /** The finite read-only host currently supports lazy bodies only in its exact viewed thread. */
  itemReadThreadId?: T3TurnItem['threadId']
}) => {
  const { t } = useTranslation('dev')
  return <section className="grid min-w-0 gap-5" aria-label={t('chat.title')}>
    {history.hasMoreHistory ? loadEarlier && history.historyCursor != null
      ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
        disabled={loading} onClick={() => { if (history.historyCursor != null) loadEarlier(history.historyCursor) }}>
        {t(loading ? 'detail.loading' : 'detail.earlier')}</button>
      : <p>{t('detail.historyUnavailable')}</p> : null}
    {failed ? <Notice role="alert" tone="warning">{t('detail.historyFailed')}</Notice> : null}
    <ol className="grid min-w-0 gap-5">
      {projection.visibleTurnItems.map((row) => <HistoryItem
        key={JSON.stringify([source.executorId, source.environmentId, projection.thread.id, t3ProjectedItemKey(row)])}
        row={row} readItem={itemReadThreadId === undefined || row.sourceThreadId === itemReadThreadId
          ? readItem : undefined} loadWork={loadWork} />)}
    </ol>
    {!projection.visibleTurnItems.length && !history.hasMoreHistory ? <p>{t('chat.empty')}</p> : null}
  </section>
}
