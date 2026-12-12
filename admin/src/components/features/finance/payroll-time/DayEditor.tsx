import { FinanceInput } from '../FinanceDateInput'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TimeCommand, TimeLeave, TimePage } from '@nessie/schemas/finance-payroll-time'
type Person = TimePage['people'][number]
type Context = {
  person: Person
  page: TimePage
  send: (command: TimeCommand) => Promise<void>
  busy: boolean
}
export const button = 'admin-button admin-button-secondary min-h-11'
const input = 'admin-input min-h-11'
const field = 'grid gap-1 text-sm'
const row = 'flex flex-wrap items-end gap-3'

function RateEditor({ context, termId }: { context: Context; termId: string }) {
  const { t } = useTranslation('payrollTime')
  const { page, person, busy, send } = context
  const [normal, setNormal] = useState('')
  const [extra, setExtra] = useState<{ kind: string; rate: string }[]>([])
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void send({
          action: 'rates',
          termId,
          employeeId: person.id,
          periodId: page.period!.id,
          version: page.period!.version,
          rates: { normal, extra },
        })
      }}
    >
      <label className={field}>
        {t('rate', { currency: page.period!.currency })}
        <input
          type="number"
          className={input}
          required
          min="0"
          step="0.00000001"
          value={normal}
          onChange={(e) => setNormal(e.target.value)}
        />
      </label>
      {extra.map((item, i) => (
        <div className={row} key={i}>
          <label className={field}>
            {t('extraKind')}
            <input
              required
              maxLength={64}
              className={input}
              value={item.kind}
              onChange={(e) => setExtra(extra.map((r, n) => (n === i ? { ...r, kind: e.target.value } : r)))}
            />
          </label>
          <label className={field}>
            {t('rate', { currency: page.period!.currency })}
            <input
              required
              type="number"
              min="0"
              step="0.00000001"
              className={input}
              value={item.rate}
              onChange={(e) => setExtra(extra.map((r, n) => (n === i ? { ...r, rate: e.target.value } : r)))}
            />
          </label>
          <button className={button} type="button" onClick={() => setExtra(extra.filter((_, n) => n !== i))}>
            {t('remove')}
          </button>
        </div>
      ))}
      <div className={row}>
        <button
          type="button"
          disabled={extra.length >= 12}
          className={button}
          onClick={() => setExtra([...extra, { kind: '', rate: '' }])}
        >
          {t('addExtra')}
        </button>
        <button className={button} disabled={busy}>
          {t('saveRates')}
        </button>
      </div>
    </form>
  )
}

