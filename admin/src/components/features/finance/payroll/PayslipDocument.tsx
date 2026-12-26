import { useState } from 'react'
import { payrollPayslipFileName, type PayrollPayslipView } from '@nessie/schemas/finance-payroll-records'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { useFinanceBookPath } from '../../../../facades/finance-entities/book-scope'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { Money, PayrollPage, useDateLabel, usePayrollCopy } from './shared'

export function PayslipDocument({ view, back, downloadPath, canUse }: {
  view: PayrollPayslipView; back: string; downloadPath?: string; canUse: () => boolean
}) {
  const { t, i18n } = usePayrollCopy()
  const date = useDateLabel()
  const token = useOptionalAuthSession()?.token
  const bookPath = useFinanceBookPath()
  const [download, setDownload] = useState<'idle' | 'pending' | 'failed'>('idle')
  const save = async () => {
    if (!downloadPath || !token || !canUse() || download === 'pending') return
    setDownload('pending')
    try {
      await downloadAuthedPath(bookPath(downloadPath), payrollPayslipFileName(view), token)
      setDownload('idle')
    } catch { setDownload('failed') }
  }
  const month = new Intl.DateTimeFormat(i18n.language, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const title = t(view.adjustment ? 'correction' : 'payslip') + ' · ' + month.format(new Date(view.endOn))
  const source = { calculated: 'calculated', provider_import: 'payslipFromProvider', staff_entered: 'entered' } as const
  return <PayrollPage title={title} back={back} actions={downloadPath ? [{ id: 'download', label: t('download'),
    disabled: download === 'pending', priority: 1, onSelect: () => { void save() } }] : []}>
    <div className="grid max-w-2xl gap-5">
      <div className="grid gap-1">
        <h2 className="text-sm font-medium">{t('net')}</h2>
        <p className="text-4xl font-semibold"><Money amount={view.net} currency={view.currency} /></p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        {view.employer && <div><dt>{t('employer')}</dt><dd>{view.employer}</dd></div>}
        {view.workerName && <div><dt>{t('payslipWorkerName')}</dt><dd>{view.workerName}</dd></div>}
        <div><dt>{t('payNumber')}</dt><dd>{view.employeeNumber}</dd></div>
        <div><dt>{t('jobTitle')}</dt><dd>{view.jobTitle}</dd></div>
        <div><dt>{t('period')}</dt><dd>{date(view.startOn)} – {date(view.endOn)}</dd></div>
        <div><dt>{t('payOn')}</dt><dd>{date(view.payOn)}</dd></div>
        <div><dt>{t('gross')}</dt><dd><Money amount={view.gross} currency={view.currency} /></dd></div>
      </dl>
      {(['earning', 'deduction', 'employerLiability'] as const).map(kind => {
        const rows = view.lines.map((line, index) => ({ ...line, index })).filter(line => line.kind === kind)
        return rows.length ? <Section key={kind} title={t(kind)}>
          <DataTable stackBelowSm viewportClassName="finance-table" expandable={false} label={t(kind)} rows={rows} rowKey={row => String(row.index)}
            columns={[{ key: 'item', header: t('item'), render: row => row.label },
              { key: 'amount', header: t('amount'), align: 'right',
                render: row => <Money amount={row.amount} currency={view.currency} /> }]} />
        </Section> : null
      })}
      <p className="text-sm text-[color:var(--tx2)]">{t(source[view.basis])}</p>
      {download === 'failed' && <p role="alert">{t('downloadFailed')}</p>}
    </div>
  </PayrollPage>
}
