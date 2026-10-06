import { useState } from 'react'

import type { ModelTierChoice } from '../../../../facades/inference-models/model-tiers'
import { Checkbox } from '../../../primitives/Checkbox'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { Switch } from '../../../primitives/Switch'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { HelpButton, HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, HelpRailTerms, useHelpRail } from '../../../shared/HelpRail'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import type { LevelDraft } from '../../model-tiers/model-tiers-draft'
import { ModelTierLadder } from '../../model-tiers/ModelTierLadder'
import { PageIcon } from './ModelsHome'
import { MODELS_GUIDE_HREF } from './ModelsHelpRail'
import { scopeName, type ChoicesSource, type ModelsScope } from './models-home-model'

/**
 * Simple choices as one scope has them, read for editing. `source` is the
 * choice between the ladder from above and this scope's own; `above` is what
 * this scope would use with no ladder of its own.
 */
export type ChoicesSettings = {
  above: { levels: LevelDraft[]; source: ChoicesSource } | null
  /** The models this scope may offer; null when the catalogue could not be read. */
  choices: readonly ModelTierChoice[] | null
  /** The picker offers only the choices. */
  enabled: boolean
  levels: LevelDraft[]
  /** Teams (at the organisation) can't set their own. */
  locked: boolean
  /** Who set the ladder for everyone below them, so it can't be changed here. */
  lockedAbove: 'installation' | 'organisation' | null
  source: 'inherit' | 'own'
}

export type ChoicesDraft = Pick<ChoicesSettings, 'enabled' | 'levels' | 'locked' | 'source'>

export type ModelChoicesPageProps = {
  initialHelpOpen?: boolean
  onBack: () => void
  onSave: (draft: ChoicesDraft) => void
  saving?: boolean
  scope: ModelsScope
  settings: ChoicesSettings
}

const sameLevels = (left: LevelDraft[], right: LevelDraft[]): boolean =>
  left.length === right.length && left.every((level, index) => {
    const other = right[index]
    return other !== undefined && level.label === other.label
      && level.pair?.model === other.pair?.model && level.pair?.provider === other.pair?.provider
  })

const sameDraft = (left: ChoicesDraft, right: ChoicesDraft): boolean =>
  left.enabled === right.enabled && left.locked === right.locked && left.source === right.source
  && sameLevels(left.levels, right.levels)

const draftOf = (settings: ChoicesSettings): ChoicesDraft => ({
  enabled: settings.enabled, levels: settings.levels, locked: settings.locked, source: settings.source,
})

const sourceLabel = (source: ChoicesSource): string =>
  source === 'installation' ? 'the installation’s defaults' : source === 'organisation' ? 'the organisation’s' : 'this team’s'

const ChoicesHelpRail = ({ onClose, scope }: { onClose: () => void; scope: ModelsScope }) => (
  <HelpRail id="choices-help-heading" onClose={onClose}>
    <HelpRailSection title="What a choice is">
      A plain name for a model — Basic, Standard, Premium — so people setting up an agent pick by cost and strength
      instead of by model name. The model behind each choice still shows in small type wherever the choice appears.
    </HelpRailSection>
    <HelpRailSection title="The cost bars">
      Five short bars beside each level say only “more or less than the one above”. They are relative, never a price,
      so put each model where its cost belongs.
    </HelpRailSection>
    <HelpRailSection title="Who decides">
      {scope.kind === 'team'
        ? 'A team uses the organisation’s choices unless an owner or admin gives it its own here. The organisation can lock its choices for every team.'
        : 'The organisation sets the choices for everyone, and can lock them so teams use exactly these. Whoever runs this Nessie can set defaults every organisation starts from.'}
    </HelpRailSection>
    <HelpRailSection title="What the words mean">
      <HelpRailTerms
        terms={[
          { meaning: 'the model picker lists these choices in place of every model.', term: 'Offer only these' },
          { meaning: 'this level has no model, so nobody is shown it.', term: 'Not offered' },
          { meaning: 'the level’s model was switched off on AI models, so people are not shown this choice until you move it.', term: 'Switched off' },
        ]}
      />
    </HelpRailSection>
    <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
  </HelpRail>
)

/**
 * Admin › AI models › Simple choices: up to five plain choices, cheapest
 * first, that people pick instead of model names. One page per scope: a team
 * uses the organisation's or sets its own; the organisation uses the
 * installation's defaults or sets its own. The ladder is five decisions that
 * only make sense together, so Save writes it as one.
 */