function DayFields({ context, date }: { context: Context; date: string }) {
  const { t } = useTranslation('payrollTime')
  const { page, person, busy, send } = context
  const term = person.terms.find((v) => v.effectiveOn <= date && (!v.until || date < v.until)),
    existing = person.days.find((v) => v.date === date)
  const [hours, setHours] = useState(existing?.hours.normalHours ?? '')
  const [extras, setExtras] = useState(new Map(existing?.hours.extraHours.map((h) => [h.kind, h.hours])))
  const [leave, setLeave] = useState<TimeLeave | null>(existing?.leave ?? null)
  if (!term) return <p>{t('noTerms')}</p>
  const period = page.period!
  return (
    <>
      {term.rates && (
        <dl className="grid gap-1 text-sm">
          <div><dt>{t('rate', { currency: period.currency })}</dt><dd>{term.rates.normal}</dd></div>
          {term.rates.extra.map(({ kind, rate }) => (
            <div key={kind}><dt>{kind}</dt><dd>{rate} {period.currency}</dd></div>
          ))}
        </dl>
      )}
      {page.manager && !term.rates && (
        <details>
          <summary className="cursor-pointer py-2">{t('setRates')}</summary>
          <RateEditor context={context} termId={term.id} />
        </details>
      )}
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          const target = {
            date,
            periodId: period.id,
            employeeId: person.id,
            version: period.version,
            hours: {
              normalHours: hours || '0',
              extraHours: [...extras]
                .filter(([, h]) => Number(h) > 0)
                .map(([kind, h]) => ({ kind, hours: h })),
            },
          }
          void send(page.own ? { ...target, action: 'hours' } : { ...target, action: 'day', leave })
        }}
      >
        {term.rates && (
          <div className={row}>
            <label className={field}>
              {t('normal')}
              <input
                className={input}
                type="number"
                min="0"
                max="24"
                step="0.01"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
            </label>
            {term.rates.extra.map((r) => (
              <label className={field} key={r.kind}>
                {r.kind}
                <input
                  className={input}
                  type="number"
                  min="0"
                  max="24"
                  step="0.01"
                  value={extras.get(r.kind) ?? ''}
                  onChange={(e) => setExtras(new Map(extras).set(r.kind, e.target.value))}
                />
              </label>
            ))}
          </div>
        )}
        {page.manager && (
          <label className={field}>
            {t('leave')}
            <select
              className={input}
              value={leave?.effect ?? ''}
              onChange={(e) => {
                const effect = e.target.value as 'paid' | 'unpaid' | ''
                setLeave(
                  effect
                    ? {
                        days: leave?.days ?? '1',
                        source: leave?.source ?? '',
                        reason: leave?.reason ?? null,
                        entitlementDays: leave?.entitlementDays ?? null,
                        effect,
                        amount: effect === 'paid' ? (leave?.amount ?? '') : '0',
                      }
                    : null,
                )
              }}
            >
              <option value="">{t('noLeave')}</option>
              <option value="paid">{t('paid')}</option>
              <option value="unpaid">{t('unpaid')}</option>
            </select>
          </label>
        )}
        {page.manager && leave && (
          <div className={row}>
            <label className={field}>
              {t('days')}
              <input
                className={input}
                type="number"
                min="0.01"
                step="0.01"
                max="1"
                required
                value={leave.days}
                onChange={(e) => setLeave({ ...leave, days: e.target.value })}
              />
            </label>
            {leave.effect === 'paid' && (
              <label className={field}>
                {t('amount', { currency: period.currency })}
                <input
                  className={input}
                  type="number"
                  min="0"
                  step="0.001"
                  required
                  value={leave.amount}
                  onChange={(e) => setLeave({ ...leave, amount: e.target.value })}
                />
              </label>
            )}
            <label className={field}>
              {t('source')}
              <input
                className={input}
                required
                maxLength={64}
                value={leave.source}
                onChange={(e) => setLeave({ ...leave, source: e.target.value })}
              />
            </label>
            <label className={field}>
              {t('entitlement')}
              <input
                className={input}
                type="number"
                min="0"
                max="9999.99"
                step="0.01"
                value={leave.entitlementDays ?? ''}
                onChange={(e) => setLeave({ ...leave, entitlementDays: e.target.value || null })}
              />
            </label>
            <label className={field}>
              {t('reason')}
              <input
                className={input}
                maxLength={64}
                value={leave.reason ?? ''}
                onChange={(e) => setLeave({ ...leave, reason: e.target.value || null })}
              />
            </label>
          </div>
        )}
        <div>
          {!term.rates && !leave && <p>{t(page.manager ? 'missingManagerRates' : 'missingRates')}</p>}
          <button className={button} disabled={busy || (!term.rates && (!page.manager || !leave))}>
            {t('saveDay')}
          </button>
        </div>
      </form>
    </>
  )
}

export function DayEditor(context: Context) {
  const { t } = useTranslation('payrollTime')
  const { page, person } = context,
    period = page.period!
  const [date, setDate] = useState(person.days.at(-1)?.date ?? period.startOn)
  return (
    <div className="grid gap-3">
      <label className={field}>
        {t('date')}
        <FinanceInput
          type="date"
          required
          value={date}
          min={period.startOn}
          max={period.endOn}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      {date >= period.startOn && date <= period.endOn && (
        <DayFields key={date + person.id} context={context} date={date} />
      )}
    </div>
  )
}
