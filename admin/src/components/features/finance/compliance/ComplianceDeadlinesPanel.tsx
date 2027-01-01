import { useState, type FormEvent } from 'react'
import { useMobileLayout } from '../../../../navigation/mobile-shell'
import { useTranslation } from 'react-i18next'
import type {
  CreateComplianceObligationInput,
  FinanceComplianceObligation,
  UpdateComplianceObligationInput,
} from '../../../../facades/finance-compliance/api'
import type { FinanceEntity } from '../../../../facades/finance-entities/api'
import { Button } from '../../../primitives/Button'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { CountryFlag } from '../../../shared/CountryFlag'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { RowList } from '../../../shared/RowList'
import { ComplianceRow } from './ComplianceRow'
import { AddDeadlineForm, parseReminderDays } from './AddDeadlineForm'

type ComplianceDeadlinesPanelProps = {
  busy: boolean
  entities: readonly FinanceEntity[]
  obligations: readonly FinanceComplianceObligation[]
  selectedEntityId: string
  onCreate: (input: CreateComplianceObligationInput, report: (message: string) => void) => Promise<boolean>
  onUpdate: (
    obligationId: string, input: UpdateComplianceObligationInput, report?: (message: string) => void,
  ) => Promise<boolean>
}

function countdownBadge(
  item: FinanceComplianceObligation,
  t: (key: string, opts?: Record<string, unknown>) => string,
): { label: string; tone: PillTone } {
  if (item.status === 'submitted') {
    const key = item.obligationCode === 'gb_vat_payment' ? 'compliance.vat.paid'
      : item.obligationCode === 'gb_vat_mtd' ? 'compliance.vat.recorded' : 'compliance.status.submitted'
    return { label: t(key), tone: 'success' }
  }
  if (item.status === 'dismissed') {
    const key = item.obligationCode === 'gb_vat_payment' ? 'compliance.vat.noPayment' : 'compliance.status.dismissed'
    return { label: t(key), tone: 'muted' }
  }
  if (item.daysRemaining < 0) {
    return {
      label: t('compliance.countdown.overdue', { count: Math.abs(item.daysRemaining) }),
      tone: 'danger',
    }
  }
  if (item.daysRemaining === 0) return { label: t('compliance.countdown.today'), tone: 'danger' }
  if (item.daysRemaining <= 14 || item.status === 'due_soon') {
    return { label: t('compliance.countdown.daysLeft', { count: item.daysRemaining }), tone: 'warning' }
  }
  return { label: t('compliance.countdown.daysLeft', { count: item.daysRemaining }), tone: 'info' }
}

function formatDialectLabel(item: FinanceComplianceObligation): string {
  const fmt = item.exportFormat.toUpperCase()
  if (!item.exportDialect) return fmt
  return item.exportDialect.toUpperCase().includes(fmt)
    ? item.exportDialect
    : `${item.exportDialect} ${fmt}`
}

