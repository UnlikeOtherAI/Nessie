import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  useModelTierSettings,
  useSaveModelTierSettings,
  type ModelTiersSettings as Settings,
} from '../../../facades/inference-models/model-tiers'
import { Checkbox } from '../../primitives/Checkbox'
import { Notice } from '../../primitives/Notice'
import { SectionLabel } from '../../primitives/SectionLabel'
import { Switch } from '../../primitives/Switch'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { FormError, FormSuccess } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { ScopedSettingGate } from '../settings/ScopedSettingGate'
import {
  draftFromSettings,
  draftProblem,
  draftWrite,
  sameDraft,
  type TiersDraft,
} from './model-tiers-draft'
import { ModelTierLadder } from './ModelTierLadder'

type ModelTiersSettingsProps = {
  /** The team whose choices these are; absent at the organisation. */
  teamId?: string
}

/**
 * The organisation's inherited choices, as a team that uses them sees them:
 * read, never edited here, with the one sentence that says whether they are
 * on at all.
 */
const Inherited = ({ settings }: { settings: Settings }) => {
  const { t } = useTranslation('modelTiers')
  const value = settings.resolved.value
  const on = Boolean(value?.enabled && value.tiers.length > 0)
  return (
    <div className="grid gap-3">
      <Notice size="sm" tone={on ? 'success' : 'neutral'}>
        {on ? t('settings.inheritedOn', { count: value?.tiers.length ?? 0 }) : t('settings.inheritedOff')}
      </Notice>
      {value && value.tiers.length > 0 ? (
        <ModelTierLadder
          choices={settings.choices}
          idPrefix="model-tiers-inherited"
          levels={draftFromSettings({ ...settings, own: { locked: false, value } }).levels}
        />
      ) : null}
    </div>
  )
}

const SaveBar = ({ dirty, needsOne, onDiscard, onSave, pending }: {
  dirty: boolean
  needsOne: boolean
  onDiscard: () => void
  onSave: () => void
  pending: boolean
}) => {
  const { t } = useTranslation('modelTiers')
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        className="admin-button admin-button-primary admin-button-compact"
        disabled={!dirty || needsOne || pending}
        onClick={onSave}
        type="button"
      >
        {pending ? t('settings.saving') : t('settings.save')}
      </button>
      {dirty ? (
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={pending}
          onClick={onDiscard}
          type="button"
        >
          {t('settings.discard')}
        </button>
      ) : null}
      {needsOne ? <span className="text-xs text-[color:var(--tx3)]">{t('settings.needsOne')}</span> : null}
    </div>
  )
}

/**
 * The editor once the settings have loaded. The draft is local until Save:
 * a ladder is five decisions that only make sense together, so it is saved
 * as one — and a switch that saved on its own would turn choices on before
 * any level had a model.
 */
const Editor = ({ settings, teamId }: { settings: Settings; teamId?: string }) => {
  const { t } = useTranslation('modelTiers')
  const save = useSaveModelTierSettings()
  const saved = draftFromSettings(settings)
  const [edited, setEdited] = useState<TiersDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const draft = edited ?? saved
  const dirty = edited !== null && !sameDraft(edited, saved)
  const problem = draftProblem(draft)
  const isTeam = settings.scope === 'team'
  // Only a team can be locked out, and only by its organisation.
  const lockedAbove = isTeam && settings.resolved.lockedAtScope === 'organization'

  const update = (next: Partial<TiersDraft>) => {
    setSuccess(null)
    setEdited({ ...draft, ...next })
  }

  const onSave = () => {
    setError(null)
    setSuccess(null)
    save.mutate(draftWrite(draft, settings.scope, teamId), {
      onError: (cause) => setError(formErrorMessage(cause, t('settings.saveFailed'))),
      onSuccess: () => {
        setEdited(null)
        setSuccess(t('settings.saved'))
      },
    })
  }

  return (
    <ScopedSettingGate
      setting={{
        canEdit: !lockedAbove,
        key: 'inference.modelTiers',
        lockedAtScope: settings.resolved.lockedAtScope,
        lockedHere: settings.own.locked,
        setAtScope: settings.resolved.setAtScope,
        value: settings.resolved.value,
      }}
    >
      <div className="grid gap-4">
        {isTeam ? (
          <ChoiceGroup
            label={t('settings.teamSource')}
            onChange={(source) => update({ source })}
            options={[
              { label: t('settings.useOrganisation'), value: 'inherit' },
              { label: t('settings.useOwn'), value: 'own' },
            ]}
            value={draft.source}
          />
        ) : null}

        {draft.source === 'inherit' ? <Inherited settings={settings} /> : (
          <>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[color:var(--tx)]">{t('settings.offer')}</p>
                <p className="mt-1 max-w-2xl text-xs leading-5 text-[color:var(--tx3)]">{t('settings.offerDetail')}</p>
              </div>
              <Switch
                checked={draft.enabled}
                label={t(draft.enabled ? 'settings.turnOff' : 'settings.turnOn')}
                onChange={(enabled) => update({ enabled })}
              />
            </div>
            {settings.choices === null ? (
              <Notice size="sm" tone="warning">
                {settings.catalogueError?.message ?? t('settings.catalogueUnavailable')}
              </Notice>
            ) : null}
            <ModelTierLadder
              choices={settings.choices}
              idPrefix={`model-tiers-${settings.scope}`}
              levels={draft.levels}
              onChange={(index, next) => update({
                levels: draft.levels.map((level, at) => at === index ? next : level),
              })}
            />
            {/* The organisation's lock is the cascade's own, worded for the one
                level below it: there is no personal level to lock. */}
            {!isTeam ? (
              <Checkbox
                checked={draft.locked}
                description={t('settings.lockDetail')}
                disabled={save.isPending}
                label={t('settings.lock')}
                onChange={(locked) => update({ locked })}
              />
            ) : null}
          </>
        )}

        {/* A team reading its organisation's choices has nothing to save
            until it picks "set this team's own" — or back again. */}
        {dirty || draft.source === 'own' ? (
          <SaveBar
            dirty={dirty}
            needsOne={problem === 'needsOne'}
            onDiscard={() => {
              setEdited(null)
              setError(null)
            }}
            onSave={onSave}
            pending={save.isPending}
          />
        ) : null}
        <FormError>{error}</FormError>
        <FormSuccess>{success}</FormSuccess>
      </div>
    </ScopedSettingGate>
  )
}

/**
 * Simple model choices at one scope of Admin › AI models: up to five plain
 * choices, cheapest first, that people pick from instead of model names. A
 * team uses its organisation's ladder or sets its own, unless the
 * organisation locked it. The picker still prints the model under each
 * choice; what may be chosen at all stays the catalogue's decision below.
 */
export const ModelTiersSettings = ({ teamId }: ModelTiersSettingsProps) => {
  const { t } = useTranslation('modelTiers')
  const scope = teamId ? 'team' : 'organization'
  const settings = useModelTierSettings(scope, teamId)
  return (
    <section className="grid gap-4 border-b border-[color:var(--sep)] pb-5" data-testid={`model-tiers-${scope}`}>
      <div>
        <SectionLabel as="h2">{t('settings.title')}</SectionLabel>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-[color:var(--tx2)]">
          {t(teamId ? 'settings.descriptionTeam' : 'settings.descriptionOrganisation')}
        </p>
      </div>
      <QueryState
        errorLabel={t('settings.loadFailed')}
        loadingLabel={t('settings.loading')}
        query={settings}
      >
        {() => settings.data ? <Editor settings={settings.data} {...(teamId ? { teamId } : {})} /> : null}
      </QueryState>
    </section>
  )
}
