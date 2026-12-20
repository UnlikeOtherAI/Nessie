import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExecutorSessionMarkdown as Markdown } from '../executors/ExecutorSessionMarkdown'
import { T3RuntimeRequestCard, type T3RespondPayload } from './T3RuntimeRequestCard'

export type T3ProjectedTurnItemRow = {
  position?: number
  visibility?: string
  sourceThreadId: string
  sourceItemId: string
  item: Record<string, unknown>
}

export const formatClockTime = (iso: string | null): string => {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
}

const itemTimestamp = (item: Record<string, unknown>): string | null => {
  for (const key of ['completedAt', 'updatedAt', 'startedAt']) {
    if (typeof item[key] === 'string' && item[key]) return item[key] as string
  }
  return null
}

const hasOmittedBody = (item: Record<string, unknown>): boolean =>
  item.textOmitted === true || item.outputOmitted === true || item.filesOmitted === true
  || item.promptOmitted === true || item.resultOmitted === true

export const T3TurnItemRow = ({
  row,
  hydratedItem,
  pendingRequestIds,
  copiedId,
  onCopy,
  onLoadItem,
  onRespond,
  responding,
}: {
  row: T3ProjectedTurnItemRow
  hydratedItem?: Record<string, unknown>
  pendingRequestIds: ReadonlySet<string>
  copiedId: string | null
  onCopy: (id: string, value: string) => void
  onLoadItem?: (sourceThreadId: string, itemId: string) => Promise<void>
  onRespond?: (payload: T3RespondPayload) => Promise<void>
  responding: boolean
}) => {
  const { t } = useTranslation('dev')
  const [loadingItem, setLoadingItem] = useState(false)
  const [itemFailed, setItemFailed] = useState(false)
  const item = hydratedItem ?? row.item
  const type = typeof item.type === 'string' ? item.type : ''
  const id = typeof item.id === 'string' ? item.id : row.sourceItemId
  const at = itemTimestamp(item)
  const omitted = hasOmittedBody(item)

  const triggerLoadItem = async () => {
    if (!onLoadItem || loadingItem) return
    setLoadingItem(true)
    setItemFailed(false)
    try { await onLoadItem(row.sourceThreadId, row.sourceItemId) }
    catch { setItemFailed(true) }
    finally { setLoadingItem(false) }
  }
  const loadLabel = t(loadingItem ? 'detail.loading' : 'detail.loadItem')

  if (type === 'user_message') {
    const text = typeof item.text === 'string' ? item.text : ''
    return (
      <div className="flex flex-col items-end gap-1" data-t3-item-type="user_message">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-[var(--panel-soft)] px-3.5 py-2.5 text-[14.5px] leading-relaxed text-[color:var(--tx)]">
          {text}
        </div>
        <div className="flex items-center gap-1.5 pr-1 text-[11px] text-[color:var(--tx3)]">
          {row.visibility === 'inherited' ? <span>{t('detail.inherited')}</span> : null}
          {at ? <span>{formatClockTime(at)}</span> : null}
          <button
            type="button"
            onClick={() => onCopy(id, text)}
            aria-label={t('t3Session.copyMessage')}
            className="rounded px-1 text-[color:var(--tx3)] hover:bg-[var(--overlay-weak)] hover:text-[color:var(--tx2)]"
          >
            {copiedId === id ? '✓' : t('t3Session.copy')}
          </button>
        </div>
      </div>
    )
  }

  if (type === 'assistant_message' || type === 'proposed_plan') {
    const text = type === 'proposed_plan'
      ? (typeof item.markdown === 'string' ? item.markdown : '')
      : (typeof item.text === 'string' ? item.text : '')
    return (
      <div className="flex flex-col gap-1.5" data-t3-item-type={type}>
        {type === 'proposed_plan' ? (
          <div className="rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] p-3 text-[14px] leading-relaxed text-[color:var(--tx)]">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--tx2)]">
              {t('t3Session.items.plan')}
            </div>
            <Markdown text={text} />
          </div>
        ) : (
          <div className="text-[14.5px] leading-relaxed text-[color:var(--tx)]">
            <Markdown text={text} />
          </div>
        )}
        <div className="flex items-center gap-3 text-[11px] text-[color:var(--tx3)]">
          {at ? <span>{formatClockTime(at)}</span> : null}
          <button
            type="button"
            onClick={() => onCopy(id, text)}
            aria-label={t('t3Session.copyMessage')}
            className="rounded px-1 text-[color:var(--tx3)] hover:bg-[var(--overlay-weak)] hover:text-[color:var(--tx2)]"
          >
            {copiedId === id ? t('t3Session.copied') : t('t3Session.copy')}
          </button>
          {omitted && onLoadItem ? (
            <button
              type="button"
              disabled={loadingItem}
              onClick={() => void triggerLoadItem()}
              className="rounded border border-[color:var(--sep)] px-2 py-0.5 text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]"
            >
              {itemFailed ? `${t('detail.historyFailed')} ${loadLabel}` : loadLabel}
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  if (type === 'reasoning') {
    const text = typeof item.text === 'string' ? item.text : ''
    if (!text && !omitted) return null
    return (
      <details className="rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-2 text-xs text-[color:var(--tx2)]">
        <summary className="cursor-pointer select-none font-medium text-[color:var(--tx2)] hover:text-[color:var(--tx)]">
          {typeof item.title === 'string' && item.title ? item.title : t('t3Session.items.thinking')}
        </summary>
        {text ? <div className="mt-2 text-[color:var(--tx2)]"><Markdown text={text} /></div> : null}
        {omitted && onLoadItem ? (
          <button
            type="button"
            disabled={loadingItem}
            onClick={() => void triggerLoadItem()}
            className="mt-2 rounded border border-[color:var(--sep)] px-2 py-0.5 text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]"
          >
            {itemFailed ? `${t('detail.historyFailed')} ${loadLabel}` : loadLabel}
          </button>
        ) : null}
      </details>
    )
  }

  if (type === 'command_execution') {
    const cmd = typeof item.input === 'string' ? item.input : ''
    const output = typeof item.output === 'string' ? item.output : ''
    const exitCode = typeof item.exitCode === 'number' ? item.exitCode : null
    const label = typeof item.title === 'string' && item.title
      ? item.title
      : (cmd.split('\n')[0]?.slice(0, 90) || t('t3Session.items.command'))
    return (
      <details className="group rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-2 text-xs text-[color:var(--tx2)]" data-t3-item-type="command_execution">
        <summary className="flex cursor-pointer select-none items-center justify-between gap-2 font-mono text-[11.5px] text-[color:var(--tx2)]">
          <span aria-hidden="true" className="shrink-0 group-open:rotate-90">▸</span>
          <span className="min-w-0 flex-1 truncate">$ {label}</span>
          {exitCode !== null ? (
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${exitCode === 0 ? 'bg-[var(--success-soft)] text-[color:var(--success-text)]' : 'bg-[var(--danger-soft)] text-[color:var(--danger-text)]'}`}>
              {t('t3Session.items.exitCode', { code: exitCode })}
            </span>
          ) : null}
        </summary>
        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--panel)] p-2 font-mono text-[11px] text-[color:var(--tx)]">{cmd}</pre>
        {output ? (
          <pre className="mt-1.5 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--panel)] p-2 font-mono text-[11px] text-[color:var(--tx2)]">{output}</pre>
        ) : null}
        {omitted && onLoadItem ? (
          <button
            type="button"
            disabled={loadingItem}
            onClick={() => void triggerLoadItem()}
            className="mt-2 rounded border border-[color:var(--sep)] px-2.5 py-1 text-[11px] text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]"
          >
            {itemFailed ? `${t('detail.historyFailed')} ${loadLabel}` : loadLabel}
          </button>
        ) : null}
      </details>
    )
  }

  if (type === 'file_change') {
    const fileName = typeof item.fileName === 'string' ? item.fileName : t('t3Session.items.fileChange')
    const additions = typeof item.additions === 'number' ? item.additions : null
    const deletions = typeof item.deletions === 'number' ? item.deletions : null
    const diffStr = typeof item.diffStr === 'string' ? item.diffStr : ''
    return (
      <details className="group rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-2 text-xs text-[color:var(--tx2)]" data-t3-item-type="file_change">
        <summary className="flex cursor-pointer select-none items-center justify-between gap-2 font-mono text-[11.5px]">
          <span aria-hidden="true" className="shrink-0 group-open:rotate-90">▸</span>
          <span className="min-w-0 flex-1 truncate">{fileName}</span>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px]">
            {additions !== null ? <span className="text-[color:var(--success-text)]">+{additions}</span> : null}
            {deletions !== null ? <span className="text-[color:var(--danger-text)]">-{deletions}</span> : null}
          </span>
        </summary>
        {diffStr ? (
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--panel)] p-2 font-mono text-[11px] text-[color:var(--tx2)]">{diffStr}</pre>
        ) : null}
      </details>
    )
  }

  if (type === 'dynamic_tool') {
    const toolName = typeof item.title === 'string' && item.title
      ? item.title
      : (typeof item.toolName === 'string' && item.toolName ? item.toolName : t('t3Session.items.tool'))
    const inputText = typeof item.input === 'string' ? item.input : ''
    const outputText = typeof item.output === 'string' ? item.output : ''
    return (
      <details className="rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-2 text-xs text-[color:var(--tx2)]" data-t3-item-type="dynamic_tool">
        <summary className="cursor-pointer select-none font-mono text-[11.5px] text-[color:var(--tx2)] hover:text-[color:var(--tx)]">
          {toolName}
        </summary>
        {inputText ? <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--panel)] p-2 font-mono text-[11px] text-[color:var(--tx2)]">{inputText}</pre> : null}
        {outputText ? <pre className="mt-1.5 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--panel)] p-2 font-mono text-[11px] text-[color:var(--tx2)]">{outputText}</pre> : null}
        {omitted && onLoadItem ? (
          <button
            type="button"
            disabled={loadingItem}
            onClick={() => void triggerLoadItem()}
            className="mt-2 rounded border border-[color:var(--sep)] px-2.5 py-1 text-[11px] text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]"
          >
            {itemFailed ? `${t('detail.historyFailed')} ${loadLabel}` : loadLabel}
          </button>
        ) : null}
      </details>
    )
  }

  if (type === 'todo_list' && Array.isArray(item.steps)) {
    return (
      <div className="rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-2.5 text-xs text-[color:var(--tx2)]">
        <div className="mb-1.5 font-semibold uppercase tracking-wide text-[color:var(--tx2)]">{t('t3Session.items.steps')}</div>
        <ol className="flex flex-col gap-1">
          {(item.steps as Array<{ id?: string; text?: string; status?: string }>).map((step, index) => (
            <li key={step.id ?? index} className="flex items-start gap-2">
              <span className="shrink-0 text-[color:var(--tx2)]">
                {step.status === 'completed'
                  ? '✓'
                  : (step.status === 'in_progress' || step.status === 'running' ? '●' : '○')}
              </span>
              <span className="flex-1">{step.text ?? ''}</span>
            </li>
          ))}
        </ol>
      </div>
    )
  }

  if (type === 'subagent') {
    const prompt = typeof item.prompt === 'string' ? item.prompt : ''
    const result = typeof item.result === 'string' ? item.result : ''
    return (
      <details className="rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-2 text-xs text-[color:var(--tx2)]">
        <summary className="cursor-pointer select-none font-medium text-[color:var(--tx2)]">
          {typeof item.title === 'string' && item.title ? item.title : t('t3Session.items.subagent')}
        </summary>
        {prompt ? <div className="mt-2 text-[color:var(--tx2)]"><Markdown text={prompt} /></div> : null}
        {result ? <div className="mt-2 border-t border-[color:var(--sep)] pt-2 text-[color:var(--tx)]"><Markdown text={result} /></div> : null}
        {omitted && onLoadItem ? (
          <button
            type="button"
            disabled={loadingItem}
            onClick={() => void triggerLoadItem()}
            className="mt-2 rounded border border-[color:var(--sep)] px-2.5 py-1 text-[11px] text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]"
          >
            {itemFailed ? `${t('detail.historyFailed')} ${loadLabel}` : loadLabel}
          </button>
        ) : null}
      </details>
    )
  }

  if ((type === 'approval_request' || type === 'user_input_request' || type === 'secret_request') && onRespond) {
    const requestId = typeof item.requestId === 'string' ? item.requestId : id
    return (
      <T3RuntimeRequestCard
        requestId={requestId}
        kind={type === 'approval_request' ? 'approval' : type === 'user_input_request' ? 'user_input' : 'secret'}
        pending={pendingRequestIds.has(requestId)}
        prompt={typeof item.prompt === 'string' ? item.prompt : null}
        reason={typeof item.reason === 'string' ? item.reason : null}
        appName={typeof item.appName === 'string' ? item.appName : null}
        label={typeof item.label === 'string' ? item.label : null}
        options={Array.isArray(item.options) ? item.options as Array<{ decision: string; label?: string }> : undefined}
        questions={Array.isArray(item.questions)
          ? (item.questions as Array<{
              id: string
              question: string
              header?: string
              options?: Array<{ label?: string; value?: string }>
            }>)
          : undefined}
        busy={responding}
        onRespond={onRespond}
      />
    )
  }

  if (type === 'error') {
    const failure = item.failure && typeof item.failure === 'object' ? item.failure as Record<string, unknown> : null
    const message = typeof failure?.message === 'string' ? failure.message : t('t3Session.items.errorFallback')
    return (
      <div role="alert" className="rounded-xl border border-[color:var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[color:var(--danger-text)]">
        {message}
      </div>
    )
  }

  if (type === 'system_notice' || type === 'run_interrupt_request' || type === 'run_interrupt_result') {
    const message = typeof item.message === 'string' ? item.message : ''
    return message ? <p className="text-xs text-[color:var(--tx2)]">{message}</p> : null
  }

  if (type === 'compaction' || type === 'handoff') {
    const summary = typeof item.summary === 'string' ? item.summary : ''
    if (!summary) return null
    return (
      <details className="rounded-xl border border-[color:var(--sep)] bg-[var(--panel)] px-3 py-2 text-xs text-[color:var(--tx2)]">
        <summary className="cursor-pointer select-none font-medium">{t('t3Session.items.compaction')}</summary>
        <div className="mt-2"><Markdown text={summary} /></div>
      </details>
    )
  }

  if (type === 'checkpoint') {
    const files = Array.isArray(item.files) ? item.files.length : 0
    return (
      <div className="flex items-center gap-2 py-1 text-[11px] text-[color:var(--tx3)]">
        <span className="h-px flex-1 bg-[var(--panel-soft)]" />
        <span>{files > 0 ? t('t3Session.items.checkpointFiles', { count: files }) : t('t3Session.items.checkpoint')}</span>
        <span className="h-px flex-1 bg-[var(--panel-soft)]" />
      </div>
    )
  }

  return null
}
