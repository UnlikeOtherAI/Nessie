import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FINANCE_CASH_PAGE_SIZE } from '@nessie/schemas/finance-cash'
import { useCashPage } from '../../../../facades/finance-cash/api'
import { cashAreaLabel, cashEditorPath, cashPagePath, cashRecordPath, cashWorkspaceModel } from '../../../../facades/finance-cash/presentation'
import { cashTemplateDetail } from '../../../../facades/finance-cash/template-presentation'
import { useSearchParamPatch } from '../../../../hooks/useUrlParams'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Input } from '../../../shared/FormControls'
import { BankFeedback } from '../bank/BankFeedback'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFilterHeader } from '../FinanceFilterHeader'
import { FinanceInventoryScreen, FinancePagedFooter, parseFinancePage } from '../FinanceInventoryScreen'
import { CashFacts } from './CashFacts'
import { FinanceBusinessLine } from '../entities/FinanceBusinessLine'

export function CashTemplates({ recordId }: { recordId?: string }) {
  const { t, i18n } = useTranslation('finance')
  const location = useLocation()
  const open = useOpenRoute()
  const [params, patchParams] = useSearchParamPatch(['page'])
  const page = parseFinancePage(params.get('page'))
  const search = recordId ? '' : (params.get('search') ?? '').slice(0, 160)
  const valid = !recordId || z.string().uuid().safeParse(recordId).success
  const query = useCashPage('templates', page, search, recordId ? { templateId: recordId.toLowerCase() } : {}, valid)
  const data = query.data
  const row = recordId ? data?.rows[0] : undefined
  const detail = row && cashTemplateDetail(row, Boolean(data?.write), i18n.language, t)
  const model = data && !recordId ? cashWorkspaceModel(data, i18n.language, t) : null
  const allowed = () => query.canUse() && data?.write === true
  const options = detail?.actions ?? model?.actions ?? []
  return <FinanceInventoryScreen
    dataAttr={{ 'data-finance-live': 'cash-templates' }}
    header={<FinanceFilterHeader
      count={Number(Boolean(search))}
      onClear={() => patchParams({ search: null, page: null })}
      filters={!recordId ? <Input type="search" aria-label={t('cash.search')} placeholder={t('cash.search')}
        maxLength={160} value={search}
          onChange={event => patchParams({ search: event.target.value || null })} /> : null}
      title={row?.title ?? cashAreaLabel('templates', t)}
      leading={<Icon name="credits" size="lg" />} wrapTitle
      onBack={() => { void open(recordId ? cashPagePath('templates') : cashPagePath('transactions')) }}
      actions={options.map((option, index) => ({
        id: option.id, label: option.label, priority: 100 - index, primary: index === 0,
        icon: !recordId && index === 0 ? 'plus' : undefined,
        onSelect: () => {
          if (allowed()) void open(cashEditorPath(recordId ? cashRecordPath('templates', recordId) : cashPagePath('templates'),
            option.id, location.search))
        },
      }))}
    />}
    footer={!recordId && data ? <FinancePagedFooter hideWhenSingle page={page} pageSize={FINANCE_CASH_PAGE_SIZE}
      total={data.total} onPageChange={next => patchParams({ page: String(next) })} /> : undefined}
  >
    <FinanceBusinessLine />
    {location.state?.cashSaved && <Notice role="status" tone="success">{t('cash.saved')}</Notice>}
    {!valid ? <p role="alert">{t('cash.recordMissing')}</p>
      : !data || query.isError ? <BankFeedback error={query.error} retry={query.refetch} />
        : detail ? <><CashFacts model={detail.facts} />{detail.status ? <p role="status">{detail.status}</p> : null}</>
          : model ? <FinanceDataTable model={{ ...model.table, emptyLabel: t(search ? 'cash.empty' : 'cash.template.empty') }}
            onOpen={id => { if (query.canUse()) void open(cashRecordPath('templates', id)) }} /> : null}
  </FinanceInventoryScreen>
}
