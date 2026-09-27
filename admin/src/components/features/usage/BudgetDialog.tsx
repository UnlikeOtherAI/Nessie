import { useMemo, useState } from 'react'
import { useAgentModelOptions } from '../../../facades/agents/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useProjects, useTeams } from '../../../facades/projects/hooks'
import { useSaveBudget } from '../../../facades/usage/hooks'
import type {
  BudgetMode,
  BudgetPeriod,
  BudgetScopeType,
  BudgetStatus,
} from '../../../facades/usage/types'
import { Switch } from '../../primitives/Switch'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import {
  BUDGET_MODE_OPTIONS,
  BUDGET_PERIOD_LABEL,
  BUDGET_SCOPE_LABEL,
  budgetScopeTitle,
} from './budget-presentation'
import { BYTES_PER_GB } from './usage-format'

type BudgetDialogProps = {
  /** The budget being edited, or null for a new one. */
  budget: BudgetStatus | null
  onClose: () => void
  open: boolean
  organizationId: string
  /** Bumped per opening, so each opening starts from the budget it was opened for. */
  serial: number
}

const SCOPE_CHOICES = [
  { label: 'Organisation', value: 'organization' },
  { label: 'A team', value: 'team' },
  { label: 'A project', value: 'project' },
] as const

const CAPPED_MODES: readonly BudgetMode[] = ['warn', 'enforce', 'degrade']

const modelKey = (provider: string, model: string): string => `${provider}\u0000${model}`

const parseCap = (raw: string, integer: boolean): number | null | 'invalid' => {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0) return 'invalid'
  return integer ? Math.round(value) : value
}

