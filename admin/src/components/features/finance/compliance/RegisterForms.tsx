import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useComplianceCatalogue,
  type CreateRegisterMonitorInput,
  type FinanceRegisterMonitor,
  type RegisterMonitorMode,
  type RegisterSnapshot,
} from '../../../../facades/finance-compliance/api'
import type { FinanceEntity } from '../../../../facades/finance-entities/api'
import { Button } from '../../../primitives/Button'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

const AUTO_MODES: readonly RegisterMonitorMode[] = ['auto_api', 'manual_portal', 'agent_check']
const MANUAL_MODES: readonly RegisterMonitorMode[] = ['manual_portal', 'agent_check']

type MonitorRegisterFormProps = {
  busy: boolean
  defaultEntityId: string
  entities: readonly FinanceEntity[]
  onCancel: () => void
  onSubmit: (input: CreateRegisterMonitorInput) => Promise<boolean>
}

export function MonitorRegisterForm({
  busy,
  defaultEntityId,
  entities,
  onCancel,
  onSubmit,
}: MonitorRegisterFormProps) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const catalogue = useComplianceCatalogue()
  const [entityId, setEntityId] = useState(defaultEntityId || entities[0]?.id || '')
  const [externalCompanyId, setExternalCompanyId] = useState('')
  const [monitorMode, setMonitorMode] = useState<RegisterMonitorMode | ''>('')
  const [error, setError] = useState<string | undefined>()

  const selectedEntity = entities.find((entity) => entity.id === entityId)
  const countryEntry = catalogue.data?.countries.find(
    (entry) => entry.countryCode === selectedEntity?.countryCode,
  )
  const supportsAutoApi = countryEntry?.registers.some((reg) => reg.supportsAutoApi) ?? false
  const allowedModes = supportsAutoApi ? AUTO_MODES : MANUAL_MODES
  const effectiveMode: RegisterMonitorMode | '' =
    !supportsAutoApi && (monitorMode === '' || monitorMode === 'auto_api')
      ? 'manual_portal'
      : monitorMode

  const handleEntityChange = (nextId: string) => {
    setEntityId(nextId)
    const nextEntity = entities.find((entity) => entity.id === nextId)
    const nextCountry = catalogue.data?.countries.find(
      (entry) => entry.countryCode === nextEntity?.countryCode,
    )
    const nextSupportsAuto = nextCountry?.registers.some((reg) => reg.supportsAutoApi) ?? false
    if (!nextSupportsAuto && (monitorMode === '' || monitorMode === 'auto_api')) {
      setMonitorMode('manual_portal')
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!entityId || !externalCompanyId.trim()) {
      setError(t('compliance.validation.requiredRegisterFields'))
      return
    }
    setError(undefined)
    await onSubmit({
      entityId,
      externalCompanyId: externalCompanyId.trim(),
      monitorMode: effectiveMode || undefined,
      pollIntervalHours: 6,
      enabled: true,
    })
  }

  return (
    <form
      className="admin-card grid max-w-2xl gap-3 p-4"
      data-compliance-monitor-form
      noValidate
      onSubmit={(event) => { void handleSubmit(event) }}
    >
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('compliance.registers.addTitle')}</h3>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('compliance.fields.entity')} required>
          <Select disabled={busy} value={entityId} onChange={(e) => handleEntityChange(e.target.value)}>
            {entities.map((entity) => (
              <option key={entity.id} value={entity.id}>{entity.name} ({entity.countryCode})</option>
            ))}
          </Select>
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.externalCompanyId')} required>
          <Input
            disabled={busy}
            maxLength={80}
            mono
            value={externalCompanyId}
            onChange={(e) => setExternalCompanyId(e.target.value)}
          />
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.monitorMode')}>
          <Select
            disabled={busy}
            value={effectiveMode}
            onChange={(e) => setMonitorMode(e.target.value as RegisterMonitorMode | '')}
          >
            {supportsAutoApi && (
              <option value="">{t('compliance.registers.autoDetectMode')}</option>
            )}
            {allowedModes.map((mode) => (
              <option key={mode} value={mode}>{t(`compliance.monitorModes.${mode}`)}</option>
            ))}
          </Select>
        </FormField>
      </div>
      {countryEntry && !supportsAutoApi && (
        <p className="text-xs text-[color:var(--tx3)]">{t('compliance.registers.manualOnlyHint')}</p>
      )}
      {error && <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button loading={busy} type="submit" variant="primary">{t('compliance.actions.saveMonitor')}</Button>
        <Button disabled={busy} onClick={onCancel} variant="secondary">{common('cancel')}</Button>
      </div>
    </form>
  )
}

