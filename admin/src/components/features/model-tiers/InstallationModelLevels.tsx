import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  useInstallationModelTiers,
  useSaveInstallationModelTiers,
  type InstallationModelTiersSettings,
} from '../../../facades/inference-models/model-tiers'
import { Checkbox } from '../../primitives/Checkbox'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { Input } from '../../shared/FormControls'
import { FormError, FormSuccess } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'
import {
  draftFromInstallation,
  installationDraftProblem,
  installationDraftWrite,
  sameInstallationDraft,
  type InstallationDraft,
  type InstallationLevelDraft,
} from './installation-tiers-draft'
import { ModelTierLadder } from './ModelTierLadder'

/**
 * One level's estimate: what the reference amount of credits buys on it, as
 * the operator says it — so many replies, so many longer tasks. Blank is
 * unsaid. There is nothing to estimate on a level with no model.
 */
const EstimateFields = ({ credits, draft, name, onChange }: {
  credits: string
  draft: InstallationLevelDraft
  name: string
  onChange: (next: Partial<InstallationLevelDraft>) => void
}) => {
  const { t } = useTranslation('agentSetup')
  const disabled = draft.pair === null
  // A figure and its word stay together when the row wraps, and the field is
  // as wide as the number it holds rather than the row.
  const figure = (
    value: string,
    label: string,
    word: string,
    onType: (typed: string) => void,
  ) => (
    <span className="inline-flex items-center gap-2">
      <Input
        aria-label={label}
        disabled={disabled}
        inputMode="numeric"
        onChange={(event) => onType(event.target.value)}
        placeholder="—"
        size="compact"
        style={{ width: '5.5rem' }}
        value={value}
      />
      <span>{word}</span>
    </span>
  )
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[color:var(--tx2)]">
      <span>{t('installation.estimateLead', { credits })}</span>
      {figure(draft.replies, t('installation.repliesFor', { name }), t('installation.replies'),
        (replies) => onChange({ replies }))}
      {figure(draft.tasks, t('installation.tasksFor', { name }), t('installation.tasks'),
        (tasks) => onChange({ tasks }))}
    </div>
  )
}

/**
 * The editor once the defaults have loaded. Like a scope's ladder it is saved
 * as one decision: the levels, what credits buy on each, the amount that is
 * stated for, whether the picker offers only these, and the lock.
 */
const Editor = ({ settings }: { settings: InstallationModelTiersSettings }) => {
  const { i18n, t } = useTranslation('agentSetup')
  const { t: tiersT } = useTranslation('modelTiers')
  const save = useSaveInstallationModelTiers()
  const saved = draftFromInstallation(settings)
  const [edited, setEdited] = useState<InstallationDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const draft = edited ?? saved
  const dirty = edited !== null && !sameInstallationDraft(edited, saved)
  const problem = installationDraftProblem(draft)
  const reference = Number(draft.referenceCredits.trim())
  const credits = Number.isFinite(reference) && reference > 0
    ? new Intl.NumberFormat(i18n.language).format(reference)
    : draft.referenceCredits

  const update = (next: Partial<InstallationDraft>) => {
    setSuccess(null)
    setEdited({ ...draft, ...next })
  }
  const updateLevel = (index: number, next: Partial<InstallationLevelDraft>) => update({
    levels: draft.levels.map((level, at) => at === index ? { ...level, ...next } : level),
  })

  const onSave = () => {
    setError(null)
    setSuccess(null)
    save.mutate(installationDraftWrite(draft), {
      onError: (cause) => setError(formErrorMessage(cause, t('installation.saveFailed'))),
      onSuccess: () => {
        setEdited(null)
        setSuccess(t('installation.saved'))
      },
    })
  }

  return (
    <div className="grid gap-5" data-testid="installation-model-levels">
      {settings.choices === null ? (
        <Notice size="sm" tone="warning">
          {settings.catalogueError?.message ?? tiersT('settings.catalogueUnavailable')}
        </Notice>
      ) : null}

      <ModelTierLadder
        choices={settings.choices}
        idPrefix="installation-model-levels"
        levels={draft.levels}
        onChange={(index, next) => updateLevel(index, next)}
        renderExtra={({ index, name }) => {
          const level = draft.levels[index]
          return level ? (
            <EstimateFields
              credits={credits}
              draft={level}
              name={name}
              onChange={(next) => updateLevel(index, next)}
            />
          ) : null
        }}
      />

      <FormField
        className="max-w-xs"
        {...(problem === 'reference' ? { error: t('installation.referenceInvalid') } : {})}
        help={t('installation.referenceHelp')}
        label={t('installation.reference')}
      >
        <Input
          inputMode="numeric"
          onChange={(event) => update({ referenceCredits: event.target.value })}
          size="compact"
          value={draft.referenceCredits}
        />
      </FormField>

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[color:var(--tx)]">{t('installation.restrict')}</p>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-[color:var(--tx3)]">{t('installation.restrictDetail')}</p>
        </div>
        <Switch
          checked={draft.enabled}
          label={t('installation.restrict')}
          onChange={(enabled) => update({ enabled })}
        />
      </div>

      <Checkbox
        checked={draft.locked}
        description={t('installation.lockDetail')}
        disabled={save.isPending}
        label={t('installation.lock')}
        onChange={(locked) => update({ locked })}
      />

      <div className="flex flex-wrap items-center gap-3">
        <button
          className="admin-button admin-button-primary admin-button-compact"
          disabled={!dirty || problem !== null || save.isPending}
          onClick={onSave}
          type="button"
        >
          {save.isPending ? tiersT('settings.saving') : t('installation.save')}
        </button>
        {dirty ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={save.isPending}
            onClick={() => {
              setEdited(null)
              setError(null)
            }}
            type="button"
          >
            {tiersT('settings.discard')}
          </button>
        ) : null}
        {problem === 'needsOne' ? (
          <span className="text-xs text-[color:var(--tx3)]">{tiersT('settings.needsOne')}</span>
        ) : null}
        {problem === 'estimate' ? (
          <span className="text-xs text-[color:var(--danger-text)]" role="alert">{t('installation.estimateInvalid')}</span>
        ) : null}
      </div>
      <FormError>{error}</FormError>
      <FormSuccess>{success}</FormSuccess>
    </div>
  )
}

/**
 * The installation's default model levels: what every organisation starts
 * from, and what a stated amount of credits buys on each
 * (docs/plans/2026-10-05-agent-setup-modes.md → "Advanced › Default model
 * levels"). Instance operator only; the page gates it.
 */
export const InstallationModelLevels = () => {
  const { t } = useTranslation('agentSetup')
  const settings = useInstallationModelTiers()
  return (
    <section className="grid gap-4">
      <p className="max-w-3xl text-sm leading-6 text-[color:var(--tx2)]">{t('installation.description')}</p>
      <QueryState
        errorLabel={t('installation.loadFailed')}
        loadingLabel={t('installation.loading')}
        query={settings}
      >
        {() => settings.data ? <Editor settings={settings.data} /> : null}
      </QueryState>
    </section>
  )
}
