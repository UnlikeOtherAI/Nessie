import { useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableDetailResponse, TableQuery, TableQueryResult } from '@nessie/schemas'
import { ContextMenu } from '../../../../overlays/ContextMenu'
import type { ContextMenuAnchor } from '../../../../overlays/useContextMenu'
import { Icon } from '../../../../primitives/icons'
import { Input } from '../../../../shared/FormControls'
import { tableRefusalMessage } from '../../api'
import type { TableExportRowsTarget } from '../../page/slot-props'
import type { TableQueryState } from '../../useTableQueryState'
import { queryText } from '../code-problems'
import { queryFields, readerLocale } from '../fields'
import { answerLine, readBack } from '../sentence'
import { useOtherTables } from '../useOtherTables'
import { CodeEditor } from './CodeEditor'
import { QueryBuilder } from './QueryBuilder'
import { ReadBack } from './ReadBack'
import { useAskPanel } from './useAskPanel'

/** A count's answer is the number of rows it counted; any other answer leaves the count unsaid. */
const answeredCount = (ran: TableQuery, data: TableQueryResult | undefined): number | null => {
  if (ran.mode !== 'aggregate' || data?.mode !== 'aggregate') return null
  const metric = ran.metrics[0]
  const value = metric?.op === 'count' ? data.groups[0]?.[metric.id] : null
  return typeof value === 'number' ? value : null
}

type AskPanelProps = {
  detail: TableDetailResponse
  state: TableQueryState
  onClose: () => void
  /** Export these rows, beside an answer given here. */
  onExportRows?: (target: TableExportRowsTarget) => void
  /** After Show these rows put an answer's rows on the grid: a phone closes its sheet so they can be seen. */
  onShowRows?: () => void
}

const ChangeIt = ({ compact = false, onPress }: { compact?: boolean; onPress: () => void }) => {
  const { t } = useTranslation('tablesQuery')
  return (
    <button className={`admin-button admin-button-secondary${compact ? ' admin-button-compact' : ''}`}
      data-testid="ask-change" onClick={onPress} type="button">
      {t('ask.changeIt')}
    </button>
  )
}

/**
 * Ask a question: the box and Ask, what the model made of it read back in one
 * sentence with Run and Change it, the answer a count or a total leaves here,
 * and the builder and the code editor behind them. The grid, the Filter count
 * and the row count stay as they are until Run. After Run the read-back and
 * Run give way to what ran: the answer, or "Showing the rows where …".
 * docs/plans/2026-11-17-team-databases/interface.md → "4. Ask a question"
 */
