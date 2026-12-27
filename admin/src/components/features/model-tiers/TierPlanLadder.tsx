import { AgentEffortSchema, type AgentEffort } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AGENT_MODEL_TIERS, type AgentModelTier, type ModelTierPlanChoice } from '../../../facades/inference-models/tiers'
import type { AgentModelOption } from '../../../lib/api-client'
import { Select } from '../../shared/FormControls'
import { ModelCombobox } from '../agents/designer/ModelCombobox'
import { CostMeter } from './CostMeter'
import { modelTierDescription, modelTierName } from './tier-copy'
import {
  deepChoices, samePair, withStandard, type LadderDraft, type ModelPair, type TierDraft,
} from './tier-plan-draft'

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

// One line per tier where the list is wide enough — tier, model, Standard and
// Deep thinking, remove — and a stack where it is not, with the remove control
// riding on the tier's own line and the two thinking selects side by side.
// The list's own width decides, not the window's: beside an open help rail a
// desktop list is as narrow as a tablet's.
const COLUMNS = '@3xl:grid-cols-[9rem_minmax(0,1fr)_7.5rem_7.5rem_5.5rem]'

/**
 * The provider's own effort values, in the monospace face and never
 * translated: shown as "Low / Medium / High" they would sit beside a level
 * called Medium and read as a second level.
 */
const effortValue = (effort: AgentEffort): string => (effort === 'none' ? 'off' : effort)

const rowGrid = [
  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-4 py-3',
  COLUMNS,
  '@3xl:items-center',
].join(' ')

const headGrid = [
  'hidden gap-x-3 border-b border-[color:var(--sep)] px-4 py-2 text-xs font-medium text-[color:var(--tx3)]',
  '@3xl:grid',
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
 * One place's six tiers, least capable first. Each row is the whole
 * decision for one tier — which model answers, how hard it thinks as set
 * (Standard), and how far a person may raise it (Deep) — with the tier's
 * meaning on the left so the operator puts a model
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
        <span>{t('plan.columns.standard')}</span>
        <span>{t('plan.columns.deep')}</span>
        <span />
      </div>
      <ol aria-label={t('plan.ladderLabel')} className="divide-y divide-[color:var(--sep)]">
        {ladder.map((draft, index) => {
          const tier = AGENT_MODEL_TIERS[index]
          if (!tier) return null
          const name = modelTierName(tier, tiersT)
          const modelId = `${idPrefix}-model-${tier}`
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

              <div className="justify-self-end @3xl:order-5">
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

              <div className="col-span-2 min-w-0 @3xl:order-2 @3xl:col-span-1">
                <ModelCombobox
                  ariaLabel={`${t('plan.chooseModel')} · ${name}`}
                  {...(offered || unavailable ? { ariaDescribedBy: `${modelId}-detail` } : {})}
                  disabled={choices === null}
                  emptyLabel={t('plan.noModelMatches')}
                  id={modelId}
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

              {/* A level with no model has no thinking to set. Stacked, the two selects sit side by side. */}
              <div className={`col-span-2 grid grid-cols-2 gap-2 @3xl:contents ${draft.pair ? '' : 'hidden @3xl:contents'}`}>
                {draft.pair ? (
                  <>
                    <label className="grid min-w-0 gap-1 @3xl:order-3">
                      {/* Stacked, the column heading is gone, so the select says what it is. */}
                      <span aria-hidden="true" className="text-xs text-[color:var(--tx3)] @3xl:hidden">
                        {t('plan.columns.standard')}
                      </span>
                      <Select
                        aria-label={t('plan.standardFor', { name })}
                        mono
                        onChange={(event) => onChange(
                          tier, withStandard(draft, AgentEffortSchema.parse(event.target.value)),
                        )}
                        size="compact"
                        value={draft.effort}
                      >
                        {AgentEffortSchema.options.map((effort: AgentEffort) => (
                          <option key={effort} value={effort}>{effortValue(effort)}</option>
                        ))}
                      </Select>
                    </label>
                    <label className="grid min-w-0 gap-1 @3xl:order-4">
                      <span aria-hidden="true" className="text-xs text-[color:var(--tx3)] @3xl:hidden">
                        {t('plan.columns.deep')}
                      </span>
                      <Select
                        aria-label={t('plan.deepFor', { name })}
                        mono={draft.deepEffort !== null}
                        onChange={(event) => onChange(tier, {
                          ...draft,
                          deepEffort: event.target.value ? AgentEffortSchema.parse(event.target.value) : null,
                        })}
                        size="compact"
                        value={draft.deepEffort ?? ''}
                      >
                        <option value="">{t('plan.deepNotOffered')}</option>
                        {deepChoices(draft.effort).map((effort) => (
                          <option key={effort} value={effort}>{effortValue(effort)}</option>
                        ))}
                      </Select>
                    </label>
                  </>
                ) : (
                  // Empty cells keep Remove in its own column on a wide list.
                  <>
                    <span className="@3xl:order-3" />
                    <span className="@3xl:order-4" />
                  </>
                )}
              </div>

              {/* What the tier is for, then what people are shown on it: one block under the row. */}
              <div className={`col-span-2 grid gap-0.5 @3xl:order-6 @3xl:col-span-5 ${METER_INDENT}`}>
                <p className="text-xs leading-5 text-[color:var(--tx3)]">{modelTierDescription(tier, tiersT)}</p>
                {/* The exact model, its provider and where it is hosted: the field above shows the name alone. */}
                {offered ? (
                  <p className="break-all text-xs leading-5 text-[color:var(--tx3)]" id={`${modelId}-detail`}>
                    {[
                      offered.model,
                      offered.providerDisplayName,
                      hostedIn(choices, offered, t),
                    ].join(' · ')}
                  </p>
                ) : null}
                {unavailable ? (
                  <p className="text-xs text-[color:var(--warning-text)]" id={`${modelId}-detail`} role="status">
                    {t('plan.modelUnavailable', { model: value?.displayName ?? '', name })}
                  </p>
                ) : null}
                {draft.pair && draft.deepEffort === 'max' ? (
                  <p className="text-xs leading-5 text-[color:var(--tx2)]" data-testid={`${idPrefix}-deep-long-${tier}`}>
                    {t('plan.deepLongNote', { name })}
                  </p>
                ) : null}
                {extra}
              </div>
            </li>
          )
        })}
      </ol>
      <p className="border-t border-[color:var(--sep)] px-4 py-3 text-xs leading-5 text-[color:var(--tx3)]">
        {t('plan.thinkingNote')}
      </p>
    </div>
  )
}
