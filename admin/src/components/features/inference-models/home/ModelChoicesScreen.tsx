import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { ModelTierChoice } from '../../../../facades/inference-models/model-tiers'
import { Notice } from '../../../primitives/Notice'
import { Switch } from '../../../primitives/Switch'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import {
  HelpButton, HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, HelpRailTerms, useHelpRail,
} from '../../../shared/HelpRail'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { SwitchRow } from '../../../shared/SwitchRow'
import { draftProblem, sameDraft, type LevelDraft, type TiersDraft } from '../../model-tiers/model-tiers-draft'
import { ModelTierLadder } from '../../model-tiers/ModelTierLadder'
import { PageIcon } from './ModelsHome'
import { MODELS_GUIDE_HREF } from './ModelsHelpRail'
import type { ChoicesSource, ModelsScope } from './models-home-model'

/**
 * Simple choices as one scope has them, read for editing. `draft` is what the
 * screen starts from (`draftFromSettings`); `above` is what this scope would
 * use with no ladder of its own, null when nothing above set one and the
 * scope is the organisation.
 */
export type ChoicesSettings = {
  above: { enabled: boolean; levels: LevelDraft[]; source: ChoicesSource } | null
  /** The models this scope may offer; null when the catalogue could not be read. */
  choices: readonly ModelTierChoice[] | null
  draft: TiersDraft
  /** Who set the ladder for everyone below them, so it can't be changed here. */
  lockedAbove: 'installation' | 'organisation' | null
  /** The ladder in force under a lock, read-only. */
  lockedLevels: LevelDraft[]
}

export type ModelChoicesScreenProps = {
  initialHelpOpen?: boolean
  /** What the last save said, above the form. */
  notice?: ReactNode
  onBack: () => void
  onSave: (draft: TiersDraft) => void
  saving?: boolean
  scope: ModelsScope
  settings: ChoicesSettings
}

const ChoicesHelpRail = ({ onClose, scope }: { onClose: () => void; scope: ModelsScope }) => {
  const { t } = useTranslation('aiModels')
  return (
    <HelpRail id="choices-help-heading" onClose={onClose}>
      <HelpRailSection title={t('help.choices.what')}>{t('help.choices.whatText')}</HelpRailSection>
      <HelpRailSection title={t('help.choices.whoDecides')}>
        {scope.kind === 'team' ? t('help.choices.whoDecidesTeam') : t('help.choices.whoDecidesOrganisation')}
      </HelpRailSection>
      <HelpRailSection title={t('help.choices.words')}>
        <HelpRailTerms
          terms={[
            { meaning: t('help.choices.onlyTheseMeaning'), term: t('help.choices.onlyThese') },
            { meaning: t('help.choices.notOfferedMeaning'), term: t('help.choices.notOffered') },
            { meaning: t('help.choices.switchedOffMeaning'), term: t('help.choices.switchedOff') },
          ]}
        />
      </HelpRailSection>
      <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
    </HelpRail>
  )
}

/** What a scope that inherits sees: whose choices, how many, and whether people may still pick by name. */
const inheritedSentence = (
  above: NonNullable<ChoicesSettings['above']>,
  scope: ModelsScope,
  t: (key: string, options?: Record<string, unknown>) => string,
): string => {
  const count = above.levels.filter((level) => level.pair !== null).length
  const team = scope.kind === 'team' ? scope.teamName : ''
  if (count === 0) {
    return above.source === 'installation' ? t('choices.inherited.noneInstallation') : t('choices.inherited.noneOrganisation', { team })
  }
  const whose = above.source === 'installation'
    ? (scope.kind === 'team' ? t('choices.inherited.installationTeam', { count, team }) : t('choices.inherited.installationOrganisation', { count }))
    : t('choices.inherited.organisationTeam', { count, team })
  return `${whose} ${t(above.enabled ? 'choices.inherited.only' : 'choices.inherited.any')}`
}

/**
 * Admin › AI models › Simple choices: up to five plain choices, cheapest
 * first, that people pick instead of model names. One page per scope: a team
 * uses the organisation's or sets its own; the organisation uses the
 * installation's defaults or sets its own. The ladder is five decisions that
 * only make sense together, so Save writes it as one — and Save appears only
 * once there is something of this scope's own to save. Its two switches save
 * as they are pressed, once the scope has a ladder of its own: the saved
 * ladder with that switch moved, whatever else is mid-edit.
 */
