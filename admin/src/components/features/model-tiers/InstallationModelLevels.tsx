import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  MODEL_TIER_LEVELS,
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
import { estimateLine } from './estimate-copy'
import {
  draftFromInstallation,
  installationDraftProblem,
  installationDraftWrite,
  sameInstallationDraft,
  type InstallationDraft,
} from './installation-tiers-draft'
import { samePair } from './model-tiers-draft'
import { ModelTierLadder } from './ModelTierLadder'
import type { Translate } from './tier-copy'

/**
 * What people are being shown for one level, under its row: the estimate the
 * server worked out for the saved model at today's prices. A model that was
 * just changed has no figure until it is saved; a saved one without a figure
 * says which of the two reasons it is.
 */
const levelPreview = (
  settings: InstallationModelTiersSettings,
  draft: InstallationDraft,
  index: number,
  t: Translate,
  language: string,
): string | null => {
  const pair = draft.levels[index]?.pair
  if (!pair) return null
  const saved = settings.preview.find((tier) => tier.level === MODEL_TIER_LEVELS[index])
  if (!saved || !samePair(saved, pair)) return t('installation.previewAfterSave')
  if (settings.value?.creditsPerUsd == null) return null
  const line = estimateLine(saved.estimate, settings.value.referenceCredits, t, language)
  return line ? t('installation.previewNow', { estimate: line }) : t('installation.previewNoPrice')
}

/**
 * The editor once the setup has loaded. Like a scope's ladder it is saved as
 * one decision: the levels, the two numbers an estimate is stated in, whether
 * the picker offers only these, and the lock.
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

  const update = (next: Partial<InstallationDraft>) => {
    setSuccess(null)
    setEdited({ ...draft, ...next })
  }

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
        onChange={(index, next) => update({
          levels: draft.levels.map((level, at) => at === index ? next : level),
        })}
        renderExtra={({ index, level }) => {
          const preview = levelPreview(settings, draft, index, t, i18n.language)
          return preview ? (
            <p
              className="text-xs leading-5 text-[color:var(--tx2)]"
              data-testid={`installation-model-levels-preview-${level}`}
            >
              {preview}
            </p>
          ) : null
        }}
      />

      <div className="grid gap-5 md:grid-cols-2">
        <FormField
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
        <FormField
          {...(problem === 'rate' ? { error: t('installation.rateInvalid') } : {})}
          help={t('installation.rateHelp')}
          label={t('installation.rate')}
        >
          <Input
            inputMode="numeric"
            onChange={(event) => update({ creditsPerUsd: event.target.value })}
            placeholder={t('installation.ratePlaceholder')}
            size="compact"
            value={draft.creditsPerUsd}
          />
        </FormField>
      </div>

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
      </div>
      <FormError>{error}</FormError>
      <FormSuccess>{success}</FormSuccess>
    </div>
  )
}

/**
 * The installation's setup: the default model levels every organisation
 * starts from, and what an estimate of their cost is stated in
 * (docs/plans/2026-10-05-agent-setup-modes.md → "Advanced › Default model
 * levels"). The estimates themselves are the server's, from today's prices;
 * this page only shows them. Instance operator only; the page gates it.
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