export function ComplianceDeadlinesPanel({
  busy,
  entities,
  obligations,
  selectedEntityId,
  onCreate,
  onUpdate,
}: ComplianceDeadlinesPanelProps) {
  const mobile = useMobileLayout()
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [confirming, setConfirming] = useState<string>()
  const [showAdd, setShowAdd] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDueDate, setEditDueDate] = useState('')
  const [editReminders, setEditReminders] = useState('')
  const [editReason, setEditReason] = useState('')
  const [editError, setEditError] = useState<string | undefined>()

  const startEdit = (item: FinanceComplianceObligation) => {
    setEditingId(item.id)
    setEditDueDate(item.dueDate)
    setEditReminders(item.reminderDaysBefore.join(', '))
    setEditReason(item.adjustmentReason ?? '')
    setEditError(undefined)
  }

  const submitEdit = async (event: FormEvent<HTMLFormElement>, item: FinanceComplianceObligation) => {
    event.preventDefault()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(editDueDate)) {
      setEditError(t('compliance.validation.invalidDate'))
      return
    }
    const parsedDays = parseReminderDays(editReminders)
    if (!parsedDays) {
      setEditError(t('compliance.validation.invalidReminders'))
      return
    }
    setEditError(undefined)
    const ok = await onUpdate(item.id, {
      dueDate: editDueDate,
      reminderDaysBefore: parsedDays,
      adjustedBy: 'manual',
      adjustmentReason: editReason.trim() || null,
    }, setEditError)
    if (ok) setEditingId(null)
  }

  const sorted = [...obligations].sort((a, b) => a.dueDate.localeCompare(b.dueDate))

  return (
    <div className="grid min-w-0 gap-4" data-compliance-deadlines>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[color:var(--tx2)]">{t('compliance.deadlines.intro')}</p>
        {!showAdd && entities.length > 0 && (
          <Button disabled={busy} onClick={() => setShowAdd(true)} variant="secondary">
            {t('compliance.actions.addDeadline')}
          </Button>
        )}
      </div>

      {showAdd && (
        <AddDeadlineForm
          busy={busy}
          defaultEntityId={selectedEntityId}
          entities={entities}
          onCancel={() => setShowAdd(false)}
          onSubmit={async (input, report) => {
            const ok = await onCreate(input, report)
            if (ok) setShowAdd(false)
            return ok
          }}
        />
      )}

      {sorted.length === 0 ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">
          {t(mobile ? 'compliance.deadlines.emptyMobile' : 'compliance.deadlines.empty')}
        </p>
      ) : (
        <RowList label={t('compliance.tabs.deadlines')}>
          {sorted.map((item) => {
            const badge = countdownBadge(item, t)
            const isEditing = editingId === item.id
            const filing = item.obligationCode === 'gb_vat_mtd'
            const payment = item.obligationCode === 'gb_vat_payment'
            const record = async (gbVatPaymentPending?: boolean) => {
              const success = await onUpdate(item.id, { status: 'submitted',
                ...(gbVatPaymentPending === undefined ? {} : { gbVatPaymentPending }) })
              if (success) setConfirming(undefined)
            }
            const isClosed = item.status === 'submitted' || item.status === 'dismissed'
            const reminderText = item.reminderDaysBefore.length > 0
              ? item.reminderDaysBefore.map((d) => `${d}d`).join(', ')
              : t('compliance.deadlines.noReminders')
            const dateMeta = item.dueDate !== item.statutoryDueDate
              ? t('compliance.deadlines.adjustedFrom', {
                due: item.dueDate,
                statutory: item.statutoryDueDate,
                by: item.adjustedBy ? t(`compliance.adjustedBy.${item.adjustedBy}`) : '',
              })
              : t('compliance.deadlines.dueOn', { due: item.dueDate })
            return (
              <ComplianceRow
                key={item.id}
                data={{ 'data-compliance-obligation-id': item.id }}
                leading={<CountryFlag country={item.countryCode} />}
                subtitle={
                  <span>
                    {`${item.entityName} · ${item.authority} · ${dateMeta} · `}
                    {t('compliance.deadlines.remindersList', { days: reminderText })}
                    {item.adjustmentReason ? ` · ${item.adjustmentReason}` : ''}
                  </span>
                }
                title={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>{payment ? t('compliance.vat.payment') + ' · ' + (item.periodEnd ?? item.periodKey)
                      : filing && item.periodStart && item.periodEnd
                        ? t('compliance.vat.estimate') + ' · ' + item.periodStart + ' – ' + item.periodEnd
                        : item.title}</span>
                    <Pill radius="chip" size="sm" tone={badge.tone} uppercase={false}>
                      {badge.label}
                    </Pill>
                    {!payment && !filing && (
                      <Pill radius="chip" size="sm" tone="info" uppercase={false}>
                        {formatDialectLabel(item)}
                      </Pill>
                    )}
                    {item.adjustedBy && (
                      <Pill radius="chip" size="sm" tone="outline" uppercase={false}>
                        {t(`compliance.adjustedBy.${item.adjustedBy}`)}
                      </Pill>
                    )}
                  </span>
                }
                trailing={
                  <div className="flex flex-wrap items-center gap-2">
                    {filing && !isClosed && confirming === item.id && (
                      <div className="flex max-w-sm flex-wrap items-center gap-2">
                        <p className="text-sm">{t('compliance.vat.confirm')}</p>
                        <Button compact disabled={busy} onClick={() => { void record(true) }} variant="secondary">
                          {t('compliance.vat.pending')}
                        </Button>
                        <Button compact disabled={busy} onClick={() => { void record(false) }} variant="secondary">
                          {t('compliance.vat.noPayment')}
                        </Button>
                        <Button compact disabled={busy} onClick={() => setConfirming(undefined)} variant="secondary">
                          {common('cancel')}
                        </Button>
                      </div>
                    )}
                    {!isClosed && (!filing || confirming !== item.id) && (
                      <Button
                        compact
                        disabled={busy}
                        onClick={() => { if (filing) setConfirming(item.id); else void record() }}
                        variant="secondary"
                      >
                        {payment ? t('compliance.vat.markPaid') : t('compliance.actions.markSubmitted')}
                      </Button>
                    )}
                    {(item.status === 'submitted' || (payment && item.status === 'dismissed')) && (
                      <Button
                        compact
                        disabled={busy}
                        onClick={() => { void onUpdate(item.id, { status: 'upcoming' }) }}
                        variant="secondary"
                      >
                        {payment ? t('compliance.vat.reopen') : t('compliance.actions.markNotSubmitted')}
                      </Button>
                    )}
                    <Button
                      compact
                      disabled={busy}
                      onClick={() => (isEditing ? setEditingId(null) : startEdit(item))}
                      variant="secondary"
                    >
                      {t('compliance.actions.adjust')}
                    </Button>
                  </div>
                }
                wrapTitle
              >
                {isEditing && (
                  <form
                    className="mt-3 grid gap-3 border-t border-[color:var(--sep)] pt-3"
                    data-compliance-adjust-form={item.id}
                    noValidate
                    onSubmit={(event) => { void submitEdit(event, item) }}
                  >
                    <div className="finance-field-row">
                      <FormField className="finance-field" label={t('compliance.fields.dueDate')} required>
                        <Input
                          disabled={busy}
                          type="date"
                          value={editDueDate}
                          onChange={(e) => setEditDueDate(e.target.value)}
                        />
                      </FormField>
                      <FormField className="finance-field" label={t('compliance.fields.reminders')}>
                        <Input
                          disabled={busy}
                          value={editReminders}
                          onChange={(e) => setEditReminders(e.target.value)}
                        />
                      </FormField>
                      <FormField className="finance-field" label={t('compliance.fields.adjustmentReason')}>
                        <Input
                          disabled={busy}
                          maxLength={400}
                          value={editReason}
                          onChange={(e) => setEditReason(e.target.value)}
                        />
                      </FormField>
                    </div>
                    {editError && (
                      <p className="text-sm text-[color:var(--danger-text)]" role="alert">{editError}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button compact loading={busy} type="submit" variant="primary">
                        {t('compliance.actions.saveAdjustment')}
                      </Button>
                      <Button
                        compact
                        disabled={busy}
                        onClick={() => setEditingId(null)}
                        variant="secondary"
                      >
                        {common('cancel')}
                      </Button>
                    </div>
                  </form>
                )}
              </ComplianceRow>
            )
          })}
        </RowList>
      )}
    </div>
  )
}