export const ModelChoicesScreen = ({
  initialHelpOpen, notice, onBack, onSave, saving = false, scope, settings,
}: ModelChoicesScreenProps) => {
  const { t } = useTranslation('aiModels')
  const { t: commonT } = useTranslation('common')
  const { t: tiersT } = useTranslation('modelTiers')
  const help = useHelpRail('admin-models-choices', initialHelpOpen)
  const [edited, setEdited] = useState<TiersDraft | null>(null)
  const draft = edited ?? settings.draft
  const dirty = edited !== null && !sameDraft(edited, settings.draft)
  const needsOne = draftProblem(draft) === 'needsOne'
  const team = scope.kind === 'team'
  const locked = settings.lockedAbove !== null
  const update = (next: Partial<TiersDraft>) => setEdited({ ...draft, ...next })
  // Once what is stored says what the draft says — a Save, or a switch with
  // nothing else edited — there is no draft left.
  useEffect(() => {
    setEdited((current) => current && sameDraft(current, settings.draft) ? null : current)
  }, [settings.draft])
  const press = (next: Pick<TiersDraft, 'enabled'> | Pick<TiersDraft, 'locked'>) => {
    update(next)
    const write = { ...settings.draft, ...next }
    // A ladder this scope does not have yet is saved whole, with Save; one
    // that would offer nothing is not saved at all.
    if (settings.draft.source !== 'own' || draft.source !== 'own' || draftProblem(write) !== null) return
    onSave(write)
  }

  // A scope reading what it inherits has nothing to save until it chooses its own, or back again.
  const actions: PageHeaderAction[] = locked || (!dirty && draft.source === 'inherit') ? [] : [
    ...(dirty ? [{ id: 'discard', label: t('choices.discard'), onSelect: () => setEdited(null), priority: 50 }] : []),
    {
      disabled: !dirty || needsOne || saving,
      id: 'save',
      label: saving ? commonT('saving') : commonT('save'),
      onSelect: () => onSave(draft),
      primary: true,
      priority: 100,
    },
  ]

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<ChoicesHelpRail onClose={() => help.setOpen(false)} scope={scope} />}
      wide={help.wide}
    >
      <ScreenHeader
        actions={actions}
        backLabel={t('choices.back')}
        flowOwnsBack
        leading={<PageIcon name="sliders" />}
        onBack={onBack}
        title={t('choices.title')}
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            {team ? t('choices.intro.team', { team: scope.teamName }) : t('choices.intro.organisation')}
          </p>
          <div className="flex items-center justify-end gap-3">
            {help.open ? null : <HelpButton onClick={() => help.setOpen(true)} />}
          </div>
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          {notice}
          {locked ? (
            <Notice size="sm" tone="warning">
              {t(settings.lockedAbove === 'installation' ? 'choices.locked.installation' : 'choices.locked.organisation')}
            </Notice>
          ) : settings.above ? (
            <ChoiceGroup
              label={team ? t('choices.source.labelTeam', { team: scope.teamName }) : t('choices.source.labelOrganisation')}
              onChange={(source) => update({ source })}
              options={team ? [
                { label: t('choices.source.organisation'), value: 'inherit' },
                { label: t('choices.source.ownTeam', { team: scope.teamName }), value: 'own' },
              ] : [
                { label: t('choices.source.installation'), value: 'inherit' },
                { label: t('choices.source.ownOrganisation'), value: 'own' },
              ]}
              value={draft.source}
            />
          ) : null}

          {locked ? (
            <ModelTierLadder choices={settings.choices} idPrefix="choices-locked" levels={settings.lockedLevels} />
          ) : draft.source === 'inherit' && settings.above ? (
            <div className="grid gap-3">
              <Notice size="sm" tone="neutral">{inheritedSentence(settings.above, scope, t)}</Notice>
              <ModelTierLadder choices={settings.choices} idPrefix="choices-inherited" levels={settings.above.levels} />
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[color:var(--tx)]">{t('choices.offerOnly')}</p>
                  <p className="mt-1 max-w-2xl text-xs leading-5 text-[color:var(--tx3)]">{t('choices.offerOnlyDetail')}</p>
                </div>
                <Switch
                  checked={draft.enabled}
                  label={t(draft.enabled ? 'choices.offerOnlyOff' : 'choices.offerOnlyOn')}
                  onChange={(enabled) => press({ enabled })}
                />
              </div>
              {settings.choices === null ? (
                <Notice size="sm" tone="warning">{tiersT('settings.catalogueUnavailable')}</Notice>
              ) : null}
              <ModelTierLadder
                choices={settings.choices}
                idPrefix={`choices-${scope.kind}`}
                levels={draft.levels}
                onChange={(index, next) => update({
                  levels: draft.levels.map((level, at) => at === index ? next : level),
                })}
              />
              {needsOne ? (
                <p className="text-xs text-[color:var(--tx3)]" role="status">{t('choices.needsOne')}</p>
              ) : null}
              {team ? null : (
                <SwitchRow
                  checked={draft.locked}
                  description={t('choices.lockDetail')}
                  label={t('choices.lock')}
                  onChange={(lockedForTeams) => press({ locked: lockedForTeams })}
                />
              )}
            </>
          )}
        </div>
      </div>
    </HelpRailLayout>
  )
}
