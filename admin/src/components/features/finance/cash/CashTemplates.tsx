import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashErrorKey, useCashPage } from '../../../../facades/finance-cash/api'
import { cashAreaLabel, cashPagePath, cashRecordPath, cashWorkspaceModel } from '../../../../facades/finance-cash/presentation'
import { cashTemplateDetail } from '../../../../facades/finance-cash/template-presentation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Input } from '../../../shared/FormControls'
import { FinanceDataTable } from '../FinanceDataTable'
import { CashFacts } from './CashFacts'
import { CashForm } from './CashForm'
import { Icon } from '../../../primitives/icons'

type Action = 'createTemplate' | 'editTemplate' | 'archiveTemplate' | 'use'
type Editor = { action: Action; row?: FinanceCashRow; useAction?: 'entry' | 'transfer' }

export function CashTemplates({ recordId }: { recordId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const open = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const requestedPage = Number(params.get('page') ?? 1)
  const page = Number.isSafeInteger(requestedPage) && requestedPage >= 1 && requestedPage <= 1000000 ? requestedPage : 1
  const search = recordId ? '' : (params.get('search') ?? '').slice(0, 160)
  const valid = !recordId || z.string().uuid().safeParse(recordId).success
  const query = useCashPage('templates', page, search, recordId ? { templateId: recordId.toLowerCase() } : {}, valid)
  const [editor, setEditor] = useState<Editor | null>(null)
  const data = query.data
  const row = recordId ? data?.rows[0] : undefined
  const detail = row && cashTemplateDetail(row, Boolean(data?.write), i18n.language, t)
  const model = data && !recordId ? cashWorkspaceModel(data, i18n.language, t) : null
  const title = row?.title ?? cashAreaLabel('templates', t)
  const allowed = () => query.canUse() && data?.write === true
  const options = detail?.actions ?? model?.actions ?? []
  const pageCount = Math.ceil((data?.total ?? 0) / FINANCE_CASH_PAGE_SIZE)
  const close = () => setEditor(null)
  const update = (criteria: { search?: string; page?: string }) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const key of ['search', 'page'] as const) {
      if (criteria[key]) next.set(key, criteria[key])
      else next.delete(key)
    }
    return next
  }, { replace: true })
  // The server has confirmed the change; the next page authorises its own read.
  const save = (id: string) => {
    close()
    query.refetch()
    if (editor?.action === 'use') { void open(cashRecordPath('transactions', id)); return }
    if (editor?.action === 'createTemplate') { void open(cashRecordPath('templates', id)); return }
    if (editor?.action === 'archiveTemplate') void open(cashPagePath('templates'))
  }
  return <div className="flex h-full min-h-0 min-w-0 flex-col" data-nessie-private data-finance-live="cash-templates">
    <FinanceFilterHeader count={Number(Boolean(search))} onClear={() => update({})}
      filters={!recordId && !editor ? <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')}
        maxLength={160} value={search}
        onChange={event => update(event.target.value ? { search: event.target.value } : {})} /> : null}
      title={title} leading={<Icon name="credits" size="lg" />}
      flowOwnsBack={Boolean(editor)} wrapTitle onBack={() => {
        if (editor) close()
        else void open(recordId ? cashPagePath('templates') : cashPagePath('transactions'))
      }}
      actions={editor ? [] : options.map((option, index) => ({
        id: option.id, label: option.label, priority: 100 - index, primary: index === 0,
        onSelect: () => {
          if (allowed()) setEditor({ action: option.id as Action, row, useAction: detail?.useAction })
        },
      }))} />
    <PageBody>
      {editor && !query.isError ? <CashForm key={editor.action}
        action={editor.action === 'use' ? editor.useAction ?? 'entry' : editor.action}
        selection={editor.action === 'use' ? undefined : editor.row}
        template={editor.action === 'use' ? editor.row : undefined}
        preferredCurrency={data?.preferredCurrency ?? null} visible={allowed()} canUse={allowed}
        onCancel={close} onSaved={save} onConflict={query.refetch} /> : null}
      {!valid ? <p role="alert">{t('cash.recordMissing')}</p> : query.isError
        ? <div className="grid justify-items-start gap-2">
          <p role="alert">{t('cash.' + cashErrorKey(query.error))}</p>
          <button type="button" className="admin-button admin-button-secondary" onClick={query.refetch}>{t('cash.retry')}</button>
        </div> : !data ? <p role="status">{t('cash.loading')}</p>
          : editor ? (allowed() ? null : <p role="alert">{t('cash.denied')}</p>)
            : detail ? <><CashFacts model={detail.facts} />{detail.status ? <p role="status">{detail.status}</p> : null}</>
              : model ? <FinanceDataTable model={{ ...model.table, emptyLabel: t(search ? 'cash.empty' : 'cash.template.empty') }}
                  onOpen={id => { if (query.canUse()) void open(cashRecordPath('templates', id)) }} /> : null}
    </PageBody>
    {!editor && !recordId && pageCount > 1 ? <PageFooter><PaginationFooter page={page - 1}
      pageSize={FINANCE_CASH_PAGE_SIZE} pageCount={pageCount} label="" showPageSize={false}
      canNext={page < pageCount} canPrevious={page > 1} onPageSizeChange={() => undefined}
      onPageChange={n => update({ search, page: String(n + 1) })} /></PageFooter> : null}
  </div>
}
