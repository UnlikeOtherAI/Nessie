import { AgentEffortSchema, type AgentEffort } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AGENT_MODEL_TIERS, type AgentModelTier, type ModelTierPlanChoice } from '../../../facades/inference-models/tiers'
import type { AgentModelOption } from '../../../lib/api-client'
import { Select } from '../../shared/FormControls'
import { ModelCombobox } from '../agents/designer/ModelCombobox'
import { CostMeter } from './CostMeter'
import { modelTierDescription, modelTierName } from './tier-copy'
import { samePair, type LadderDraft, type ModelPair, type TierDraft } from './tier-plan-draft'

type TierPlanLadderProps = {
  /** The live models this residency admits; null when the model list could not be read. */
  choices: readonly ModelTierPlanChoice[] | null
  /** Distinguishes this ladder's field ids from another residency's. */
  idPrefix: string
  ladder: LadderDraft
  onChange: (tier: AgentModelTier, next: TierDraft) => void
  /** One more line under a tier, lined up with its name: what credits buy on it. */
  renderExtra?: (tier: AgentModelTier) => ReactNode
}

const asOption = (choice: ModelTierPlanChoice): AgentModelOption => ({
  ...(choice.description ? { description: choice.description } : {}),
  displayName: choice.displayName,
  model: choice.model,
  provider: choice.provider,
  providerDisplayName: choice.providerDisplayName,
  source: 'ledger',
})

/**
 * A saved model the list no longer carries — withdrawn by its provider — still
 * shows as the tier's model, so the operator sees what people have stopped
 * being offered and can move it.
 */
const standIn = (pair: ModelPair): AgentModelOption => ({
  displayName: pair.model,
  model: pair.model,
  provider: pair.provider,
  providerDisplayName: pair.provider,
  source: 'ledger',
})

// One line per tier where the list is wide enough — tier, model, effort,
// remove — and a stack where it is not, with the remove control riding on the
// tier's own line. The list's own width decides, not the window's: beside an
// open help rail a desktop list is as narrow as a tablet's.
const COLUMNS = '@xl:grid-cols-[9.5rem_minmax(0,1fr)_8rem_5.5rem]'

const rowGrid = [
  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3',
  COLUMNS,
  '@xl:items-center',
].join(' ')

const headGrid = [
  'hidden gap-x-3 border-b border-[color:var(--sep)] px-4 py-2 text-xs font-medium text-[color:var(--tx3)]',
  '@xl:grid',
  COLUMNS,
].join(' ')

/** Where a model's host stands, in the page's words. */
const hostedIn = (
  choices: readonly ModelTierPlanChoice[] | null,
  model: ModelPair,
  t: (key: string) => string,
): string => {
  const region = choices?.find((choice) => samePair(choice, model))?.hostingRegion
  return region ? t(`regions.${region}`) : t('catalogue.regionUnknown')
}

// A line under a tier lines up with its name: the meter's width and the gap.
const METER_INDENT = 'pl-[38px]'

/**
 * One residency's six tiers, least capable first. Each row is the whole
 * decision for one tier — which model answers, and how hard it is asked to
 * think — with the tier's meaning on the left so the operator puts a model
 * where its strength and price belong. One model may serve several tiers at
 * different efforts.
 */
export const TierPlanLadder = ({ choices, idPrefix, ladder, onChange, renderExtra }: TierPlanLadderProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const options = (choices ?? []).map(asOption)

  return (
    <div className="@container overflow-hidden rounded-xl border border-[color:var(--sep)]">
      <div aria-hidden="true" className={headGrid}>
        <span>{t('plan.columns.tier')}</span>
        <span>{t('plan.columns.model')}</span>
        <span>{t('plan.columns.effort')}</span>
        <span />
      </div>
      <ol aria-label={t('plan.ladderLabel')} className="divide-y divide-[color:var(--sep)]">
        {ladder.map((draft, index) => {
          const tier = AGENT_MODEL_TIERS[index]
          if (!tier) return null
          const name = modelTierName(tier, tiersT)
          const offered = draft.pair ? options.find((option) => samePair(option, draft.pair)) ?? null : null
          const unavailable = draft.pair !== null && choices !== null && offered === null
          const value = draft.pair ? offered ?? standIn(draft.pair) : null
          const extra = renderExtra?.(tier) ?? null
          return (
            <li className={rowGrid} data-testid={`${idPrefix}-tier-${tier}`} key={tier}>
              <div className="flex min-w-0 items-center gap-3">
                <CostMeter tier={tier} />
                <span className="truncate text-sm font-medium text-[color:var(--tx)]">{name}</span>
              </div>

              <div className="justify-self-end @xl:order-4">
                {draft.pair ? (
                  <button
                    aria-label={t('plan.removeTier', { name })}
                    className="admin-button admin-button-secondary admin-button-compact"
                    onClick={() => onChange(tier, { ...draft, pair: null })}
                    type="button"
                  >
                    {t('plan.remove')}
                  </button>
                ) : (
                  <span className="text-xs leading-8 text-[color:var(--tx3)]">{t('plan.notOffered')}</span>
                )}
              </div>

              <div className="col-span-2 min-w-0 @xl:order-2 @xl:col-span-1">
                <ModelCombobox
                  disabled={choices === null}
                  emptyLabel={t('plan.noModelMatches')}
                  id={`${idPrefix}-model-${tier}`}
                  onSelect={(option) => onChange(tier, {
                    ...draft,
                    pair: { model: option.model, provider: option.provider },
                  })}
                  options={unavailable && value ? [value, ...options] : options}
                  placeholder={t('plan.chooseModel')}
                  shortValue
                  value={value}
                />
              </div>

              {/* A level with no model has no effort to set. */}
              <div className={`col-span-2 flex items-center gap-2 @xl:order-3 @xl:col-span-1 ${draft.pair ? '' : 'hidden @xl:flex'}`}>
                {draft.pair ? (
                  <>
                    {/* Stacked, the column heading is gone, so the select says what it is. */}
                    <span aria-hidden="true" className="text-xs text-[color:var(--tx3)] @xl:hidden">
                      {t('plan.columns.effort')}
                    </span>
                    <Select
                      aria-label={t('plan.effortFor', { name })}
                      onChange={(event) => onChange(tier, {
                        ...draft,
                        effort: AgentEffortSchema.parse(event.target.value),
                      })}
                      size="compact"
                      value={draft.effort}
                    >
                      {AgentEffortSchema.options.map((effort: AgentEffort) => (
                        <option key={effort} value={effort}>{t(`plan.efforts.${effort}`)}</option>
                      ))}
                    </Select>
                  </>
                ) : null}
              </div>

              {/* What the tier is for, then what people are shown on it: one block under the row. */}
              <div className={`col-span-2 grid gap-0.5 @xl:order-5 @xl:col-span-4 ${METER_INDENT}`}>
                <p className="text-xs leading-5 text-[color:var(--tx3)]">{modelTierDescription(tier, tiersT)}</p>
                {/* The exact model, its provider and where it is hosted: the field above shows the name alone. */}
                {offered ? (
                  <p className="break-all text-xs leading-5 text-[color:var(--tx3)]">
                    {[
                      offered.model,
                      offered.providerDisplayName,
                      hostedIn(choices, offered, t),
                    ].join(' · ')}
                  </p>
                ) : null}
                {unavailable ? (
                  <p className="text-xs text-[color:var(--warning-text)]" role="status">
                    {t('plan.modelUnavailable', { model: value?.displayName ?? '', name })}
                  </p>
                ) : null}
                {extra}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