const BudgetForm = ({
  budget,
  onClose,
  organizationId,
}: Omit<BudgetDialogProps, 'open' | 'serial'>) => {
  const save = useSaveBudget()
  const { data: projects = [] } = useProjects()
  const { data: teams = [] } = useTeams()
  const models = useAgentModelOptions()
  // A cheaper model is one the organisation pays for through the model
  // service; a person's own plan or computer is not a budget's to switch to.
  const serviceModels = useMemo(
    () => (models.data ?? []).filter((option) => (option.source ?? 'ledger') === 'ledger'),
    [models.data],
  )

  const [scopeType, setScopeType] = useState<BudgetScopeType>(budget?.scopeType ?? 'organization')
  const [scopeId, setScopeId] = useState(budget && budget.scopeType !== 'organization' ? budget.scopeId : '')
  const [mode, setMode] = useState<BudgetMode>(budget?.mode ?? 'warn')
  const [period, setPeriod] = useState<BudgetPeriod>(budget?.period ?? 'monthly')
  const [costCap, setCostCap] = useState(budget?.costLimitUsd != null ? String(budget.costLimitUsd) : '')
  const [tokenCap, setTokenCap] = useState(budget?.tokenLimit != null ? String(budget.tokenLimit) : '')
  const [warnAt, setWarnAt] = useState(String(budget?.warnThresholdPercent ?? 80))
  const [stopPeople, setStopPeople] = useState(budget?.blockHumansWhenOver ?? false)
  const [cheaperModel, setCheaperModel] = useState(
    budget?.degradeModel ? modelKey(budget.degradeProvider ?? 'openai', budget.degradeModel) : '',
  )
  const [storageCapGb, setStorageCapGb] = useState(
    budget?.storageLimitBytes ? String(Number(budget.storageLimitBytes) / BYTES_PER_GB) : '',
  )
  const [error, setError] = useState<string | null>(null)

  const capped = CAPPED_MODES.includes(mode)
  // A stored fallback the model service no longer lists stays choosable, so
  // editing another field never silently drops it.
  const cheaperOptions = useMemo(() => {
    const options = serviceModels.map((option) => ({
      key: modelKey(option.provider, option.model),
      label: `${option.displayName} (${option.providerDisplayName})`,
    }))
    if (cheaperModel && !options.some((option) => option.key === cheaperModel)) {
      const [provider, model] = cheaperModel.split('\u0000')
      options.unshift({ key: cheaperModel, label: `${model} (${provider})` })
    }
    return options
  }, [cheaperModel, serviceModels])

  const submit = () => {
    if (scopeType !== 'organization' && !scopeId) {
      setError(`Choose the ${scopeType === 'team' ? 'team' : 'project'} this budget is for.`)
      return
    }
    const cost = capped ? parseCap(costCap, false) : null
    const tokens = capped ? parseCap(tokenCap, true) : null
    const storageGb = parseCap(storageCapGb, false)
    if (cost === 'invalid' || tokens === 'invalid' || storageGb === 'invalid') {
      setError('Caps are numbers of zero or more. Leave one empty for no cap.')
      return
    }
    const warn = Math.round(Number(warnAt))
    if (capped && (!Number.isFinite(warn) || warn < 1 || warn > 100)) {
      setError('Warn the owners at a percentage from 1 to 100.')
      return
    }
    if (mode === 'degrade' && !cheaperModel) {
      setError('Choose the cheaper model work switches to.')
      return
    }
    const [degradeProvider, degradeModel] = mode === 'degrade' ? cheaperModel.split('\u0000') : [null, null]
    setError(null)
    save.mutate(
      {
        blockHumansWhenOver: mode === 'enforce' && stopPeople,
        costLimitUsd: cost,
        degradeModel: degradeModel ?? null,
        degradeProvider: degradeProvider ?? null,
        mode,
        period,
        scopeId: scopeType === 'organization' ? organizationId : scopeId,
        scopeType,
        storageLimitBytes: storageGb === null ? null : Math.round(storageGb * BYTES_PER_GB),
        tokenLimit: tokens,
        warnThresholdPercent: capped ? warn : budget?.warnThresholdPercent ?? 80,
      },
      { onSuccess: onClose },
    )
  }

  const scopeEntities = scopeType === 'team' ? teams : projects

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      {budget ? (
        <p className="text-sm text-[color:var(--tx2)]">
          For {BUDGET_SCOPE_LABEL[budget.scopeType].toLowerCase()} <strong>{budgetScopeTitle(budget)}</strong>.
        </p>
      ) : (
        <>
          <ChoiceGroup
            label="Applies to"
            onChange={(next) => {
              setScopeType(next)
              setScopeId('')
            }}
            options={[...SCOPE_CHOICES]}
            value={scopeType}
          />
          {scopeType !== 'organization' ? (
            <FormField label={scopeType === 'team' ? 'Team' : 'Project'} required>
              <Select onChange={(event) => setScopeId(event.target.value)} value={scopeId}>
                <option value="">Choose…</option>
                {scopeEntities.map((entity) => (
                  <option key={entity.id} value={entity.id}>{entity.name}</option>
                ))}
              </Select>
            </FormField>
          ) : null}
        </>
      )}

      <ChoiceGroup
        label="What it does"
        onChange={setMode}
        options={BUDGET_MODE_OPTIONS}
        value={mode}
        variant="card"
      />

      {capped ? (
        <>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <FormField label="Period">
              <Select onChange={(event) => setPeriod(event.target.value as BudgetPeriod)} value={period}>
                {(['weekly', 'monthly', 'yearly'] as const).map((value) => (
                  <option key={value} value={value}>{BUDGET_PERIOD_LABEL[value]}</option>
                ))}
              </Select>
            </FormField>
            <FormField help="When spending reaches this share of a cap." label="Warn the owners at (%)">
              <Input inputMode="numeric" onChange={(event) => setWarnAt(event.target.value)} value={warnAt} />
            </FormField>
            <FormField help="In US dollars, at the prices on Model pricing." label="Estimated cost cap">
              <Input inputMode="decimal" onChange={(event) => setCostCap(event.target.value)} placeholder="No cap" value={costCap} />
            </FormField>
            <FormField label="Token cap">
              <Input inputMode="numeric" onChange={(event) => setTokenCap(event.target.value)} placeholder="No cap" value={tokenCap} />
            </FormField>
          </div>
          {mode === 'enforce' ? (
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-[color:var(--tx)]">Also stop people’s own requests</div>
                <div className="text-sm text-[color:var(--tx3)]">
                  Off, a person asking an agent directly is still answered over the cap.
                </div>
              </div>
              <Switch checked={stopPeople} label="Also stop people’s own requests" onChange={setStopPeople} />
            </div>
          ) : null}
          {mode === 'degrade' ? (
            <FormField
              help={models.isError
                ? 'The model service’s models could not be loaded, so none can be chosen right now.'
                : !models.isLoading && cheaperOptions.length === 0
                  ? 'The model service lists no models for your organisation yet.'
                  : undefined}
              label="Cheaper model"
              required
            >
              <Select onChange={(event) => setCheaperModel(event.target.value)} value={cheaperModel}>
                <option value="">Choose…</option>
                {cheaperOptions.map((option) => (
                  <option key={option.key} value={option.key}>{option.label}</option>
                ))}
              </Select>
            </FormField>
          ) : null}
        </>
      ) : null}

      <FormField
        help="Uploads stop once this stores more than this, whatever the budget does. Leave empty for no cap."
        label="Storage cap (GB)"
      >
        <Input inputMode="decimal" onChange={(event) => setStorageCapGb(event.target.value)} placeholder="No cap" value={storageCapGb} />
      </FormField>

      <FormError>
        {error ?? (save.isError ? formErrorMessage(save.error, 'The budget could not be saved.') : null)}
      </FormError>
      <FormActions>
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
          Cancel
        </button>
        <button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
          {save.isPending ? 'Saving…' : 'Save budget'}
        </button>
      </FormActions>
    </form>
  )
}

/** New budget, and a budget's Edit, on Usage and limits. */
export const BudgetDialog = ({ budget, onClose, open, organizationId, serial }: BudgetDialogProps) => (
  <Dialog onClose={onClose} open={open} size="lg" title={budget ? 'Edit budget' : 'New budget'}>
    <BudgetForm budget={budget} key={serial} onClose={onClose} organizationId={organizationId} />
  </Dialog>
)