export const AskPanel = ({ detail, onClose, onExportRows, onShowRows, state }: AskPanelProps) => {
  const { t } = useTranslation('tablesQuery')
  const { t: transfer } = useTranslation('tablesTransfer')
  const ask = useAskPanel(detail, state)
  const fields = useMemo(() => queryFields(detail.columns), [detail.columns])
  const otherTables = useOtherTables(detail.table.id)
  const locale = readerLocale()
  const context = { fields, otherTables, locale }
  const moreRef = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<ContextMenuAnchor | null>(null)
  const [codeText, setCodeText] = useState('')

  const openCode = () => {
    setCodeText(queryText(ask.plan?.query ?? state.query))
    ask.setCode(true)
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    ask.ask()
  }
  const answered = ask.ran && ask.answer.data?.mode === 'aggregate' ? answerLine(ask.ran, ask.answer.data, context)
    : null

  return (
    <section aria-labelledby="table-ask-title" className="grid gap-3" data-testid="ask-panel">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-[color:var(--tx)]" id="table-ask-title">
          {t('ask.title')}
        </h2>
        <button aria-label={t('ask.more')} className="inline-flex h-11 w-11 items-center justify-center
          rounded-[var(--radius-sm)] text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)] sm:h-8 sm:w-8"
          onClick={() => setMenu({ kind: 'element', ref: moreRef })} ref={moreRef} type="button">
          <Icon name="ellipsis" size="sm" />
        </button>
        <button aria-label={t('ask.close')} className="inline-flex h-11 w-11 items-center justify-center
          rounded-[var(--radius-sm)] text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)] sm:h-8 sm:w-8"
          onClick={onClose} type="button">
          <Icon name="x" size="sm" />
        </button>
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={submit}>
        <Input aria-label={t('ask.question')} autoComplete="off" className="min-w-0 flex-1 basis-64" maxLength={2_000}
          onChange={(event) => ask.setText(event.target.value)} placeholder={t('ask.placeholder')}
          readOnly={ask.asking} value={ask.asking ? t('ask.working') : ask.text} />
        <button aria-busy={ask.asking} className="admin-button admin-button-primary" data-testid="ask-submit"
          disabled={ask.asking || ask.text.trim() === ''} type="submit">
          {t('ask.ask')}
        </button>
        <button className="min-h-11 px-2 text-sm text-[color:var(--lnk)] hover:underline sm:min-h-8"
          onClick={ask.buildByHand} type="button">
          {t('ask.buildByHand')}
        </button>
      </form>
      {ask.phase === 'cannot' && ask.reason ? (
        <p className="text-sm text-[color:var(--tx)]" data-testid="ask-cannot" role="status">{ask.reason}</p>
      ) : null}
      {ask.phase === 'unavailable' ? (
        <p className="text-sm text-[color:var(--tx)]" data-testid="ask-unavailable" role="status">
          {t('ask.unavailable')}
        </p>
      ) : null}
      {ask.phase === 'failed' && ask.reason ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{ask.reason}</p>
      ) : null}
      {ask.plan && ask.phase !== 'working' && !ask.ran && !ask.shown ? (
        <div className="grid gap-2" aria-live="polite">
          <ReadBack parts={readBack(ask.plan.query, context)} testId="ask-read-back" />
          {ask.builder ? null : (
            <div className="flex flex-wrap gap-2">
              <button className="admin-button admin-button-primary" data-testid="ask-run" onClick={ask.run}
                type="button">
                {t('ask.run')}
              </button>
              <ChangeIt onPress={ask.changeIt} />
            </div>
          )}
        </div>
      ) : null}
      {ask.shown ? (
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          <ReadBack parts={readBack(ask.shown, context, 'shown')} testId="ask-shown" />
          <ChangeIt compact onPress={ask.changeIt} />
        </div>
      ) : null}
      {answered && ask.ran ? (
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          <ReadBack parts={answered} testId="ask-answer" />
          <ChangeIt compact onPress={ask.changeIt} />
          {onExportRows ? (
            <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => ask.ran
              && onExportRows({ kind: 'query', query: ask.ran, count: answeredCount(ask.ran, ask.answer.data) })}
            type="button">
              {transfer('export.theseRows')}
            </button>
          ) : null}
          <button className="admin-button admin-button-secondary admin-button-compact" data-testid="ask-show-rows"
            onClick={() => { ask.showRows(); onShowRows?.() }} type="button">
            {t('ask.showRows')}
          </button>
        </div>
      ) : null}
      {ask.ran && ask.answer.isError ? (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">{tableRefusalMessage(ask.answer.error)}</p>
      ) : null}
      {ask.builder ? (
        <QueryBuilder ask={ask} fields={fields} locale={locale} onEditCode={openCode} tableId={detail.table.id} />
      ) : null}
      {ask.code ? (
        <CodeEditor context={{ ...context, tableKey: detail.table.key }} initial={codeText} key={codeText}
          onApply={ask.applyCode} onClose={() => ask.setCode(false)} />
      ) : null}
      <ContextMenu
        anchor={menu}
        items={[{ iconName: 'code', id: 'code', kind: 'item', label: t('ask.editCode'), onSelect: openCode }]}
        label={t('ask.more')}
        onClose={() => setMenu(null)}
        returnFocusRef={moreRef}
      />
    </section>
  )
}
