import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import type { z } from 'zod'
import { PayrollDetailInboxSchema, type PayrollDetailDecisionSchema } from '@nessie/schemas/finance-payroll-records'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { payrollApi, payrollError, personPath } from '../../../../facades/finance-payroll/api'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Textarea } from '../../../shared/FormControls'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { Section } from '../../../shared/PageBody'
import { DetailRequestTable } from '../employee/PayrollDetailRequests'
import { button, type Employee, Field, type PayrollSession, primary } from './shared'

const inboxApi = payrollApi + '/detail-requests'
type Row = z.infer<typeof PayrollDetailInboxSchema>['requests'][number]
type Decision = z.infer<typeof PayrollDetailDecisionSchema>['decision']

function RequestReview({ row, canUse, refresh }: { row: Row; canUse: () => boolean; refresh: () => void }) {
  const { t } = useTranslation('financePayroll')
  const api = useApiClient()
  const open = useOpenRoute()
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (row.decision) return null
  const decide = async (decision: Decision) => {
    if (!canUse() || busy) return
    setBusy(true)
    setError('')
    try {
      await api.post(inboxApi + '/' + row.employeeId + '/' + row.id, decision === 'declined' ? { decision, reason: reason.trim() } : { decision })
      refresh()
    } catch (failure) {
      const message = payrollError(failure)
      if (['changed', 'notFound', 'denied'].includes(message)) refresh()
      else setError(message)
    } finally { setBusy(false) }
  }
  return <div className="grid justify-items-start gap-2">
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy} onClick={() => {
        if (!canUse()) return
        const tab = row.category === 'tax' ? '?tab=tax' : '?tab=contract'
        void open(personPath(row.employeeId) + tab + (row.category === 'other' ? '&change=terms' : ''))
      }}>{t(row.category === 'tax' ? 'details.reviewTax' : 'details.reviewTerms')}</button>
      <button className={button} disabled={busy} onClick={() => { void decide('resolved') }}>{t('details.resolve')}</button>
      <button className={button} disabled={busy} onClick={() => setDeclining(true)}>{t('details.decline')}</button>
    </div>
    {declining && <form className="grid gap-2" onSubmit={event => {
      event.preventDefault()
      if (reason.trim()) void decide('declined')
    }}>
      <Field label={t('details.reason')}>
        <Textarea value={reason} disabled={busy} required maxLength={500}
          onChange={event => setReason(event.currentTarget.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button disabled={!reason.trim() || busy} className={primary}>{t('details.decline')}</button>
        <button type="button" disabled={busy} className={button} onClick={() => setDeclining(false)}>{t('cancel')}</button>
      </div>
    </form>}
    {error && <p role="alert">{t(error)}</p>}
  </div>
}

export function StaffPayrollDetails({ session, person, embedded = false }: {
  session: PayrollSession; person?: Employee; embedded?: boolean
}) {
  const { t } = useTranslation('financePayroll')
  const api = useApiClient()
  const open = useOpenRoute()
  const scope = useFinancePageAdmission()
  const [page, setPage] = useState(1)
  const employeeId = person?.id
  const enabled = session.home.allowedCommands.includes('terms')
  const query = useFinancePageRead(['payrollDetailInbox', employeeId, page], async () => {
    const search = new URLSearchParams({ page: String(page), ...(employeeId && { employeeId }) })
    const result = await api.get(inboxApi + '?' + search, PayrollDetailInboxSchema)
    if (result.organizationId !== scope.organizationId || result.teamId !== scope.teamId) throw new Error('scope')
    return result
  }, enabled)
  if (!enabled) return null
  if (query.isError && (embedded || payrollError(query.error) === 'denied')) return null
  if (query.isError) return <Section title={t('details.requests')}>
    <div role="alert"><p>{t(payrollError(query.error))}</p>
      <button className={button} onClick={query.refetch}>{t('retry')}</button>
    </div>
  </Section>
  if (!query.data || !query.data.requests.length && page === 1) return null
  const content = <>
    <DetailRequestTable rows={query.data.requests}
      person={person ? undefined : row => row.employeeNumber}
      onRowClick={person ? undefined : row => {
        if (query.canUse()) void open(personPath(row.employeeId) + '?tab=contract')
      }}
      review={person && query.data.requests.some(row => !row.decision) ? row => <RequestReview row={row}
        canUse={() => session.canUse() && query.canUse()} refresh={query.refetch} /> : undefined} />
    {(page > 1 || query.data.more) && <PaginationFooter label="" positionLabel={String(page)} page={page - 1}
      pageCount={page + Number(query.data.more)} canPrevious={page > 1} canNext={query.data.more} pageSize={25}
      showPageSize={false} onPageSizeChange={() => undefined} onPageChange={next => setPage(next + 1)} />}
  </>
  if (embedded) return content
  return <Section title={t('details.requests')} description={person && query.data.requests.some(row => !row.decision)
    ? t('details.reviewHelp') : undefined}>{content}</Section>
}
