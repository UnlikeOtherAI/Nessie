import {
  AGENT_MODEL_TIERS,
  MODEL_RESIDENCIES,
  type AgentModelTier,
  type ModelCustomerPrice,
  type ModelResidency,
  type ModelTierPlanChoice,
} from '@nessie/schemas'

import { samePair, type PlanDraft } from './tier-plan-draft'

/**
 * Every model this Nessie can run, as the instance operator reads it on
 * Super users › AI models › All models: where it is hosted, which tiers it
 * answers for, what it costs and whether it replies. Pure, so the search, the
 * paging and the "used by" list are tested without React.
 */

export type ModelTest =
  | { kind: 'testing' }
  | { kind: 'result'; latencyMs: number; message: string; ok: boolean }

/** One tier of one residency that a model answers for. */
export type ModelUse = { residency: ModelResidency; tier: AgentModelTier }

export type CatalogueModel = ModelTierPlanChoice & {
  pricing?: ModelCustomerPrice
  pricingState?: 'loading' | 'unavailable'
  test?: ModelTest
  uses: ModelUse[]
}

export const modelId = (model: Pick<ModelTierPlanChoice, 'model' | 'provider'>): string =>
  `${model.provider}/${model.model}`

/** The tiers a model answers for in the plan as it stands on the page. */
export const modelUses = (draft: PlanDraft, model: Pick<ModelTierPlanChoice, 'model' | 'provider'>): ModelUse[] =>
  MODEL_RESIDENCIES.flatMap((residency) => draft.ladders[residency].flatMap((tier, index) => {
    const name = AGENT_MODEL_TIERS[index]
    return name && samePair(tier.pair, model) ? [{ residency, tier: name }] : []
  }))

/**
 * The models a search finds: every whitespace-separated term must appear in
 * the model's name, its id or its provider's name or id.
 */
export const filterCatalogue = (
  choices: readonly ModelTierPlanChoice[],
  query: string,
): ModelTierPlanChoice[] => {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...choices]
  return choices.filter((choice) => {
    const haystack = [choice.displayName, choice.model, choice.providerDisplayName, choice.provider]
      .join(' ').toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}

export type CataloguePage<Row> = {
  /** Zero-based, and never past the last page the rows fill. */
  page: number
  pageCount: number
  rows: Row[]
  /** One-based position of the page's first and last row; 0 for an empty list. */
  start: number
  end: number
  total: number
}

/** One page of a list held whole in the browser. */
export const pageOf = <Row>(rows: readonly Row[], page: number, pageSize: number): CataloguePage<Row> => {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const at = Math.min(Math.max(0, page), pageCount - 1)
  const slice = rows.slice(at * pageSize, (at + 1) * pageSize)
  return {
    end: at * pageSize + slice.length,
    page: at,
    pageCount,
    rows: slice,
    start: slice.length === 0 ? 0 : at * pageSize + 1,
    total: rows.length,
  }
}