export const ModelChoicesPage = ({
  initialHelpOpen, onBack, onSave, saving = false, scope, settings,
}: ModelChoicesPageProps) => {
  const help = useHelpRail('admin-models-choices', initialHelpOpen)
  const saved = draftOf(settings)
  const [edited, setEdited] = useState<ChoicesDraft | null>(null)
  const draft = edited ?? saved
  const dirty = edited !== null && !sameDraft(edited, saved)
  const needsOne = draft.source === 'own' && draft.enabled && !draft.levels.some((level) => level.pair !== null)
  const team = scope.kind === 'team'
  const locked = settings.lockedAbove !== null
  const update = (next: Partial<ChoicesDraft>) => setEdited({ ...draft, ...next })

  const actions: PageHeaderAction[] = locked ? [] : [
    ...(dirty ? [{ id: 'discard', label: 'Discard changes', onSelect: () => setEdited(null), priority: 50 }] : []),
    {
      disabled: !dirty || needsOne || saving,
      id: 'save',
      label: saving ? 'Saving…' : 'Save',
      onSelect: () => onSave(draft),
      primary: true,
      priority: 100,
    },
  ]

  const inheritedLevels = settings.above?.levels.filter((level) => level.pair !== null) ?? []
  const inheritedFrom = settings.above?.source

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel="Back to AI models"
        flowOwnsBack
        leading={<PageIcon name="sliders" />}
        onBack={onBack}
        title="Simple choices"
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            {team
              ? `The choices people in ${scope.teamName} pick from when they set up an agent, from lowest cost to most capable.`
              : 'Up to five plain choices, from lowest cost to most capable, that people pick instead of model names.'}
          </p>
          <div className="flex items-center justify-between gap-3">
            <Pill radius="chip" size="sm" tone="muted" uppercase={false}>{scopeName(scope)}</Pill>
            {help.open ? null : <HelpButton onClick={() => help.setOpen(true)} />}
          </div>
        </div>
        <HelpRailLayout
          onClose={() => help.setOpen(false)}
          open={help.open}
          rail={<ChoicesHelpRail onClose={() => help.setOpen(false)} scope={scope} />}
          wide={help.wide}
        >
          {locked ? (
            <Notice size="sm" tone="warning">
              {settings.lockedAbove === 'installation'
                ? 'Whoever runs this Nessie has set the choices for every organisation, so they can’t be changed here.'
                : 'The organisation has set the choices for every team, so they can’t be changed here.'}
            </Notice>
          ) : settings.above ? (
            <ChoiceGroup
              label={team ? 'Choices for this team' : 'Choices for this organisation'}
              onChange={(source) => update({ source })}
              options={team ? [
                { label: 'Use the organisation’s', value: 'inherit' },
                { label: 'Set this team’s own', value: 'own' },
              ] : [
                { label: 'Use the installation’s defaults', value: 'inherit' },
                { label: 'Set this organisation’s own', value: 'own' },
              ]}
              value={draft.source}
            />
          ) : null}

          {locked || draft.source === 'inherit' ? (
            <div className="grid gap-3">
              {!locked && inheritedFrom ? (
                <Notice size="sm" tone={inheritedLevels.length > 0 ? 'success' : 'neutral'}>
                  {inheritedLevels.length === 0
                    ? `${sourceLabel(inheritedFrom)[0]?.toUpperCase()}${sourceLabel(inheritedFrom).slice(1)} have no levels, so people pick models by name.`
                    : `${team ? 'This team' : 'This organisation'} uses ${sourceLabel(inheritedFrom)} ${inheritedLevels.length} ${
                      inheritedLevels.length === 1 ? 'choice' : 'choices'}.`}
                </Notice>
              ) : null}
              <ModelTierLadder
                choices={settings.choices}
                idPrefix="choices-inherited"
                levels={locked ? settings.levels : (settings.above?.levels ?? [])}
              />
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[color:var(--tx)]">Offer only these in the model picker</p>
                  <p className="mt-1 max-w-2xl text-xs leading-5 text-[color:var(--tx3)]">
                    On: people setting up an agent pick one of these choices; their own AI plans and computers still
                    list below them. Off: the picker lists every model, and Simple setup still offers the choices.
                  </p>
                </div>
                <Switch
                  checked={draft.enabled}
                  label={draft.enabled ? 'Let people pick any model' : 'Offer only these choices'}
                  onChange={(enabled) => update({ enabled })}
                />
              </div>
              {settings.choices === null ? (
                <Notice size="sm" tone="warning">
                  The model catalogue could not be read, so models can’t be chosen right now.
                </Notice>
              ) : null}
              <ModelTierLadder
                choices={settings.choices}
                idPrefix="choices-own"
                levels={draft.levels}
                onChange={(index, next) => update({
                  levels: draft.levels.map((level, at) => at === index ? next : level),
                })}
              />
              {needsOne ? (
                <p className="text-xs text-[color:var(--tx3)]" role="status">
                  Choose a model for at least one level to offer only these.
                </p>
              ) : null}
              {team ? null : (
                <Checkbox
                  checked={draft.locked}
                  description="Every team uses these. Otherwise an owner or admin can give a team its own."
                  label="Teams can’t set their own choices"
                  onChange={(lockedForTeams) => update({ locked: lockedForTeams })}
                />
              )}
            </>
          )}
        </HelpRailLayout>
      </div>
    </div>
  )
}
