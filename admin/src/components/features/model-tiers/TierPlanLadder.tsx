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

// One line per tier on a desktop — tier, model, effort, remove — and a stack
// on a phone, where the remove control rides on the tier's own line.
const rowGrid = [
  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3',
  'md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_9.5rem_6rem] md:items-start',
].join(' ')

const headGrid = [
  'hidden gap-x-3 border-b border-[color:var(--sep)] px-4 py-2 text-xs font-medium text-[color:var(--tx3)]',
  'md:grid md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_9.5rem_6rem]',
].join(' ')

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
    <div className="overflow-hidden rounded-xl border border-[color:var(--sep)]">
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
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-3">
                  <CostMeter tier={tier} />
                  <span className="truncate text-sm font-medium text-[color:var(--tx)]">{name}</span>
                </div>
                <p className={`mt-1 text-xs leading-5 text-[color:var(--tx3)] ${METER_INDENT}`}>
                  {modelTierDescription(tier, tiersT)}
                </p>
              </div>

              <div className="justify-self-end md:order-4">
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

              <div className="col-span-2 min-w-0 md:order-2 md:col-span-1">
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
                  value={value}
                />
              </div>

              <div className="col-span-2 md:order-3 md:col-span-1">
                <Select
                  aria-label={t('plan.effortFor', { name })}
                  disabled={draft.pair === null}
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
              </div>

              {unavailable ? (
                <p
                  className={`col-span-2 text-xs text-[color:var(--warning-text)] md:order-5 md:col-span-4 ${METER_INDENT}`}
                  role="status"
                >
                  {t('plan.modelUnavailable', { model: value?.displayName ?? '', name })}
                </p>
              ) : null}
              {extra ? (
                <div className={`col-span-2 md:order-6 md:col-span-4 ${METER_INDENT}`}>{extra}</div>
              ) : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