type RecordRegisterCheckFormProps = {
  busy: boolean
  monitor: FinanceRegisterMonitor
  onCancel: () => void
  onSubmit: (snapshot: RegisterSnapshot) => Promise<boolean>
}

export function RecordRegisterCheckForm({
  busy,
  monitor,
  onCancel,
  onSubmit,
}: RecordRegisterCheckFormProps) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const prev = monitor.lastSnapshot
  const [legalName, setLegalName] = useState(prev?.legalName ?? '')
  const [companyStatus, setCompanyStatus] = useState(prev?.companyStatus ?? '')
  const [vatStatus, setVatStatus] = useState(prev?.vatStatus ?? '')
  const [accountsNextDue, setAccountsNextDue] = useState(prev?.accountsNextDue ?? '')
  const [confirmationNextDue, setConfirmationNextDue] = useState(prev?.confirmationNextDue ?? '')
  const [publishedDate, setPublishedDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [error, setError] = useState<string | undefined>()

  const clean = (value: string) => value.trim() || null

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const isIso = (v: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v)
    if (!isIso(accountsNextDue) || !isIso(confirmationNextDue) || !isIso(publishedDate)) {
      setError(t('compliance.validation.invalidDate'))
      return
    }
    setError(undefined)
    await onSubmit({
      legalName: clean(legalName),
      companyStatus: clean(companyStatus),
      vatStatus: clean(vatStatus),
      accountsNextDue: clean(accountsNextDue),
      confirmationNextDue: clean(confirmationNextDue),
      publishedDate: clean(publishedDate),
    })
  }

  return (
    <form
      className="mt-3 grid gap-3 border-t border-[color:var(--sep)] pt-3"
      data-compliance-record-check={monitor.id}
      noValidate
      onSubmit={(event) => { void handleSubmit(event) }}
    >
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('compliance.fields.legalName')}>
          <Input disabled={busy} value={legalName} onChange={(e) => setLegalName(e.target.value)} />
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.companyStatus')}>
          <Input disabled={busy} value={companyStatus} onChange={(e) => setCompanyStatus(e.target.value)} />
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.vatStatus')}>
          <Input disabled={busy} value={vatStatus} onChange={(e) => setVatStatus(e.target.value)} />
        </FormField>
      </div>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('compliance.fields.accountsNextDue')}>
          <Input
            disabled={busy}
            type="date"
            value={accountsNextDue}
            onChange={(e) => setAccountsNextDue(e.target.value)}
          />
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.confirmationNextDue')}>
          <Input
            disabled={busy}
            type="date"
            value={confirmationNextDue}
            onChange={(e) => setConfirmationNextDue(e.target.value)}
          />
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.publishedDate')}>
          <Input
            disabled={busy}
            type="date"
            value={publishedDate}
            onChange={(e) => setPublishedDate(e.target.value)}
          />
        </FormField>
      </div>
      {error && <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button compact loading={busy} type="submit" variant="primary">{t('compliance.actions.saveCheck')}</Button>
        <Button compact disabled={busy} onClick={onCancel} variant="secondary">{common('cancel')}</Button>
      </div>
    </form>
  )
}
