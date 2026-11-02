import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  MODEL_TIER_LEVELS,
  useInstallationModelTiers,
  useSaveInstallationModelTiers,
  type InstallationModelTiersSettings,
} from '../../../facades/inference-models/model-tiers'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { useAutosave } from '../../../hooks/useAutosave'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'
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
 * The editor once the setup has loaded. It saves as it changes
 * (docs/standards/design-system.md → "Settings save as they change"): the
 * levels and the two numbers an estimate is stated in are one decision, so
 * every change sends the whole setup — a model or a switch at once, a name
 * once it rests or is left, a number when it is left. A setup that cannot
 * stand — no level on while only these are offered, a number that is not
 * one — is held with its rule shown, and sent once it holds.
 */
const Editor = ({ settings }: { settings: InstallationModelTiersSettings }) => {
  const { i18n, t } = useTranslation('agentSetup')
  const { t: tiersT } = useTranslation('modelTiers')
  const save = useSaveInstallationModelTiers()
  const saved = draftFromInstallation(settings)
  const [edited, setEdited] = useState<InstallationDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const draft = edited ?? saved
  const problem = installationDraftProblem(draft)

  // Once what is stored says what the draft says, there is no draft left.
  useEffect(() => {
    setEdited((current) => current && sameInstallationDraft(current, draftFromInstallation(settings)) ? null : current)
  }, [settings])
  const autosave = useAutosave<{ draft: InstallationDraft }>(
    (patch) => save.mutateAsync(installationDraftWrite(patch.draft)),
    (_patch, cause) => {
      setError(formErrorMessage(cause, t('installation.saveFailed')))
      // Refused: the setup goes back to what the installation holds.
      setEdited(null)
    },
  )
  const { flush, saveAfterRest } = autosave
  /** The whole setup, merged into the one pending write; `now` sends it, otherwise it rests. */
  const send = (next: InstallationDraft, now: boolean) => {
    if (installationDraftProblem(next) !== null) return
    setError(null)
    saveAfterRest({ draft: next })
    if (now) flush()
  }
  const change = (next: Partial<InstallationDraft>, mode: 'now' | 'rest' | 'onLeave') => {
    const setup = { ...draft, ...next }
    setEdited(setup)
    if (mode !== 'onLeave') send(setup, mode === 'now')
  }
  // A number is sent when it is left: half-typed, it is not yet the number meant.
  const leaveNumber = () => {
    if (edited && !sameInstallationDraft(edited, saved)) send(edited, true)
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
        onChange={(index, next) => change({
          levels: draft.levels.map((level, at) => at === index ? next : level),
        }, next.label === draft.levels[index]?.label ? 'now' : 'rest')}
        onNameBlur={flush}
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
            onBlur={leaveNumber}
            onChange={(event) => change({ referenceCredits: event.target.value }, 'onLeave')}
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
            onBlur={leaveNumber}
            onChange={(event) => change({ creditsPerUsd: event.target.value }, 'onLeave')}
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
          onChange={(enabled) => change({ enabled }, 'now')}
        />
      </div>

      <SwitchRow
        checked={draft.locked}
        description={t('installation.lockDetail')}
        label={t('installation.lock')}
        onChange={(locked) => change({ locked }, 'now')}
      />

      {problem === 'needsOne' ? (
        <p className="text-xs text-[color:var(--tx3)]" role="status">{tiersT('settings.needsOne')}</p>
      ) : null}
      <SaveStatus error={error} onRetry={autosave.retry} state={autosave.state} />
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
