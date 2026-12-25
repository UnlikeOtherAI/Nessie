import { ApiClientError } from '@nessie/client-core'
import { useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PayrollTimePageSchema, type TimeCommand, type TimePage } from '@nessie/schemas/finance-payroll-time'
import { PayrollReceiptSchema } from '@nessie/schemas/finance-payroll-records'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { submitFinanceOperation } from '../../../../facades/finance-cash/api'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageBody } from '../../../shared/PageBody'
import { DataTable } from '../../../shared/DataTable'
import { DayEditor, button } from './DayEditor'

const path = '/finance/live/payroll/time'
type Person = TimePage['people'][number]
const sum = (v: string[]) => v.reduce((prev, current) => prev + Math.round(Number(current) * 100), 0) / 100
const state = (person: Person) => {
  if (!person.days.length) return 'empty'
  if (person.days.some((day) => day.state === 'entered')) return 'entered'
  return person.days.some((day) => day.state === 'confirmed') ? 'confirmed' : 'approved'
}
export function useTime(own: boolean, params: URLSearchParams, enabled = true) {
  const api = useApiClient(),
    admission = useFinancePageAdmission()
  const endpoint = own ? '/api/v1/finance/me/time' : '/api/v1/finance/payroll/time'
  const filters = new URLSearchParams()
  for (const key of ['period', 'person', 'department'])
    if (params.has(key)) filters.set(key, params.get(key)!)
  const query = useFinancePageRead(
    ['payroll-time', endpoint, filters.toString()],
    async () => {
      const page = PayrollTimePageSchema.parse(await api.get(endpoint + '?' + filters.toString()))
      if (
        page.organizationId !== admission.organizationId ||
        page.teamId !== admission.teamId ||
        page.own !== own ||
        (filters.has('period') && filters.get('period') !== page.period?.id) ||
        (filters.has('person') && page.people.some((p) => p.id !== filters.get('person')))
      )
        throw new Error('Payroll scope mismatch')
      return page
    },
    enabled,
    'keep-current',
    own ? 'employee' : 'books',
  )
  return {
    query,
    submit: (command: TimeCommand) =>
      submitFinanceOperation(api, endpoint, 'time', command, query.canUse, (result) =>
        PayrollReceiptSchema.parse(result),
      ),
  }
}
export function PayrollTimeDoorway({ employeeId, periodId }: { employeeId?: string; periodId?: string }) {
  const { t } = useTranslation('payrollTime'),
    open = useOpenRoute(),
    params = new URLSearchParams()
  if (employeeId) params.set('person', employeeId)
  if (periodId) params.set('period', periodId)
  const { query } = useTime(false, params)
  if (
    !query.data ||
    !query.canUse() ||
    ((employeeId || periodId) && !query.data.people.length)
  )
    return null
  return (
    <button className={button} type="button" onClick={() => void open(path + '?' + params.toString())}>
      {t(employeeId ? 'contractTime' : 'title')}
    </button>
  )
}
export function PayrollTimePage({ own = false }: { own?: boolean }) {
  const { identity } = useFinancePageAdmission(),
    { search } = useLocation()
  return <TimeContent own={own} key={identity + search} />
}
function TimeContent({ own }: { own: boolean }) {
  const { t, i18n } = useTranslation('payrollTime'),
    open = useOpenRoute(),
    location = useLocation()
  const params = new URLSearchParams(location.search),
    { query, submit } = useTime(own, params)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<'error' | 'departmentChange' | null>(null),
    writing = useRef(false)
  const page = query.data,
    period = page?.period
  const move = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    void open(location.pathname + '?' + next.toString())
  }
  const send = async (command: TimeCommand) => {
    if (writing.current || !query.canUse()) return
    writing.current = true
    setBusy(true)
    setError(null)
    try {
      await submit(command)
      query.refetch()
    } catch (failure) {
      setError(failure instanceof ApiClientError && failure.code === 'FINANCE_PAYROLL_TIME_DEPARTMENT_CHANGE'
        ? 'departmentChange' : 'error')
    } finally {
      setBusy(false)
      writing.current = false
    }
  }
  const person =
    page?.people.find((p) => p.id === params.get('person')) ??
    (own && page?.people.length === 1 ? page.people[0] : undefined)
  const date = (d: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(d))
  const range = (p: { startOn: string; endOn: string }) => date(p.startOn) + ' – ' + date(p.endOn)
  const content =
    !page || !query.canUse() ? (
      <p role="status">{query.isError ? t('unavailable') : t('loading')}</p>
    ) : (
      <>
        {!period ? (
          <p>{t('noPeriod')}</p>
        ) : (
          <div className="grid gap-4">
            <label className="grid gap-1">
              {t('period')}
              <select
                className="admin-input min-h-11"
                value={period.id}
                onChange={(e) => move({ period: e.target.value, person: null })}
              >
                {page.periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {range(p)}
                  </option>
                ))}
              </select>
            </label>
            {period.locked && (
              <p>
                {t('locked', { period: range(period) })}
                {!own && (
                  <button
                    className={button}
                    onClick={() => void open('/finance/live/payroll/runs/' + period.id)}
                  >
                    {t('openRun')}
                  </button>
                )}
              </p>
            )}
            {person ? (
              <>
                <DataTable stackBelowSm viewportClassName="finance-table"
                  label={person.number}
                  expandable={false}
                  rowKey={(d) => d.date}
                  rows={person.days}
                  columns={[
                    { key: 'date', header: t('date'), render: (d) => date(d.date) },
                    { key: 'normal', header: t('normal'), render: (d) => d.hours.normalHours },
                    {
                      key: 'extra',
                      header: t('extra'),
                      render: (d) => d.hours.extraHours.map((h) => h.kind + ' ' + h.hours).join(', '),
                    },
                    {
                      key: 'leave',
                      header: t('days'),
                      render: (d) =>
                        d.leave
                          ? [t(d.leave.effect), d.leave.days, d.leave.reason].filter(Boolean).join(' · ')
                          : '—',
                    },
                    {
                      key: 'state',
                      header: t('state'),
                      render: (d) => t(d.state) + ' · ' + date(d.changedAt),
                    },
                  ]}
                  empty={<p>{t('empty')}</p>}
                />
                {!period.locked && (own || page.manager) && (
                  <DayEditor page={page} person={person} send={send} busy={busy} />
                )}
                {!period.locked &&
                  (own || page.manager) &&
                  person.days.some((d) => (own ? d.state === 'entered' : d.state !== 'approved')) && (
                    <div>
                      <button
                        className="admin-button admin-button-primary min-h-11"
                        disabled={busy}
                        onClick={() =>
                          void send({
                            action: own ? 'confirm' : 'prepare',
                            employeeId: person.id,
                            periodId: period.id,
                            version: period.version,
                          })
                        }
                      >
                        {t(own ? 'confirm' : 'approve')}
                      </button>
                    </div>
                  )}
                {!own && (
                  <div>
                    <button
                      className={button}
                      onClick={() => void open('/finance/live/payroll/people/' + person.id + '?tab=contract')}
                    >
                      {t('terms')}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <DataTable stackBelowSm viewportClassName="finance-table"
                label={t('title')}
                expandable={false}
                rows={page.people}
                rowKey={(p) => p.id}
                onRowClick={(p) => move({ period: period.id, person: p.id })}
                rowActionLabel={(p) => p.number}
                columns={[
                  { key: 'person', header: t('person'), render: (p) => p.number },
                  {
                    key: 'normal',
                    header: t('normal'),
                    render: (p) => sum(p.days.map((d) => d.hours.normalHours)),
                  },
                  ...[
                    ...new Set(
                      page.people.flatMap((p) =>
                        p.terms.flatMap((term) => term.rates?.extra.map((r) => r.kind) ?? []),
                      ),
                    ),
                  ].map((kind) => ({
                    key: 'extra-' + kind,
                    header: kind,
                    render: (p: Person) =>
                      sum(
                        p.days.flatMap((d) =>
                          d.hours.extraHours.filter((h) => h.kind === kind).map((h) => h.hours),
                        ),
                      ),
                  })),
                  ...(['paid', 'unpaid'] as const).map((effect) => ({
                    key: effect,
                    header: t(effect),
                    render: (p: Person) =>
                      sum(p.days.filter((d) => d.leave?.effect === effect).map((d) => d.leave!.days)),
                  })),
                  { key: 'state', header: t('state'), render: (p) => t(state(p)) },
                ]}
                empty={<p>{t('noPeople')}</p>}
              />
            )}
            {error && (
              <p role="alert">
                {t(error)}{' '}
                <button className={button} onClick={() => query.refetch()}>
                  {t('refresh')}
                </button>
              </p>
            )}
          </div>
        )}
      </>
    )
  if (own) return content
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        title={person ? person.number : t('title')}
        onBack={() => (person ? move({ person: null }) : void open('/finance/live/payroll'))}
        actions={
          page?.manager && period && !period.locked
            ? [
                {
                  id: 'hours-import',
                  label: t('import'),
                  priority: 1,
                  kind: 'link',
                  href: '/finance/live/payroll/runs/' + period.id + '/import?kind=hours',
                },
              ]
            : []
        }
      />
      <PageBody>{content}</PageBody>
    </div>
  )
}
