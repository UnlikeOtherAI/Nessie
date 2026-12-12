import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { receiptSchema, sourceSchema } from '@nessie/schemas/payroll-import'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Notice } from '../../../primitives/Notice'
import { Row, RowList } from '../../../shared/RowList'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../../../lib/team-content-context'

export function importPath(runId?: string) {
  return runId ? '/finance/live/payroll/runs/' + runId + '/import' : '/finance/live/payroll/people/import'
}
type Props = { runId?: string; selected?: string; hours?: boolean }
export function PayrollImportHistory(props: Props) {
  const { identity } = useFinancePageAdmission()
  return <History key={[identity, props.runId, props.selected, props.hours].join('/')} {...props} />
}
function History({ runId, selected, hours }: Props) {
  const { t, i18n } = useTranslation('payrollImport')
  const api = useApiClient(), open = useOpenRoute()
  const [busy, setBusy] = useState(false), [error, setError] = useState(false)
  const target = (hours ? 'hours-' : '') + (runId ?? 'people'), path = '/api/v1/finance/payroll/imports/' + target
  const read = useFinancePageRead(['payroll-imports', target], async () =>
    receiptSchema.array().parse(await api.get(path + '/history')), true)
  const records = read.canUse() ? read.data : undefined
  const receipt = records?.find(row => row.id === selected)
  const action = async (id: string, undo: boolean) => {
    if (!read.canUse() || busy || (undo && !receipt?.canUndo)) return
    setBusy(true); setError(false)
    try {
      const context = readTeamContentContext()
      if (undo) {
        await runInAdmittedTeamContent(context, () => api.post(path + '/undo', { id, key: crypto.randomUUID() }))
        read.refetch()
      } else {
        const result = await runInAdmittedTeamContent(context, () => api.get(path + '/history?id=' + encodeURIComponent(id)))
        if (!read.canUse()) return
        const { source } = z.object({ source: sourceSchema }).parse(result)
        const bytes = Uint8Array.from(atob(source.bytes), value => value.charCodeAt(0))
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
        const link = document.createElement('a')
        link.download = source.name; link.href = url; link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch { setError(true); read.refetch() } finally { setBusy(false) }
  }
  const reason = (r: z.infer<typeof receiptSchema>) => r.undone ? t('undone') : r.undoBlocked ? t(r.undoBlocked) : null
  return <div data-nessie-private className="grid min-w-0 gap-3">
    {(error || read.isError || (selected && records && !receipt)) && <Notice tone="warning" role="alert">{t('failure')}</Notice>}
    {read.isError && <button type="button" className="admin-button justify-self-start" onClick={read.refetch}>{t('reload')}</button>}
    {!records && !read.isError && <p role="status">{t('loadingHistory')}</p>}
    {records && !selected && (records.length ? <RowList label={t('history')}>
      {records.map(row => <Row key={row.id} title={row.name} wrapTitle
        subtitle={[new Date(row.date).toLocaleString(i18n.language), reason(row)].filter(Boolean).join(' · ')}
        onClick={() => { if (read.canUse()) void open(importPath(runId) + '?import=' + row.id + (hours ? '&kind=hours' : '')) }} />)}
    </RowList> : <p>{t('noHistory')}</p>)}
    {receipt && <>
      <p>{t('saved', { count: receipt.count, name: receipt.name })}</p>
      {reason(receipt) && <p role="status">{reason(receipt)}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="admin-button admin-button-secondary min-h-11"
          disabled={busy} onClick={() => void action(receipt.id, false)}>{t('source')}</button>
        {receipt.canUndo && !receipt.undone && <button type="button" className="admin-button admin-button-secondary min-h-11"
          disabled={busy} onClick={() => void action(receipt.id, true)}>{t('undo')}</button>}
      </div>
    </>}
  </div>
}
